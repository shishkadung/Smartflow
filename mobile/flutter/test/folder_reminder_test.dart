import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';
import 'package:smartflow/widgets/folder_reminder.dart';

class _Api extends SmartflowApi {
  _Api({this.fail = false})
    : super(
        ApiClient(client: MockClient((_) async => throw StateError('no HTTP'))),
      );
  final bool fail;
  final sent = <Map<String, dynamic>>[];

  @override
  Future<Map<String, dynamic>> sendFolderReminder(
    Map<String, dynamic> body,
  ) async {
    if (fail) throw ApiException('The folder moved since you opened it.');
    sent.add(body);
    return {'success': true};
  }
}

class _Auth extends AuthProvider {
  _Auth(this.fixture);
  final _Api fixture;
  @override
  SmartflowApi get api => fixture;
  @override
  bool get isAuthenticated => true;
  @override
  AppUser get user => AppUser(
    id: 3,
    username: 'head',
    name: 'Head',
    role: 'head',
    officeId: 1,
    officeCode: 'ENG',
    officeName: 'Engineering Office',
  );
}

Future<void> _mount(
  WidgetTester tester,
  _Api api,
  Map<String, dynamic> doc, {
  Future<void> Function()? onChanged,
}) async {
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>(
      create: (_) => _Auth(api),
      child: MaterialApp(
        theme: buildSmartflowTheme(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: FolderReminderSection(
              document: doc,
              onChanged: onChanged ?? () async {},
            ),
          ),
        ),
      ),
    ),
  );
}

void main() {
  setUp(() => GoogleFonts.config.allowRuntimeFetching = false);

  testWidgets('nothing shows when no reminder exists and none may be sent', (
    tester,
  ) async {
    await _mount(tester, _Api(), {'id': 'DOC-1'});
    expect(find.text('Reminders'), findsNothing);
    expect(find.textContaining('Remind'), findsNothing);
  });

  testWidgets('a head sends a reminder for the movement it saw', (
    tester,
  ) async {
    final api = _Api();
    var changed = 0;
    await _mount(tester, api, {
      'id': 'DOC-1',
      'can_send_reminder': true,
      'last_movement_id': 41,
      'current_status': 'OUT',
      'destination_office_name': 'Budget Office',
      'current_office_name': 'Engineering Office',
    }, onChanged: () async => changed++);
    expect(find.text('Remind Budget Office'), findsOneWidget);
    await tester.tap(find.text('Remind Budget Office'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Please receive it');
    await tester.tap(find.text('Send reminder'));
    await tester.pumpAndSettle();
    expect(api.sent, [
      {
        'document_id': 'DOC-1',
        'expected_movement_id': 41,
        'message': 'Please receive it',
      },
    ]);
    expect(changed, 1);
  });

  testWidgets('a refused reminder says why and sends nothing twice', (
    tester,
  ) async {
    final api = _Api(fail: true);
    var changed = 0;
    await _mount(tester, api, {
      'id': 'DOC-1',
      'can_send_reminder': true,
      'last_movement_id': 41,
      'current_office_name': 'Budget Office',
    }, onChanged: () async => changed++);
    await tester.tap(find.text('Remind Budget Office'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send reminder'));
    await tester.pumpAndSettle();
    expect(find.text('The folder moved since you opened it.'), findsOneWidget);
    expect(changed, 0);
    expect(api.sent, isEmpty);
  });

  testWidgets('earlier reminders are listed with the office, sender and note', (
    tester,
  ) async {
    await _mount(tester, _Api(), {
      'id': 'DOC-1',
      'reminders': [
        {
          'id': 1,
          'to_office_name': 'Budget Office',
          'message': 'Please act',
          'sent_by_name': 'Head Engineer',
          'from_office_code': 'ENG',
          'sent_at': '2026-11-20 09:00:00',
          'current': false,
        },
      ],
    });
    expect(find.text('Reminders'), findsOneWidget);
    expect(find.text('To Budget Office'), findsOneWidget);
    expect(find.text('Please act'), findsOneWidget);
    expect(find.textContaining('folder has moved on since'), findsOneWidget);
  });

  testWidgets('reminders from other offices open their folder', (tester) async {
    String? opened;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildSmartflowTheme(),
        home: Scaffold(
          body: FolderRemindersInbox(
            reminders: const [
              {
                'document_id': 'DOC-9',
                'document_title': 'Road repair DV',
                'message': '',
                'sent_by_name': 'Head Budget',
                'from_office_code': 'BUD',
                'sent_at': '2026-11-20 09:00:00',
              },
            ],
            onOpen: (id) => opened = id,
          ),
        ),
      ),
    );
    expect(find.text('Reminders from other offices'), findsOneWidget);
    expect(find.text('Please act on this folder.'), findsOneWidget);
    await tester.tap(find.text('Road repair DV'));
    expect(opened, 'DOC-9');
  });
}
