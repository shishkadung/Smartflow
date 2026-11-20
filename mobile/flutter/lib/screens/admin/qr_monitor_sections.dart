import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../theme/smartflow_theme.dart';
import '../../utils/format_time.dart';
import '../../utils/report_metrics.dart';
import '../../widgets/sf_widgets.dart';

/// The parts of the QR monitor that answer the panel's "strengthen the QR monitor": why scans were refused (in plain
/// words, with what to do), folders refused again and again, scans by office and by day, and the state of the printed
/// labels. They are the phone version of the web monitor (`AdminQrMonitorPage.jsx`) and read the same `audit-scans.php`
/// answer. Read only: nothing here records or changes anything.

/// Rows of one part of the answer. Anything that is not an object is ignored, so one odd entry never hides the rest.
List<Map<String, dynamic>> qrMonitorRows(Object? value) => [
  if (value is List)
    for (final item in value)
      if (item is Map) Map<String, dynamic>.from(item),
];

num? _number(Object? value) =>
    value is num ? value : num.tryParse('${value ?? ''}');

/// A figure the portal did not send is a dash, never a zero.
String qrCount(Object? value) {
  final number = _number(value);
  return number == null ? '—' : reportNumber(number);
}

String qrPercent(Object? value) {
  final number = _number(value);
  return number == null ? '—' : '${reportNumber(number)}%';
}

/// `2026-10-12` becomes `Oct 12, 2026`. A value that is not a plain date is shown as it came, and an empty one as a dash.
String qrDayLabel(Object? raw) {
  final text = '${raw ?? ''}'.trim();
  final match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(text);
  if (match == null) return text.isEmpty ? '—' : text;
  final date = DateTime(
    int.parse(match[1]!),
    int.parse(match[2]!),
    int.parse(match[3]!),
  );
  return DateFormat('MMM d, y').format(date);
}

/// The refusal reason in plain words. An older portal sends only the code, so `wrong_office` reads `Wrong office`
/// instead of showing the code itself.
String qrReasonLabel(Map<String, dynamic> reason) {
  final label = '${reason['label'] ?? ''}'.trim();
  if (label.isNotEmpty) return label;
  final code = '${reason['code'] ?? ''}'.trim();
  if (code.isEmpty) return 'Reason not recorded';
  final words = code.replaceAll('_', ' ');
  return '${words[0].toUpperCase()}${words.substring(1)}';
}

/// Why scans were refused, most common first, each with what the person at the desk should do about it.
class QrRefusalReasons extends StatelessWidget {
  const QrRefusalReasons({super.key, required this.reasons});

  final List<Map<String, dynamic>> reasons;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _SectionTitle('Why scans were refused'),
      const SizedBox(height: 8),
      SfFormCard(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < reasons.length; i++) ...[
              if (i > 0) const Divider(height: 20, color: SfColors.border),
              _ReasonRow(reasons[i]),
            ],
          ],
        ),
      ),
    ],
  );
}

class _ReasonRow extends StatelessWidget {
  const _ReasonRow(this.reason);

  final Map<String, dynamic> reason;

  @override
  Widget build(BuildContext context) {
    final label = qrReasonLabel(reason);
    final advice = '${reason['advice'] ?? ''}'.trim();
    final count = qrCount(reason['count']);
    return Semantics(
      container: true,
      excludeSemantics: true,
      label:
          '$label, $count ${count == '1' ? 'scan' : 'scans'}.${advice.isEmpty ? '' : ' $advice'}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 16,
                    height: 1.35,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SfStatusPill(label: count, tone: SfPillTone.warning),
            ],
          ),
          if (advice.isNotEmpty) ...[const SizedBox(height: 2), _Muted(advice)],
        ],
      ),
    );
  }
}

/// Folders refused three or more times in the window. An empty list is a finished check that found none; a part the
/// portal did not send at all is not shown (the screen passes nothing in that case). Opening one shows its history.
class QrRepeatFolders extends StatelessWidget {
  const QrRepeatFolders({
    super.key,
    required this.folders,
    required this.onOpen,
  });

  final List<Map<String, dynamic>> folders;
  final void Function(String documentId) onOpen;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _SectionTitle('Folders refused three or more times'),
      const SizedBox(height: 4),
      const _Muted(
        'Often a damaged label or a folder sent to the wrong office.',
      ),
      const SizedBox(height: 8),
      if (folders.isEmpty)
        const _Muted(
          'No folder was refused three or more times in this period.',
        )
      else
        for (final folder in folders)
          _RepeatFolderTile(folder: folder, onOpen: onOpen),
    ],
  );
}

class _RepeatFolderTile extends StatelessWidget {
  const _RepeatFolderTile({required this.folder, required this.onOpen});

  final Map<String, dynamic> folder;
  final void Function(String documentId) onOpen;

