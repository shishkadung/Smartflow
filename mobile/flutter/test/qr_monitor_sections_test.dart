import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/data/help_guides.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/admin/admin_qr_monitor_screen.dart';
import 'package:smartflow/screens/admin/qr_monitor_sections.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';
import 'package:smartflow/widgets/sf_widgets.dart';

// The phone QR monitor shows what the web monitor shows since the panel asked to strengthen it: the reasons scans were
// refused in plain words, folders refused again and again, scans by office and by day, and the state of the printed
// labels. Everything below uses made-up figures and a fake portal answer.

Map<String, dynamic> _fullAnswer() => {
  'summary': {'accepted': 12, 'rejected': 5},
  'events': [
    {
      'outcome': 'success',
      'document_id': 'DOC-2026-000001',
      'office_code': 'ACC',
      'user_name': 'Sample staff',
      'message': 'Folder received',
      'created_at': '2026-11-18 08:00:00',
    },
  ],
  'suspicious': [],
  'top_reject_reasons': [
    {
      'code': 'wrong_office',
      'count': 4,
      'label': 'Scanned at the wrong office',
      'advice':
          'Only the office holding the folder, or the one it was sent to, can record it.',
    },
    {
      'code': 'expired',
      'count': 1,
      'label': 'QR label past its validity',
      'advice': 'Reprint the label; labels last 180 days.',
    },
  ],
  'by_office': [
    {
      'office_id': 2,
      'office_code': 'BUD',
      'office_name': 'Budget Office',
      'accepted': 6,
      'rejected': 4,
      'rejected_percent': 40.0,
    },
    {
      'office_id': 3,
      'office_code': 'ACC',
      'office_name': 'Accounting Office',
      'accepted': 6,
      'rejected': 1,
      'rejected_percent': 14.3,
    },
    {
      'office_id': 4,
      'office_code': 'TRE',
      'office_name': 'Treasury Office',
      'accepted': 0,
      'rejected': 0,
      'rejected_percent': null,
    },
  ],
  'daily': [
    {'day': '2026-11-18', 'accepted': 9, 'rejected': 3},
    {'day': '2026-11-17', 'accepted': 3, 'rejected': 2},
  ],
  'repeat_folders': [
    {
      'document_id': 'DOC-2026-000321',
      'refused': 4,
      'last_at': '2026-11-18 09:30:00',
    },
  ],
  'labels': {
    'active_folders': 14,
    'expired': 2,
    'expiring_30d': 3,
    'never_issued': 1,
    'basis':
        'Folders still moving. A QR label is valid for 180 days from when it was issued. An expired label is refused at the desk until a new one is printed.',
  },
};

class _Api extends SmartflowApi {
  _Api() : super(ApiClient());

  /// What the portal answers; a window listed in [byHours] gets its own answer.
  Map<String, dynamic> answer = _fullAnswer();
  final Map<int, Map<String, dynamic>> byHours = {};
  bool failScans = false;
  final List<int> hoursAsked = [];

  @override
  Future<Map<String, dynamic>> auditScans({
    int hours = 48,
    String outcome = 'all',
    int? officeId,
    int? userId,
    int limit = 200,
  }) async {
    hoursAsked.add(hours);
    if (failScans) throw ApiException('Sample scan log unavailable', 503);
    return byHours[hours] ?? answer;
  }

  @override
  Future<Map<String, dynamic>> auditActivity({
    int hours = 168,
    String type = 'all',
    int limit = 100,
  }) async => {'events': []};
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
    id: 101,
    name: 'Monitor reviewer',
    username: 'monitor.reviewer',
    role: 'admin',
    officeId: 2,
    officeName: 'Budget Office',
    officeCode: 'BUD',
  );
}

