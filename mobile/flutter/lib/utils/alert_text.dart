import 'package:intl/intl.dart';

import 'format_time.dart';

/// Plain wording for the technical lines the server puts on an alert card.
///
/// The server writes rules like "Max IN dwell · 48h". Staff read "Allowed time at office: 48h" more easily, so the
/// card translates the known rules and leaves anything else exactly as received.
String plainThresholdRule(String rule) {
  final match = RegExp(
    r'^(Max IN dwell|OUT unconfirmed)\s*·\s*(.+)$',
  ).firstMatch(rule);
  if (match == null) return rule;
  final limit = match.group(2)!;
  return match.group(1) == 'Max IN dwell'
      ? 'Allowed time at office: $limit'
      : 'Allowed time to confirm receipt: $limit';
}

/// The detail line already says "(due ...)" for time-limit alerts, so a second raw "Deadline:" line only repeats it.
bool detailAlreadyShowsDeadline(String detail) =>
    RegExp(r'\bdue\b', caseSensitive: false).hasMatch(detail);

/// The server's alert sentence in the words the screens use everywhere else.
String plainAlertDetail(String detail) => detail
    .replaceAll('Marked OUT', 'Sent')
    .replaceAll('no receive scan', 'receipt not recorded')
    .replaceAll('OUT from', 'Sent from')
    .replaceAll('IN at', 'Received at');

/// "Over the 48-hour limit (due …)" without the office the card already names, so the office is said once.
String alertDetailWithoutOffice(String detail, String office) {
  if (office.isEmpty) return detail;
  final trimmed = detail
      .replaceFirst('At $office · ', '')
      .replaceFirst('Sent from $office · ', '');
  if (trimmed == detail || trimmed.isEmpty) return detail;
  return '${trimmed[0].toUpperCase()}${trimmed.substring(1)}';
}

/// How late an overdue folder is, in plain words ("3 days late"); empty when the server did not say.
String alertLateLabel(Map<String, dynamic> alert) {
  if (alert['kind'] != 'delayed') return '';
  final until = num.tryParse('${alert['hours_until_due'] ?? ''}');
  if (until == null || until >= 0) return '';
  final late = (-until).ceil();
  if (late >= 24) {
    final days = late ~/ 24;
    return '$days ${days == 1 ? 'day' : 'days'} late';
  }
  return '$late ${late == 1 ? 'hour' : 'hours'} late';
}

/// Most urgent first inside a kind: the longest overdue, the soonest due, the longest waiting for a receipt.
num alertUrgency(Map<String, dynamic> alert) {
  if (alert['kind'] == 'unconfirmed') {
    return -(num.tryParse('${alert['hours_pending'] ?? ''}') ?? 0);
  }
  return num.tryParse('${alert['hours_until_due'] ?? ''}') ?? 0;
}

/// "Oct 25, 2026 · 1:39 PM", as the web Alerts table writes a due time; the raw text when it is not a date.
String alertDueText(String raw) {
  final at = parseSmartflowDateTime(raw);
  return at == null ? raw : DateFormat('MMM d, y · h:mm a').format(at);
}
