import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/utils/folder_access.dart';
import 'package:smartflow/widgets/document_summary.dart';

Map<String, dynamic> folder(String? level) => {
  'id': 'DOC-2026-000001',
  'title': 'Sample folder',
  'type': null,
  'current_status': 'IN',
  'current_office_name': 'Budget Office',
  'access_level': ?level,
};

void main() {
  test('only a level other than full is restricted, so older answers work', () {
    expect(isRestrictedFolder(folder('limited')), true);
    expect(isRestrictedFolder(folder('related')), true);
    expect(isRestrictedFolder(folder('full')), false);
    expect(isRestrictedFolder(folder(null)), false);
  });

  for (final calm in [true, false]) {
    testWidgets('limited folder shows title, place and note (calm: $calm)', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: DocumentSummary(document: folder('limited'), calm: calm),
            ),
          ),
        ),
      );
      expect(find.text('Sample folder'), findsOneWidget);
      expect(find.text('At Budget Office'), findsOneWidget);
      expect(find.textContaining('belongs to another office'), findsOneWidget);
      expect(find.textContaining('Folder details'), findsNothing);
      expect(find.text('Reference'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
}
