import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/screens/shared/documents_screen.dart';

void main() {
  group('papers flag in the Documents list', () {
    test(
      'a voucher counted short of its required papers says so in plain words',
      () {
        expect(
          papersFlagLabel({
            'type': 'Disbursement Voucher',
            'contents_status': 'incomplete',
          }),
          'Supporting documents incomplete',
        );
      },
    );

    test('other folder types say their contents are incomplete', () {
      expect(
        papersFlagLabel({'type': 'Others', 'contents_status': 'incomplete'}),
        'Contents incomplete',
      );
    });

    test(
      'the folder inventory status is used when the row has no contents status',
      () {
        expect(
          papersFlagLabel({
            'type': 'Approved Budget',
            'folder_inventory': {'status': 'incomplete'},
          }),
          'Contents incomplete',
        );
      },
    );

    test(
      'complete, discrepancy, unrecorded and missing statuses show no flag',
      () {
        for (final status in ['complete', 'discrepancy', 'unrecorded', null]) {
          expect(
            papersFlagLabel({
              'type': 'Disbursement Voucher',
              'contents_status': status,
            }),
            isNull,
            reason: '$status',
          );
        }
      },
    );
  });
}
