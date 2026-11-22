import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../theme/smartflow_theme.dart';
import '../utils/format_time.dart';

List<Map<String, dynamic>> folderItems(Map<String, dynamic>? inventory) =>
    List<Map<String, dynamic>>.from(inventory?['items'] as List? ?? []);

/// The counted items as quiet rows: name on the left, "received of registered" on the right. An item that is short or
/// missing is listed first, in red, with the reason in words; the rest stay plain.
class FolderItemRows extends StatelessWidget {
  const FolderItemRows({super.key, required this.items, this.declared = false});
  final List<Map<String, dynamic>> items;

  /// No receipt yet: only the declared page counts exist.
  final bool declared;

  @override
  Widget build(BuildContext context) {
    final rows = <({String name, String figure, String? note, bool problem})>[];
    for (final item in items) {
      final pages = item['pages'];
      final was = item['registered_pages'];
      final name = '${item['name'] ?? 'Recorded item'}';
      final missing = item['required'] == true && pages == 0;
      final short = pages is num && was is num && pages < was;
      final extra = pages is num && was is num && pages > was;
      final figure = pages is! num
          ? 'not recorded'
          : declared || was is! num || was == 0
          ? '$pages ${pages == 1 ? 'page' : 'pages'}'
          : '$pages of $was';
      final note = missing
          ? 'Required, missing'
          : short
          ? '${(was - pages).toInt()} ${was - pages == 1 ? 'page' : 'pages'} short'
          : extra
          ? '${(pages - was).toInt()} extra'
          : null;
      rows.add((
        name: name,
        figure: figure,
        note: note,
        problem: missing || short || extra,
      ));
    }
    rows.sort((x, y) => (y.problem ? 1 : 0) - (x.problem ? 1 : 0));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final row in rows)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: SfColors.border)),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        row.name,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: row.problem
                              ? FontWeight.w700
                              : FontWeight.w500,
                          color: row.problem ? SfColors.red : SfColors.ink,
                        ),
                      ),
                      if (row.note != null)
                        Text(
                          row.note!,
                          style: const TextStyle(
                            fontSize: 14,
                            color: SfColors.red,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Text(
                  row.figure,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: row.problem ? FontWeight.w700 : FontWeight.w500,
                    color: row.problem ? SfColors.red : SfColors.muted,
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class FolderContentsSummary extends StatelessWidget {
  const FolderContentsSummary({super.key, required this.document});
  final Map<String, dynamic> document;
  @override
  Widget build(BuildContext context) {
    final inventory = document['folder_inventory'] as Map<String, dynamic>?;
    if (inventory == null) {
      return const Text(
        'Contents not recorded for this folder.',
        style: TextStyle(fontSize: 14, color: SfColors.muted),
      );
    }
    final receipt =
        document['current_contents_receipt'] as Map<String, dynamic>?;
    final status = document['contents_status'] ?? inventory['status'];
    final checked = receipt ?? inventory;
    final reason = '${receipt?['reason'] ?? ''}'.trim();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 4),
        Text(
          status == 'incomplete'
              ? 'Incomplete contents'
              : status == 'discrepancy'
              ? 'Contents discrepancy recorded'
              : receipt == null
              ? 'Contents declared complete'
              : 'Contents checked complete',
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: status == 'complete' ? SfColors.green : SfColors.red,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          '${inventory['total_pages']} pages registered${receipt == null ? '' : ' · ${receipt['total_pages']} received'}',
          style: const TextStyle(fontSize: 15, color: SfColors.muted),
        ),
        const SizedBox(height: 6),
        FolderItemRows(items: folderItems(checked), declared: receipt == null),
        if (reason.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(reason, style: const TextStyle(fontSize: 15)),
        ],
        if (receipt?['checked_at'] != null) ...[
          const SizedBox(height: 10),
          Text(
            'Checked by ${receipt?['checked_by'] ?? 'Recorded receiver'}, ${formatMovementListTime(receipt!['checked_at'].toString())}',
            style: const TextStyle(fontSize: 14, color: SfColors.muted),
          ),
        ],
      ],
    );
  }
}

/// Counts recorded for this particular receipt, rather than the latest receipt.
/// True only for a receipt that checked out clean: complete, every counted item matches what was registered, nothing
/// missing and no reason written. Same rule as the web History page, so a long list can fold clean receipts to one line.
bool receiptIsPlain(Map<String, dynamic>? receipt) {
  if (receipt == null || receipt['status'] != 'complete') return false;
  if ('${receipt['reason'] ?? ''}'.trim().isNotEmpty) return false;
  final registered = receipt['registered_total_pages'];
  final received = receipt['total_pages'];
  if (registered is num && received is num && registered != received) {
    return false;
  }
  for (final item in folderItems(receipt)) {
    final pages = item['pages'];
    final was = item['registered_pages'];
    if (pages is! num) return false;
    if (was is num && pages != was) return false;
    if (item['required'] == true && pages == 0) return false;
  }
  return true;
}