Future<List<String>> _mount(
  WidgetTester tester,
  _Api api, {
  double width = 390,
  double height = 5200,
  double scale = 1,
}) async {
  GoogleFonts.config.allowRuntimeFetching = false;
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = Size(width, height);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final opened = <String>[];
  final auth = _Auth(api);
  addTearDown(auth.dispose);
  final router = GoRouter(
    initialLocation: '/admin/qr-monitor',
    routes: [
      GoRoute(
        path: '/admin/qr-monitor',
        builder: (_, _) => const Scaffold(body: AdminQrMonitorScreen()),
      ),
      GoRoute(
        path: '/admin/history',
        builder: (_, state) {
          opened.add('${(state.extra as Map)['documentId']}');
          return Scaffold(
            body: Text('History ${(state.extra as Map)['documentId']}'),
          );
        },
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: MaterialApp.router(
        routerConfig: router,
        theme: buildSmartflowTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return opened;
}

/// The words of every text in the card that holds [inner], in reading order.
List<String> _card(WidgetTester tester, Finder inner) {
  final card = find
      .ancestor(of: inner, matching: find.byType(SfFormCard))
      .first;
  return [
    for (final text in tester.widgetList<Text>(
      find.descendant(of: card, matching: find.byType(Text)),
    ))
      text.data ?? text.textSpan?.toPlainText() ?? '',
  ];
}

Future<void> _refresh(WidgetTester tester) async {
  final refresh = tester.widget<RefreshIndicator>(
    find.byType(RefreshIndicator),
  );
  await refresh.onRefresh();
  await tester.pumpAndSettle();
}

const _sectionTitles = [
  'QR labels on folders still moving',
  'Why scans were refused',
  'Folders refused three or more times',
  'Scans by office',
  'Scans per day',
];

void main() {
  group('the figures the parts are built from', () {
    test('a count or a percentage the portal did not send is a dash', () {
      expect(qrCount(null), '—');
      expect(qrCount('not a number'), '—');
      expect(qrCount(0), '0');
      expect(qrCount(3), '3');
      expect(qrPercent(null), '—');
      expect(qrPercent(40.0), '40%');
      expect(qrPercent(14.3), '14.3%');
    });

    test('a day reads as a date and anything else as it came', () {
      expect(qrDayLabel('2026-10-12'), 'Oct 12, 2026');
      expect(qrDayLabel('someday'), 'someday');
      expect(qrDayLabel(null), '—');
    });

    test(
      'a reason reads in words, even from a portal that sends only the code',
      () {
        expect(qrReasonLabel({'code': 'wrong_office'}), 'Wrong office');
        expect(
          qrReasonLabel({
            'code': 'wrong_office',
            'label': 'Scanned at the wrong office',
          }),
          'Scanned at the wrong office',
        );
        expect(qrReasonLabel({}), 'Reason not recorded');
      },
    );

    test('an entry that is not an object is ignored, and the rest is kept', () {
      expect(
        qrMonitorRows([
          {'a': 1},
          'text',
          null,
          3,
          {'b': 2},
        ]),
        [
          {'a': 1},
          {'b': 2},
        ],
      );
      expect(qrMonitorRows(null), isEmpty);
      expect(qrMonitorRows('text'), isEmpty);
    });
  });

  testWidgets('the monitor shows every new part, and reads the portal once', (
    tester,
  ) async {
    final api = _Api();
    await _mount(tester, api);
    for (final title in _sectionTitles) {
      expect(find.text(title), findsOneWidget, reason: title);
    }
    expect(find.text('Top reject reasons'), findsNothing);
    expect(api.hoursAsked, [48]);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'the label status gives each figure and the portal\'s own sentence',
    (tester) async {
      await _mount(tester, _Api());
      expect(_card(tester, find.text('Expired, reprint')), [
        'Expired, reprint',
        '2',
        'Expire within 30 days',
        '3',
        'Folders still moving',
        '14',
      ]);
      expect(
        find.textContaining('A QR label is valid for 180 days'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'a label figure the portal did not send is a dash, never a zero',
    (tester) async {
      final api = _Api();
      api.answer['labels'] = {'active_folders': 14, 'expired': 2};
      await _mount(tester, api);
      expect(_card(tester, find.text('Expired, reprint')), [
        'Expired, reprint',
        '2',
        'Expire within 30 days',
        '—',
        'Folders still moving',
        '14',
      ]);
    },
  );

  testWidgets('the label figures turn red only when there is something to do', (
    tester,
  ) async {
    Color? colorOf(String figure) {
      final card = find
          .ancestor(
            of: find.text('Expired, reprint'),
            matching: find.byType(SfFormCard),
          )
          .first;
      return tester
          .widget<Text>(find.descendant(of: card, matching: find.text(figure)))
          .style
          ?.color;
    }

    final api = _Api();
    api.answer['labels'] = {
      'active_folders': 14,
      'expired': 2,
      'expiring_30d': 0,
    };
    await _mount(tester, api);
    expect(colorOf('2'), SfColors.red);
    expect(colorOf('0'), SfColors.navy);
    expect(colorOf('14'), SfColors.ink);
    api.answer['labels'] = {
      'active_folders': 14,
      'expired': 0,
      'expiring_30d': 3,
    };
    await _refresh(tester);
    expect(colorOf('3'), SfColors.red);
    expect(colorOf('0'), SfColors.navy);
  });

  testWidgets(
    'refusal reasons are in plain words with what to do, not raw codes',
    (tester) async {
      await _mount(tester, _Api());
      expect(_card(tester, find.text('Scanned at the wrong office')), [
        'Scanned at the wrong office',
        '4',
        'Only the office holding the folder, or the one it was sent to, can record it.',
        'QR label past its validity',
        '1',
        'Reprint the label; labels last 180 days.',
      ]);
      expect(find.textContaining('wrong_office'), findsNothing);
      expect(find.textContaining('expired ·'), findsNothing);
    },
  );

  testWidgets('a screen reader hears each reason and each day as one phrase', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await _mount(tester, _Api());
    expect(
      find.bySemanticsLabel(
        'Scanned at the wrong office, 4 scans. Only the office holding the folder, or the one it was sent to, can record it.',
      ),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(
        'QR label past its validity, 1 scan. Reprint the label; labels last 180 days.',
      ),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel('Nov 18, 2026: 9 accepted, 3 refused'),
      findsOneWidget,
    );
    handle.dispose();
  });

  testWidgets(
    'an older portal that sends only the code still reads in words and claims nothing more',
    (tester) async {
      final api = _Api();
      api.answer = {
        'summary': {'accepted': 12, 'rejected': 5},
        'events': [],
        'suspicious': [],
        'top_reject_reasons': [
          {'code': 'wrong_office', 'count': 2},
        ],
      };
      await _mount(tester, api);
      expect(find.text('Wrong office'), findsOneWidget);
      expect(find.text('Why scans were refused'), findsOneWidget);
      for (final title in _sectionTitles.where(
        (title) => title != 'Why scans were refused',
      )) {
        expect(find.text(title), findsNothing, reason: title);
      }
      expect(find.text('Retry QR monitor'), findsNothing);
    },
  );

  testWidgets('a folder refused three or more times opens its full history', (
    tester,
  ) async {
    final opened = await _mount(tester, _Api());
    expect(find.text('Refused 4 times'), findsOneWidget);
    expect(find.textContaining('Latest: '), findsOneWidget);
    expect(find.textContaining('9:30 AM'), findsOneWidget);
    expect(
      find.text('Often a damaged label or a folder sent to the wrong office.'),
      findsOneWidget,
    );
    await tester.tap(find.text('DOC-2026-000321'));
    await tester.pumpAndSettle();
    expect(opened, ['DOC-2026-000321']);
    expect(find.text('History DOC-2026-000321'), findsOneWidget);
  });

  testWidgets('a finished check that found no repeat folder says so', (
    tester,
  ) async {
    final api = _Api();
    api.answer['repeat_folders'] = [];
    await _mount(tester, api);
    expect(find.text('Folders refused three or more times'), findsOneWidget);
    expect(
      find.text('No folder was refused three or more times in this period.'),
      findsOneWidget,
    );
    expect(find.text('DOC-2026-000321'), findsNothing);
  });

  testWidgets(
    'a folder whose count or time is missing shows no made-up figure',
    (tester) async {
      GoogleFonts.config.allowRuntimeFetching = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: buildSmartflowTheme(),
          home: Scaffold(
            body: QrRepeatFolders(
              folders: const [
                {'document_id': 'DOC-NO-COUNT'},
                {'document_id': 'DOC-ONCE', 'refused': 1, 'last_at': ''},
              ],
              onOpen: (_) {},
            ),
          ),
        ),
      );
      expect(find.text('Refused scans: —'), findsOneWidget);
      expect(find.text('Refused 1 time'), findsOneWidget);
      expect(find.textContaining('Latest: '), findsNothing);
    },
  );

  testWidgets(
    'scans by office give accepted, refused and the refused share, and a missing share is a dash',
    (tester) async {
      await _mount(tester, _Api());
      expect(_card(tester, find.text('Budget Office (BUD)')), [
        'Budget Office (BUD)',
        'Accepted',
        '6',
        'Refused',
        '4',
        'Refused share',
        '40%',
      ]);
      expect(_card(tester, find.text('Accounting Office (ACC)')), [
        'Accounting Office (ACC)',
        'Accepted',
        '6',
        'Refused',
        '1',
        'Refused share',
        '14.3%',
      ]);
      expect(_card(tester, find.text('Treasury Office (TRE)')), [
        'Treasury Office (TRE)',
        'Accepted',
        '0',
        'Refused',
        '0',
        'Refused share',
        '—',
      ]);
    },
  );

  testWidgets(
    'scans per day list each day with its accepted and refused scans',
    (tester) async {
      await _mount(tester, _Api());
      expect(_card(tester, find.text('Nov 18, 2026')), [
        'Nov 18, 2026',
        '9 accepted',
        '3 refused',
        'Nov 17, 2026',
        '3 accepted',
        '2 refused',
      ]);
    },
  );

  testWidgets('a part with nothing in it is left out, not shown as zeros', (
    tester,
  ) async {
    final api = _Api();
    api.answer['by_office'] = [];
    api.answer['daily'] = [];
    api.answer['top_reject_reasons'] = [];
    await _mount(tester, api);
    expect(find.text('Scans by office'), findsNothing);
    expect(find.text('Scans per day'), findsNothing);
    expect(find.text('Why scans were refused'), findsNothing);
    expect(find.text('QR labels on folders still moving'), findsOneWidget);
  });

  testWidgets(
    'a failed refresh keeps the new parts and says they may be out of date',
    (tester) async {
      final api = _Api();
      await _mount(tester, api);
      api.failScans = true;
      await _refresh(tester);
      expect(find.textContaining('they may be stale'), findsOneWidget);
      for (final title in _sectionTitles) {
        expect(find.text(title), findsOneWidget, reason: title);
      }
      api.failScans = false;
      await tester.tap(find.text('Retry QR monitor'));
      await tester.pumpAndSettle();
      expect(find.textContaining('they may be stale'), findsNothing);
      expect(find.text('Scans by office'), findsOneWidget);
    },
  );

  testWidgets(
    'a failed read of another window never shows the earlier window\'s parts',
    (tester) async {
      final api = _Api();
      api.byHours[24] = {
        'summary': {'accepted': 2, 'rejected': 0},
        'events': [],
        'suspicious': [],
        'top_reject_reasons': [],
        'by_office': [],
        'daily': [
          {'day': '2026-11-19', 'accepted': 2, 'rejected': 0},
        ],
        'repeat_folders': [],
        'labels': {
          'active_folders': 7,
          'expired': 0,
          'expiring_30d': 0,
          'basis': 'Folders still moving.',
        },
      };
      await _mount(tester, api);
      expect(find.text('Nov 18, 2026'), findsOneWidget);
      api.failScans = true;
      await tester.tap(find.text('24h'));
      await tester.pumpAndSettle();
      for (final title in _sectionTitles) {
        expect(find.text(title), findsNothing, reason: title);
      }
      expect(find.text('DOC-2026-000321'), findsNothing);
      expect(find.text('Nov 18, 2026'), findsNothing);
      expect(find.text('Retry QR monitor'), findsOneWidget);
      api.failScans = false;
      await tester.tap(find.text('Retry QR monitor'));
      await tester.pumpAndSettle();
      expect(find.text('Nov 19, 2026'), findsOneWidget);
      expect(find.text('Nov 18, 2026'), findsNothing);
      expect(find.text('DOC-2026-000321'), findsNothing);
      expect(
        find.text('No folder was refused three or more times in this period.'),
        findsOneWidget,
      );
      expect(find.text('Scans by office'), findsNothing);
      expect(api.hoursAsked, [48, 24, 24]);
    },
  );

  // The test font is wider than the real one, so "when there is room" needs a wide surface here.
  testWidgets(
    'a day and its figures sit side by side, the figures at the right edge, when there is room',
    (tester) async {
      await _mount(tester, _Api(), width: 900);
      final day = tester.getTopLeft(find.text('Nov 18, 2026'));
      final accepted = tester.getTopLeft(find.text('9 accepted'));
      expect(accepted.dy, day.dy);
      expect(accepted.dx, greaterThan(day.dx));
      // The same right edge as the right-aligned figures of the office cards above it.
      expect(
        tester.getTopRight(find.text('3 refused')).dx,
        tester.getTopRight(find.text('40%')).dx,
      );
    },
  );

  testWidgets(
    'with twice the text size the figures go under the date, a folder ID stays whole and every part fits 320px',
    (tester) async {
      await _mount(tester, _Api(), width: 320, height: 14000, scale: 2);
      final day = tester.getTopLeft(find.text('Nov 18, 2026'));
      final accepted = tester.getTopLeft(find.text('9 accepted'));
      final refused = tester.getTopLeft(find.text('3 refused'));
      expect(accepted.dy, greaterThan(day.dy));
      expect(accepted.dx, day.dx);
      // A pair that is still too long splits between the two figures, never inside one.
      expect(refused.dy, greaterThan(accepted.dy));
      expect(refused.dx, day.dx);
      // The folder ID is one word: it shrinks to fit instead of splitting in the middle. One line of 16 px text at
      // twice the size is about 32 to 40 px tall; split in two it would be 64 or more.
      expect(tester.getSize(find.text('DOC-2026-000321')).height, lessThan(48));
      for (final title in _sectionTitles) {
        expect(find.text(title), findsOneWidget, reason: title);
      }
      expect(tester.takeException(), isNull);
    },
  );

  test('the QR monitor help names the new parts in plain words', () {
    final text = sfHelpGuide(SfHelpPage.adminQrMonitor).steps.join(' ');
    expect(text, contains('QR labels counts the folders still moving'));
    expect(text, contains('Why scans were refused says what went wrong'));
    expect(text, contains('tap it to open its history'));
  });
}
