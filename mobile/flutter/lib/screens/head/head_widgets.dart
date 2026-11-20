import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../providers/auth_provider.dart';
import '../../theme/smartflow_theme.dart';
import '../../utils/format_time.dart';
import '../../utils/head_queue.dart';
import '../../widgets/sf_widgets.dart';
import '../staff/clerk_widgets.dart';

/// Head (department supervisor) screens using the shared overview card layout.
enum SfHeadScreen {
  home,
  scan,
  register,
  queue,
  alerts,
  analytics,
  profile,
  accountSecurity,
  history,
  registerSuccess,
  requests,
}

/// Overview card with page-specific copy for department heads.
class SfHeadPageOverviewCard extends StatelessWidget {
  const SfHeadPageOverviewCard({
    super.key,
    required this.screen,
    this.documentId,
    this.pendingInbox,
    this.compact,
  });

  final SfHeadScreen screen;
  final String? documentId;
  final int? pendingInbox;

  /// When null, Queue / Alerts / History / Requests / Register / Analytics → title-only.
  final bool? compact;

  static bool _defaultCompact(SfHeadScreen screen) {
    switch (screen) {
      case SfHeadScreen.scan:
      case SfHeadScreen.queue:
      case SfHeadScreen.alerts:
      case SfHeadScreen.history:
      case SfHeadScreen.requests:
      case SfHeadScreen.register:
      case SfHeadScreen.analytics:
        return true;
      case SfHeadScreen.home:
      case SfHeadScreen.profile:
      case SfHeadScreen.accountSecurity:
      case SfHeadScreen.registerSuccess:
        return false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user!;
    final useCompact = compact ?? _defaultCompact(screen);

    late final String title;
    late final String body;

    switch (screen) {
      case SfHeadScreen.home:
        title = 'Dashboard';
        body = headDashboardSubtitleForOffice(user.officeCode);
      case SfHeadScreen.scan:
        title = 'Scan';
        body =
            'Look up a folder. Office staff record receiving and sending.';
      case SfHeadScreen.register:
        title = 'Register';
        body = registerSubtitleForOffice(user.officeCode);
      case SfHeadScreen.queue:
        title = 'Queue';
        body = headQueueSubtitleForOffice(user.officeCode);
      case SfHeadScreen.alerts:
        title = 'Alerts';
        body =
            'Late folders, or folders sent from ${user.officeCode} and not received yet.';
      case SfHeadScreen.analytics:
        title = 'Analytics';
        body = 'On-time rate and slow documents for your office.';
      case SfHeadScreen.history:
        title = 'History';
        body = 'Search a tracking ID or open a folder trail.';
      case SfHeadScreen.profile:
        title = 'Profile';
        body = 'Your office account and desk stats.';
      case SfHeadScreen.accountSecurity:
        title = 'Account & security';
        body = 'Photo, name, email, password, or sign out.';
      case SfHeadScreen.registerSuccess:
        title = documentId ?? 'Document registered';
        body = 'Your QR is saved in SmartFlow. Download or print it if needed.';
      case SfHeadScreen.requests:
        title = 'Requests';
        body = headRequestsSubtitleForOffice(user.officeCode);
    }

    return SfPageOverviewCard(title: title, body: body, compact: useCompact);
  }
}

/// Three stat tiles for head home dashboard (optional tap → filtered queue).
/// Head queue: OUT from this office awaiting receive scan at destination.
bool headQueueAwaitingReceive(Map<String, dynamic> item) =>
    queueAwaitingReceive(item);

class SfHeadStatRow extends StatelessWidget {
  const SfHeadStatRow({
    super.key,
    required this.inOffice,
    required this.overdue,
    required this.avgHours,
    this.onInOfficeTap,
    this.onOverdueTap,
  });

  final int inOffice;
  final int overdue;
  final double avgHours;
  final VoidCallback? onInOfficeTap;
  final VoidCallback? onOverdueTap;

