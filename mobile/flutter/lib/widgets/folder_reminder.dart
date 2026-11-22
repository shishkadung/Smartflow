import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../services/smartflow_api.dart';
import '../theme/smartflow_theme.dart';
import '../utils/api_error.dart';
import '../utils/format_time.dart';

String _sender(Map<String, dynamic> item) {
  final code = '${item['from_office_code'] ?? ''}';
  return '${item['sent_by_name'] ?? ''}${code.isEmpty ? '' : ' ($code)'}';
}

/// Remind the office responsible for a folder. A department head or the administrator writes a short message; the office
/// sees it in its Alerts. It records no handoff and changes no custody state, and it stops showing when the folder moves.
class FolderReminderSection extends StatelessWidget {
  const FolderReminderSection({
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
    final reminders = (document['reminders'] as List? ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final eligible = document['can_send_reminder'] == true;
    if (reminders.isEmpty && !eligible) return const SizedBox.shrink();
    final target = document['current_status'] == 'OUT'
        ? document['destination_office_name']
        : document['current_office_name'];
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Reminders',
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (reminders.isEmpty)
            const Padding(
              padding: EdgeInsets.only(bottom: 10),
              child: Text(
                'No reminder has been sent for this folder.',
                style: TextStyle(fontSize: 15, color: SfColors.muted),
              ),
            ),
          for (final item in reminders.reversed)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'To ${item['to_office_name'] ?? 'the office'}',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  if ('${item['message'] ?? ''}'.isNotEmpty)
                    Text('${item['message']}'),
                  Text(
                    '${_sender(item)} · ${formatMovementListTime('${item['sent_at']}')}${item['current'] == false ? ' · folder has moved on since' : ''}',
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
                      final sent = await showDialog<bool>(
                        context: context,
                        barrierDismissible: false,
                        builder: (_) => _ReminderDialog(
                          document: Map<String, dynamic>.from(document),
                        ),
                      );
                      if (sent == true &&
                          context.mounted &&
                          auth.sessionIdentity == identity) {
                        await onChanged();
                      }
                    },
              child: Text('Remind ${target ?? 'the office'}'),
            ),
        ],
      ),
    );
  }
}

class _ReminderDialog extends StatefulWidget {
  const _ReminderDialog({required this.document});
  final Map<String, dynamic> document;
  @override
  State<_ReminderDialog> createState() => _ReminderDialogState();
}

class _ReminderDialogState extends State<_ReminderDialog> {
  final _message = TextEditingController();
  bool _busy = false;
  String? _error;
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  bool get _current => mounted && _auth.sessionIdentity == _identity;

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
  }

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_current || _auth.loggingOut || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final doc = widget.document;
    try {
      await _api.sendFolderReminder({
        'document_id': doc['id'],
        'expected_movement_id': doc['last_movement_id'],
        'message': _message.text.trim(),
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
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: AlertDialog(
      scrollable: true,
      title: const Text('Remind this office'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '${widget.document['id']}\nThe office sees this in its Alerts. It does not receive or send the folder.',
          ),
          const SizedBox(height: 12),
          if (_error != null) ...[
            Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 8),
          ],
          TextField(
            controller: _message,
            enabled: !_busy,
            maxLength: 300,
            minLines: 2,
            maxLines: 4,
            decoration: const InputDecoration(
              labelText: 'Message (optional)',
              border: OutlineInputBorder(),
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
          onPressed: _busy ? null : _submit,
          child: Text(_busy ? 'Sending…' : 'Send reminder'),
        ),
      ],
    ),
  );
}

/// Reminders other offices sent to this office, at the top of Alerts. Each one opens its folder.
class FolderRemindersInbox extends StatelessWidget {
  const FolderRemindersInbox({
    super.key,
    required this.reminders,
    required this.onOpen,
  });
  final List<Map<String, dynamic>> reminders;
  final ValueChanged<String> onOpen;

  @override
  Widget build(BuildContext context) {
    if (reminders.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Reminders from other offices',
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          for (final item in reminders)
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
                  onTap: '${item['document_id'] ?? ''}'.isEmpty
                      ? null
                      : () => onOpen('${item['document_id']}'),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 48),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${item['document_title'] ?? 'Folder'}',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: SfColors.ink,
                            ),
                          ),
                          Text(
                            '${item['document_id'] ?? ''}',
                            style: const TextStyle(
                              fontSize: 14,
                              color: SfColors.muted,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            '${item['message'] ?? ''}'.isEmpty
                                ? 'Please act on this folder.'
                                : '${item['message']}',
                            style: const TextStyle(fontSize: 15),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'From ${_sender(item)} · ${formatMovementListTime('${item['sent_at']}')}',
                            style: const TextStyle(
                              fontSize: 14,
                              color: SfColors.muted,
                            ),
                          ),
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