/// A receipt in a long history: a clean one is one line that opens to every count; anything else is open already.
class FolderReceiptFold extends StatefulWidget {
  const FolderReceiptFold({super.key, required this.receipt});
  final Map<String, dynamic>? receipt;

  @override
  State<FolderReceiptFold> createState() => _FolderReceiptFoldState();
}

class _FolderReceiptFoldState extends State<FolderReceiptFold> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final receipt = widget.receipt;
    if (!receiptIsPlain(receipt)) return FolderReceiptSummary(receipt: receipt);
    final total = receipt!['total_pages'];
    final line =
        'Receipt contents checked complete${total is num ? ' · $total ${total == 1 ? 'page' : 'pages'}' : ''}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          button: true,
          expanded: _open,
          child: InkWell(
            onTap: () => setState(() => _open = !_open),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      line,
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                        color: SfColors.green,
                      ),
                    ),
                  ),
                  Icon(
                    _open
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    color: SfColors.muted,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (_open) FolderReceiptSummary(receipt: receipt),
      ],
    );
  }
}

class FolderReceiptSummary extends StatelessWidget {
  const FolderReceiptSummary({super.key, required this.receipt});
  final Map<String, dynamic>? receipt;

  @override
  Widget build(BuildContext context) {
    final recorded = receipt;
    if (recorded == null) {
      return const Text(
        'Contents not recorded for this receipt.',
        style: TextStyle(fontSize: 14, color: SfColors.muted),
      );
    }
    final status = recorded['status'];
    final registered = recorded['registered_total_pages'];
    final received = recorded['total_pages'];
    final reason = '${recorded['reason'] ?? ''}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          status == 'complete'
              ? 'Receipt contents checked complete'
              : status == 'incomplete'
              ? 'Receipt contents incomplete'
              : status == 'discrepancy'
              ? 'Receipt contents discrepancy recorded'
              : 'Recorded receipt contents',
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: status == 'complete'
                ? SfColors.green
                : status == 'incomplete' || status == 'discrepancy'
                ? SfColors.red
                : SfColors.muted,
          ),
        ),
        Text(
          [
            if (registered is num) '$registered registered pages',
            if (received is num) '$received received pages',
            if (registered is! num && received is! num)
              'Page totals not recorded for this receipt.',
          ].join(' · '),
          style: const TextStyle(fontSize: 14),
        ),
        FolderItemRows(items: folderItems(recorded)),
        if (reason.trim().isNotEmpty)
          Text(reason, style: const TextStyle(fontSize: 14)),
      ],
    );
  }
}

class FolderInventoryEditor extends StatefulWidget {
  const FolderInventoryEditor({
    super.key,
    this.enabled = true,
    this.onChanged,
    this.checklistOnly = false,
    this.showIntroduction = true,
  });
  final bool enabled;
  final VoidCallback? onChanged;

  /// Definition editing never asks a manager to attest to physical custody.
  final bool checklistOnly;

  /// A surrounding section can supply the heading and counting guidance.
  final bool showIntroduction;
  @override
  State<FolderInventoryEditor> createState() => FolderInventoryEditorState();
}

class _Attachment {
  final name = TextEditingController();
  final pages = TextEditingController();
  bool required = true;
  void dispose() {
    name.dispose();
    pages.dispose();
  }
}

class FolderInventoryEditorState extends State<FolderInventoryEditor> {
  final _main = TextEditingController();
  final _attachments = <_Attachment>[];
  bool _confirmed = false;
  String? _error;
  int? _pages(String value) {
    final count = int.tryParse(value.trim());
    return count != null && count >= 0 && count <= 999 ? count : null;
  }

  bool get dirty =>
      _main.text.isNotEmpty || _attachments.isNotEmpty || _confirmed;
  Map<String, dynamic> get draft => {
    'items': [
      {'name': 'Main document', 'pages': _main.text, 'required': true},
      for (final row in _attachments)
        {
          'name': row.name.text,
          'pages': row.pages.text,
          'required': row.required,
        },
    ],
  };
  void restore(Map<String, dynamic> value) {
    clear();
    final items = folderItems(value);
    if (items.isEmpty) return;
    _main.text = '${items.first['pages'] ?? ''}';
    for (final item in items.skip(1).take(20)) {
      final row = _Attachment();
      row.name.text = '${item['name'] ?? ''}';
      row.pages.text = '${item['pages'] ?? ''}';
      row.required = item['required'] == true;
      _attachments.add(row);
    }
    setState(() => _confirmed = false);
  }

