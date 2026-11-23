import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/providers/auth_provider.dart';

http.Response json(Map<String, dynamic> data, [int status = 200]) =>
    http.Response(jsonEncode(data), status);

const admin = {
  'id': 7,
  'username': 'synthetic-admin',
  'name': 'Synthetic Admin',
  'role': 'admin',
  'office_id': 1,
  'office_code': 'ENG',
  'office_name': 'Engineering Office',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'a correct password for a code-required account installs no session',
    () async {
      final paths = <String>[];
      final auth = AuthProvider(
        httpClient: MockClient((req) async {
          paths.add(req.url.path.split('/').last);
          return json({
            'success': true,
            'mfa_required': true,
            'challenge_id': 'a' * 32,
            'expires_in': 600,
            'email_hint': 'a***@example.test',
          });
        }),
      );
      addTearDown(auth.dispose);
      final installed = await auth.login(
        'synthetic-admin',
        'synthetic-password',
      );
      expect(installed, isFalse);
      expect(auth.isAuthenticated, isFalse);
      expect(auth.pendingChallenge?.challengeId, 'a' * 32);
      expect(auth.pendingChallenge?.emailHint, 'a***@example.test');
      expect(paths, ['auth-login.php']);
    },
  );

  test(
    'the emailed code completes the sign-in and clears the challenge',
    () async {
      Map<String, dynamic>? verifyBody;
      final auth = AuthProvider(
        httpClient: MockClient((req) async {
          if (req.url.path.endsWith('auth-login.php')) {
            return json({
              'success': true,
              'mfa_required': true,
              'challenge_id': 'b' * 32,
              'expires_in': 600,
              'email_hint': 'a***@example.test',
            });
          }
          verifyBody = jsonDecode(req.body) as Map<String, dynamic>;
          return json({
            'success': true,
            'token': 'synthetic-token',
            'user': admin,
          });
        }),
      );
      addTearDown(auth.dispose);
      await auth.login('synthetic-admin', 'synthetic-password');
      expect(await auth.verifyLoginCode('123456'), isTrue);
      expect(verifyBody, {'challenge_id': 'b' * 32, 'code': '123456'});
      expect(auth.isAuthenticated, isTrue);
      expect(auth.pendingChallenge, isNull);
    },
  );

  test('a refused code keeps the challenge so it can be retried', () async {
    final auth = AuthProvider(
      httpClient: MockClient((req) async {
        if (req.url.path.endsWith('auth-login.php')) {
          return json({
            'success': true,
            'mfa_required': true,
            'challenge_id': 'c' * 32,
            'expires_in': 600,
            'email_hint': 'a***@example.test',
          });
        }
        return json({
          'success': false,
          'message': 'That code is not valid or has expired.',
        }, 401);
      }),
    );
    addTearDown(auth.dispose);
    await auth.login('synthetic-admin', 'synthetic-password');
    await expectLater(auth.verifyLoginCode('000000'), throwsA(anything));
    expect(auth.isAuthenticated, isFalse);
    expect(auth.pendingChallenge, isNotNull);
  });

  test('a password-only account signs in as before', () async {
    final auth = AuthProvider(
      httpClient: MockClient(
        (_) async =>
            json({'success': true, 'token': 'synthetic-token', 'user': admin}),
      ),
    );
    addTearDown(auth.dispose);
    expect(await auth.login('synthetic-admin', 'synthetic-password'), isTrue);
    expect(auth.pendingChallenge, isNull);
  });
}
