import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../services/smartflow_api.dart';
import '../theme/smartflow_theme.dart';
import '../utils/api_error.dart';
import '../utils/format_time.dart';

/// Why a folder is delayed. Staff of the responsible office pick a listed reason; every statement stays in the history.
/// It records no handoff and changes no custody state.
class DelayReasonSection extends StatelessWidget {
  const DelayReasonSection({
    super.key,
    required this.document,
    required this.onChanged,
    this.disabled = false,
  });
  final Map<String, dynamic> document;
  final Future<void> Function() onChanged;
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    final role = context.watch<AuthProvider>().user?.role;
    final reasons = (document['delay_reasons'] as List? ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final eligible =
        role == 'staff' &&
        document['can_record_delay_reason'] == true &&
        document['is_overdue'] == true;
    if (reasons.isEmpty && !eligible) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // With nothing recorded yet only the button shows; the heading appears once there is something to read.
          if (reasons.isNotEmpty) ...[
            const Text(
              'Why it is delayed',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
          ],
          for (final item in reasons.reversed)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${item['reason_label']}',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  if ('${item['note'] ?? ''}'.isNotEmpty)
                    Text('${item['note']}'),
                  Text(
                    '${item['office_name'] ?? ''} · ${item['recorded_by_name'] ?? ''} · ${formatMovementListTime('${item['recorded_at']}')}',
                    style: const TextStyle(fontSize: 14, color: SfColors.muted),
                  ),
                ],
              ),
            ),
          if (eligible)
            OutlinedButton(
              onPressed: disabled
                  ? null
                  : () async {
                      final auth = context.read<AuthProvider>();
                      if (auth.loggingOut) return;
                      final identity = auth.sessionIdentity;
                      final saved = await showDialog<bool>(
                        context: context,
                        barrierDismissible: false,
                        builder: (_) => _DelayReasonDialog(
                          document: Map<String, dynamic>.from(document),
                        ),
                      );
                      if (saved == true &&
                          context.mounted &&
                          auth.sessionIdentity == identity) {
                        await onChanged();
                      }
                    },
              child: const Text('Record why it is delayed'),
            ),
        ],
      ),
    );
  }
}

/// True when this office holds an overdue folder and has not yet given a reason for the movement it is holding.
bool needsDelayReasonBeforeSend(Map<String, dynamic> doc) {
  if (doc['can_record_delay_reason'] != true || doc['is_overdue'] != true) {
    return false;
  }
  final reasons = (doc['delay_reasons'] as List? ?? []).whereType<Map>();
  final movement = (doc['last_movement_id'] as num?)?.toInt();
  return !reasons.any(
    (item) => (item['movement_id'] as num?)?.toInt() == movement,
  );
}

/// True when this office is about to receive an overdue folder and has not said why it is late (the server decides, and refuses the receipt until it is).
bool needsDelayReasonBeforeReceive(Map<String, dynamic> doc) =>
    doc['delay_reason_needed_before_receive'] == true;

/// Asks "why is it late?" before a receipt. Returns true only once the reason is saved.
Future<bool> showDelayReasonBeforeReceive(
  BuildContext context,
  Map<String, dynamic> doc,
) async {
  final saved = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _DelayReasonDialog(
      document: Map<String, dynamic>.from(doc),
      receiving: true,
    ),
  );
  return saved == true;
}

/// Asks "why is it delayed?" before a send. Returns true only once the reason is saved.
Future<bool> showDelayReasonBeforeSend(
  BuildContext context,
  Map<String, dynamic> doc,
) async {
  final saved = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _DelayReasonDialog(
      document: Map<String, dynamic>.from(doc),
      beforeSend: true,
    ),
  );
  return saved == true;
}

class _DelayReasonDialog extends StatefulWidget {
  const _DelayReasonDialog({
    required this.document,
    this.beforeSend = false,
    this.receiving = false,
  });
  final Map<String, dynamic> document;
  final bool beforeSend;
  final bool receiving;
  @override
  State<_DelayReasonDialog> createState() => _DelayReasonDialogState();
}

class _DelayReasonDialogState extends State<_DelayReasonDialog> {
  final _note = TextEditingController();
  String? _code;
  bool _busy = false;
  String? _error;
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  bool get _current => mounted && _auth.sessionIdentity == _identity;
  bool get _needsNote => _code == 'other';
  bool get _ready =>
      _code != null && (!_needsNote || _note.text.trim().length >= 5);

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_current || _auth.loggingOut || _busy || !_ready) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final doc = widget.document;
    try {
      await _api.recordDelayReason({
        'document_id': doc['id'],
        'expected_movement_id': doc['last_movement_id'],
        'reason_code': _code,
        'note': _note.text.trim(),
      });
      if (mounted && _current) Navigator.pop(context, true);
    } catch (error) {
      if (_current) {
        setState(() {
          _error = apiErrorMessage(error);
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final options = Map<String, dynamic>.from(
      widget.document['delay_reason_options'] as Map? ?? {},
    );
    return PopScope(
      canPop: !_busy,
      child: AlertDialog(
        scrollable: true,
        title: Text(
          widget.receiving
              ? 'Why is this folder late?'
              : 'Why is this folder delayed?',
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.receiving
                  ? '${widget.document['id']}\nThis folder is overdue. Tell us why before you receive it. Nothing is received until the reason is saved.'
                  : widget.beforeSend
                  ? '${widget.document['id']}\nThis folder is overdue. Tell us why before you send it. Nothing is sent until the reason is saved.'
                  : '${widget.document['id']}\nThis records the reason only. It does not receive or send the folder.',
            ),
            const SizedBox(height: 12),
            if (_error != null) ...[
              Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
              const SizedBox(height: 8),
            ],
            DropdownButtonFormField<String>(
              initialValue: _code,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Main reason'),
              items: [
                for (final entry in options.entries)
                  DropdownMenuItem(
                    value: entry.key,
                    child: Text('${entry.value}'),
                  ),
              ],
              onChanged: _busy
                  ? null
                  : (value) => setState(() => _code = value),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              enabled: !_busy,
              maxLength: 500,
              minLines: 2,
              maxLines: 4,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: _needsNote
                    ? 'Describe the reason'
                    : 'Note (optional)',
                border: const OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: _busy ? null : () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: _busy || !_ready ? null : _submit,
            child: Text(_busy ? 'Saving…' : 'Save reason'),
          ),
        ],
      ),
    );
  }
}
