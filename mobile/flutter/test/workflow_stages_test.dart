import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/utils/workflow_stages.dart';
import 'package:smartflow/widgets/workflow_stages_list.dart';

Map<String, dynamic> _in(String code, String name) => {
  'status': 'IN',
  'office_code': code,
  'office_name': name,
  'scanned_at': '2026-11-10 09:00:00',
  'user_name': 'Clerk',
};

Map<String, dynamic> _out(String from, String to, String toName) => {
  'status': 'OUT',
  'office_code': from,
  'office_name': from,
  'destination_office_code': to,
  'destination_office_name': toName,
  'scanned_at': '2026-11-10 10:00:00',
  'user_name': 'Clerk',
};

List<StageState> _states(WorkflowStagesView v) =>
    v.stages.map((s) => s.state).toList();

void main() {
  test('Others and unknown types have no route', () {
    expect(
      workflowStages({
        'type': 'Others: Memo',
        'journey': [_in('ENG', 'Engineering')],
      }),
      isNull,
    );
    expect(workflowStages({'type': 'Disbursement Voucher'}), isNull);
  });

  test('DV received at Budget shows earlier stages done and Budget now', () {
    final v = workflowStages({
      'type': 'Disbursement Voucher',
      'tray': 'incoming',
      'journey': [
        _in('ENG', 'Engineering Office'),
        _out('ENG', 'BUD', 'Budget Office'),
        _in('BUD', 'Budget Office'),
      ],
    })!;
    expect(_states(v).take(3), [
      StageState.done,
      StageState.current,
      StageState.pending,
    ]);
    expect(v.doneCount, 1);
    expect(v.outsideRoute, isFalse);
  });

  test('A sent folder marks the destination as awaiting receipt', () {
    final v = workflowStages({
      'type': 'Disbursement Voucher',
      'journey': [
        _in('ENG', 'Engineering Office'),
        _out('ENG', 'BUD', 'Budget Office'),
      ],
    })!;
    expect(v.stages[1].state, StageState.current);
    expect(v.stages[1].detail, contains('awaiting receipt'));
  });

  test('A skipped office is not recorded, and an unusual one is flagged', () {
    final v = workflowStages({
      'type': 'Disbursement Voucher',
      'journey': [
        _in('ENG', 'Engineering Office'),
        _in('ACC', 'Accounting Office'),
        _in('HR', 'Human Resources'),
      ],
    })!;
    expect(v.stages[1].state, StageState.skipped);
    expect(v.outsideRoute, isTrue);
  });

  test('Collection receipts use Treasury then Accounting', () {
    final v = workflowStages({
      'type': 'Collection Receipt',
      'tray': 'completed',
      'journey': [_in('TRE', 'Treasury'), _in('ACC', 'Accounting')],
    })!;
    expect(v.total, 2);
    expect(v.doneCount, 2);
  });

  test('A DV that starts at the end-user office has no Engineering stage', () {
    final v = workflowStages({
      'type': 'Disbursement Voucher',
      'journey': [
        _in('MPDC', 'MPDC Office'),
        _out('MPDC', 'BUD', 'Budget Office'),
        _in('BUD', 'Budget Office'),
      ],
    })!;
    expect(v.stages.map((s) => s.code).toList(), [
      'BUD',
      'ACC',
      'TRE',
      'MAY',
      'TRE',
    ]);
    expect(v.total, 5);
    expect(v.outsideRoute, isFalse);
    expect(v.startNote, contains('started at MPDC Office'));
    expect(v.stages.first.state, StageState.current);
  });

  test('A DV that starts at Engineering keeps all six stages', () {
    final v = workflowStages({
      'type': 'Disbursement Voucher',
      'journey': [_in('ENG', 'Engineering Office')],
    })!;
    expect(v.total, 6);
    expect(v.startNote, isEmpty);
  });

  testWidgets('Approved Budget says there is no fixed order', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WorkflowStagesList(
              document: {
                'type': 'Approved Budget',
                'journey': [
                  _in('BUD', 'Budget Office'),
                  _in('TRE', 'Treasury'),
                ],
              },
            ),
          ),
        ),
      ),
    );
    expect(find.textContaining('no fixed order'), findsOneWidget);
    expect(
      find.textContaining('also received at other offices'),
      findsOneWidget,
    );
  });

  testWidgets('List shows text marks, not colour alone', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WorkflowStagesList(
              document: {
                'type': 'Disbursement Voucher',
                'journey': [
                  _in('ENG', 'Engineering Office'),
                  _in('BUD', 'Budget Office'),
                ],
              },
            ),
          ),
        ),
      ),
    );
    expect(find.text('Workflow stages'), findsOneWidget);
    expect(find.text('Engineering prepares · Done'), findsOneWidget);
    expect(find.text('Budget checks funds · Now'), findsOneWidget);
    expect(find.text('Accounting checks papers · Not yet'), findsOneWidget);
  });
}
