import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/widgets/folder_contents.dart';
import 'package:smartflow/widgets/sf_qr_display.dart';

const inventory = <String, dynamic>{
  'total_pages': 8,
  'status': 'complete',
  'items': [
    {'id': 'main', 'name': 'Main document', 'pages': 2, 'required': true},
    {
      'id': 'attachment-1',
      'name': 'Supporting document',
      'pages': 6,
      'required': true,
    },
  ],
};
Finder field(String label) => find.byWidgetPredicate(
  (w) => w is TextField && w.decoration?.labelText == label,
);
Future<void> enter(WidgetTester tester, String label, String value) async {
  final target = field(label);
  await tester.ensureVisible(target);
  await tester.enterText(target, value);
  await tester.pumpAndSettle();
}

// Revision 2.0, step S6: the receipt dialog has one confirmation, not a tick box plus a button.
const receiptStatement =
    'By pressing the button below, you confirm that you physically received this folder and checked its reference and contents.';

class _Receipt {
  Map<String, dynamic>? saved;
  bool resolved = false;
}

Future<_Receipt> _openReceipt(
  WidgetTester tester,
  Map<String, dynamic> document,
) async {
  final receipt = _Receipt();
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () async {
              receipt.saved = await showFolderReceiptDialog(context, document);
              receipt.resolved = true;
            },
            child: const Text('Receive'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Receive'));
  await tester.pumpAndSettle();
  return receipt;
}

void main() {
  testWidgets(
    'Registration counts physical pages and declares missing attachments',
    (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final key = GlobalKey<FolderInventoryEditorState>();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(child: FolderInventoryEditor(key: key)),
          ),
        ),
      );
      expect(key.currentState!.validateAndRead(), isNull);
      await tester.pumpAndSettle();
      await enter(tester, 'Main document pages', '2');
      await tester.tap(find.text('Add attachment'));
      await tester.pumpAndSettle();
      await enter(tester, 'Attachment name', 'Supporting document');
      await enter(tester, 'Attachment pages', '0');
      final hold = find.text(
        'I physically hold this folder and counted its contents.',
      );
      expect(key.currentState!.validateAndRead(), isNull);
      await tester.pumpAndSettle();
      await tester.ensureVisible(hold);
      await tester.tap(hold);
      await tester.pumpAndSettle();
      final saved = key.currentState!.validateAndRead()!;
      expect(saved['count_confirmed'], isTrue);
      expect(saved['items'][1]['pages'], 0);
      expect(saved['items'][1]['required'], isTrue);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'Missing contents require actual counts and a reason before the one button saves',
    (tester) async {
      Map<String, dynamic>? saved;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  saved = await showFolderReceiptDialog(context, {
                    'id': 'DOC-2026-000001',
                    'folder_inventory': inventory,
                  });
                },
                child: const Text('Receive'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Receive'));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<TextField>(field('Main document — received pages'))
            .controller!
            .text,
        isEmpty,
      );
      await enter(tester, 'Main document — received pages', '2');
      await enter(tester, 'Supporting document — received pages', '0');
      expect(find.byType(CheckboxListTile), findsNothing);
      await tester.ensureVisible(find.text('Receive incomplete folder'));
      await tester.tap(find.text('Receive incomplete folder'));
      await tester.pumpAndSettle();
      expect(saved, isNull);
      expect(
        find.text('Describe the discrepancy (at least 5 characters).'),
        findsOneWidget,
      );
      await enter(
        tester,
        'Discrepancy / missing item details',
        'Supporting document did not arrive',
      );
      await tester.tap(find.text('Receive incomplete folder'));
      await tester.pumpAndSettle();
      expect(saved!['items'][1]['pages'], 0);
      expect(saved!['reason'], 'Supporting document did not arrive');
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('Cancel receipt does not save a movement', (tester) async {
    var resolved = false;
    Map<String, dynamic>? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showFolderReceiptDialog(context, {
                  'id': 'DOC-2026-000001',
                });
                resolved = true;
              },
              child: const Text('Receive'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Receive'));
    await tester.pumpAndSettle();
    expect(find.textContaining('No inventory was recorded'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(resolved, isTrue);
    expect(result, isNull);
  });
  testWidgets(
    'The receipt dialog has one confirmation: a statement and one button, no tick box',
    (tester) async {
      final receipt = await _openReceipt(tester, {
        'id': 'DOC-2026-000001',
        'folder_inventory': inventory,
      });
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.byType(Checkbox), findsNothing);
      expect(find.text(receiptStatement), findsOneWidget);
      // Before any count is typed the button has its plain label and is not disabled.
      final button = find.widgetWithText(FilledButton, 'Confirm receipt');
      expect(button, findsOneWidget);
      expect(tester.widget<FilledButton>(button).onPressed, isNotNull);
      expect(field('Discrepancy / missing item details'), findsNothing);
      // The one button does not skip the count: blank counts are refused and nothing is saved.
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(receipt.resolved, isFalse);
      expect(
        find.text(
          'Enter actual whole page counts from 0–999 (total up to 9999).',
        ),
        findsOneWidget,
      );
      // Matching counts and one press save one confirmed receipt.
      await enter(tester, 'Main document — received pages', '2');
      await enter(tester, 'Supporting document — received pages', '6');
      expect(find.text('Confirm receipt'), findsOneWidget);
      await tester.tap(find.text('Confirm receipt'));
      await tester.pumpAndSettle();
      expect(receipt.resolved, isTrue);
      expect(receipt.saved, {
        'confirmed': true,
        'items': [
          {'id': 'main', 'pages': 2},
          {'id': 'attachment-1', 'pages': 6},
        ],
        'reason': '',
      });
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'A count that differs shows the discrepancy button and still needs details',
    (tester) async {
      final receipt = await _openReceipt(tester, {
        'id': 'DOC-2026-000001',
        'folder_inventory': inventory,
      });
      await enter(tester, 'Main document — received pages', '3');
      await enter(tester, 'Supporting document — received pages', '6');
      expect(find.text('Receive with discrepancy'), findsOneWidget);
      await tester.ensureVisible(find.text('Receive with discrepancy'));
      await tester.tap(find.text('Receive with discrepancy'));
      await tester.pumpAndSettle();
      expect(receipt.resolved, isFalse);
      expect(
        find.text('Describe the discrepancy (at least 5 characters).'),
        findsOneWidget,
      );
      await enter(
        tester,
        'Discrepancy / missing item details',
        'One extra page in the main document',
      );
      await tester.ensureVisible(find.text('Receive with discrepancy'));
      await tester.tap(find.text('Receive with discrepancy'));
      await tester.pumpAndSettle();
      expect(receipt.saved!['confirmed'], isTrue);
      expect(receipt.saved!['items'][0]['pages'], 3);
      expect(receipt.saved!['reason'], 'One extra page in the main document');
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'An older folder with no recorded contents is confirmed with one press',
    (tester) async {
      final receipt = await _openReceipt(tester, {'id': 'DOC-2026-000001'});
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.text(receiptStatement), findsOneWidget);
      await tester.tap(find.text('Confirm receipt'));
      await tester.pumpAndSettle();
      expect(receipt.saved, {
        'confirmed': true,
        'items': isEmpty,
        'reason': '',
      });
      expect(tester.takeException(), isNull);
    },
  );
  test(
    'Flow Dots renders phone and export PNGs with the actual Flutter painter',
    () async {
      final payload =
          'SF1.eyJkIjoiRE9DLTIwMjYtMDAwMDA2IiwiaSI6MTc5MDgwNDAwMCwiZSI6MTgwNjM1NjAwMH0.${'A' * 43}';
      for (final size in [220, 600]) {
        final recorder = ui.PictureRecorder();
        SfFlowQrPainter(
          payload,
        ).paint(Canvas(recorder), Size.square(size.toDouble()));
        final picture = recorder.endRecording();
        final image = await picture.toImage(size, size);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        expect(data, isNotNull);
        // Optional evidence for the independent ZXing PNG decoder.
        final output = Platform.environment['SMARTFLOW_QR_TEST_OUTPUT'];
        if (output != null) {
          Directory(output).createSync(recursive: true);
          File(
            '$output/flutter-flow-dots-$size.png',
          ).writeAsBytesSync(data!.buffer.asUint8List());
          File(
            '$output/flutter-flow-dots-payload.txt',
          ).writeAsStringSync(payload);
        }
        image.dispose();
        picture.dispose();
      }
    },
  );
}
