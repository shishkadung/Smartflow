import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/services/push_service.dart';

const staff = {
  'id': 21,
  'username': 'synthetic-staff',
  'name': 'Synthetic Staff',
  'role': 'staff',
  'office_id': 3,
  'office_code': 'BUD',
  'office_name': 'Budget Office',
};

class FakePlatform implements PushPlatform {
  FakePlatform({this.available = true, this.address = 'tok-1'});

  bool available;
  String? address;
  int inits = 0;
  final refresh = StreamController<String>.broadcast();
  final taps = StreamController<Map<String, String>>.broadcast();
  final arrivals = StreamController<Map<String, String>>.broadcast();

  @override
  Future<bool> init() async {
    inits++;
    return available;
  }

  @override
  Future<String?> token() async => address;

  @override
  Stream<String> get tokenRefresh => refresh.stream;

  @override
  Stream<Map<String, String>> get opened => taps.stream;

  @override
  Stream<Map<String, String>> get arrived => arrivals.stream;
}

class Sent {
  Sent(this.path, this.body, this.auth);
  final String path;
  final Map<String, dynamic> body;
  final String? auth;
}

Future<void> settle() async {
  for (var i = 0; i < 6; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  late List<Sent> sent;
  late int pushStatus;

  AuthProvider newAuth() => AuthProvider(
    httpClient: MockClient((http.Request req) async {
      final path = req.url.path.split('/').last;
      Map<String, dynamic> body = {};
      if (req.body.isNotEmpty) {
        body = jsonDecode(req.body) as Map<String, dynamic>;
      }
      sent.add(Sent(path, body, req.headers['Authorization']));
      if (path == 'auth-login.php') {
        return http.Response(
          jsonEncode({'success': true, 'token': 'session-1', 'user': staff}),
          200,
        );
      }
      if (path == 'push-register.php') {
        return http.Response(
          jsonEncode({'success': pushStatus == 200}),
          pushStatus,
        );
      }
      return http.Response(jsonEncode({'success': true}), 200);
    }),
  );

  setUp(() {
    sent = [];
    pushStatus = 200;
  });

  List<Sent> registrations() =>
      sent.where((s) => s.path == 'push-register.php').toList();

  test('nothing is registered before anyone signs in', () async {
    final auth = newAuth();
    final platform = FakePlatform();
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    await settle();
    expect(registrations(), isEmpty);
    expect(platform.inits, 0);
  });

  test('signing in registers this phone for that person', () async {
    final auth = newAuth();
    final platform = FakePlatform();
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    await auth.login('synthetic-staff', 'synthetic-password');
    await settle();
    final sentRegistrations = registrations();
    expect(sentRegistrations, hasLength(1));
    expect(sentRegistrations.single.body['token'], 'tok-1');
    expect(sentRegistrations.single.body['platform'], 'android');
    expect(sentRegistrations.single.body.containsKey('remove'), isFalse);
    expect(sentRegistrations.single.auth, 'Bearer session-1');
  });

  test(
    'a phone without notifications signs in as usual and sends nothing',
    () async {
      final auth = newAuth();
      final platform = FakePlatform(available: false);
      final push = PushCoordinator(auth: auth, platform: platform);
      addTearDown(() {
        push.dispose();
        auth.dispose();
      });
      expect(await auth.login('synthetic-staff', 'synthetic-password'), isTrue);
      await settle();
      expect(auth.isAuthenticated, isTrue);
      expect(registrations(), isEmpty);
    },
  );

  test('no notification address means nothing is sent', () async {
    final auth = newAuth();
    final platform = FakePlatform(address: null);
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    await auth.login('synthetic-staff', 'synthetic-password');
    await settle();
    expect(registrations(), isEmpty);
  });

  test('a failed registration never breaks the sign-in', () async {
    pushStatus = 500;
    final auth = newAuth();
    final platform = FakePlatform();
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    expect(await auth.login('synthetic-staff', 'synthetic-password'), isTrue);
    await settle();
    expect(auth.isAuthenticated, isTrue);
    expect(registrations(), hasLength(1));
  });

  test('a new address from Firebase is registered', () async {
    final auth = newAuth();
    final platform = FakePlatform();
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    await auth.login('synthetic-staff', 'synthetic-password');
    await settle();
    platform.refresh.add('tok-2');
    await settle();
    expect(registrations().map((s) => s.body['token']).toList(), [
      'tok-1',
      'tok-2',
    ]);
  });

  test(
    'signing out turns notifications off first, then ends the session',
    () async {
      final auth = newAuth();
      final platform = FakePlatform();
      final push = PushCoordinator(auth: auth, platform: platform);
      addTearDown(() {
        push.dispose();
        auth.dispose();
      });
      await auth.login('synthetic-staff', 'synthetic-password');
      await settle();
      sent.clear();
      await auth.logout();
      expect(sent.map((s) => s.path).toList(), [
        'push-register.php',
        'auth-logout.php',
      ]);
      expect(sent.first.body, {'token': 'tok-1', 'remove': true});
      expect(sent.first.auth, 'Bearer session-1');
      expect(auth.isAuthenticated, isFalse);
    },
  );

  test(
    'a failure while turning notifications off never blocks signing out',
    () async {
      final auth = newAuth();
      final platform = FakePlatform();
      final push = PushCoordinator(auth: auth, platform: platform);
      addTearDown(() {
        push.dispose();
        auth.dispose();
      });
      await auth.login('synthetic-staff', 'synthetic-password');
      await settle();
      pushStatus = 500;
      await auth.logout();
      expect(sent.last.path, 'auth-logout.php');
      expect(auth.isAuthenticated, isFalse);
    },
  );

  test('signing in again after signing out registers again', () async {
    final auth = newAuth();
    final platform = FakePlatform();
    final push = PushCoordinator(auth: auth, platform: platform);
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    await auth.login('synthetic-staff', 'synthetic-password');
    await settle();
    await auth.logout();
    await settle();
    sent.clear();
    await auth.login('synthetic-staff', 'synthetic-password');
    await settle();
    expect(registrations(), hasLength(1));
  });

  test(
    'tapping a notification tells the app which folder it was about',
    () async {
      final auth = newAuth();
      final platform = FakePlatform();
      final opened = <Map<String, String>>[];
      final push = PushCoordinator(
        auth: auth,
        platform: platform,
        onOpen: opened.add,
      );
      addTearDown(() {
        push.dispose();
        auth.dispose();
      });
      platform.taps.add({'type': 'folder_incoming', 'document_id': 'DOC-1'});
      await settle();
      expect(opened.single['document_id'], 'DOC-1');
    },
  );

  test('a notice that arrives while the app is open reaches the app', () async {
    final auth = newAuth();
    final platform = FakePlatform();
    final arrived = <Map<String, String>>[];
    final push = PushCoordinator(
      auth: auth,
      platform: platform,
      onArrive: arrived.add,
    );
    addTearDown(() {
      push.dispose();
      auth.dispose();
    });
    platform.arrivals.add({'title': 'A new request', 'body': 'REQ-1'});
    await settle();
    expect(arrived.single['title'], 'A new request');
  });

  test(
    'a disposed coordinator stops listening and frees the sign-out hook',
    () async {
      final auth = newAuth();
      final platform = FakePlatform();
      final push = PushCoordinator(auth: auth, platform: platform);
      addTearDown(auth.dispose);
      expect(auth.onBeforeLogout, isNotNull);
      push.dispose();
      expect(auth.onBeforeLogout, isNull);
      await auth.login('synthetic-staff', 'synthetic-password');
      await settle();
      expect(registrations(), isEmpty);
    },
  );

  test(
    'without Firebase the build uses a platform that is always off',
    () async {
      const off = NoPushPlatform();
      expect(await off.init(), isFalse);
      expect(await off.token(), isNull);
    },
  );
}