  @override
  Widget build(BuildContext context) {
    return SfStatStrip(
      children: [
        SfDashboardStatCell(
          value: '$inOffice',
          label: 'In office',
          sublabel: 'At your office now',
          color: SfColors.navy,
          onTap: onInOfficeTap,
        ),
        SfDashboardStatCell(
          value: '$overdue',
          label: 'Overdue',
          sublabel: 'Follow up',
          color: SfColors.countInk(overdue, live: SfColors.red),
          onTap: onOverdueTap,
        ),
        SfDashboardStatCell(
          value: '${avgHours}h',
          label: 'Avg time',
          sublabel: 'Processing time',
          color: SfColors.navy,
        ),
      ],
    );
  }
}

/// The views of the head queue, in the order the web shows them. [forwarded] is "Not received yet".
enum SfHeadQueueFilter { active, overdue, inOffice, forwarded, completed, all }

extension SfHeadQueueFilterKey on SfHeadQueueFilter {
  /// The name the shared queue logic (utils/head_queue.dart) uses for this view.
  String get key => switch (this) {
    SfHeadQueueFilter.active => 'active',
    SfHeadQueueFilter.overdue => 'overdue',
    SfHeadQueueFilter.inOffice => 'in_office',
    SfHeadQueueFilter.forwarded => 'awaiting',
    SfHeadQueueFilter.completed => 'completed',
    SfHeadQueueFilter.all => 'all',
  };

  String get label => switch (this) {
    SfHeadQueueFilter.active => 'Active',
    SfHeadQueueFilter.overdue => 'Overdue',
    SfHeadQueueFilter.inOffice => 'In office',
    SfHeadQueueFilter.forwarded => 'Not received yet',
    SfHeadQueueFilter.completed => 'Completed',
    SfHeadQueueFilter.all => 'All',
  };
}

class SfHeadQueueFilterChips extends StatelessWidget {
  const SfHeadQueueFilterChips({
    super.key,
    required this.counts,
    required this.selected,
    required this.onSelected,
  });

  /// Folders in each view, keyed by [SfHeadQueueFilterKey.key]. "All" shows no count, as on the web.
  final Map<String, int> counts;
  final SfHeadQueueFilter selected;
  final ValueChanged<SfHeadQueueFilter> onSelected;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final filter in SfHeadQueueFilter.values) ...[
            if (filter != SfHeadQueueFilter.active) const SizedBox(width: 8),
            _chip(filter),
          ],
        ],
      ),
    );
  }

  Widget _chip(SfHeadQueueFilter value) {
    final count = counts[value.key];
    return FilterChip(
      label: Text(
        value == SfHeadQueueFilter.all || count == null
            ? value.label
            : '${value.label} ($count)',
      ),
      selected: selected == value,
      onSelected: (_) => onSelected(value),
    );
  }
}

/// Staff scans today (head home).
class SfHeadStaffActivityList extends StatelessWidget {
  const SfHeadStaffActivityList({
    super.key,
    required this.scans,
    required this.onTapDoc,
  });

  final List<Map<String, dynamic>> scans;
  final ValueChanged<String> onTapDoc;

