import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/admin/admin_shell.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';

// The phone Custody reports page is the same single page as the web: period, one summary card, and By office.

class _Api extends SmartflowApi {
  _Api() : super(ApiClient());
  bool unknownFigures = false;
  bool singleFolder = false;
  bool exportAllowed = true;
  int exceptionCalls = 0;

  @override
  Future<Map<String, dynamic>> reportsSummary(
    int officeId,
    String month,
  ) async => {
    'office_id': 4,
    'period': 'month',
    'month': month,
    'export_allowed': exportAllowed,
    'period_start': '2026-10-01 00:00:00',
    'generated_at': '2026-10-23 10:00:00',
    'as_of': '2026-10-23 10:00:00',
    'movement_watermark': 77,
    'correction_watermark': 3,
    'timezone': 'Asia/Manila',
    'scope': 'Municipal',
    'prepared_by': 'Accounting administrator',
    'totals': unknownFigures ? {} : {'documents_in_period': 4},
    'outstanding_transfers': singleFolder ? 2 : 1,
    'carried_forward_transfers': unknownFigures ? null : 1,
    'compliance': unknownFigures
        ? {
            'on_time': {'percent': null, 'count': null},
            'unforwarded': {'percent': null, 'count': null},
            'delayed': {'percent': null, 'count': null},
          }
        : {
            'on_time': {'percent': 50, 'count': 2},
            'unforwarded': {'percent': 25, 'count': 1},
            'delayed': {'percent': 25, 'count': 1},
          },
    if (!unknownFigures) ...{
      'completion': {
        'percent': singleFolder ? 0 : 75,
        'completed': singleFolder ? 0 : 3,
        'of': singleFolder ? 1 : 4,
        'basis':
            'Completion counts folders filed or routed to the end of their trail.',
      },
      'processing_time': {
        'average_hours': 60,
        'forwarded_stays': 5,
        'open_stays': 2,
        'basis': 'Time at an office runs from receipt to sending.',
      },
    },
    'office_totals': [
      {
        'office_id': 4,
        'office_code': 'ACC',
        'office_name': 'Accounting Office',
        'docs_processed': singleFolder ? 1 : 4,
        'forwarded_stays': 5,
        'avg_hours_at_office': 5,
      },
      {
        'office_id': 5,
        'office_code': 'TRE',
        'office_name': 'Treasury Office',
        'docs_processed': 3,
        'forwarded_stays': 0,
        'avg_hours_at_office': null,
      },
      {
        'office_id': 2,
        'office_code': 'HR',
        'office_name': 'Human Resources',
        'docs_processed': 0,
      },
    ],
  };

  @override
  Future<Map<String, dynamic>> auditExceptions({
    int hours = 24,
    Map<String, String> period = const {},
  }) async {
    exceptionCalls++;
    return {'exceptions': []};
  }
}

class _Auth extends AuthProvider {
  _Auth(this.fixture, this.officeCode);
  final _Api fixture;
  final String officeCode;
  @override
  SmartflowApi get api => fixture;
  @override
  AppUser get user => AppUser(
    id: 101,
    name: 'Report reviewer',
    username: 'report.reviewer',
    role: 'admin',
    officeId: 4,
    officeName: '$officeCode Office',
    officeCode: officeCode,
  );
}

