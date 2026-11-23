import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/data/help_guides.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/admin/admin_shell.dart';
import 'package:smartflow/screens/head/head_shell.dart';
import 'package:smartflow/screens/staff/staff_shell.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/utils/help_tips_store.dart';
import 'package:smartflow/widgets/sf_help.dart';
import 'package:smartflow/widgets/sf_page.dart';

// Revision 2.0, step S8 (REVISION-TODO A8). The first-open tip stays: it opens once for an account, one button closes it,
// "Show getting-started tips" brings it back, and every word in it is true of the screens as they are now. Since the
// 17 October Profile/Menu swap, Profile is at the top right and Menu is the last button at the bottom.

class _Api extends SmartflowApi {
  _Api(super.client);

  @override
  Future<Map<String, dynamic>> alerts(int officeId) async => {'alerts': []};

  @override
  Future<Map<String, dynamic>> accountantDashboard() async => {
    'stats': {'pending_signups': 0},
  };

  @override
  Future<Map<String, dynamic>> documentRequestsSummary() async => {
    'pending_inbox_count': 0,
  };

  @override
  Future<Map<String, dynamic>?> pendingMovement() async => null;
}

class _Auth extends AuthProvider {
  _Auth(this.api, this.role, this.username);

  @override
  final SmartflowApi api;
  final String role;
  final String username;

  @override
  bool get isAuthenticated => true;

  @override
  bool get loading => false;

  @override
  String get token => 'synthetic-role-tip-session';

  @override
  AppUser get user => AppUser(
    id: 903,
    name: 'Sample tip reviewer',
    username: username,
    role: role,
    officeId: 1,
    officeName: 'Engineering Office',
    officeCode: 'ENG',
  );
}

_Auth _auth(String role, {String username = 'sample.tip'}) {
  final client = MockClient((request) async {
    throw StateError('Tip tests must never use live HTTP.');
  });
  final auth = _Auth(_Api(ApiClient(client: client)), role, username);
  addTearDown(() {
    auth.dispose();
    client.close();
  });
  return auth;
}