  void clear() {
    _main.clear();
    for (final row in _attachments) {
      row.dispose();
    }
    setState(() {
      _attachments.clear();
      _confirmed = false;
      _error = null;
    });
  }

  Map<String, dynamic>? validateAndRead() {
    final main = _pages(_main.text);
    final names = <String>{'main document'};
    String? message;
    if (main == null || main < 1) {
      message = 'Enter the actual main-document pages (1–999).';
    }
    for (final row in _attachments) {
      final name = row.name.text.trim();
      if (name.isEmpty || name.length > 100 || !names.add(name.toLowerCase())) {
        message ??=
            'Give each attachment a distinct name (up to 100 characters).';
      }
      if (_pages(row.pages.text) == null) {
        message ??=
            'Enter 0–999 pages for each attachment. Use 0 when it is missing.';
      }
    }
    if (!_confirmed) {
      message ??= 'Confirm you hold the folder and counted its contents.';
    }
    final items = <Map<String, dynamic>>[
      {'name': 'Main document', 'pages': main, 'required': true},
      for (final row in _attachments)
        {
          'name': row.name.text.trim(),
          'pages': _pages(row.pages.text),
          'required': row.required,
        },
    ];
    if (message == null &&
        items.fold<int>(0, (sum, item) => sum + (item['pages'] as int)) >
            9999) {
      message = 'The total may not exceed 9999 pages.';
    }
    setState(() => _error = message);
    if (message != null) {
      Scrollable.ensureVisible(
        context,
        duration: const Duration(milliseconds: 200),
        alignment: 0.2,
      );
      return null;
    }
    return {'items': items, 'count_confirmed': true};
  }

  List<Map<String, dynamic>>? validateChecklistAndRead() {
    final names = <String>{'main document'};
    String? message;
    if (_attachments.isEmpty) {
      message = 'Add at least one attachment before publishing.';
    }
    for (final row in _attachments) {
      final name = row.name.text.trim();
      if (name.isEmpty || name.length > 100 || !names.add(name.toLowerCase())) {
        message ??=
            'Give each attachment a distinct name (up to 100 characters).';
      }
    }
    setState(() => _error = message);
    if (message != null) return null;
    return [
      for (final row in _attachments)
        {'name': row.name.text.trim(), 'required': row.required},
    ];
  }

  @override
  void dispose() {
    _main.dispose();
    for (final row in _attachments) {
      row.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (widget.showIntroduction) ...[
        Text(
          widget.checklistOnly ? 'Checklist attachments' : 'Folder contents',
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 8),
        Text(
          widget.checklistOnly
              ? 'Define attachment names and which are required. Staff enter actual page counts when registering a physical folder.'
              : 'Count all physical pages, including attachments. List required items even when missing; enter 0 pages. Your office decides which items are required.',
          style: const TextStyle(fontSize: 14),
        ),
        const SizedBox(height: 12),
      ],
      if (!widget.checklistOnly)
        TextField(
          controller: _main,
          enabled: widget.enabled,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(
            labelText: 'Main document pages',
            border: OutlineInputBorder(),
          ),
          onChanged: (_) {
            setState(() => _error = null);
            widget.onChanged?.call();
          },
        ),
      for (final row in _attachments)
        Padding(
          padding: const EdgeInsets.only(top: 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: row.name,
                onChanged: (_) => widget.onChanged?.call(),
                enabled: widget.enabled,
                maxLength: 100,
                decoration: const InputDecoration(
                  labelText: 'Attachment name',
                  hintText: 'Name from your office checklist',
                  border: OutlineInputBorder(),
                ),
              ),
              if (!widget.checklistOnly) ...[
                const SizedBox(height: 8),
                TextField(
                  controller: row.pages,
                  onChanged: (_) => widget.onChanged?.call(),
                  enabled: widget.enabled,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(
                    labelText: 'Attachment pages',
                    helperText: '0 = missing',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Required attachment'),
                value: row.required,
                onChanged: widget.enabled
                    ? (value) {
                        setState(() => row.required = value ?? true);
                        widget.onChanged?.call();
                      }
                    : null,
              ),
              TextButton.icon(
                onPressed: widget.enabled
                    ? () {
                        setState(() => _attachments.remove(row));
                        row.dispose();
                        widget.onChanged?.call();
                      }
                    : null,
                icon: const Icon(Icons.delete_outline),
                label: const Text('Remove attachment'),
              ),
            ],
          ),
        ),
      if (_attachments.length < 20)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: widget.enabled
                ? () {
                    setState(() => _attachments.add(_Attachment()));
                    widget.onChanged?.call();
                  }
                : null,
            icon: const Icon(Icons.add),
            label: const Text('Add attachment'),
          ),
        ),
      if (!widget.checklistOnly)
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: _confirmed,
          onChanged: widget.enabled
              ? (value) => setState(() {
                  _confirmed = value ?? false;
                  _error = null;
                })
              : null,
          title: const Text(
            'I physically hold this folder and counted its contents.',
          ),
        ),
      if (_error != null)
        Text(_error!, style: const TextStyle(color: SfColors.red)),
    ],
  );
}

