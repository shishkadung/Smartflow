import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../providers/auth_provider.dart';
import '../../services/smartflow_api.dart';
import '../../theme/smartflow_theme.dart';
import '../../utils/api_error.dart';
import '../../utils/report_metrics.dart';
import '../../widgets/sf_widgets.dart';
import '../staff/clerk_widgets.dart' show SfErrorBanner, SfLoadingCard;

/// What is refused, who is busy, what has been waiting and what runs late, for one month. It is the phone version of
/// the web "Workflow monitoring" panel and reads the same administrator-only report. The figures only describe
/// custody: they do not show that work was completed, payment made or a financial rule met.
class WorkflowMonitoringSection extends StatefulWidget {
  const WorkflowMonitoringSection({super.key, this.reloadKey = 0});

  /// A changed value reads the report again (the page's Refresh report).
  final int reloadKey;

  @override
  State<WorkflowMonitoringSection> createState() =>
      _WorkflowMonitoringSectionState();
}

class _WorkflowMonitoringSectionState extends State<WorkflowMonitoringSection> {
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  late String _month;
  int _request = 0;
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _data;

  bool get _current => mounted && _auth.sessionIdentity == _identity;

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
    _month = DateFormat('yyyy-MM').format(DateTime.now());
    _load();
  }

  @override
  void didUpdateWidget(WorkflowMonitoringSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.reloadKey != widget.reloadKey) _load();
  }

  Future<void> _load() async {
    if (!_current) return;
    final request = ++_request;
    final month = _month;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.workflowAnalytics(month);
      if (!_current || request != _request) return;
      // An answer without its main parts is a failed read, never a month with nothing in it.
      final complete =
          data['rejection'] is Map &&
          data['workload'] is List &&
          data['aging'] is Map;
      setState(() {
        if (complete) {
          _data = data;
        } else {
          _error = 'The portal sent an incomplete answer.';
        }
        _loading = false;
      });
    } catch (error) {
      if (!_current || request != _request) return;
      setState(() {
        _error = apiErrorMessage(error);
        _loading = false;
      });
    }
  }

  Future<void> _pickMonth() async {
    if (!_current || _auth.loggingOut) return;
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.parse('$_month-01'),
      firstDate: DateTime(now.year - 14),
      lastDate: now,
      initialDatePickerMode: DatePickerMode.year,
    );
    if (picked == null || !_current) return;
    final month = DateFormat('yyyy-MM').format(picked);
    if (month == _month) return;
    setState(() {
      _month = month;
      // The figures of another month are never shown while this one loads.
      _data = null;
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return SfFormCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Workflow monitoring',
            style: TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 16,
              color: SfColors.navy,
            ),
          ),
          const SizedBox(height: 10),
          SfNavigationRow(
            icon: Icons.calendar_month_outlined,
            title: reportMonthLabel(_month),
            subtitle: 'Change month',
            onTap: _pickMonth,
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            SfErrorBanner(
              message: data != null
                  ? 'Workflow monitoring refresh failed. $_error Showing the previously loaded figures; they may be out of date.'
                  : 'Workflow monitoring unavailable. $_error Rejection, workload and waiting figures could not be verified.',
            ),
            TextButton(
              onPressed: _loading ? null : _load,
              child: const Text('Retry workflow monitoring'),
            ),
          ],
          if (_loading && data == null) ...[
            const SizedBox(height: 12),
            const SfLoadingCard(),
          ] else if (_loading) ...[
            const SizedBox(height: 12),
            const LinearProgressIndicator(),
          ],
          if (data != null) ..._content(data),
        ],
      ),
    );
  }

  List<Widget> _content(Map<String, dynamic> data) {
    final month = reportMonthLabel(data['month'] ?? _month);
    final rejection = _map(data['rejection']);
    final scans = _map(rejection['scans']);
    final requests = _map(rejection['requests']);
    final scanReasons = _rows(scans['top_reasons']);
    final aging = _map(data['aging']);
    final folders = _map(aging['folders_on_the_way']);
    final waiting = _map(aging['requests_pending']);
    final oldest = folders['oldest_hours'];
    final workload = _rows(data['workload']);
    final delayed = _rows(data['delayed_types']);
    final reasons = _rows(data['delay_reasons']);
    final basis = '${data['basis'] ?? ''}';
    return [
      const SizedBox(height: 16),
      _SectionTitle('Rejection rate · $month'),
      const SizedBox(height: 8),
      _Stat(
        value: _percent(scans['rejection_percent']),
        label: 'of scans refused',
        detail:
            '${_count(scans['rejected'])} of ${_count(scans['total'])} scans',
      ),
      const SizedBox(height: 8),
      _Stat(
        value: _percent(requests['rejection_percent']),
        label: 'of request decisions were declines',
        detail:
            '${_count(requests['rejected'])} of ${_count(requests['decided'])} decisions',
      ),
      const SizedBox(height: 10),
      if (scanReasons.isEmpty)
        const _Muted('No scan was refused this month.')
      else ...[
        const _Muted('Most common reasons a scan was refused:'),
        for (final item in scanReasons)
          _RankedRow(title: '${item['reason']}', value: _count(item['count'])),
      ],
      const SizedBox(height: 18),
      const _SectionTitle('Department workload · right now'),
      if (workload.isEmpty)
        const _Muted('No offices were returned.')
      else
        for (final row in workload)
          _Block(
            title: '${row['office_name']}',
            code: '${row['office_code']}',
            figures: [
              ('Folders on its desk', _count(row['on_desk'])),
              ('Folders on the way to it', _count(row['incoming'])),
              ('Requests waiting', _count(row['pending_requests'])),
            ],
          ),
      const SizedBox(height: 18),
      const _SectionTitle('How long things have been waiting'),
      _Block(
        title: 'Folders sent, not yet received',
        figures: _agingFigures(folders),
      ),
      _Block(
        title: 'Requests not yet answered',
        figures: _agingFigures(waiting),
      ),
      const SizedBox(height: 10),
      _Muted(
        '${oldest == null ? 'No folder is waiting to be received.' : 'The longest-waiting folder was sent ${formatHours(oldest)} ago.'} ${aging['basis'] ?? ''}'
            .trim(),
      ),
      const SizedBox(height: 18),
      _SectionTitle('Most delayed document types · $month'),
      if (delayed.isEmpty)
        const _Muted('No office visit ran past its desk limit this month.')
      else
        for (final item in delayed)
          _RankedRow(
            title: '${item['type']}',
            detail: '(${item['late']} late of ${item['visits']} visits)',
            value: _percent(item['late_percent']),
          ),
      const SizedBox(height: 18),
      _SectionTitle('Reasons staff gave for delays · $month'),
      if (reasons.isEmpty)
        const _Muted('No delay reason was recorded this month.')
      else
        for (final item in reasons)
          _RankedRow(
            title: '${item['reason']}',
            detail:
                '(${item['folders']} ${item['folders'] == 1 ? 'folder' : 'folders'})',
            value: _count(item['count']),
          ),
      if (basis.isNotEmpty)
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          dense: true,
          title: const Text(
            'How these are counted',
            style: TextStyle(fontSize: 14),
          ),
          childrenPadding: const EdgeInsets.only(bottom: 8),
          expandedCrossAxisAlignment: CrossAxisAlignment.start,
          children: [_Muted(basis)],
        ),
    ];
  }
}

