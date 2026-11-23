import 'package:flutter/material.dart';
import '../theme/smartflow_theme.dart';

/// Requests waiting for the office, answers to the person's own requests and (for administrators) sign-ups
/// waiting, at the top of Alerts. The server sends them as `notices`; each one opens the page it is about.
class AlertNoticesInbox extends StatelessWidget {
  const AlertNoticesInbox({
    super.key,
    required this.notices,
    required this.onOpen,
  });
  final List<Map<String, dynamic>> notices;
  final ValueChanged<Map<String, dynamic>> onOpen;

  @override
  Widget build(BuildContext context) {
    if (notices.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Notifications',
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          for (final item in notices)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Material(
                color: SfColors.bg2,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                  side: const BorderSide(color: SfColors.border),
                ),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => onOpen(item),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${item['title'] ?? ''}',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: SfColors.ink,
                            ),
                          ),
                          if ('${item['detail'] ?? ''}'.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              '${item['detail']}',
                              style: const TextStyle(
                                fontSize: 15,
                                color: SfColors.muted,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The notices of an alerts response, as maps.
List<Map<String, dynamic>> noticesFrom(Map<String, dynamic> data) =>
    (data['notices'] as List? ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