  @override
  Widget build(BuildContext context) {
    final id = '${folder['document_id'] ?? ''}';
    final refused = _number(folder['refused']);
    final latest = '${folder['last_at'] ?? ''}';
    final card = SfFormCard(
      padding: EdgeInsets.zero,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // The folder ID is one word: at large text it shrinks to fit rather than split in the middle.
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(
                      id.isNotEmpty ? id : '—',
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                        color: SfColors.ink,
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    refused == null
                        ? 'Refused scans: —'
                        : 'Refused ${reportNumber(refused)} ${refused == 1 ? 'time' : 'times'}',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: SfColors.countInk(refused, live: SfColors.red),
                    ),
                  ),
                  if (latest.isNotEmpty)
                    Text(
                      'Latest: ${formatMovementListTime(latest)}',
                      style: const TextStyle(
                        fontSize: 14,
                        color: SfColors.muted,
                        height: 1.4,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Tooltip(
              message: 'Open full history for $id',
              child: const Icon(Icons.chevron_right, color: SfColors.muted),
            ),
          ],
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: id.isEmpty
          ? card
          : Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => onOpen(id),
                borderRadius: BorderRadius.circular(12),
                child: card,
              ),
            ),
    );
  }
}

/// Accepted and refused scans for each office in the window.
class QrScansByOffice extends StatelessWidget {
  const QrScansByOffice({super.key, required this.offices});

  final List<Map<String, dynamic>> offices;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _SectionTitle('Scans by office'),
      const SizedBox(height: 8),
      for (final row in offices)
        _FigureCard(
          title: '${row['office_name'] ?? ''}',
          code: '${row['office_code'] ?? ''}',
          figures: [
            _Figure('Accepted', qrCount(row['accepted'])),
            _Figure('Refused', qrCount(row['rejected'])),
            _Figure('Refused share', qrPercent(row['rejected_percent'])),
          ],
        ),
    ],
  );
}

/// Accepted and refused scans for each day in the window, newest first, as the portal sends them.
class QrScansPerDay extends StatelessWidget {
  const QrScansPerDay({super.key, required this.days});

  final List<Map<String, dynamic>> days;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _SectionTitle('Scans per day'),
      const SizedBox(height: 8),
      SfFormCard(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < days.length; i++) ...[
              if (i > 0) const Divider(height: 20, color: SfColors.border),
              _DayRow(days[i]),
            ],
          ],
        ),
      ),
    ],
  );
}

/// The printed QR labels on folders that are still moving. A label lasts 180 days and does not renew itself, so an
/// expired one is refused at the desk until a new one is printed.
class QrLabelStatus extends StatelessWidget {
  const QrLabelStatus({super.key, required this.labels});

  final Map<String, dynamic> labels;

  @override
  Widget build(BuildContext context) {
    final basis = '${labels['basis'] ?? ''}'.trim();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _SectionTitle('QR labels on folders still moving'),
        const SizedBox(height: 8),
        _FigureCard(
          figures: [
            _Figure(
              'Expired, reprint',
              qrCount(labels['expired']),
              color: SfColors.countInk(labels['expired'], live: SfColors.red),
            ),
            _Figure(
              'Expire within 30 days',
              qrCount(labels['expiring_30d']),
              color: SfColors.countInk(
                labels['expiring_30d'],
                live: SfColors.red,
              ),
            ),
            _Figure('Folders still moving', qrCount(labels['active_folders'])),
          ],
        ),
        if (basis.isNotEmpty) _Muted(basis),
      ],
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    child: Text(
      text,
      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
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

/// One labelled figure of a card.
class _Figure {
  const _Figure(this.label, this.value, {this.color});

  final String label;
  final String value;
  final Color? color;
}

/// A card with an optional title and one labelled figure per line, so large text never squeezes them side by side.
class _FigureCard extends StatelessWidget {
  const _FigureCard({this.title, this.code, required this.figures});

  final String? title;
  final String? code;
  final List<_Figure> figures;

  @override
  Widget build(BuildContext context) {
    final name = title?.trim() ?? '';
    final shownCode = code?.trim() ?? '';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: MergeSemantics(
        child: SfFormCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (title != null)
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: name.isEmpty ? '—' : name,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      if (shownCode.isNotEmpty)
                        TextSpan(
                          text: ' ($shownCode)',
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            color: SfColors.navy,
                          ),
                        ),
                    ],
                  ),
                  style: const TextStyle(fontSize: 16, height: 1.35),
                ),
              for (var i = 0; i < figures.length; i++)
                Padding(
                  padding: EdgeInsets.only(
                    top: i == 0 && title == null ? 0 : 6,
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(
                          figures[i].label,
                          style: const TextStyle(
                            fontSize: 14,
                            color: SfColors.muted,
                            height: 1.35,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Text(
                        figures[i].value,
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: figures[i].color ?? SfColors.ink,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One day: the date, then how many scans were accepted and refused. The figures sit at the right of the date when
/// there is room. With larger text or a narrow screen they drop under the date, and a pair that is still too long
/// splits between the two figures, never in the middle of one.
class _DayRow extends StatelessWidget {
  const _DayRow(this.day);

  final Map<String, dynamic> day;

  @override
  Widget build(BuildContext context) {
    final date = qrDayLabel(day['day']);
    final accepted = '${qrCount(day['accepted'])} accepted';
    final refused = '${qrCount(day['rejected'])} refused';
    const figure = TextStyle(
      fontWeight: FontWeight.w700,
      fontSize: 16,
      color: SfColors.navy,
      height: 1.35,
    );
    return Semantics(
      container: true,
      excludeSemantics: true,
      label: '$date: $accepted, $refused',
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        spacing: 12,
        runSpacing: 2,
        children: [
          Text(date, style: const TextStyle(fontSize: 16, height: 1.35)),
          Wrap(
            spacing: 12,
            children: [
              Text(accepted, style: figure),
              Text(refused, style: figure),
            ],
          ),
        ],
      ),
    );
  }
}
