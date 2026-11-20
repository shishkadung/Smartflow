import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/admin/workflow_monitoring.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';

// The phone Workflow monitoring section (REVISION-TODO B4) has the same parts, wording and honesty rules as the web
// panel: refused scans and declined requests, office workload, waiting time, late document types and delay reasons.

const _basis =
    'Custody-monitoring figures only. They do not show that work was completed, payment made or financial rules met.';
const _agingBasis =
    'Hours since the folder was sent (not yet received) or the request was made (not yet answered), measured now.';
const _moved =
    'The document moved since you opened it. Refresh and review its current location.';
const _onlyReceiver = 'Only the selected receiving office can confirm receipt.';
const _incomplete = 'Supporting papers incomplete or missing';

String _thisMonth() => DateFormat('yyyy-MM').format(DateTime.now());

String _lastYearMonth() {
  final now = DateTime.now();
  return DateFormat('yyyy-MM').format(DateTime(now.year - 1, now.month));
}

String _label(String month) =>
    DateFormat('MMMM yyyy').format(DateTime.parse('$month-01'));

Map<String, dynamic> _workflow(
  String month, {
  int rejected = 6,
  int total = 40,
}) => {
  'success': true,
  'generated_at': '2026-11-18 09:00:00',
  'month': month,
  'rejection': {
    'scans': {
      'total': total,
      'rejected': rejected,
      'rejection_percent': total == 0
          ? null
          : (rejected * 1000 / total).round() / 10,
      'top_reasons': rejected == 0
          ? []
          : [
              {'reason': _moved, 'count': rejected - 2},
              {'reason': _onlyReceiver, 'count': 2},
            ],
    },
    'requests': {'decided': 8, 'rejected': 2, 'rejection_percent': 25.0},
  },
  'workload': [
    {
      'office_id': 1,
      'office_code': 'ENG',
      'office_name': 'Engineering Office',
      'on_desk': 3,
      'incoming': 0,
      'pending_requests': 1,
    },
    {
      'office_id': 2,
      'office_code': 'BUD',
      'office_name': 'Budget Office',
      'on_desk': 5,
      'incoming': 2,
      'pending_requests': 4,
    },
  ],
  'aging': {
    'basis': _agingBasis,
    'folders_on_the_way': {
      'under_24h': 1,
      'one_to_three_days': 1,
      'over_three_days': 2,
      'oldest_hours': 100,
    },
    'requests_pending': {
      'under_24h': 2,
      'one_to_three_days': 0,
      'over_three_days': 1,
    },
  },
  'delayed_types': [
    {
      'type': 'Disbursement Voucher',
      'visits': 12,
      'late': 5,
      'late_percent': 41.7,
    },
  ],
  'delay_reasons': [
    {
      'reason_code': 'incomplete_documents',
      'reason': _incomplete,
      'count': 4,
      'folders': 3,
    },
    {
      'reason_code': 'waiting_signature',
      'reason': 'Waiting for a signature',
      'count': 1,
      'folders': 1,
    },
  ],
  'basis': _basis,
};

/// A month in which nothing happened: no scans, no pending work, no late visits.
Map<String, dynamic> _quiet(String month) => {
  'success': true,
  'month': month,
  'rejection': {
    'scans': {
      'total': 0,
      'rejected': 0,
      'rejection_percent': null,
      'top_reasons': [],
    },
    'requests': {'decided': 0, 'rejected': 0, 'rejection_percent': null},
  },
  'workload': [],
  'aging': {
    'basis': _agingBasis,
    'folders_on_the_way': {
      'under_24h': 0,
      'one_to_three_days': 0,
      'over_three_days': 0,
      'oldest_hours': null,
    },
    'requests_pending': {
      'under_24h': 0,
      'one_to_three_days': 0,
      'over_three_days': 0,
    },
  },
  'delayed_types': [],
  'delay_reasons': [],
  'basis': _basis,
};

class _Api extends SmartflowApi {
  _Api() : super(ApiClient());
  final months = <String>[];
  Future<Map<String, dynamic>> Function(String month)? read;

  @override
  Future<Map<String, dynamic>> workflowAnalytics(String month) {
    months.add(month);
    return read?.call(month) ?? Future.value(_workflow(month));
  }
}

