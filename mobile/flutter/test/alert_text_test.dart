import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/utils/alert_text.dart';

void main() {
  test(
    'an overdue alert says how late it is, and nothing when the server did not say',
    () {
      expect(
        alertLateLabel({'kind': 'delayed', 'hours_until_due': -75}),
        '3 days late',
      );
      expect(
        alertLateLabel({'kind': 'delayed', 'hours_until_due': -24}),
        '1 day late',
      );
      expect(
        alertLateLabel({'kind': 'delayed', 'hours_until_due': -5.2}),
        '6 hours late',
      );
      expect(
        alertLateLabel({'kind': 'delayed', 'hours_until_due': -1}),
        '1 hour late',
      );
      expect(alertLateLabel({'kind': 'delayed'}), '');
      expect(alertLateLabel({'kind': 'delayed', 'hours_until_due': 3}), '');
      expect(alertLateLabel({'kind': 'due_soon', 'hours_until_due': -75}), '');
    },
  );

  test('the most urgent alert sorts first within its kind', () {
    final late = {'kind': 'delayed', 'hours_until_due': -100};
    final lessLate = {'kind': 'delayed', 'hours_until_due': -2};
    expect(alertUrgency(late) < alertUrgency(lessLate), isTrue);
    final waiting = {'kind': 'unconfirmed', 'hours_pending': 90};
    final fresh = {'kind': 'unconfirmed', 'hours_pending': 4};
    expect(alertUrgency(waiting) < alertUrgency(fresh), isTrue);
  });

  test(
    'the server sentence reads in plain words and names the office once',
    () {
      expect(
        plainAlertDetail('Marked OUT from ENG, no receive scan'),
        'Sent from ENG, receipt not recorded',
      );
      expect(
        plainAlertDetail('IN at Budget Office'),
        'Received at Budget Office',
      );
      expect(
        alertDetailWithoutOffice(
          'At Engineering Office · over the 48-hour limit (due Nov 3)',
          'Engineering Office',
        ),
        'Over the 48-hour limit (due Nov 3)',
      );
      expect(
        alertDetailWithoutOffice('Waiting a long time', 'Engineering Office'),
        'Waiting a long time',
      );
      expect(
        alertDetailWithoutOffice('At Engineering Office · late', ''),
        'At Engineering Office · late',
      );
    },
  );
}
