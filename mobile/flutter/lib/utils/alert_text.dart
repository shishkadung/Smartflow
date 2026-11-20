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