Future<Map<String, dynamic>?> showFolderReceiptDialog(
  BuildContext context,
  Map<String, dynamic> document,
) => showDialog<Map<String, dynamic>>(
  context: context,
  barrierDismissible: false,
  builder: (_) => _FolderReceiptDialog(document: document),
);

class _FolderReceiptDialog extends StatefulWidget {
  const _FolderReceiptDialog({required this.document});
  final Map<String, dynamic> document;
  @override
  State<_FolderReceiptDialog> createState() => _FolderReceiptDialogState();
}

class _FolderReceiptDialogState extends State<_FolderReceiptDialog> {
  late final _inventory =
      widget.document['folder_inventory'] as Map<String, dynamic>?;
  late final _items = folderItems(_inventory);
  late final _counts = [for (final _ in _items) TextEditingController()];
  final _reason = TextEditingController();
  String? _error;
  List<int?> get _values => [
    for (final controller in _counts) int.tryParse(controller.text.trim()),
  ];
  // A count that has not been typed yet is not a discrepancy, so the button
  // keeps its plain "Confirm receipt" label until a typed count differs.
  bool get _different => List.generate(
    _items.length,
    (i) => _values[i] != null && _values[i] != _items[i]['pages'],
  ).any((v) => v);
  bool get _incomplete => List.generate(
    _items.length,
    (i) =>
        _items[i]['required'] == true &&
        _values[i] != null &&
        (_values[i] == 0 || _values[i]! < (_items[i]['pages'] as int)),
  ).any((v) => v);
  @override
  void dispose() {
    for (final controller in _counts) {
      controller.dispose();
    }
    _reason.dispose();
    super.dispose();
  }

  void _save() {
    final counts = _values;
    if (counts.any((value) => value == null || value < 0 || value > 999) ||
        counts.fold<int>(0, (sum, n) => sum + (n ?? 0)) > 9999) {
      setState(
        () => _error =
            'Enter actual whole page counts from 0–999 (total up to 9999).',
      );
      return;
    }
    if (_different && _reason.text.trim().length < 5) {
      setState(
        () => _error = 'Describe the discrepancy (at least 5 characters).',
      );
      return;
    }
    Navigator.pop(context, {
      'confirmed': true,
      'items': [
        for (var i = 0; i < _items.length; i++)
          {'id': _items[i]['id'], 'pages': counts[i]},
      ],
      'reason': _reason.text.trim(),
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    scrollable: true,
    insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
    title: const Text('Check folder contents'),
    content: SizedBox(
      width: 420,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('${widget.document['id']}'),
            Text(
              _inventory == null
                  ? 'No inventory was recorded for this older folder. Check its reference and confirm physical receipt.'
                  : '${_inventory['total_pages']} registered pages. Count what actually arrived; enter 0 for a missing item. The QR does not count pages.',
            ),
            for (var i = 0; i < _items.length; i++)
              Padding(
                padding: const EdgeInsets.only(top: 14),
                child: TextField(
                  controller: _counts[i],
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: InputDecoration(
                    labelText: '${_items[i]['name']} — received pages',
                    helperText:
                        '${_items[i]['pages']} registered${_items[i]['required'] == true ? ' · required' : ''}',
                    border: const OutlineInputBorder(),
                  ),
                  onChanged: (_) => setState(() => _error = null),
                ),
              ),
            if (_items.isNotEmpty &&
                _values.every((value) => value != null)) ...[
              const SizedBox(height: 12),
              Text(
                '${_values.fold<int>(0, (sum, value) => sum + (value ?? 0))} received / ${_inventory!['total_pages']} registered pages${_incomplete
                    ? ' · Incomplete contents'
                    : _different
                    ? ' · Discrepancy'
                    : ' · Counts match'}',
              ),
            ],
            if (_different)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: TextField(
                  controller: _reason,
                  maxLength: 1000,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'Discrepancy / missing item details',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (_) => setState(() => _error = null),
                ),
              ),
            // One confirmation: the button below is it. No separate tick box.
            const Padding(
              padding: EdgeInsets.only(top: 14),
              child: Text(
                'By pressing the button below, you confirm that you physically received this folder and checked its reference and contents.',
              ),
            ),
            if (_error != null)
              Text(_error!, style: const TextStyle(color: SfColors.red)),
          ],
        ),
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed: _save,
        child: Text(
          _incomplete
              ? 'Receive incomplete folder'
              : _different
              ? 'Receive with discrepancy'
              : 'Confirm receipt',
        ),
      ),
    ],
  );
}
