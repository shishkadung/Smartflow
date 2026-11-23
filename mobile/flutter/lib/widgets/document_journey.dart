import 'package:flutter/material.dart';
import '../utils/document_queue.dart';
import '../utils/format_time.dart';
import '../theme/smartflow_theme.dart';
import 'sf_motion.dart';
import 'sf_widgets.dart';
import 'destination_correction.dart';
import 'folder_contents.dart';
import 'workflow_stages_list.dart';

class DocumentJourney extends StatelessWidget {
  const DocumentJourney({super.key, required this.document});
  final Map<String, dynamic> document;
  @override
  Widget build(BuildContext context) {
    final doc = document;
    final steps = List<Map<String, dynamic>>.from(
      doc['journey'] as List? ?? [],
    );
    return SfFormCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          WorkflowStagesList(document: doc),
          const SizedBox(height: 4),
          if (steps.isEmpty) const Text('Nothing recorded yet.'),
          for (var i = 0; i < steps.length; i++)
            _JourneyStep(
              step: steps[i],
              doc: doc,
              index: i,
              isLast: i == steps.length - 1,
            ),
        ],
      ),
    );
  }
}

/// One stop on the journey. The line below the icon is the route to the next stop; stops appear one after another.
class _JourneyStep extends StatelessWidget {
  const _JourneyStep({
    required this.step,
    required this.doc,
    required this.index,
    required this.isLast,
  });

  final Map<String, dynamic> step;
  final Map<String, dynamic> doc;
  final int index;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final isIn = step['status'] == 'IN';
    final current = step['is_current'] == true;
    final office = '${step['office_name'] ?? ''}';
    final destination = '${step['destination_office_name'] ?? ''}'.trim();
    final title = isIn
        ? 'Received at $office'
        : 'Sent from $office to ${destination.isEmpty ? 'an unspecified office' : destination}';
    final complete = current && doc['tray'] == 'completed';
    final duration = complete
        ? ''
        : '${elapsedLabel(step['elapsed_hours'])} ${step['duration_kind'] == 'at_office' ? 'here' : 'on the way'}';
    final who = '${step['user_name'] ?? ''}';
    final meta = [
      if (who.isNotEmpty) who,
      formatMovementListTime('${step['scanned_at']}'),
      if (duration.isNotEmpty) duration,
    ].join(' · ');
    return SfEntrance(
      index: index,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 16,
              child: Column(
                children: [
                  const SizedBox(height: 6),
                  Container(
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: current ? SfColors.blue : const Color(0xFF94A3B8),
                    ),
                  ),
                  if (!isLast)
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: SfGrowDown(
                          index: index,
                          child: Container(
                            width: 2,
                            color: const Color(0xFFD5DCE6),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(bottom: 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 16,
                        height: 1.3,
                        color: SfColors.ink,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      meta,
                      style: const TextStyle(
                        fontSize: 14,
                        color: SfColors.muted,
                        height: 1.4,
                      ),
                    ),
                    if (complete)
                      const Text(
                        'Journey complete',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: SfColors.ink,
                        ),
                      ),
                    if ('${step['remarks'] ?? ''}'.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        '${step['remarks']}'.startsWith('DEMO SIMULATION')
                            ? 'Sample record for demonstration only.'
                            : '${step['remarks']}',
                        style: const TextStyle(
                          fontSize: 14,
                          color: SfColors.ink,
                          height: 1.4,
                        ),
                      ),
                    ],
                    if (isIn)
                      FolderReceiptFold(
                        receipt:
                            step['contents_receipt'] as Map<String, dynamic>?,
                      ),
                    DestinationCorrectionHistory(
                      corrections:
                          step['destination_corrections'] as List? ?? [],
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
