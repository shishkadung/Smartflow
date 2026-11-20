import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/utils/alert_text.dart';

void main() {
  test('Known server rules read in plain words', () {
    expect(
      plainThresholdRule('Max IN dwell · 48h'),
      'Allowed time at office: 48h',
    );
    expect(
      plainThresholdRule('OUT unconfirmed · 24h'),
      'Allowed time to confirm receipt: 24h',
    );
  });

  test('Unknown rules are left exactly as received', () {
    expect(
      plainThresholdRule('Due date set on document'),
      'Due date set on document',
    );
  });

  test('A raw deadline line is dropped only when the detail shows it', () {
    expect(
      detailAlreadyShowsDeadline(
        'IN at Engineering Office · exceeded 48h (due Oct 25, 2026 1:39 PM)',
      ),
      isTrue,
    );
    expect(
      detailAlreadyShowsDeadline('Manual folder deadline requires follow-up'),
      isFalse,
    );
  });
}
