import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:smartflow/screens/staff/clerk_widgets.dart';
import 'package:smartflow/theme/smartflow_theme.dart';

void main() {
  testWidgets(
    'An incoming folder says Sent with the offices it travels between, never OUT',
    (tester) async {
      GoogleFonts.config.allowRuntimeFetching = false;
      Future<void> show({String? sentTo}) => tester.pumpWidget(
        MaterialApp(
          theme: buildSmartflowTheme(),
          home: Scaffold(
            body: SfClerkIncomingDocRow(
              documentId: 'DOC-2026-000002',
              title: 'Approved budget for municipal road maintenance',
              fromOfficeCode: 'BUD',
              fromOfficeName: 'Budget Office',
              sentToOfficeCode: sentTo,
              outAt: null,
              onTap: () {},
              onMarkIn: () {},
            ),
          ),
        ),
      );

      await show(sentTo: 'ACC');
      expect(find.text('Sent · BUD → ACC'), findsOneWidget);
      expect(find.textContaining('OUT'), findsNothing);

      await show();
      expect(find.text('Sent · BUD'), findsOneWidget);
      expect(find.textContaining('OUT'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
}
