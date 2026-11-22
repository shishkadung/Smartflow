import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:go_router/go_router.dart';
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/staff/clerk_widgets.dart';
import 'package:smartflow/screens/staff/staff_shell.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';
import 'package:smartflow/widgets/folder_contents.dart';

const _receipt = {
  'status': 'incomplete',
  'registered_total_pages': 8,
  'total_pages': 7,
  'reason': 'The signed appendix was missing at this receipt.',
};

const _movements = [
  {
    'id': 92,
    'status': 'IN',
    'office_name': 'Records Office',
    'user_name': 'Synthetic receiver',
    'scanned_at': '2026-10-18 11:00:00',
    'contents_receipt': _receipt,
  },
  {
    'id': 91,
    'status': 'OUT',
    'office_name': 'Engineering Office',
    'destination_office_name': 'Records Office',
    'user_name': 'Synthetic sender',
    'scanned_at': '2026-10-18 10:00:00',
    'destination_corrections': [
      {
        'id': 6,
        'corrected_at': '2026-10-18 10:05:00',
        'previous_destination_office_name': 'Budget Office',
        'destination_office_name': 'Records Office',
        'corrected_by_name': 'Synthetic sender',
        'corrected_by_office_name': 'Engineering Office',
        'reason': 'Corrected the receiving office recording.',
      },
    ],
  },
];

Map<String, dynamic> _document({Object? filed}) => {
  'id': 'DOC-2026-000999',
  'title': 'Synthetic filing history folder',
  'type': 'Others: Records',
  'current_status': 'IN',
  'current_office_name': 'Records Office',
  'trail_complete': filed != null,
  'filed_by': filed,
  'registered_by': {
    'registered_at': '2026-10-18 08:00:00',
    'name': 'Synthetic registrar',
    'office_name': 'Engineering Office',
  },
  'linked_requests': [
    {
      'id': 17,
      'created_at': '2026-10-18 07:00:00',
      'user_name': 'Synthetic requester',
      'office_name': 'Records Office',
      'purpose':
          'Retain the full request purpose in the chronological history.',
    },
  ],
};

class _HistoryApi extends SmartflowApi {
  _HistoryApi(this.document, {this.movements = _movements})
    : super(
        ApiClient(
          client: MockClient((_) async {
            throw StateError('Unexpected HTTP in isolated History fixture');
          }),
        ),
      );

  final Map<String, dynamic> document;
  final List<Map<String, dynamic>> movements;

  @override
  Future<Map<String, dynamic>> documentShow(String id) async => {
    'document': document,
  };

  @override
  Future<Map<String, dynamic>> documentMovements(String id) async => {
    'movements': movements,
  };

  @override
  Future<Map<String, dynamic>> officeMovements(
    int officeId, {
    String? date,
    String? status,
    int page = 1,
    int pageSize = 25,
  }) async => {
    'movements': [],
    'stats': {'total': 0, 'in_flow': 0, 'out_flow': 0},
    'total': 0,
    'page': 1,
    'page_size': 25,
    'has_more': false,
  };
}

class _Auth extends AuthProvider {
  _Auth(this.fixture);
  final _HistoryApi fixture;

  @override
  SmartflowApi get api => fixture;

  @override
  bool get isAuthenticated => true;

  @override
  AppUser get user => AppUser(
    id: 25,
    username: 'synthetic-history-reviewer',
    name: 'Synthetic filing staff',
    role: 'staff',
    officeId: 7,
    officeCode: 'REC',
    officeName: 'Records Office',
  );
}

Future<void> _mount(
  WidgetTester tester,
  _HistoryApi api, {
  Widget? screen,
}) async {
  tester.view.physicalSize = const Size(390, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final router = GoRouter(
    routes: [
      GoRoute(
        path: '/',
        builder: (_, _) => Scaffold(
          body:
              screen ??
              const StaffHistoryScreen(
                initialDocumentId: 'DOC-2026-000999',
                monitorOnly: true,
              ),
        ),
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>(
      create: (_) => _Auth(api),
      child: MaterialApp.router(
        routerConfig: router,
        theme: buildSmartflowTheme(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

const _cleanReceipt = {
  'status': 'complete',
  'registered_total_pages': 6,
  'total_pages': 6,
};

void main() {
  setUp(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    SharedPreferences.setMockInitialValues({});
  });

  test('a receipt is plain only when it checked out clean', () {
    expect(receiptIsPlain(_cleanReceipt), isTrue);
    expect(receiptIsPlain(null), isFalse);
    expect(receiptIsPlain({..._cleanReceipt, 'status': 'incomplete'}), isFalse);
    expect(receiptIsPlain({..._cleanReceipt, 'reason': 'Page torn'}), isFalse);
    expect(receiptIsPlain({..._cleanReceipt, 'total_pages': 5}), isFalse);
    expect(
      receiptIsPlain({
        ..._cleanReceipt,
        'items': [
          {'name': 'Voucher', 'pages': 1, 'registered_pages': 2},
        ],
      }),
      isFalse,
    );
    expect(
      receiptIsPlain({
        ..._cleanReceipt,
        'items': [
          {'name': 'Voucher', 'pages': 0, 'required': true},
        ],
      }),
      isFalse,
    );
    expect(
      receiptIsPlain({
        ..._cleanReceipt,
        'items': [
          {'name': 'Voucher', 'pages': 2, 'registered_pages': 2},
        ],
      }),
      isTrue,
    );
  });

  testWidgets(
    'registering and receiving by one person in one minute is one step',
    (tester) async {
      final doc = _document();
      doc['linked_requests'] = [];
      doc['registered_by'] = {
        'registered_at': '2026-10-18 08:00:00',
        'name': 'Synthetic registrar',
        'office_name': 'Engineering Office',
      };
      await _mount(
        tester,
        _HistoryApi(
          doc,
          movements: [
            {
              'id': 5,
              'status': 'IN',
              'office_name': 'Engineering Office',
              'user_name': 'Synthetic registrar',
              'scanned_at': '2026-10-18 08:00:20',
              'contents_receipt': _cleanReceipt,
            },
          ],
        ),
      );
      final titles = tester
          .widgetList<SfTrailStop>(find.byType(SfTrailStop))
          .map((s) => s.title)
          .toList();
      expect(titles, ['Registered and received at Engineering Office']);
      // A clean receipt is one line, opened by pressing it.
      expect(
        find.text('Receipt contents checked complete · 6 pages'),
        findsOneWidget,
      );
      expect(find.text('6 registered pages · 6 received pages'), findsNothing);
      await tester.tap(
        find.text('Receipt contents checked complete · 6 pages'),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('6 registered pages · 6 received pages'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'a different clerk or minute keeps both steps, and a problem receipt is open',
    (tester) async {
      final doc = _document();
      doc['linked_requests'] = [];
      await _mount(
        tester,
        _HistoryApi(
          doc,
          movements: [
            {
              'id': 5,
              'status': 'IN',
              'office_name': 'Engineering Office',
              'user_name': 'Another clerk',
              'scanned_at': '2026-10-18 08:00:20',
              'contents_receipt': {..._cleanReceipt, 'total_pages': 5},
            },
          ],
        ),
      );
      final titles = tester
          .widgetList<SfTrailStop>(find.byType(SfTrailStop))
          .map((s) => s.title)
          .toList();
      expect(titles, [
        'Registered at Engineering Office',
        'Received at Engineering Office',
      ]);
      expect(
        find.text('6 registered pages · 5 received pages'),
        findsOneWidget,
      );
    },
  );
}
