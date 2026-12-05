import 'package:flutter/material.dart';
import '../theme/smartflow_theme.dart';
import '../utils/folder_access.dart';
import '../utils/format_time.dart';
import 'sf_widgets.dart';
import 'folder_contents.dart';

class DocumentStatus extends StatelessWidget {
  const DocumentStatus({super.key, required this.document, this.named = false});
  final Map<String, dynamic> document;

  /// Names the office in the pill whenever the folder is in one (the details page says it once, here).
  final bool named;

  @override
  Widget build(BuildContext context) {
    final completed = document['tray'] == 'completed';
    final status = document['current_status'];
    return SfStatusPill(
      label: completed
          ? 'Completed'
          : document['tray'] == 'incoming'
          ? 'Awaiting receipt'
          : status == 'OUT'
          ? 'Sent'
          : status == 'IN'
          ? ((named ||
                        document['tray'] == 'elsewhere' ||
                        isRestrictedFolder(document)) &&
                    (document['current_office_name']?.toString() ?? '')
                        .isNotEmpty
                ? 'At ${document['current_office_name']}'
                : 'In office')
          : 'Registered',
      tone: completed || status == 'IN'
          ? SfPillTone.success
          : status == 'OUT'
          ? SfPillTone.warning
          : SfPillTone.neutral,
    );
  }
}

/// Consistent identity, custody and metadata for details and registration.
class DocumentSummary extends StatelessWidget {
  const DocumentSummary({
    super.key,
    required this.document,
    this.showCustody = true,
    this.action,
    this.calm = false,
    this.showContents = true,
  });
  final Map<String, dynamic> document;
  final bool showCustody;

  /// The details page: one status row, one due line, a single warning when papers are short, and the long details
  /// (type, reference, origin and every counted page) folded into one row.
  final bool calm;

  /// History shows each receipt's own counts in its trail, so it leaves the folder's contents out of the details.
  final bool showContents;

  /// What to do next. It sits right under the status so it never needs a scroll to find.
  final Widget? action;

