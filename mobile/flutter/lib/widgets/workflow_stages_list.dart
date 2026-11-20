import 'package:flutter/material.dart';
import '../theme/smartflow_theme.dart';
import '../utils/format_time.dart';
import '../utils/workflow_stages.dart';

/// Where the folder is on its usual route. Text marks as well as icons, so state never depends on colour alone.
class WorkflowStagesList extends StatelessWidget {
  const WorkflowStagesList({super.key, required this.document});
  final Map<String, dynamic> document;

  static (IconData, String, Color) _mark(StageState state) => switch (state) {
    StageState.done => (Icons.check_circle, 'Done', SfColors.blue),
    StageState.current => (Icons.radio_button_checked, 'Now', SfColors.blue),
    StageState.pending => (
      Icons.radio_button_unchecked,
      'Not yet',
      SfColors.muted,
    ),
    StageState.skipped => (
      Icons.remove_circle_outline,
      'Not recorded',
      SfColors.muted,
    ),
  };

  @override
  Widget build(BuildContext context) {
    final view = workflowStages(document);
    if (view == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Workflow stages',
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 4),
          Text(
            '${view.doneCount} of ${view.total} stages done. ${view.kind == 'budget' ? 'Offices handle the Approved Budget at the same time, in no fixed order, so these two stages are only a guide.' : 'The route is a guide: an office that was skipped shows as not recorded.'}',
            style: const TextStyle(fontSize: 14, color: SfColors.muted),
          ),
          const SizedBox(height: 10),
          if (view.startNote.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                view.startNote,
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
            ),
          for (final stage in view.stages) _StageRow(stage: stage),
          if (view.outsideRoute)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                view.kind == 'budget'
                    ? 'This folder was also received at other offices. See the history below.'
                    : 'This folder was also received at an office outside the usual route. See the history below.',
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
            ),
        ],
      ),
    );
  }
}

class _StageRow extends StatelessWidget {
  const _StageRow({required this.stage});
  final WorkflowStage stage;

  @override
  Widget build(BuildContext context) {
    final (icon, word, color) = WorkflowStagesList._mark(stage.state);
    final when = stage.at == null
        ? ''
        : ' · ${formatMovementListTime(stage.at!)}${stage.by == null ? '' : ' · ${stage.by}'}';
    return Semantics(
      container: true,
      label: '${stage.label}: $word. ${stage.detail}$when',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 20, color: color),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${stage.label} · $word',
                      style: TextStyle(
                        fontWeight: stage.state == StageState.current
                            ? FontWeight.w800
                            : FontWeight.w600,
                      ),
                    ),
                    Text(
                      '${stage.detail}$when',
                      style: const TextStyle(
                        fontSize: 14,
                        color: SfColors.muted,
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
