import 'dart:async';
import 'dart:convert';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../providers/auth_provider.dart';
import 'smartflow_api.dart';

/// What the phone side of notifications must do. The real one talks to Firebase;
/// tests use a fake, and a build without the Firebase file uses [NoPushPlatform].
abstract class PushPlatform {
  /// Prepare notifications and ask the person's permission. False when they are not available.
  Future<bool> init();

  /// This phone's notification address, or null when there is none.
  Future<String?> token();

  /// Fires when Firebase gives this phone a new address.
  Stream<String> get tokenRefresh;

  /// Fires when the person taps a notification (data holds the folder id).
  Stream<Map<String, String>> get opened;

  /// Fires when a notice arrives while the app is open (data holds title, body and the notice's type).
  Stream<Map<String, String>> get arrived => const Stream.empty();
}

/// Used when notifications are not set up: everything is quietly off.
class NoPushPlatform implements PushPlatform {
  const NoPushPlatform();

  @override
  Future<bool> init() async => false;

  @override
  Future<String?> token() async => null;

  @override
  Stream<String> get tokenRefresh => const Stream<String>.empty();

  @override
  Stream<Map<String, String>> get opened =>
      const Stream<Map<String, String>>.empty();

  @override
  Stream<Map<String, String>> get arrived =>
      const Stream<Map<String, String>>.empty();
}

/// Firebase Cloud Messaging with a local notification for messages that arrive while the app is open.
class FirebasePushPlatform implements PushPlatform {
  FirebasePushPlatform();

  static const channelId = 'folders';
  final _local = FlutterLocalNotificationsPlugin();
  final _opened = StreamController<Map<String, String>>.broadcast();
  final _arrived = StreamController<Map<String, String>>.broadcast();
  bool _ready = false;
  StreamSubscription<RemoteMessage>? _foreground;
  StreamSubscription<RemoteMessage>? _tapped;

  @override
  Future<bool> init() async {
    if (_ready) return true;
    try {
      await Firebase.initializeApp();
      await _local.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
        onDidReceiveNotificationResponse: (response) {
          final raw = response.payload;
          if (raw == null || raw.isEmpty) return;
          try {
            final decoded = jsonDecode(raw);
            if (decoded is Map) {
              _opened.add(_text(Map<String, dynamic>.from(decoded)));
            }
          } catch (_) {
            // An older notice carried only the folder id.
            _opened.add({'type': 'folder_incoming', 'document_id': raw});
          }
        },
      );
      await _local
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.createNotificationChannel(
            const AndroidNotificationChannel(
              channelId,
              'SmartFlow notices',
              description:
                  'Tells you about folders, requests and sign-ups that need you.',
              importance: Importance.high,
            ),
          );
      final messaging = FirebaseMessaging.instance;
      final permission = await messaging.requestPermission();
      if (permission.authorizationStatus == AuthorizationStatus.denied) {
        return false;
      }
      _foreground = FirebaseMessaging.onMessage.listen(_showWhileOpen);
      _tapped = FirebaseMessaging.onMessageOpenedApp.listen(
        (message) => _opened.add(_text(message.data)),
      );
      final first = await messaging.getInitialMessage();
      if (first != null) _opened.add(_text(first.data));
      _ready = true;
      return true;
    } catch (error) {
      debugPrint('Notifications are not available: $error');
      return false;
    }
  }

  Map<String, String> _text(Map<String, dynamic> data) =>
      data.map((key, value) => MapEntry(key, '$value'));

  Future<void> _showWhileOpen(RemoteMessage message) async {
    final note = message.notification;
    if (note == null) return;
    // A banner inside the app always shows; the phone's own notice is added when the phone allows it.
    _arrived.add({
      ..._text(message.data),
      'title': note.title ?? '',
      'body': note.body ?? '',
    });
    try {
      await _local.show(
        message.hashCode & 0x7fffffff,
        note.title,
        note.body,
        const NotificationDetails(
          android: AndroidNotificationDetails(
            channelId,
            'SmartFlow notices',
            importance: Importance.high,
            priority: Priority.high,
          ),
        ),
        payload: jsonEncode(_text(message.data)),
      );
    } catch (error) {
      debugPrint('Could not show the notice: $error');
    }
  }

  @override
  Future<String?> token() async {
    if (!_ready) return null;
    try {
      // ignore: deprecated_member_use -- the Firebase send API we use (HTTP v1 `token`) targets this classic token.
      return await FirebaseMessaging.instance.getToken();
    } catch (_) {
      return null;
    }
  }

  @override
  Stream<String> get tokenRefresh => _ready
      // ignore: deprecated_member_use -- see getToken above.
      ? FirebaseMessaging.instance.onTokenRefresh
      : const Stream<String>.empty();

  @override
  Stream<Map<String, String>> get opened => _opened.stream;

  @override
  Stream<Map<String, String>> get arrived => _arrived.stream;

  Future<void> dispose() async {
    await _foreground?.cancel();
    await _tapped?.cancel();
    await _opened.close();
    await _arrived.close();
  }
}