class _Auth extends AuthProvider {
  _Auth(this.fixture);
  final _Api fixture;
  Object identity = Object();
  @override
  Object get sessionIdentity => identity;
  @override
  SmartflowApi get api => fixture;
  @override
  AppUser get user => const AppUser(
    id: 101,
    name: 'Report reviewer',
    username: 'report.reviewer',
    role: 'admin',
    officeId: 4,
    officeName: 'Accounting Office',
    officeCode: 'ACC',
  );
}

Future<ValueNotifier<int>> _mount(
  WidgetTester tester,
  _Api api, {
  _Auth? auth,
  double width = 400,
  double height = 4000,
  double scale = 1,
  bool settle = true,
}) async {
  GoogleFonts.config.allowRuntimeFetching = false;
  tester.view.physicalSize = Size(width, height);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final owner = auth ?? _Auth(api);
  addTearDown(owner.dispose);
  final reload = ValueNotifier<int>(0);
  addTearDown(reload.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: owner,
      child: MaterialApp(
        theme: buildSmartflowTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: Scaffold(
          body: ValueListenableBuilder<int>(
            valueListenable: reload,
            builder: (_, key, _) =>
                ListView(children: [WorkflowMonitoringSection(reloadKey: key)]),
          ),
        ),
      ),
    ),
  );
  if (settle) {
    await tester.pumpAndSettle();
  } else {
    await tester.pump();
  }
  return reload;
}

/// Frames for a read that has not finished: the loading card animates for ever, so nothing can "settle".
Future<void> _frames(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
  await tester.pump(const Duration(milliseconds: 500));
}

/// Opens the month picker, chooses the same month a year earlier and confirms.
Future<void> _pickLastYear(WidgetTester tester) async {
  await tester.tap(find.text('Change month'));
  await _frames(tester);
  await tester.tap(find.text('${DateTime.now().year - 1}'));
  await _frames(tester);
  await tester.tap(find.text('OK'));
  await _frames(tester);
}

String _text(Text widget) =>
    widget.data ??
    widget.textSpan?.toPlainText(includeSemanticsLabels: false) ??
    '';

/// Every line of text in the block (card, row group or ranked row) that holds [title].
List<String> _around(WidgetTester tester, String title) {
  final column = find
      .ancestor(of: find.text(title), matching: find.byType(Column))
      .first;
  return tester
      .widgetList<Text>(
        find.descendant(of: column, matching: find.byType(Text)),
      )
      .map(_text)
      .toList();
}

/// The number printed at the end of the row that starts with [title].
String _valueOf(WidgetTester tester, String title) {
  final row = find
      .ancestor(of: find.text(title), matching: find.byType(Row))
      .first;
  return _text(
    tester
        .widgetList<Text>(find.descendant(of: row, matching: find.byType(Text)))
        .last,
  );
}

