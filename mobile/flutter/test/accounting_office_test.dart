import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/router.dart';
import 'package:smartflow/screens/head/head_shell.dart';
import 'package:smartflow/screens/shared/documents_screen.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';

const _docId = 'DOC-2026-000041';
const _officeRoutes = [
  '/admin/accounting',
  '/admin/accounting/queue',
  '/admin/accounting/analytics',
  '/admin/accounting/documents',
  '/admin/accounting/scan',
  '/admin/accounting/requests',
  '/admin/accounting/checklists',
  '/admin/accounting/history',
];

AppUser _testUser(String role, String code, {int id = 41}) => AppUser(
  id: id,
  name: 'Accounting reviewer',
  username: 'accounting.reviewer',
  role: role,
  officeId: code == 'ACC' ? 4 : 1,
  officeName: code == 'ACC' ? 'Accounting Office' : 'Engineering Office',
  officeCode: code,
);

class _Auth extends AuthProvider {
  _Auth({String role = 'admin', String code = 'ACC'})
    : _user = _testUser(role, code);

  AppUser _user;
  final requests = <http.Request>[];
  Completer<void>? dashboardWait;
  bool dashboardFailure = false;

  @override
  bool get loading => false;
  @override
  bool get isAuthenticated => true;
  @override
  AppUser get user => _user;
  @override
  String get token => 'fixture-${_user.id}';
  @override
  SmartflowApi get api => _api;

  void replaceLogin() {
    _user = _user.copyWith(name: 'Replacement reviewer');
    _user = AppUser(
      id: 42,
      name: _user.name,
      username: 'replacement.reviewer',
      role: _user.role,
      officeId: _user.officeId,
      officeName: _user.officeName,
      officeCode: _user.officeCode,
    );
    notifyListeners();
  }

  Map<String, dynamic> get document => {
    'id': _docId,
    'title': 'Accounting incoming sample',
    'type': 'Others: Review folder',
    'current_status': 'OUT',
    'current_office_id': 1,
    'current_office_name': 'Engineering Office',
    'destination_office_id': 4,
    'destination_office_name': 'Accounting Office',
    'origin_office_name': 'Engineering Office',
    'tray': 'incoming',
    'hours_waiting': 12,
    'last_movement_id': 41,
    // The client must keep admin read-only even if a response offers staff flags.
    'can_file': true,
    'can_correct_destination': true,
    'qr_payload': _docId,
    'journey': [],
  };

  late final _api = SmartflowApi(
    ApiClient(
      token: 'fixture',
      client: MockClient((request) async {
        requests.add(request);
        final endpoint = request.url.pathSegments.last;
        Map<String, dynamic> data;
        switch (endpoint) {
          case 'head-dashboard.php':
            if (dashboardWait != null) await dashboardWait!.future;
            if (dashboardFailure) {
              return http.Response(
                '{"success":false,"message":"Test read failed"}',
                503,
              );
            }
            data = {
              'stats': {'in_office': 3, 'overdue': 1, 'avg_hours': 4},
              'queue': [
                {
                  'document_id': _docId,
                  'title': 'Accounting incoming sample',
                  'status_label': 'overdue',
                  'status_pill': 'Overdue',
                  'hours_pending': 12,
                  'current_status': 'OUT',
                  'current_office_id': 1,
                  'destination_office_id': 4,
                },
              ],
              'recent_movements': [
                {
                  'document_id': _docId,
                  'status': 'IN',
                  'full_name': 'Accounting staff sample',
                  'scanned_at': '2026-10-27 09:00:00',
                },
              ],
            };
          case 'head-analytics.php':
            data = {
              'month': 'October 2026',
              'stats': {'processed': 3, 'late_count': 1, 'on_time_percent': 67},
              'slow_documents': [
                {'document_id': _docId, 'hours': 12},
              ],
            };
          case 'accountant-dashboard.php':
            data = {
              'stats': {'pending_signups': 0},
              'office_totals': [],
            };
          case 'document-requests-summary.php':
            data = {'pending_inbox_count': 0};
          case 'alerts-list.php':
            data = {'alerts': []};
          case 'office-documents.php':
            data = request.url.queryParameters.containsKey('id')
                ? {'document': document}
                : {
                    'documents': [document],
                    'total': 1,
                    'has_more': false,
                    'tray_counts': {
                      'incoming': 1,
                      'in_office': 0,
                      'forwarded': 0,
                      'completed': 0,
                    },
                    'overdue_count': 0,
                  };
          default:
            return http.Response(
              '{"success":false,"message":"Unexpected test endpoint"}',
              500,
            );
        }
        return http.Response(jsonEncode({'success': true, ...data}), 200);
      }),
    ),
  );
}