  Widget _calm(BuildContext context) {
    final doc = document;
    final overdue = doc['is_overdue'] == true && doc['tray'] != 'completed';
    final contents = !showContents
        ? ''
        : '${doc['contents_status'] ?? (doc['folder_inventory'] as Map?)?['status'] ?? ''}';
    final due = '${doc['due_at_display'] ?? ''}';
    final showDue = doc['tray'] != 'completed' && due.isNotEmpty && due != '—';
    final metadata = <String, String>{
      'Type': '${doc['type'] ?? '—'}',
      'Reference': '${doc['reference_no'] ?? '—'}',
      'Origin': '${doc['origin_office_name'] ?? '—'}',
      if (doc['last_scanned_at'] != null)
        'Last movement': formatMovementListTime(
          doc['last_scanned_at'].toString(),
        ),
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '${doc['title']}',
          style: Theme.of(context).textTheme.titleLarge?.copyWith(
            fontSize: 22,
            height: 1.25,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          '${doc['id']}',
          style: const TextStyle(
            fontSize: 14,
            letterSpacing: 0.3,
            color: SfColors.muted,
          ),
        ),
        const SizedBox(height: 14),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            DocumentStatus(document: doc, named: true),
            if (overdue)
              const SfStatusPill(label: 'Overdue', tone: SfPillTone.danger),
          ],
        ),
        if (doc['current_status'] == 'OUT') ...[
          const SizedBox(height: 10),
          Text(
            'Sent from ${doc['current_office_name'] ?? 'an office'} to ${doc['destination_office_name'] ?? 'the receiving office'} · receipt not recorded',
            style: const TextStyle(fontSize: 15, color: SfColors.muted),
          ),
        ],
        if (doc['tray'] == 'completed' &&
            '${doc['current_office_name'] ?? ''}'.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            'Completed at ${doc['current_office_name']}',
            style: const TextStyle(fontSize: 15, color: SfColors.muted),
          ),
        ],
        if (showDue) ...[
          const SizedBox(height: 12),
          _Chip(
            icon: Icons.event_outlined,
            text: 'Due $due',
            fg: overdue ? SfColors.red : SfColors.ink,
            bg: overdue ? const Color(0xFFFDEEEE) : SfColors.bg2,
            border: overdue ? const Color(0xFFF3C6C6) : SfColors.border,
            bold: overdue,
          ),
        ],
        if (contents == 'incomplete' || contents == 'discrepancy') ...[
          const SizedBox(height: 10),
          _Chip(
            icon: Icons.error_outline_rounded,
            text:
                '${contents == 'incomplete' ? 'Folder contents incomplete.' : 'Folder contents discrepancy recorded.'} Open Folder details and contents to see the counts and notes.',
            fg: SfColors.ink,
            bg: const Color(0xFFFFF6E3),
            border: const Color(0xFFF1D9A4),
            iconColor: SfColors.acc,
          ),
        ],
        if (action != null) ...[const SizedBox(height: 16), action!],
        const SizedBox(height: 8),
        if (isRestrictedFolder(doc))
          Text(
            restrictedFolderNote(doc),
            style: const TextStyle(fontSize: 16, color: SfColors.muted),
          )
        else
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: 8),
              title: Text(
                showContents ? 'Folder details and contents' : 'Folder details',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
              children: [
                for (final entry in metadata.entries)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 132,
                          child: Text(
                            entry.key,
                            style: const TextStyle(
                              fontSize: 16,
                              color: SfColors.muted,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            entry.value,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                if (showContents) FolderContentsSummary(document: doc),
              ],
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    if (calm || isRestrictedFolder(document)) return _calm(context);
    final doc = document;
    final metadata = <String, String>{
      'Type': '${doc['type'] ?? '—'}',
      'Reference': '${doc['reference_no'] ?? '—'}',
      'Origin': '${doc['origin_office_name'] ?? '—'}',
      if (showCustody && doc['last_scanned_at'] != null)
        'Last movement': formatMovementListTime(
          doc['last_scanned_at'].toString(),
        ),
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '${doc['title']}',
          style: Theme.of(
            context,
          ).textTheme.titleLarge?.copyWith(fontSize: 22, height: 1.3),
        ),
        const SizedBox(height: 8),
        Text(
          '${doc['id']}',
          style: const TextStyle(fontSize: 14, color: SfColors.muted),
        ),
        const SizedBox(height: 14),
        if (showCustody) ...[
          Text(
            doc['current_status'] == 'OUT'
                ? 'Sent from ${doc['current_office_name'] ?? 'an office'} to ${doc['destination_office_name'] ?? 'the receiving office'} · receipt not recorded'
                : 'At ${doc['current_office_name'] ?? 'an unrecorded office'}',
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              DocumentStatus(document: doc),
              if (doc['is_overdue'] == true && doc['tray'] != 'completed')
                const SfStatusPill(label: 'Overdue', tone: SfPillTone.danger),
            ],
          ),
        ],
        if (doc['due_at_display'] != null) ...[
          const SizedBox(height: 8),
          Text(
            'Deadline: ${doc['due_at_display']}',
            style: TextStyle(
              fontSize: 16,
              color:
                  showCustody &&
                      doc['is_overdue'] == true &&
                      doc['tray'] != 'completed'
                  ? SfColors.red
                  : SfColors.ink,
            ),
          ),
        ],
        if (action != null) ...[const SizedBox(height: 16), action!],
        const SizedBox(height: 18),
        for (final entry in metadata.entries)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 104,
                  child: Text(
                    entry.key,
                    style: const TextStyle(fontSize: 16, color: SfColors.muted),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    entry.value,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
        FolderContentsSummary(document: doc),
      ],
    );
  }
}

/// A soft rounded line with an icon: the due date and the contents warning.
class _Chip extends StatelessWidget {
  const _Chip({
    required this.icon,
    required this.text,
    required this.fg,
    required this.bg,
    required this.border,
    this.iconColor,
    this.bold = false,
  });
  final IconData icon;
  final String text;
  final Color fg;
  final Color bg;
  final Color border;
  final Color? iconColor;
  final bool bold;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: border),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 20, color: iconColor ?? fg),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontSize: 15,
              height: 1.35,
              color: fg,
              fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
            ),
          ),
        ),
      ],
    ),
  );
}
