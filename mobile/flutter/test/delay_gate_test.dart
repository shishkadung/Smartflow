import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/widgets/delay_reason.dart';

void main() {
  Map<String, dynamic> doc({
    bool canRecord = true,
    bool overdue = true,
    List<Map<String, dynamic>> reasons = const [],
  }) => {
    'can_record_delay_reason': canRecord,
    'is_overdue': overdue,
    'last_movement_id': 7,
    'delay_reasons': reasons,
  };

  test(
    'an overdue folder held by the recording office needs a reason before it is sent',
    () {
      expect(needsDelayReasonBeforeSend(doc()), isTrue);
    },
  );

  test('a folder that is not overdue is sent without asking', () {
    expect(needsDelayReasonBeforeSend(doc(overdue: false)), isFalse);
  });

  test('an office that cannot record a reason is never asked', () {
    expect(needsDelayReasonBeforeSend(doc(canRecord: false)), isFalse);
  });

  test('a reason already saved for this movement is not asked again', () {
    expect(
      needsDelayReasonBeforeSend(
        doc(
          reasons: [
            {'movement_id': 7},
          ],
        ),
      ),
      isFalse,
    );
  });

  test('a reason saved for an earlier movement does not count', () {
    expect(
      needsDelayReasonBeforeSend(
        doc(
          reasons: [
            {'movement_id': 3},
          ],
        ),
      ),
      isTrue,
    );
  });

  test(
    'the server flag decides whether a reason is needed before receiving',
    () {
      expect(
        needsDelayReasonBeforeReceive({
          'delay_reason_needed_before_receive': true,
        }),
        isTrue,
      );
      expect(
        needsDelayReasonBeforeReceive({
          'delay_reason_needed_before_receive': false,
        }),
        isFalse,
      );
      expect(needsDelayReasonBeforeReceive({}), isFalse);
    },
  );
}