Future<GoRouter> _mount(
  WidgetTester tester,
  _Auth auth, {
  double scale = 1,
  GlobalKey? boundaryKey,
}) async {
  if (boundaryKey == null) {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }
  final router = createRouter(auth);
  addTearDown(router.dispose);
  var theme = buildSmartflowTheme().copyWith(platform: TargetPlatform.windows);
  final reviewFont = Platform.environment['ACCOUNTING_REVIEW_FONT'];
  if (Platform.environment['ACCOUNTING_REVIEW_OUTPUT'] != null &&
      reviewFont != null) {
    // Optional local screenshots use a readable review font; normal tests keep their test font.
    final data = ByteData.sublistView(File(reviewFont).readAsBytesSync());
    for (final family in [
      'ReviewSans',
      'Roboto',
      'Ahem',
      'SourceSans3',
      'SourceSans3_regular',
      'SourceSans3_500',
      'SourceSans3_600',
      'SourceSans3_700',
    ]) {
      await (FontLoader(family)..addFont(Future.value(data))).load();
    }
    theme = theme.copyWith(
      textTheme: theme.textTheme.apply(fontFamily: 'ReviewSans'),
      primaryTextTheme: theme.primaryTextTheme.apply(fontFamily: 'ReviewSans'),
    );
    final reviewIcons = Platform.environment['ACCOUNTING_REVIEW_ICONS'];
    if (reviewIcons != null) {
      final iconData = ByteData.sublistView(
        File(reviewIcons).readAsBytesSync(),
      );
      await (FontLoader(
        'MaterialIcons',
      )..addFont(Future.value(iconData))).load();
    }
  }
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: MaterialApp.router(
        theme: theme,
        routerConfig: router,
        builder: (context, child) => RepaintBoundary(
          key: boundaryKey,
          child: MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return router;
}

Future<void> _capture(
  WidgetTester tester,
  GlobalKey boundaryKey,
  String name,
) async {
  final output = Platform.environment['ACCOUNTING_REVIEW_OUTPUT'];
  if (output == null) return;
  await tester.runAsync(() async {
    final boundary =
        boundaryKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 1);
    final bytes = (await image.toByteData(format: ui.ImageByteFormat.png))!;
    await Directory(output).create(recursive: true);
    await File('$output/$name.png').writeAsBytes(bytes.buffer.asUint8List());
    image.dispose();
  });
}

void main() {
  setUp(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    SharedPreferences.setMockInitialValues({
      'sf_role_tip_seen_v2_accounting.reviewer': true,
      'sf_role_tip_seen_v2_replacement.reviewer': true,
    });
  });

  test('Accounting-office capability needs both admin role and ACC office', () {
    expect(_testUser('admin', 'ACC').canManageAccountingOffice, isTrue);
    for (final role in ['staff', 'head', 'admin']) {
      for (final office in ['ENG', 'ACC', 'acc']) {
        if (role == 'admin' && office == 'ACC') continue;
        expect(_testUser(role, office).canManageAccountingOffice, isFalse);
      }
    }
  });

  for (final identity in [
    ('admin', 'ENG'),
    ('head', 'ACC'),
    ('staff', 'ACC'),
  ]) {
    testWidgets(
      '${identity.$1}/${identity.$2} cannot open the Accounting-admin pages',
      (tester) async {
        final auth = _Auth(role: identity.$1, code: identity.$2);
        final router = await _mount(tester, auth);
        for (final path in _officeRoutes) {
          router.go(path);
          await tester.pumpAndSettle();
          expect(
            router.routerDelegate.currentConfiguration.uri.path,
            '/${identity.$1}',
          );
        }
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets(
    'Accounting dashboard keeps admin identity, own-office reads and queue links',
    (tester) async {
      final auth = _Auth();
      final router = await _mount(tester, auth);
      router.go('/admin/accounting');
      await tester.pumpAndSettle();
      expect(find.byType(HeadDashboardScreen), findsOneWidget);
      expect(find.text('Staff activity today'), findsOneWidget);
      expect(auth.user.role, 'admin');
      final reads = auth.requests.where(
        (request) => request.url.path.endsWith('head-dashboard.php'),
      );
      expect(reads.single.url.queryParameters, {'office_id': '4'});
      await tester.ensureVisible(find.text('Open office queue'));
      await tester.tap(find.text('Open office queue'));
      await tester.pumpAndSettle();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/admin/accounting/queue',
      );
      expect(find.byType(HeadQueueScreen), findsOneWidget);
      expect(auth.requests.where((r) => r.method != 'GET'), isEmpty);
    },
  );

  testWidgets(
    'Accounting queue opens incoming details using office scope and stays read-only',
    (tester) async {
      final auth = _Auth();
      final router = await _mount(tester, auth);
      router.go('/admin/accounting/queue', extra: {'filter': 'all'});
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text(_docId).first);
      await tester.tap(find.text(_docId).first);
      await tester.pumpAndSettle();
      expect(find.byType(DocumentsScreen), findsOneWidget);
      expect(
        tester.widget<DocumentsScreen>(find.byType(DocumentsScreen)).municipal,
        isFalse,
      );
      expect(find.text('Accounting incoming sample'), findsOneWidget);
      final detail = auth.requests.lastWhere(
        (r) => r.url.path.endsWith('office-documents.php'),
      );
      expect(detail.url.queryParameters, {'id': _docId});
      expect(find.text('Send this folder'), findsNothing);
      expect(find.text('Receive this folder'), findsNothing);
      expect(find.text('File this folder'), findsNothing);
      expect(find.text('Correct recorded destination'), findsNothing);
      expect(auth.requests.where((r) => r.method != 'GET'), isEmpty);
    },
  );

  testWidgets(
    'Accounting analytics uses its office and slow folders retain office detail context',
    (tester) async {
      final auth = _Auth();
      final router = await _mount(tester, auth);
      router.go('/admin/accounting/analytics');
      await tester.pumpAndSettle();
      final read = auth.requests.singleWhere(
        (r) => r.url.path.endsWith('head-analytics.php'),
      );
      expect(read.url.queryParameters['office_id'], '4');
      await tester.ensureVisible(find.text(_docId));
      await tester.tap(find.text(_docId));
      await tester.pumpAndSettle();
      final pageContext = tester.element(find.byType(DocumentsScreen));
      expect(
        GoRouterState.of(pageContext).uri.path,
        '/admin/accounting/documents',
      );
      expect(
        GoRouterState.of(pageContext).uri.queryParameters['scope'],
        isNull,
      );
      expect(auth.user.role, 'admin');
      expect(auth.requests.where((r) => r.method != 'GET'), isEmpty);
    },
  );

  testWidgets(
    'own-office Documents keeps incoming transfers instead of filtering by current holder',
    (tester) async {
      final auth = _Auth();
      final router = await _mount(tester, auth);
      router.go('/admin/accounting/documents?scope=municipal&office_id=1');
      await tester.pumpAndSettle();
      final read = auth.requests.lastWhere(
        (r) => r.url.path.endsWith('office-documents.php'),
      );
      expect(read.url.queryParameters['scope'], isNull);
      expect(read.url.queryParameters['current_office_id'], isNull);
      expect(read.url.queryParameters['tray'], 'incoming');
      expect(find.text('Accounting incoming sample'), findsOneWidget);
      expect(find.text('From Engineering Office'), findsOneWidget);
    },
  );

  testWidgets(
    'Accounting dashboard retains honest unavailable and stale feedback',
    (tester) async {
      final auth = _Auth()..dashboardFailure = true;
      final router = await _mount(tester, auth);
      router.go('/admin/accounting');
      await tester.pumpAndSettle();
      expect(find.textContaining('Dashboard unavailable.'), findsOneWidget);
      expect(find.text('Staff activity today'), findsNothing);
      auth.dashboardFailure = false;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(find.text('3 in office · Average 4 hours'), findsOneWidget);
      auth.dashboardFailure = true;
      await tester
          .widget<RefreshIndicator>(find.byType(RefreshIndicator).first)
          .onRefresh();
      await tester.pumpAndSettle();
      expect(find.textContaining('counts may be out of date.'), findsOneWidget);
      expect(find.text('3 in office · Average 4 hours'), findsOneWidget);
    },
  );

  testWidgets('old dashboard result cannot publish after the login changes', (
    tester,
  ) async {
    final auth = _Auth();
    final router = await _mount(tester, auth);
    auth.dashboardWait = Completer<void>();
    router.go('/admin/accounting');
    await tester.pump();
    auth.replaceLogin();
    await tester.pump();
    auth.dashboardWait!.complete();
    await tester.pumpAndSettle();
    expect(auth.user.id, 42);
    expect(tester.takeException(), isNull);
  });

  for (final scale in [1.0, 2.0]) {
    testWidgets(
      'Accounting office Menu and views fit 320px at ${scale}x text',
      (tester) async {
        tester.view.physicalSize = const Size(320, 740);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final auth = _Auth();
        final boundary = GlobalKey();
        final router = await _mount(
          tester,
          auth,
          scale: scale,
          boundaryKey: boundary,
        );
        await tester.tap(find.text('Menu'));
        await tester.pumpAndSettle();
        expect(find.text('Accounting office'), findsOneWidget);
        expect(find.text('Municipal monitoring'), findsOneWidget);
        await _capture(tester, boundary, 'menu-${scale}x');
        await tester.tap(find.text('Accounting office'));
        await tester.pumpAndSettle();
        expect(find.text('Dashboard'), findsWidgets);
        expect(find.text('Office documents'), findsOneWidget);
        await tester.ensureVisible(find.text('Office checklists'));
        await tester.pumpAndSettle();
        expect(find.text('Office checklists').hitTestable(), findsOneWidget);
        await _capture(tester, boundary, 'accounting-tools-${scale}x');
        expect(tester.takeException(), isNull);
        await tester.ensureVisible(find.text('Dashboard').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text('Dashboard').last);
        await tester.pumpAndSettle();
        await _capture(tester, boundary, 'accounting-dashboard-${scale}x');
        await tester.drag(find.byType(ListView).first, const Offset(0, -320));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        router.go('/admin/accounting/queue');
        await tester.pumpAndSettle();
        await _capture(tester, boundary, 'accounting-queue-${scale}x');
        expect(tester.takeException(), isNull);
        router.go('/admin/accounting/analytics');
        await tester.pumpAndSettle();
        await _capture(tester, boundary, 'accounting-analytics-${scale}x');
        await tester.drag(find.byType(ListView).first, const Offset(0, -500));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(auth.user.role, 'admin');
      },
    );
  }
}