  @override
  Widget build(BuildContext context) {
    if (scans.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SfClerkSectionHeader(title: 'Staff activity today'),
        const SizedBox(height: 8),
        ...scans.take(6).map((m) {
          final docId = m['document_id']?.toString() ?? '';
          final st = m['status']?.toString() ?? '';
          return Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: SfFormCard(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: InkWell(
                onTap: docId.isEmpty ? null : () => onTapDoc(docId),
                child: Row(
                  children: [
                    SfStatusPill(
                      label: st == 'OUT' ? 'SENT' : 'RECEIVED',
                      tone: st == 'OUT'
                          ? SfPillTone.neutral
                          : SfPillTone.success,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            docId,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 14,
                            ),
                          ),
                          Text(
                            movementScanSubtitle(m),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 14,
                              color: SfColors.muted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(
                      Icons.chevron_right,
                      size: 18,
                      color: SfColors.muted,
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }
}

/// Forwarded OUT awaiting receive scan (head home).
class SfHeadForwardedPreview extends StatelessWidget {
  const SfHeadForwardedPreview({
    super.key,
    required this.items,
    required this.onTapItem,
    required this.onViewAll,
  });

  final List<Map<String, dynamic>> items;
  final ValueChanged<String> onTapItem;
  final VoidCallback onViewAll;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SfClerkSectionHeader(
          title: 'Sent · not received yet',
          link: 'View queue',
          onLinkTap: onViewAll,
        ),
        const SizedBox(height: 6),
        const Text(
          'Sent from your office and not received at the next office yet.',
          style: TextStyle(fontSize: 14, color: SfColors.muted, height: 1.4),
        ),
        const SizedBox(height: 8),
        ...items.take(3).map((m) {
          final id = m['document_id']?.toString() ?? '';
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SfFormCard(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: InkWell(
                onTap: () => onTapItem(id),
                child: Row(
                  children: [
                    const Icon(
                      Icons.outbound_rounded,
                      size: 18,
                      color: SfColors.gold,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            id,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 14,
                            ),
                          ),
                          Text(
                            plainQueueMeta(m['meta']?.toString() ?? ''),
                            style: const TextStyle(
                              fontSize: 14,
                              color: SfColors.muted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(
                      Icons.chevron_right,
                      size: 18,
                      color: SfColors.muted,
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }
}

/// Queue row for head — tap opens audit trail.
class SfHeadQueueRow extends StatelessWidget {
  const SfHeadQueueRow({
    super.key,
    required this.documentId,
    required this.title,
    required this.type,
    required this.meta,
    required this.statusLabel,
    required this.statusPill,
    required this.hoursPending,
    required this.onTap,
    this.onCopyId,
    this.waitLabel,
    this.pillLabel,
    this.pillTone,
  });

  final String documentId;
  final String title;
  final String type;
  final String meta;
  final String statusLabel;
  final String statusPill;
  final int hoursPending;
  final VoidCallback onTap;
  final VoidCallback? onCopyId;

  /// How long the folder has waited ("4d waiting", "Completed 162d ago"). Without it the hours are shown as before.
  final String? waitLabel;

  /// The one state to show on the card; without them the server's pill is shown.
  final String? pillLabel;
  final SfPillTone? pillTone;

  @override
  Widget build(BuildContext context) {
    final overdue = statusLabel == 'overdue';
    final forwarded =
        statusPill == 'On time' &&
        (meta.contains('Forwarded') || meta.contains('Sent from'));
    final accent = overdue
        ? SfColors.red
        : (forwarded ? SfColors.gold : SfColors.green);

    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SfFormCard(
        padding: EdgeInsets.zero,
        flat: true,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        documentId.isNotEmpty ? documentId : '—',
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: SfColors.ink,
                        ),
                      ),
                    ),
                    if (onCopyId != null)
                      IconButton(
                        onPressed: onCopyId,
                        icon: const Icon(Icons.copy_rounded, size: 18),
                        color: SfColors.muted,
                        tooltip: 'Copy ID',
                      ),
                    const Icon(
                      Icons.chevron_right_rounded,
                      size: 20,
                      color: SfColors.muted,
                    ),
                  ],
                ),
                if (title.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 14,
                      color: SfColors.ink,
                      height: 1.4,
                    ),
                  ),
                ],
                if (meta.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    meta,
                    style: const TextStyle(
                      fontSize: 14,
                      color: SfColors.muted,
                      height: 1.4,
                    ),
                  ),
                ],
                const SizedBox(height: 10),
                Wrap(
                  spacing: 12,
                  runSpacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SfStatusPill(
                      label:
                          pillLabel ??
                          (statusPill.isNotEmpty ? statusPill : '—'),
                      tone:
                          pillTone ??
                          (overdue
                              ? SfPillTone.danger
                              : (forwarded
                                    ? SfPillTone.warning
                                    : SfPillTone.success)),
                    ),
                    if (waitLabel != null)
                      Text(
                        waitLabel!,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: pillTone == SfPillTone.success
                              ? SfColors.muted
                              : accent,
                        ),
                      )
                    else if (hoursPending > 0)
                      Text(
                        '${hoursPending}h',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: accent,
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Compact overdue preview on head home.
class SfHeadOverduePreview extends StatelessWidget {
  const SfHeadOverduePreview({
    super.key,
    required this.items,
    required this.onTapItem,
    required this.onViewAll,
  });

  final List<Map<String, dynamic>> items;
  final ValueChanged<String> onTapItem;
  final VoidCallback onViewAll;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SfClerkSectionHeader(
          title: 'Overdue in office',
          link: 'View queue',
          onLinkTap: onViewAll,
        ),
        const SizedBox(height: 8),
        ...items.take(3).map((m) {
          final id = m['document_id']?.toString() ?? '';
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SfFormCard(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: InkWell(
                onTap: () => onTapItem(id),
                child: Row(
                  children: [
                    const Icon(
                      Icons.warning_amber_rounded,
                      size: 18,
                      color: SfColors.red,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            id,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 14,
                            ),
                          ),
                          Text(
                            plainQueueMeta(m['meta']?.toString() ?? ''),
                            style: const TextStyle(
                              fontSize: 14,
                              color: SfColors.muted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(
                      Icons.chevron_right,
                      size: 18,
                      color: SfColors.muted,
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }
}
