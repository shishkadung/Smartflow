import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/widgets/delay_reason.dart';

class _Api extends SmartflowApi {
  _Api() : super(ApiClient());
  final sent = <Map<String, dynamic>>[];
  Object? failWith;
  @override
  Future<Map<String, dynamic>> recordDelayReason(
    Map<String, dynamic> body,
  ) async {
    sent.add(body);
    if (failWith != null) throw failWith!;
    return {'success': true};
  }
}

class _Auth extends AuthProvider {
  _Auth(this._api, this._role);
  final _Api _api;
  final String _role;
  @override
  SmartflowApi get api => _api;
  @override
  AppUser get user => AppUser(
    id: 1,
    name: 'Clerk',
    username: 'clerk',
    role: _role,
    officeId: 1,
    officeName: 'Engineering Office',
    officeCode: 'ENG',
  );
}

Map<String, dynamic> _doc({
  bool eligible = true,
  bool overdue = true,
  List<Map<String, dynamic>> reasons = const [],
}) => {
  'id': 'DOC-1',
  'last_movement_id': 7,
  'is_overdue': overdue,
  'can_record_delay_reason': eligible,
  'delay_reasons': reasons,
  'delay_reason_options': {
    'incomplete_documents': 'Incomplete documents',
    'other': 'Other',
  },
};

Future<_Api> _mount(
  WidgetTester tester,
  Map<String, dynamic> doc, {
  String role = 'staff',
  Future<void> Function()? onChanged,
}) async {
  final api = _Api();
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>(
      create: (_) => _Auth(api, role),
      child: MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: DelayReasonSection(
              document: doc,
              onChanged: onChanged ?? () async {},
            ),
          ),
        ),
      ),
    ),
  );
  return api;
}

void main() {
  testWidgets('Hidden when nothing recorded and not eligible', (tester) async {
    await _mount(tester, _doc(eligible: false));
    expect(find.text('Why it is delayed'), findsNothing);
  });

  testWidgets('With nothing recorded only the button shows', (tester) async {
    await _mount(tester, _doc());
    expect(find.text('Record why it is delayed'), findsOneWidget);
    expect(find.text('Why it is delayed'), findsNothing);
    expect(find.text('No reason has been recorded yet.'), findsNothing);
  });

  testWidgets('Only staff of an overdue folder see the button', (tester) async {
    await _mount(tester, _doc(), role: 'head');
    expect(find.text('Record why it is delayed'), findsNothing);
    await _mount(tester, _doc(overdue: false));
    expect(find.text('Record why it is delayed'), findsNothing);
  });

  testWidgets('Recorded reasons stay visible to everyone', (tester) async {
    await _mount(
      tester,
      _doc(
        eligible: false,
        reasons: [
          {
            'reason_label': 'Incomplete documents',
            'note': 'Missing PO',
            'office_name': 'Budget Office',
            'recorded_by_name': 'Ana',
            'recorded_at': '2026-11-10 09:00:00',
          },
        ],
      ),
      role: 'head',
    );
    expect(find.text('Incomplete documents'), findsOneWidget);
    expect(find.text('Missing PO'), findsOneWidget);
  });

  testWidgets('Saving needs a reason; Other needs a description', (
    tester,
  ) async {
    var refreshed = 0;
    final api = await _mount(
      tester,
      _doc(),
      onChanged: () async => refreshed++,
    );
    await tester.tap(find.text('Record why it is delayed'));
    await tester.pumpAndSettle();
    final save = find.widgetWithText(FilledButton, 'Save reason');
    expect(tester.widget<FilledButton>(save).onPressed, isNull);

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Other').last);
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(save).onPressed, isNull);
    await tester.enterText(find.byType(TextField), 'Signatory abroad');
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(save).onPressed, isNotNull);

    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(api.sent, hasLength(1));
    expect(api.sent.single['reason_code'], 'other');
    expect(api.sent.single['expected_movement_id'], 7);
    expect(refreshed, 1);
  });

  testWidgets('A failed save shows the error and is not retried', (
    tester,
  ) async {
    final api = await _mount(tester, _doc());
    api.failWith = Exception('boom');
    await tester.tap(find.text('Record why it is delayed'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Incomplete documents').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Save reason'));
    await tester.pumpAndSettle();
    expect(api.sent, hasLength(1));
    expect(find.text('Why is this folder delayed?'), findsOneWidget);
  });

  testWidgets(
    'Before receiving, the dialog says the folder is late and nothing is received',
    (tester) async {
      final api = _Api();
      await tester.pumpWidget(
        ChangeNotifierProvider<AuthProvider>(
          create: (_) => _Auth(api, 'staff'),
          child: MaterialApp(
            home: Builder(
              builder: (context) => TextButton(
                onPressed: () => showDelayReasonBeforeReceive(context, _doc()),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('Why is this folder late?'), findsOneWidget);
      expect(find.textContaining('before you receive it'), findsOneWidget);
      expect(find.textContaining('Nothing is received'), findsOneWidget);
    },
  );
}
