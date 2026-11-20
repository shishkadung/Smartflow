import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/widgets/document_summary.dart';

void main() {
  testWidgets('The next action sits above the metadata rows', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: DocumentSummary(
              document: {
                'id': 'DOC-1',
                'title': 'Road repair',
                'type': 'Disbursement Voucher',
                'reference_no': 'DV-1',
                'origin_office_name': 'Engineering Office',
                'current_office_name': 'Accounting Office',
                'current_status': 'IN',
              },
              action: const Text('NEXT ACTION'),
            ),
          ),
        ),
      ),
    );
    final action = tester.getTopLeft(find.text('NEXT ACTION')).dy;
    final type = tester.getTopLeft(find.text('Type')).dy;
    final status = tester.getTopLeft(find.text('In office')).dy;
    expect(action, greaterThan(status));
    expect(action, lessThan(type));
  });
}