// A plain page with the three entry points the app uses, so the tip can be opened without the real home screens.
Widget _host(AuthProvider auth, {double textScale = 1}) =>
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: MaterialApp(
        theme: ThemeData(useMaterial3: true),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: Builder(
          builder: (context) => Scaffold(
            body: Column(
              children: [
                TextButton(
                  onPressed: () => maybeShowSfRoleTip(context),
                  child: const Text('First open'),
                ),
                TextButton(
                  onPressed: () => showSfRoleTipAgain(context),
                  child: const Text('Show again'),
                ),
                TextButton(
                  onPressed: () => showSfHelpSheet(context, SfHelpPage.home),
                  child: const Text('Page help'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

const _footer =
    'Page help: tap Menu, the last button at the bottom of the screen, and then Help.';

Widget _roleShell(String role, Widget child) => switch (role) {
  'staff' => StaffShell(child: child),
  'head' => HeadShell(child: child),
  _ => AdminShell(child: child),
};

// The real role shell around a placeholder page, so the Menu sheet is the one the app builds.
Future<void> _pumpShell(WidgetTester tester, String role) async {
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = const Size(390, 740);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final auth = _auth(role);
  final router = GoRouter(
    initialLocation: '/$role',
    routes: [
      ShellRoute(
        builder: (_, _, child) => _roleShell(role, child),
        routes: [
          GoRoute(
            path: '/$role',
            builder: (_, _) => Center(child: Text('Opened /$role')),
          ),
        ],
      ),
    ],
  );
  addTearDown(() async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    router.dispose();
  });
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: MaterialApp.router(
        theme: ThemeData(useMaterial3: true),
        routerConfig: router,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _openMenu(WidgetTester tester) async {
  await tester.tap(
    find.descendant(of: find.byType(SfBottomNav), matching: find.text('Menu')),
  );
  await tester.pumpAndSettle();
}

Finder _inSheet(String label) =>
    find.descendant(of: find.byType(BottomSheet), matching: find.text(label));

Iterable<double> _sizes(WidgetTester tester, Finder within) => tester
    .widgetList<Text>(find.descendant(of: within, matching: find.byType(Text)))
    .map((text) => text.style?.fontSize)
    .whereType<double>();

void main() {
  const roles = ['staff', 'head', 'admin'];

  group('wording', () {
    test('no tip or page help sends the reader to a Menu at the top right', () {
      final stale = RegExp(
        r'top[- ]right|grid at the top',
        caseSensitive: false,
      );
      for (final role in roles) {
        final tip = sfRoleTip(
          role: role,
          officeCode: 'ENG',
          officeName: 'Engineering Office',
        );
        expect(
          stale.hasMatch([tip.title, tip.purpose, ...tip.bullets].join(' ')),
          isFalse,
          reason: 'role tip for $role',
        );
        for (final page in SfHelpPage.values) {
          final guide = sfHelpGuide(page, role: role);
          expect(
            stale.hasMatch(
              [guide.title, guide.purpose, ...guide.steps].join(' '),
            ),
            isFalse,
            reason: '$page for $role',
          );
        }
      }
    });

    test('no screen text anywhere still says the Menu is at the top right', () {
      final stale = RegExp(
        r'''Menu[^'"\n]*top[- ]right|top[- ]right[^'"\n]*Menu|grid at the top''',
        caseSensitive: false,
      );
      final files = Directory('lib')
          .listSync(recursive: true)
          .whereType<File>()
          .where((file) => file.path.endsWith('.dart'));
      expect(files, isNotEmpty);
      for (final file in files) {
        // Code comments may talk about the account badge at the top right; only text a person can read counts.
        final text = file
            .readAsLinesSync()
            .where((line) => !line.trimLeft().startsWith('//'))
            .join('\n');
        expect(stale.hasMatch(text), isFalse, reason: file.path);
      }
    });

    test(
      'the Register help names the screen Register folder, and no help names a New button',
      () {
        final register = sfHelpGuide(SfHelpPage.register);
        expect(register.title, 'How to use Register folder');
        expect(register.steps.first, startsWith('Use Register folder only if'));
        final stale = RegExp(r'\bNew\b');
        for (final role in roles) {
          for (final page in SfHelpPage.values) {
            final guide = sfHelpGuide(page, role: role);
            expect(
              stale.hasMatch(
                [guide.title, guide.purpose, ...guide.steps].join(' '),
              ),
              isFalse,
              reason: '$page for $role',
            );
          }
        }
      },
    );

    test(
      'the Profile guide and the tip say where page help is, and say it the same way',
      () {
        expect(
          sfHelpGuide(SfHelpPage.profile).steps.join(' '),
          contains(
            'Tap Menu, the last button at the bottom of the screen, and then Help',
          ),
        );
        final source = File(
          'lib/screens/staff/clerk_widgets.dart',
        ).readAsStringSync();
        expect(
          source,
          contains('Page help is under Menu, the last button at the bottom.'),
        );
      },
    );
  });

  group('the admin tip matches the real Menu', () {
    testWidgets('each page is named under the Menu group where it really is', (
      tester,
    ) async {
      final text = sfRoleTip(
        role: 'admin',
        officeCode: 'ENG',
        officeName: 'Engineering Office',
      ).bullets.join(' ');
      expect(
        text,
        contains('QR monitor is in Menu, under Municipal monitoring'),
      );
      expect(
        text,
        contains(
          'Users, Offices and System are in Menu, under Administration. The Alert time limits are inside Offices',
        ),
      );

      await _pumpShell(tester, 'admin');
      await _openMenu(tester);
      expect(_inSheet('Municipal monitoring'), findsOneWidget);
      expect(_inSheet('Administration'), findsOneWidget);

      await tester.tap(_inSheet('Municipal monitoring'));
      await tester.pumpAndSettle();
      expect(_inSheet('QR monitor'), findsOneWidget);
      for (final name in ['Users', 'Offices', 'Alert time limits', 'System']) {
        expect(_inSheet(name), findsNothing, reason: '$name is not monitoring');
      }

      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      await _openMenu(tester);
      await tester.tap(_inSheet('Administration'));
      await tester.pumpAndSettle();
      for (final name in ['Users', 'Offices', 'System']) {
        expect(
          _inSheet(name),
          findsOneWidget,
          reason: '$name is administration',
        );
      }
      expect(
        _inSheet('Alert time limits'),
        findsNothing,
        reason: 'Alert time limits are opened from Offices, as on the web',
      );
      expect(_inSheet('QR monitor'), findsNothing);
    });

    for (final role in roles) {
      testWidgets('$role: the Menu has the Help row the tip points to', (
        tester,
      ) async {
        await _pumpShell(tester, role);
        await _openMenu(tester);
        expect(_inSheet('Help'), findsOneWidget);
      });
    }
  });

  group('the first-open tip', () {
    testWidgets('opens once for an account and Got it closes it for good', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(_host(_auth('staff')));

      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(
        find.text('Your account: Clerk · Engineering Office'),
        findsOneWidget,
      );
      expect(find.text('Got it'), findsOneWidget);
      await tester.tap(find.text('Got it'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);

      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing, reason: 'already seen');
      final seen = await tester.runAsync(
        () => HelpTipsStore.hasSeenRoleTip('sample.tip'),
      );
      expect(seen, isTrue);
    });

    testWidgets('a different account still sees it once', (tester) async {
      SharedPreferences.setMockInitialValues({
        'sf_role_tip_seen_v2_sample.tip': true,
      });
      await tester.pumpWidget(_host(_auth('staff', username: 'sample.tip')));
      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);

      await tester.pumpWidget(_host(_auth('staff', username: 'sample.other')));
      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
    });

    testWidgets('tapping outside the tip counts as seen, so it never nags', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(_host(_auth('head')));
      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);

      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      await tester.tap(find.text('First open'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
    });

    testWidgets('Show getting-started tips brings it back after it was seen', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({
        'sf_role_tip_seen_v2_sample.tip': true,
      });
      await tester.pumpWidget(_host(_auth('head')));

      await tester.tap(find.text('Show again'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(
        find.text('Your account: Department Head · Engineering Office'),
        findsOneWidget,
      );
      await tester.tap(find.text('Got it'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
    });

    for (final role in roles) {
      testWidgets(
        '$role: every line is 16 or larger and says once where page help is',
        (tester) async {
          SharedPreferences.setMockInitialValues({});
          await tester.pumpWidget(_host(_auth(role)));
          await tester.tap(find.text('First open'));
          await tester.pumpAndSettle();

          final sizes = _sizes(tester, find.byType(AlertDialog)).toList();
          expect(
            sizes.length,
            greaterThanOrEqualTo(4),
            reason: 'title, purpose, bullets, footer',
          );
          expect(sizes.every((size) => size >= 16), isTrue, reason: '$sizes');
          expect(find.text(_footer), findsOneWidget);
          expect(find.textContaining('top right'), findsNothing);
        },
      );
    }

    testWidgets(
      'at twice the text size the tip scrolls and Got it stays on screen',
      (tester) async {
        SharedPreferences.setMockInitialValues({});
        tester.view.physicalSize = const Size(320, 568);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        await tester.pumpWidget(_host(_auth('admin'), textScale: 2));
        await tester.tap(find.text('First open'));
        await tester.pumpAndSettle();

        expect(tester.takeException(), isNull);
        final button = tester.getRect(find.text('Got it'));
        expect(button.top, greaterThanOrEqualTo(0));
        expect(button.bottom, lessThanOrEqualTo(568));
        await tester.tap(find.text('Got it'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsNothing);
      },
    );
  });

  testWidgets('the page help steps are 16 or larger', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(_host(_auth('staff')));
    await tester.tap(find.text('Page help'));
    await tester.pumpAndSettle();

    final guide = sfHelpGuide(SfHelpPage.home);
    expect(guide.steps, isNotEmpty);
    for (final step in guide.steps) {
      expect(
        tester.widget<Text>(find.text(step)).style?.fontSize,
        greaterThanOrEqualTo(16),
        reason: step,
      );
    }
  });
}