Future<void> _mount(
  WidgetTester tester,
  _Api api, {
  String office = 'ACC',
  double width = 400,
  double scale = 1,
}) async {
  GoogleFonts.config.allowRuntimeFetching = false;
  tester.view.physicalSize = Size(width, 1400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final auth = _Auth(api, office);
  final router = GoRouter(
    initialLocation: '/admin/reports',
    routes: [
      GoRoute(
        path: '/admin/reports',
        builder: (_, _) => const Scaffold(body: AdminReportsScreen()),
      ),
    ],
  );
  addTearDown(router.dispose);
  addTearDown(auth.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: MaterialApp.router(
        routerConfig: router,
        theme: buildSmartflowTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _show(WidgetTester tester, Finder finder) async {
  await tester.scrollUntilVisible(
    finder,
    250,
    scrollable: find.byType(Scrollable).first,
    maxScrolls: 100,
  );
  await tester.ensureVisible(finder);
  await tester.pump();
}

void main() {
  testWidgets(
    'the page is one summary card and By office, with no parts to switch',
    (tester) async {
      final api = _Api();
      await _mount(tester, api);
      expect(find.text('Custody reports'), findsOneWidget);
      expect(find.text('Monthly'), findsOneWidget);
      expect(find.text('Quarterly'), findsOneWidget);
      expect(find.text('Annual'), findsOneWidget);
      expect(find.text('COA support summary'), findsOneWidget);
      expect(
        find.text('4 documents with activity · municipal system'),
        findsOneWidget,
      );
      expect(find.text('On time / in process'), findsOneWidget);
      expect(find.text('Awaiting receipt'), findsOneWidget);
      expect(find.text('Late receipt'), findsOneWidget);
      expect(find.text('folders · 50%'), findsOneWidget);
      expect(find.byType(ChoiceChip), findsNWidgets(3));
      expect(find.text('Overview'), findsNothing);
      expect(find.text('Compliance rates'), findsNothing);
      expect(api.exceptionCalls, 0);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'workflow monitoring and offices month by month are two closed rows that read nothing until opened',
    (tester) async {
      await _mount(tester, _Api());
      const first = 'How the work moves: refused scans, workload, waiting time';
      await _show(tester, find.text(first));
      expect(find.text(first), findsOneWidget);
      expect(find.text('Offices month by month'), findsOneWidget);
      expect(find.textContaining('Workflow monitoring'), findsNothing);
      expect(find.textContaining('Department performance'), findsNothing);
      await tester.tap(find.text(first));
      await tester.pumpAndSettle();
      expect(find.textContaining('Workflow monitoring'), findsWidgets);
      expect(find.textContaining('Department performance'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'one folder is written in the singular and more than one in the plural',
    (tester) async {
      await _mount(tester, _Api()..singleFolder = true);
      await _show(tester, find.text('By office'));
      expect(find.text('1 folder'), findsOneWidget);
      expect(find.text('5 h before sending'), findsOneWidget);
      expect(find.text('3 folders'), findsOneWidget);
      expect(find.text('None sent'), findsOneWidget);
      expect(find.textContaining('1 folders'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('figures the report did not provide are dashes, never zero', (
    tester,
  ) async {
    await _mount(tester, _Api()..unknownFigures = true);
    expect(find.text('Activity count not verified'), findsOneWidget);
    expect(find.text('—'), findsWidgets);
    expect(find.text('0'), findsNothing);
    expect(find.textContaining('0 documents with activity'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'an office with no folders is folded into one closed row, not dropped',
    (tester) async {
      await _mount(tester, _Api());
      await _show(tester, find.text('By office'));
      expect(find.text('Accounting Office'), findsOneWidget);
      expect(find.text('Treasury Office'), findsOneWidget);
      expect(find.text('1 office with no folders'), findsOneWidget);
      await tester.tap(find.text('1 office with no folders'));
      await tester.pumpAndSettle();
      expect(find.text('Human Resources'), findsOneWidget);
      expect(
        find.text(
          'A folder can appear under several offices. These counts do not mean completed work.',
        ),
        findsOneWidget,
      );
    },
  );

  testWidgets('only an Accounting administrator is offered the downloads', (
    tester,
  ) async {
    await _mount(tester, _Api());
    expect(find.text('Download CSV'), findsOneWidget);
    expect(find.text('Print / Save PDF'), findsOneWidget);
    await _mount(tester, _Api()..exportAllowed = false, office: 'BUD');
    expect(find.text('Download CSV'), findsNothing);
    expect(
      find.text(
        'Only Accounting administrators can export municipal COA summaries.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('the page fits 320px with doubled text', (tester) async {
    await _mount(tester, _Api(), width: 320, scale: 2);
    await _show(tester, find.text('Treasury Office'));
    expect(tester.takeException(), isNull);
  });
}
