import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/widgets/alert_notices.dart';

void main() {
  testWidgets('notifications show title and detail and open when tapped', (
    tester,
  ) async {
    Map<String, dynamic>? opened;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AlertNoticesInbox(
            notices: const [
              {
                'type': 'request_new',
                'title': 'REQ-1 · A request is waiting for your office',
                'detail': 'From Budget Office.',
              },
            ],
            onOpen: (item) => opened = item,
          ),
        ),
      ),
    );
    expect(find.text('Notifications'), findsOneWidget);
    expect(find.textContaining('A request is waiting'), findsOneWidget);
    await tester.tap(find.textContaining('A request is waiting'));
    expect(opened?['type'], 'request_new');
  });

  testWidgets('nothing shows when there are no notifications', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AlertNoticesInbox(notices: const [], onOpen: (_) {}),
        ),
      ),
    );
    expect(find.text('Notifications'), findsNothing);
  });

  test('noticesFrom reads the list and ignores anything that is not one', () {
    expect(noticesFrom({}), isEmpty);
    expect(
      noticesFrom({
        'notices': [
          {'type': 'signup_pending'},
          'junk',
        ],
      }),
      hasLength(1),
    );
  });
}