void main() {
  testWidgets(
    'shows rejection, workload, waiting time, late types and delay reasons in the web wording',
    (tester) async {
      final api = _Api();
      await _mount(tester, api);
      final month = _label(_thisMonth());
      // One read for the current month, and nothing else is requested.
      expect(api.months, [_thisMonth()]);
      expect(find.text('Workflow monitoring'), findsOneWidget);
      expect(find.text(month), findsOneWidget);
      expect(find.text('Change month'), findsOneWidget);

      expect(find.text('Rejection rate · $month'), findsOneWidget);
      expect(_around(tester, 'of scans refused'), [
        '15%',
        'of scans refused',
        '6 of 40 scans',
      ]);
      expect(_around(tester, 'of request decisions were declines'), [
        '25%',
        'of request decisions were declines',
        '2 of 8 decisions',
      ]);
      expect(
        find.text('Most common reasons a scan was refused:'),
        findsOneWidget,
      );
      expect(_valueOf(tester, _moved), '4');
      expect(_valueOf(tester, _onlyReceiver), '2');
      expect(find.text('No scan was refused this month.'), findsNothing);

      expect(find.text('Department workload · right now'), findsOneWidget);
      expect(_around(tester, 'Engineering Office (ENG)'), [
        'Engineering Office (ENG)',
        'Folders on its desk',
        '3',
        'Folders on the way to it',
        '0',
        'Requests waiting',
        '1',
      ]);
      expect(_around(tester, 'Budget Office (BUD)'), [
        'Budget Office (BUD)',
        'Folders on its desk',
        '5',
        'Folders on the way to it',
        '2',
        'Requests waiting',
        '4',
      ]);

      expect(find.text('How long things have been waiting'), findsOneWidget);
      expect(_around(tester, 'Folders sent, not yet received'), [
        'Folders sent, not yet received',
        'Under 24 hours',
        '1',
        '1 to 3 days',
        '1',
        'Over 3 days',
        '2',
      ]);
      expect(_around(tester, 'Requests not yet answered'), [
        'Requests not yet answered',
        'Under 24 hours',
        '2',
        '1 to 3 days',
        '0',
        'Over 3 days',
        '1',
      ]);
      expect(
        find.text(
          'The longest-waiting folder was sent 100 h (4.2 days) ago. $_agingBasis',
        ),
        findsOneWidget,
      );

      expect(find.text('Most delayed document types · $month'), findsOneWidget);
      expect(
        _valueOf(tester, 'Disbursement Voucher (5 late of 12 visits)'),
        '41.7%',
      );
      expect(
        find.text('Reasons staff gave for delays · $month'),
        findsOneWidget,
      );
      expect(_valueOf(tester, '$_incomplete (3 folders)'), '4');
      expect(_valueOf(tester, 'Waiting for a signature (1 folder)'), '1');
      expect(
        find.text('No office visit ran past its desk limit this month.'),
        findsNothing,
      );
      expect(
        find.text('No delay reason was recorded this month.'),
        findsNothing,
      );

      // How the figures are counted is one tap away, with the server's own sentence.
      expect(find.text(_basis), findsNothing);
      await tester.ensureVisible(find.text('How these are counted'));
      await tester.tap(find.text('How these are counted'));
      await tester.pumpAndSettle();
      expect(find.text(_basis), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'a month with nothing to report says so, and a missing percentage is a dash, never zero',
    (tester) async {
      final api = _Api()..read = (month) async => _quiet(month);
      await _mount(tester, api);
      expect(find.text('No scan was refused this month.'), findsOneWidget);
      expect(
        find.text('Most common reasons a scan was refused:'),
        findsNothing,
      );
      expect(_around(tester, 'of scans refused'), [
        '—',
        'of scans refused',
        '0 of 0 scans',
      ]);
      expect(_around(tester, 'of request decisions were declines'), [
        '—',
        'of request decisions were declines',
        '0 of 0 decisions',
      ]);
      expect(find.text('No offices were returned.'), findsOneWidget);
      expect(
        find.text('No folder is waiting to be received. $_agingBasis'),
        findsOneWidget,
      );
      expect(
        find.text('No office visit ran past its desk limit this month.'),
        findsOneWidget,
      );
      expect(
        find.text('No delay reason was recorded this month.'),
        findsOneWidget,
      );
      expect(find.textContaining('unavailable'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('a figure the report did not send is a dash, never a zero', (
    tester,
  ) async {
    final api = _Api()
      ..read = (month) async {
        final data = _workflow(month);
        ((data['rejection'] as Map)['scans'] as Map).remove('rejected');
        ((data['workload'] as List).first as Map).remove('pending_requests');
        ((data['aging'] as Map)['requests_pending'] as Map).remove(
          'over_three_days',
        );
        return data;
      };
    await _mount(tester, api);
    expect(_around(tester, 'of scans refused'), [
      '15%',
      'of scans refused',
      '— of 40 scans',
    ]);
    expect(_around(tester, 'Engineering Office (ENG)'), [
      'Engineering Office (ENG)',
      'Folders on its desk',
      '3',
      'Folders on the way to it',
      '0',
      'Requests waiting',
      '—',
    ]);
    expect(_around(tester, 'Requests not yet answered'), [
      'Requests not yet answered',
      'Under 24 hours',
      '2',
      '1 to 3 days',
      '0',
      'Over 3 days',
      '—',
    ]);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'a failed first read is unavailable with a working retry, not zeros',
    (tester) async {
      final api = _Api()
        ..read = (_) async => throw ApiException('Controlled workflow failure');
      await _mount(tester, api);
      expect(
        find.text(
          'Workflow monitoring unavailable. Controlled workflow failure Rejection, workload and waiting figures could not be verified.',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('of scans refused'), findsNothing);
      expect(find.textContaining('0 of 0'), findsNothing);
      expect(find.text('No scan was refused this month.'), findsNothing);
      // The month can still be changed while the page is unavailable.
      expect(find.text('Change month'), findsOneWidget);

      api.read = null;
      await tester.ensureVisible(find.text('Retry workflow monitoring'));
      await tester.tap(find.text('Retry workflow monitoring'));
      await tester.pumpAndSettle();
      expect(api.months, [_thisMonth(), _thisMonth()]);
      expect(find.textContaining('unavailable'), findsNothing);
      expect(find.text('Retry workflow monitoring'), findsNothing);
      expect(find.text('of scans refused'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'a failed refresh keeps the figures already read and labels them as possibly out of date',
    (tester) async {
      final api = _Api();
      final reload = await _mount(tester, api);
      expect(find.text('of scans refused'), findsOneWidget);
      api.read = (_) async => throw ApiException('Controlled refresh failure');
      reload.value++;
      await tester.pumpAndSettle();
      expect(api.months, [_thisMonth(), _thisMonth()]);
      expect(
        find.text(
          'Workflow monitoring refresh failed. Controlled refresh failure Showing the previously loaded figures; they may be out of date.',
        ),
        findsOneWidget,
      );
      expect(_around(tester, 'of scans refused'), [
        '15%',
        'of scans refused',
        '6 of 40 scans',
      ]);
      expect(find.textContaining('could not be verified'), findsNothing);

      // A later successful refresh clears the warning.
      api.read = null;
      await tester.ensureVisible(find.text('Retry workflow monitoring'));
      await tester.tap(find.text('Retry workflow monitoring'));
      await tester.pumpAndSettle();
      expect(find.textContaining('refresh failed'), findsNothing);
      expect(find.text('of scans refused'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'an answer without its main parts is unavailable, not an empty month',
    (tester) async {
      final api = _Api()
        ..read = (month) async => {
          'success': true,
          'month': month,
          'basis': _basis,
        };
      await _mount(tester, api);
      expect(
        find.text(
          'Workflow monitoring unavailable. The portal sent an incomplete answer. Rejection, workload and waiting figures could not be verified.',
        ),
        findsOneWidget,
      );
      expect(find.text('No scan was refused this month.'), findsNothing);
      expect(
        find.text('No delay reason was recorded this month.'),
        findsNothing,
      );
      expect(find.text('How these are counted'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'choosing another month reads that month and never shows the earlier figures while it loads',
    (tester) async {
      final api = _Api();
      await _mount(tester, api);
      expect(find.text('6 of 40 scans'), findsOneWidget);
      final later = Completer<Map<String, dynamic>>();
      api.read = (_) => later.future;
      await _pickLastYear(tester);
      expect(api.months, [_thisMonth(), _lastYearMonth()]);
      // The month row shows the month asked for, and nothing from the earlier month remains on screen.
      expect(find.text(_label(_lastYearMonth())), findsOneWidget);
      expect(find.text('6 of 40 scans'), findsNothing);
      expect(find.text('of scans refused'), findsNothing);
      expect(find.text('Workflow monitoring unavailable.'), findsNothing);

      later.complete(_workflow(_lastYearMonth(), rejected: 1, total: 10));
      await tester.pumpAndSettle();
      expect(
        find.text('Rejection rate · ${_label(_lastYearMonth())}'),
        findsOneWidget,
      );
      expect(_around(tester, 'of scans refused'), [
        '10%',
        'of scans refused',
        '1 of 10 scans',
      ]);
      expect(find.text('6 of 40 scans'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'a failed read of another month never falls back to the earlier month',
    (tester) async {
      final api = _Api();
      await _mount(tester, api);
      expect(find.text('6 of 40 scans'), findsOneWidget);
      api.read = (_) async => throw ApiException('Controlled month failure');
      await _pickLastYear(tester);
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Workflow monitoring unavailable.'),
        findsOneWidget,
      );
      expect(find.textContaining('could not be verified'), findsOneWidget);
      expect(find.text('6 of 40 scans'), findsNothing);
      expect(find.text('of scans refused'), findsNothing);

      // Retrying asks for the month shown, not the one before it.
      api.read = null;
      await tester.ensureVisible(find.text('Retry workflow monitoring'));
      await tester.tap(find.text('Retry workflow monitoring'));
      await tester.pumpAndSettle();
      expect(api.months, [_thisMonth(), _lastYearMonth(), _lastYearMonth()]);
      expect(
        find.text('Rejection rate · ${_label(_lastYearMonth())}'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'an older answer never replaces the month that was asked for last',
    (tester) async {
      final api = _Api();
      final first = Completer<Map<String, dynamic>>();
      final second = Completer<Map<String, dynamic>>();
      final waiting = [first, second];
      api.read = (_) => waiting.removeAt(0).future;
      await _mount(tester, api, settle: false);
      await _pickLastYear(tester);
      expect(api.months, [_thisMonth(), _lastYearMonth()]);

      second.complete(_workflow(_lastYearMonth(), rejected: 1, total: 10));
      await tester.pump();
      expect(find.text('1 of 10 scans'), findsOneWidget);

      // The first read finishes late; its figures belong to a month that is no longer shown.
      first.complete(_workflow(_thisMonth()));
      await tester.pump();
      await tester.pump();
      expect(find.text('1 of 10 scans'), findsOneWidget);
      expect(find.text('6 of 40 scans'), findsNothing);
      expect(
        find.text('Rejection rate · ${_label(_lastYearMonth())}'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('an answer that arrives after the sign-in changed is ignored', (
    tester,
  ) async {
    final api = _Api();
    final pending = Completer<Map<String, dynamic>>();
    api.read = (_) => pending.future;
    final auth = _Auth(api);
    await _mount(tester, api, auth: auth, settle: false);
    auth.identity = Object();
    pending.complete(_workflow(_thisMonth()));
    await tester.pump();
    await tester.pump();
    expect(find.text('of scans refused'), findsNothing);
    expect(find.textContaining('unavailable'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the figures fit 320px with doubled text', (tester) async {
    final api = _Api();
    await _mount(tester, api, width: 320, height: 12000, scale: 2);
    expect(find.text('of scans refused'), findsOneWidget);
    expect(find.text('Budget Office (BUD)'), findsOneWidget);
    expect(find.text('Waiting for a signature (1 folder)'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a ranked number sits beside its words at normal text size', (
    tester,
  ) async {
    await _mount(tester, _Api());
    final words = tester.getTopLeft(
      find.text('Disbursement Voucher (5 late of 12 visits)'),
    );
    final number = tester.getTopLeft(find.text('41.7%'));
    expect(number.dx, greaterThan(words.dx));
    expect((number.dy - words.dy).abs(), lessThan(6));
  });

  testWidgets(
    'at large text a ranked number goes under its words, so a long word is not split',
    (tester) async {
      await _mount(tester, _Api(), width: 360, height: 12000, scale: 2);
      final words = find.text('Disbursement Voucher (5 late of 12 visits)');
      final number = find.text('41.7%');
      expect(number, findsOneWidget);
      expect(
        tester.getTopLeft(number).dy,
        greaterThanOrEqualTo(tester.getBottomLeft(words).dy),
      );
      expect(tester.getTopLeft(number).dx, tester.getTopLeft(words).dx);
      // The words use the width of the card, not the narrow width that would be left beside a number.
      expect(tester.getSize(words).width, greaterThan(200));
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('the unavailable and empty states fit 320px with doubled text', (
    tester,
  ) async {
    final api = _Api()
      ..read = (_) async => throw ApiException('Controlled workflow failure');
    await _mount(tester, api, width: 320, height: 12000, scale: 2);
    expect(
      find.textContaining('Workflow monitoring unavailable.'),
      findsOneWidget,
    );
    expect(find.text('Retry workflow monitoring'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('an empty month fits 320px with doubled text', (tester) async {
    final api = _Api()..read = (month) async => _quiet(month);
    await _mount(tester, api, width: 320, height: 12000, scale: 2);
    expect(find.text('No scan was refused this month.'), findsOneWidget);
    expect(
      find.text('No office visit ran past its desk limit this month.'),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });
}
