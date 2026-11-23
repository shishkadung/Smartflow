import 'package:flutter_test/flutter_test.dart';

/// The Requests list filter is a "Show" dropdown: open it, then pick an entry by its label, e.g. "Past (1)".
Future<void> chooseRequestFilter(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.text('Show'));
  await tester.tap(find.text('Show'));
  await tester.pumpAndSettle();
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}
