// Stage-by-stage view of a folder's usual route, built only from the custody events already recorded.
// The route is guidance, not a rule: a skipped office shows as "not recorded", never as blocked or wrong.
// Mirrors web/src/workflow-stages.js and backend routing-helper.php.

enum StageState { done, current, pending, skipped }

class WorkflowStage {
  const WorkflowStage({
    required this.label,
    required this.code,
    required this.state,
    required this.detail,
    this.at,
    this.by,
  });
  final String label;
  final String code;
  final StageState state;
  final String detail;
  final String? at;
  final String? by;

  WorkflowStage withState(StageState newState, String newDetail) =>
      WorkflowStage(
        label: label,
        code: code,
        state: newState,
        detail: newDetail,
        at: at,
        by: by,
      );
}

class WorkflowStagesView {
  const WorkflowStagesView({
    required this.stages,
    required this.doneCount,
    required this.outsideRoute,
    required this.kind,
    required this.startNote,
  });
  final List<WorkflowStage> stages;
  final int doneCount;
  final bool outsideRoute;
  final String kind;
  final String startNote;
  int get total => stages.length;
}

const _officeLabels = {
  'ENG': 'Engineering',
  'BUD': 'Budget',
  'ACC': 'Accounting',
  'TRE': 'Treasury',
  'MAY': 'Mayor',
};

const _routes = <String, List<(String, String)>>{
  'dv': [
    ('ENG', 'Engineering prepares'),
    ('BUD', 'Budget checks funds'),
    ('ACC', 'Accounting checks papers'),
    ('TRE', 'Treasury processes'),
    ('MAY', 'Mayor signs'),
    ('TRE', 'Treasury releases payment'),
  ],
  'budget': [('BUD', 'Budget'), ('ACC', 'Accounting')],
  'collection': [
    ('TRE', 'Treasury records collection'),
    ('ACC', 'Accounting journals it'),
  ],
};

String? routeKindForType(Object? type) {
  final value = '${type ?? ''}'.trim().toLowerCase();
  if (value.isEmpty || value.startsWith('others:')) return null;
  if (value.contains('disbursement') || value.contains('voucher')) return 'dv';
  if (value.contains('approved budget') || value == 'budget') return 'budget';
  if (value.contains('collection receipt')) return 'collection';
  return null;
}

WorkflowStagesView? workflowStages(Map<String, dynamic> doc) {
  final kind = routeKindForType(doc['type']);
  final raw = doc['journey'];
  final journey = raw is List
      ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
      : <Map<String, dynamic>>[];
  if (kind == null || journey.isEmpty) return null;
  // A DV starts in Engineering only for a construction project; otherwise it starts at the end-user office
  // (Municipal Accountant, 17 November 2026). Presentation only: the API's route and completion rules are unchanged.
  Map<String, dynamic>? firstIn;
  for (final step in journey) {
    if (step['status'] == 'IN') {
      firstIn = step;
      break;
    }
  }
  final startCode = '${firstIn?['office_code'] ?? ''}'.toUpperCase();
  final startedElsewhere =
      kind == 'dv' && firstIn != null && startCode != 'ENG';
  final route = startedElsewhere
      ? _routes['dv']!.where((s) => s.$1 != 'ENG').toList()
      : _routes[kind]!;
  final matched = List<int?>.filled(route.length, null);
  final skipped = List<bool>.filled(route.length, false);
  var next = 0;
  var outsideRoute = false;
  var registration = true;

  for (var s = 0; s < journey.length; s++) {
    final step = journey[s];
    if (step['status'] != 'IN') continue;
    // The first receipt is the registering office; it may sit before the usual route.
    final isRegistration = registration;
    registration = false;
    final code = '${step['office_code'] ?? ''}'.toUpperCase();
    var ahead = -1;
    for (var i = next; i < route.length; i++) {
      if (route[i].$1 == code) {
        ahead = i;
        break;
      }
    }
    if (ahead >= 0) {
      for (var i = next; i < ahead; i++) {
        skipped[i] = true;
      }
      matched[ahead] = s;
      next = ahead + 1;
    } else if (!isRegistration && !(next > 0 && route[next - 1].$1 == code)) {
      outsideRoute = true;
    }
  }

  final lastIndex = journey.length - 1;
  final last = journey[lastIndex];
  final completed = doc['tray'] == 'completed';
  final stages = <WorkflowStage>[];
  for (var i = 0; i < route.length; i++) {
    final (code, label) = route[i];
    final m = matched[i];
    if (m != null) {
      final step = journey[m];
      stages.add(
        WorkflowStage(
          label: label,
          code: code,
          state: StageState.done,
          detail:
              'Received at ${step['office_name'] ?? _officeLabels[code] ?? code}',
          at: step['scanned_at']?.toString(),
          by: step['user_name']?.toString(),
        ),
      );
    } else if (skipped[i]) {
      stages.add(
        WorkflowStage(
          label: label,
          code: code,
          state: StageState.skipped,
          detail: 'No receipt recorded here',
        ),
      );
    } else {
      stages.add(
        WorkflowStage(
          label: label,
          code: code,
          state: StageState.pending,
          detail: 'Not reached yet',
        ),
      );
    }
  }

  if (!completed) {
    if (last['status'] == 'IN') {
      final index = matched.lastIndexOf(lastIndex);
      if (index >= 0) {
        stages[index] = stages[index].withState(
          StageState.current,
          'In the hands of ${last['office_name'] ?? _officeLabels[stages[index].code]}',
        );
      }
    } else {
      final code = '${last['destination_office_code'] ?? ''}'.toUpperCase();
      var target = -1;
      for (var i = next; i < stages.length; i++) {
        if (stages[i].state == StageState.pending && stages[i].code == code) {
          target = i;
          break;
        }
      }
      if (target >= 0) {
        stages[target] = stages[target].withState(
          StageState.current,
          'Sent, awaiting receipt at ${last['destination_office_name'] ?? _officeLabels[code] ?? code}',
        );
      }
    }
  }

  final doneCount = stages
      .where(
        (s) =>
            s.state == StageState.done ||
            (s.state == StageState.current && completed),
      )
      .length;
  return WorkflowStagesView(
    stages: stages,
    doneCount: doneCount,
    outsideRoute: outsideRoute,
    kind: kind,
    startNote: startedElsewhere
        ? 'This voucher started at ${firstIn['office_name'] ?? _officeLabels[startCode] ?? startCode}. Engineering is on the route only for construction projects.'
        : '',
  );
}
