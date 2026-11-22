import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/data/office_document_types.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/shared/document_register_screen.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';
import 'package:smartflow/utils/register_waiting.dart';

Map<String, dynamic> _request({
  int id = 1,
  String status = 'approved',
  String category = 'budget',
  String? linked,
  int handler = 3,
  String? due = '2026-11-20',
}) => {
  'id': id,
  'request_code': 'REQ-2026-000$id',
  'status': status,
  'document_category': category,
  'purpose': 'Budget file $id',
  'required_by': due,
  'related_document_id': linked,
  'handler_office': {'office_id': handler},
};

class _Api extends SmartflowApi {
  _Api({this.requests = const [], this.fail = false}) : super(ApiClient());
  final List<Map<String, dynamic>> requests;
  final bool fail;
  int calls = 0;

  @override
  Future<Map<String, dynamic>> documentRequestsList({
    required String view,
    String? status,
    int page = 1,
    int pageSize = 25,
    bool overdue = false,
    String? search,
    int? requestId,
  }) async {
    calls++;
    if (fail) throw Exception('offline');
    return {'requests': requests, 'has_more': false};
  }

  @override
  Future<Map<String, dynamic>> folderChecklists() async => {'checklists': []};

  @override
  Future<List<Map<String, dynamic>>> offices() async => [];
}

class _Auth extends AuthProvider {
  _Auth(this.fixture);
  final _Api fixture;
  @override
  SmartflowApi get api => fixture;
  @override
  AppUser get user => AppUser(
    id: 301,
    name: 'Budget clerk',
    username: 'bud.clerk',
    role: 'staff',
    officeId: 3,
    officeName: 'Budget Office',
    officeCode: 'BUD',
  );
}

Future<GoRouter> _mount(WidgetTester tester, _Api api) async {
  SharedPreferences.setMockInitialValues({});
  GoogleFonts.config.allowRuntimeFetching = false;
  tester.view.physicalSize = const Size(390, 1400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final router = GoRouter(
    initialLocation: '/staff/register',
    routes: [
      GoRoute(
        path: '/staff/register',
        builder: (_, state) => Scaffold(
          body: state.uri.queryParameters.containsKey('request_id')
              ? Text('linked ${state.uri.queryParameters['request_id']}')
              : const DocumentRegisterScreen(homeRoute: '/staff'),
        ),
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>(
      create: (_) => _Auth(api),
      child: MaterialApp.router(
        theme: buildSmartflowTheme(),
        routerConfig: router,
      ),
    ),
  );
  await tester.pumpAndSettle();
  return router;
}

void main() {
  test(
    'only accepted, unlinked requests handled and registrable by this office are listed',
    () {
      final bud = documentTypesForOffice('BUD');
      final rows = [
        _request(id: 1, due: '2026-11-25'),
        _request(id: 2, due: '2026-11-18'),
        _request(id: 3, status: 'pending'),
        _request(id: 4, linked: 'DOC-2026-000009'),
        _request(id: 5, handler: 4),
        _request(id: 6, category: 'disbursement'),
        _request(id: 7, due: null),
      ];
      expect(
        requestsWaitingForFolder(rows, 3, bud).map((r) => r['id']).toList(),
        [2, 1, 7],
      );
      expect(requestsWaitingForFolder(const [], 3, bud), isEmpty);
      expect(
        folderTypeForRequest({'document_category': 'general'}),
        kOtherDocumentType,
      );
    },
  );

  testWidgets(
    'Register lists accepted requests and opens the existing linked flow',
    (tester) async {
      final api = _Api(requests: [_request(id: 7)]);
      await _mount(tester, api);
      expect(
        find.text('Accepted requests waiting for a folder'),
        findsOneWidget,
      );
      expect(
        find.textContaining('REQ-2026-0007 · Approved Budget'),
        findsOneWidget,
      );
      expect(
        find.textContaining('stays Accepted until it is closed'),
        findsOneWidget,
      );
      await tester.ensureVisible(
        find.byKey(const ValueKey('register-for-request-7')),
      );
      await tester.tap(find.byKey(const ValueKey('register-for-request-7')));
      await tester.pumpAndSettle();
      expect(find.text('linked 7'), findsOneWidget);
    },
  );

  testWidgets('nothing extra is shown when no accepted request is waiting', (
    tester,
  ) async {
    await _mount(tester, _Api());
    expect(find.text('Accepted requests waiting for a folder'), findsNothing);
    expect(
      find.textContaining('Could not check accepted requests'),
      findsNothing,
    );
  });

  testWidgets(
    'Register lists what is still needed and ticks it off as it is filled',
    (tester) async {
      tester.view.physicalSize = const Size(390, 4000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await _mount(tester, _Api());
      expect(find.text('Ready to register?'), findsOneWidget);
      expect(find.text('Folder title'), findsWidgets);
      expect(find.textContaining('still needed.'), findsOneWidget);
      await tester.enterText(
        find.byWidgetPredicate(
          (w) =>
              w is TextField &&
              (w.decoration?.hintText ?? '').startsWith('e.g. Road repair'),
        ),
        'Road repair voucher',
      );
      await tester.pump();
      expect(find.bySemanticsLabel('Folder title, done'), findsOneWidget);
    },
  );

  testWidgets('a failed check is reported honestly and can be retried', (
    tester,
  ) async {
    final api = _Api(fail: true);
    await _mount(tester, api);
    expect(
      find.textContaining('Could not check accepted requests'),
      findsOneWidget,
    );
    expect(find.text('Accepted requests waiting for a folder'), findsNothing);
    final before = api.calls;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(api.calls, greaterThan(before));
  });

  test(
    'Register folder is offered after Accept only to handling-office staff',
    () {
      final request = {
        'id': 7,
        'document_category': 'budget',
        'handler_office': {'office_id': 2},
        'related_document_id': null,
      };
      const types = ['Disbursement Voucher', 'Approved Budget'];
      bool offer({
        Map<String, dynamic>? r,
        String role = 'staff',
        int? office = 2,
        List<String> t = types,
      }) => offerRegisterAfterAccept(
        request: r ?? request,
        role: role,
        officeId: office,
        officeTypes: t,
      );
      expect(offer(), isTrue);
      expect(offer(role: 'head'), isFalse);
      expect(offer(role: 'admin'), isFalse);
      expect(offer(office: 3), isFalse);
      expect(
        offer(r: {...request, 'related_document_id': 'DOC-2026-000001'}),
        isFalse,
      );
      expect(offer(t: const ['Disbursement Voucher']), isFalse);
    },
  );
}