List<(String, String)> _agingFigures(Map<String, dynamic> buckets) => [
  ('Under 24 hours', _count(buckets['under_24h'])),
  ('1 to 3 days', _count(buckets['one_to_three_days'])),
  ('Over 3 days', _count(buckets['over_three_days'])),
];

Map<String, dynamic> _map(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

List<Map<String, dynamic>> _rows(Object? value) => [
  if (value is List)
    for (final item in value)
      if (item is Map) Map<String, dynamic>.from(item),
];

/// A figure the report did not send is shown as a dash, never as a zero.
String _count(Object? value) => value is num ? reportNumber(value) : '—';

String _percent(Object? value) {
  final number = value is num ? value : num.tryParse('${value ?? ''}');
  return number == null ? '—' : '${reportNumber(number)}%';
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    child: Text(
      text,
      style: const TextStyle(
        fontWeight: FontWeight.w700,
        fontSize: 15,
        color: SfColors.navy,
        height: 1.3,
      ),
    ),
  );
}

class _Muted extends StatelessWidget {
  const _Muted(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(fontSize: 14, color: SfColors.muted, height: 1.4),
  );
}

/// One headline figure with the sentence that says what it counts.
class _Stat extends StatelessWidget {
  const _Stat({required this.value, required this.label, required this.detail});

  final String value;
  final String label;
  final String detail;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: SfColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 24,
              color: SfColors.navy,
            ),
          ),
          Text(label, style: const TextStyle(fontSize: 16, height: 1.35)),
          Text(
            detail,
            style: const TextStyle(
              fontSize: 14,
              color: SfColors.muted,
              height: 1.35,
            ),
          ),
        ],
      ),
    ),
  );
}

/// A name or reason on the left, how many on the right. Rows arrive already ordered by the report.
class _RankedRow extends StatelessWidget {
  const _RankedRow({required this.title, required this.value, this.detail});

  final String title;
  final String value;
  final String? detail;

  @override
  Widget build(BuildContext context) {
    final text = Text.rich(
      TextSpan(
        children: [
          TextSpan(text: title),
          if (detail != null)
            TextSpan(
              text: ' $detail',
              style: const TextStyle(fontSize: 14, color: SfColors.muted),
            ),
        ],
      ),
      style: const TextStyle(fontSize: 16, height: 1.35),
    );
    final number = Text(
      value,
      style: const TextStyle(
        fontWeight: FontWeight.w700,
        fontSize: 16,
        color: SfColors.navy,
      ),
    );
    // From 1.5 times larger text the number goes under the words, so a long word such as "Disbursement" keeps the
    // full width of the screen instead of being split in the middle.
    final large = MediaQuery.textScalerOf(context).scale(16) >= 24;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: large
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [text, const SizedBox(height: 2), number],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: text),
                const SizedBox(width: 12),
                number,
              ],
            ),
    );
  }
}

/// A titled group of labelled figures, one per line so large text never squeezes them side by side.
class _Block extends StatelessWidget {
  const _Block({required this.title, required this.figures, this.code});

  final String title;
  final String? code;
  final List<(String, String)> figures;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(top: 12),
    padding: const EdgeInsets.only(top: 10),
    decoration: const BoxDecoration(
      border: Border(top: BorderSide(color: SfColors.border)),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text.rich(
          TextSpan(
            children: [
              TextSpan(
                text: title,
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              if (code != null)
                TextSpan(
                  text: ' ($code)',
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    color: SfColors.navy,
                  ),
                ),
            ],
          ),
          style: const TextStyle(fontSize: 16, height: 1.35),
        ),
        const SizedBox(height: 4),
        for (final figure in figures)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    figure.$1,
                    style: const TextStyle(
                      fontSize: 14,
                      color: SfColors.muted,
                      height: 1.35,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Text(
                  figure.$2,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
          ),
      ],
    ),
  );
}
