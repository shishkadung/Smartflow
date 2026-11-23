import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/data/help_guides.dart';

// Revision 2.0, step S4. The 48 / 72 / 48 / 24 hour limits are SmartFlow's own starting values, and an administrator
// can change them. They are not a legal or official deadline, and no wording may call them ARTA times.

String _text(SfHelpGuide guide) =>
    [guide.title, guide.purpose, ...guide.steps].join(' ');

void main() {
  test(
    'Alert time limits help gives the starting values and says they can be changed',
    () {
      final text = _text(sfHelpGuide(SfHelpPage.adminThresholds));
      expect(
        text,
        contains(
          '48 processing hours (72 for an Approved Budget) and 24 hours to record receipt',
        ),
      );
      expect(text, contains('starting values: change any of them'));
    },
  );

  test(
    'Alert time limits help says these are SmartFlow’s own alert limits, not a legal or official deadline',
    () {
      expect(
        _text(sfHelpGuide(SfHelpPage.adminThresholds)),
        contains(
          'SmartFlow’s own alert limits, not a legal or official deadline',
        ),
      );
    },
  );

  test(
    'the empty office state names the starting limits that apply without a rule',
    () {
      final shell = File(
        'lib/screens/admin/admin_shell.dart',
      ).readAsStringSync();
      expect(
        shell,
        contains(
          'No custom rules for this office. The starting limits apply: 48 processing hours and 24 hours to record receipt.',
        ),
      );
    },
  );

  test('no app wording calls the limits ARTA or Citizen’s Charter times', () {
    final pattern = RegExp(
      r'\bARTA\b|Anti-Red Tape|Citizen.?s Charter',
      caseSensitive: false,
    );
    for (final path in [
      'lib/data/help_guides.dart',
      'lib/screens/admin/admin_shell.dart',
    ]) {
      expect(
        pattern.hasMatch(File(path).readAsStringSync()),
        isFalse,
        reason: path,
      );
    }
  });
}