/// Keeps this phone's notification address registered for whoever is signed in,
/// and turns it off for them at sign-out. It never blocks sign-in, sign-out or Send.
class PushCoordinator {
  PushCoordinator({
    required this.auth,
    required this.platform,
    this.onOpen,
    this.onArrive,
  }) {
    auth.addListener(_changed);
    auth.onBeforeLogout = _beforeLogout;
    _openedSub = platform.opened.listen((data) => onOpen?.call(data));
    _arrivedSub = platform.arrived.listen((data) => onArrive?.call(data));
    _changed();
  }

  final AuthProvider auth;
  final PushPlatform platform;
  final void Function(Map<String, String> data)? onOpen;
  final void Function(Map<String, String> data)? onArrive;

  StreamSubscription<String>? _refreshSub;
  StreamSubscription<Map<String, String>>? _openedSub;
  StreamSubscription<Map<String, String>>? _arrivedSub;
  String? _registeredFor;
  String? _registeredToken;
  bool _working = false;
  bool _disposed = false;

  void _changed() {
    if (_disposed) return;
    final identity = auth.isAuthenticated
        ? '${auth.token}|${auth.user?.id}'
        : null;
    if (identity == null) {
      _registeredFor = null;
      return;
    }
    if (identity != _registeredFor) unawaited(_register(identity));
  }

  Future<void> _register(String identity) async {
    if (_working) return;
    _working = true;
    try {
      if (!await platform.init()) return;
      final token = await platform.token();
      if (token == null || token.isEmpty) return;
      // The person may have signed out or changed while we waited.
      final now = auth.isAuthenticated
          ? '${auth.token}|${auth.user?.id}'
          : null;
      if (now != identity) return;
      await auth.api.registerPushDevice(token);
      _registeredFor = identity;
      _registeredToken = token;
      _refreshSub ??= platform.tokenRefresh.listen(
        (fresh) => unawaited(_refresh(fresh)),
      );
    } catch (error) {
      // A failed registration is retried the next time the session changes.
      debugPrint('Could not register this phone for notifications: $error');
    } finally {
      _working = false;
    }
  }

  Future<void> _refresh(String fresh) async {
    if (_disposed || !auth.isAuthenticated || fresh.isEmpty) return;
    try {
      await auth.api.registerPushDevice(fresh);
      _registeredToken = fresh;
    } catch (_) {}
  }

  Future<void> _beforeLogout(SmartflowApi api) async {
    final token = _registeredToken;
    if (token == null) return;
    await api.removePushDevice(token);
    _registeredToken = null;
    _registeredFor = null;
  }

  void dispose() {
    _disposed = true;
    auth.removeListener(_changed);
    if (auth.onBeforeLogout == _beforeLogout) auth.onBeforeLogout = null;
    _refreshSub?.cancel();
    _openedSub?.cancel();
    _arrivedSub?.cancel();
  }
}

/// The page a tapped notice opens for this role. Folder notices open Documents; request notices open
/// Requests; a sign-up notice opens Users (administrators only).
String pushRouteFor(String? type, String role, {bool accountingAdmin = false}) {
  final isAdmin = role == 'admin';
  final prefix = isAdmin ? '/admin' : (role == 'head' ? '/head' : '/staff');
  switch (type) {
    case 'request_new':
    case 'request_update':
      if (isAdmin) {
        return accountingAdmin
            ? '/admin/accounting/requests'
            : '/admin/requests';
      }
      return '$prefix/requests';
    case 'signup_pending':
      return isAdmin ? '/admin/users' : '$prefix/documents';
    default:
      return '$prefix/documents';
  }
}
