import 'dart:async';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../utils/folder_access.dart';
import '../../providers/auth_provider.dart';
import '../../services/api_client.dart';
import '../../theme/smartflow_theme.dart';
import '../../widgets/document_qr_card.dart';
import '../../widgets/document_summary.dart';
import '../../widgets/sf_widgets.dart';
import '../../utils/live_refresh.dart';
import '../../utils/document_queue.dart';
import '../../utils/api_error.dart';
import '../../utils/tracking_id.dart';
import '../../widgets/document_journey.dart';
import '../../widgets/destination_correction.dart';
import '../../widgets/delay_reason.dart';
import '../../widgets/folder_reminder.dart';
import '../../widgets/sf_pdf_chrome.dart';
import 'package:intl/intl.dart';

bool _hasFilingEvidence(Map<String, dynamic> row) {
  final filing = row['filed_by'];
  final at = row['filed_at'] ?? (filing is Map ? filing['filed_at'] : null);
  return at?.toString().trim().isNotEmpty ?? false;
}

/// A folder counted short of its required papers or pages says so in the list as well as in its details,
/// so a head can spot it without opening every folder. Null when nothing is short.
String? papersFlagLabel(Map<String, dynamic> row) {
  final inventory = row['folder_inventory'];
  final status =
      row['contents_status'] ?? (inventory is Map ? inventory['status'] : null);
  if (status != 'incomplete') return null;
  return row['type'] == 'Disbursement Voucher'
      ? 'Supporting documents incomplete'
      : 'Contents incomplete';
}

/// A finished folder needs its identity and where it rests, not the full waiting card.
class _CompletedFolderSummary extends StatelessWidget {
  const _CompletedFolderSummary({required this.row});
  final Map<String, dynamic> row;

  @override
  Widget build(BuildContext context) {
    final overdue = row['is_overdue'] == true;
    final office = row['current_office_name']?.toString();
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${row['id']} · Reference: ${row['reference_no'] ?? '—'}',
            style: const TextStyle(
              fontSize: 14,
              color: SfColors.muted,
              height: 1.4,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              DocumentStatus(document: row),
              if (papersFlagLabel(row) != null)
                SfStatusPill(
                  label: papersFlagLabel(row)!,
                  tone: SfPillTone.warning,
                ),
              Text(
                '${overdue ? 'Overdue · ' : ''}${_hasFilingEvidence(row) ? 'Filed' : 'Route complete'}',
                style: TextStyle(
                  fontSize: 14,
                  color: overdue ? SfColors.red : SfColors.muted,
                ),
              ),
              if (office != null && office.isNotEmpty)
                Text(
                  office,
                  style: const TextStyle(fontSize: 14, color: SfColors.muted),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class DocumentsScreen extends StatefulWidget {
  const DocumentsScreen({
    super.key,
    this.initialDocumentId,
    this.municipal = false,
    this.initialOfficeId,
    this.initialOverdue = false,
    this.initialTray,
    this.fromRequest = false,
    this.homeRoute,
  });
  final String? initialDocumentId;
  final bool municipal;
  final int? initialOfficeId;
  final bool initialOverdue;
  final String? initialTray;
  final bool fromRequest;
  final String? homeRoute;
  @override
  State<DocumentsScreen> createState() => _DocumentsScreenState();
}

class _DocumentsScreenState extends State<DocumentsScreen>
    with LiveRefresh<DocumentsScreen> {
  List<Map<String, dynamic>> _documents = [];
  Map<String, dynamic>? _doc;
  String? _selected;
  String _tray = 'incoming';
  String _query = '';
  String? _error;
  bool _loading = true;
  final bool _busy = false;
  int _request = 0;
  bool _docFresh = false;
  bool _overdueOnly = false;
  String _sort = 'urgency';
  Timer? _searchTimer;
  int _offset = 0;
  int _total = 0;
  bool _hasMore = false;
  Map<String, dynamic> _trayCounts = {};
  int _overdueCount = 0;
  DateTime? _updated;
  Object? _loadedQuery;
  late Object _accountKey;
  final _searchController = TextEditingController();

  Object get _identity {
    final auth = context.read<AuthProvider>();
    return (
      auth,
      auth.token,
      auth.user?.id,
      auth.user?.officeId,
      auth.user?.role,
    );
  }

  Object get _queryKey => (
    _identity,
    widget.municipal,
    widget.initialOfficeId,
    _selected,
    _tray,
    _overdueOnly,
    _query.trim(),
    _sort,
    _offset,
  );
  static const _trays = {
    'incoming': 'Incoming',
    'in_office': 'At your office',
    'forwarded': 'Sent',
    'completed': 'Completed',
  };

  @override
  void initState() {
    super.initState();
    _accountKey = _identity;
    _selected = widget.initialDocumentId == null
        ? null
        : parseTrackingId(widget.initialDocumentId!) ??
              widget.initialDocumentId!.trim();
    _tray = widget.initialTray ?? (widget.municipal ? 'in_office' : 'incoming');
    _overdueOnly = widget.initialOverdue;
    _load();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = Provider.of<AuthProvider>(context);
    final identity = (
      auth,
      auth.token,
      auth.user?.id,
      auth.user?.officeId,
      auth.user?.role,
    );
    if (_accountKey != identity) {
      _accountKey = identity;
      _load();
    }
  }

  @override
  void didUpdateWidget(covariant DocumentsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialDocumentId != widget.initialDocumentId ||
        oldWidget.initialTray != widget.initialTray ||
        oldWidget.initialOverdue != widget.initialOverdue ||
        oldWidget.initialOfficeId != widget.initialOfficeId ||
        oldWidget.municipal != widget.municipal) {
      _searchTimer?.cancel();
      _selected = widget.initialDocumentId == null
          ? null
          : parseTrackingId(widget.initialDocumentId!) ??
                widget.initialDocumentId!.trim();
      _tray =
          widget.initialTray ?? (widget.municipal ? 'in_office' : 'incoming');
      _overdueOnly = widget.initialOverdue;
      _offset = 0;
      _load();
    }
  }

  @override
  Future<void> refreshLiveData() async {
    if (!_busy && !_loading) await _load(background: true);
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  void _filterChanged() {
    _searchTimer?.cancel();
    _query = _searchController.text;
    _offset = 0;
    _load(background: true);
  }

  Future<void> _load({bool background = false}) async {
    final request = ++_request;
    final selected = _selected;
    final query = _queryKey;
    final sameQuery = _loadedQuery == query;
    setState(() {
      if (!background || !sameQuery) {
        _loading = true;
      }
      if (!sameQuery) {
        _documents = [];
        _doc = null;
        _trayCounts = {};
        _total = 0;
        _hasMore = false;
        _overdueCount = 0;
        _updated = null;
        _loadedQuery = null;
        _error = null;
      }
      _docFresh = false;
      if (_doc?['id'] != selected) {
        _doc = null;
      }
    });
    try {
      final api = context.read<AuthProvider>().api;
      Future<Map<String, dynamic>> selectedDetail() async {
        try {
          return await api.officeDocuments(id: selected);
        } catch (error) {
          if (error is! ApiException || error.statusCode != 404) rethrow;
          final shown = await api.documentShow(selected!);
          // The summary says what may be read, so history is never asked for when the server would refuse it.
          final activity = isRestrictedFolder(shown['document'] as Map)
              ? const <String, dynamic>{}
              : await api.documentMovements(selected);
          return {
            'read_only': true,
            'document': {
              ...shown['document'] as Map,
              'tray': (shown['document'] as Map)['trail_complete'] == true
                  ? 'completed'
                  : 'elsewhere',
              'can_file': false,
              'can_correct_destination': false,
              'journey': activity['movements'] ?? [],
            },
          };
        }
      }

      final result = widget.municipal
          ? await api.municipalDocuments(
              id: selected,
              tray: _tray,
              search: _query,
              sort: _sort,
              overdue: _overdueOnly,
              currentOfficeId: widget.initialOfficeId,
              limit: selected == null ? 50 : null,
              offset: _offset,
            )
          : selected == null
          ? await api.officeDocumentPage(
              tray: _tray,
              search: _query,
              sort: _sort,
              overdue: _overdueOnly,
              offset: _offset,
            )
          : await selectedDetail();
      if (!mounted || request != _request || query != _queryKey) return;
      setState(() {
        if (selected == null) {
          _documents = List<Map<String, dynamic>>.from(
            result['documents'] as List,
          );
          _total = (result['total'] as num).toInt();
          _hasMore = result['has_more'] == true;
          _trayCounts = Map<String, dynamic>.from(result['tray_counts'] as Map);
          _overdueCount = (result['overdue_count'] as num).toInt();
          if (_documents.isEmpty && _offset > 0 && _total <= _offset) {
            _offset = 0;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted) _load(background: true);
            });
          }
        } else {
          final next = Map<String, dynamic>.from(result['document'] as Map);
          next['read_only'] = result['read_only'] == true;
          _doc = next;
          _docFresh = true;
        }
        _updated = DateTime.now();
        _loadedQuery = query;
        _error = null;
      });
    } catch (e) {
      if (mounted && request == _request && query == _queryKey) {
        setState(() => _error = apiErrorMessage(e));
      }
    } finally {
      if (mounted && request == _request && query == _queryKey) {
        setState(() => _loading = false);
      }
    }
  }

  /// Receiving, sending and filing are recorded only in Scan, so this just opens it for this folder.
  void _openScan() {
    final id = _doc?['id']?.toString();
    if (id == null || id.isEmpty) return;
    context.go('/staff/scan?id=${Uri.encodeQueryComponent(id)}');
  }

  @override
  Widget build(BuildContext context) {
    final doc = _doc;
    final rows = _documents;
    final readOnly =
        context.watch<AuthProvider>().user?.role != 'staff' ||
        widget.municipal ||
        doc?['read_only'] == true;
    final views = {
      for (final entry in _trays.entries)
        if (!widget.municipal || entry.key != 'incoming')
          entry.key: widget.municipal && entry.key == 'in_office'
              ? 'At offices'
              : entry.value,
      'overdue': 'Overdue',
    };
    String viewLabel(String value) {
      final label = views[value]!;
      if (_trayCounts.isEmpty) return '$label (—)';
      final count = value == 'overdue'
          ? _overdueCount
          : (_trayCounts[value] as num?)?.toInt() ?? 0;
      return count > 0 ? '$label ($count)' : label;
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(18, 18, 18, 32),
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: SfPageTitle(
                  title: _selected == null ? 'Documents' : 'Document details',
                  subtitle: _selected != null
                      ? null
                      : widget.municipal
                      ? 'Browse folders across all offices.'
                      : null,
                ),
              ),
              IconButton(
                tooltip: 'Refresh',
                onPressed: _busy ? null : _load,
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          if (_updated != null && _error != null)
            Text(
              '${_error == null ? 'Updated' : 'Last successful update'} ${DateFormat.Hms().format(_updated!)}',
              style: const TextStyle(fontSize: 13, color: SfColors.muted),
            ),
          if (widget.municipal)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child: Text(
                'Municipal oversight · office staff record receiving and sending.',
              ),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _updated == null
                        ? 'Documents unavailable. $_error'
                        : 'Refresh failed. Previously loaded data may be stale. $_error',
                    style: const TextStyle(color: SfColors.red),
                  ),
                  TextButton(
                    onPressed: _busy ? null : _load,
                    child: const Text('Retry'),
                  ),
                ],
              ),
            ),
          if (_selected != null)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.only(right: 12),
                ),
                onPressed: _busy
                    ? null
                    : () {
                        if (widget.fromRequest && context.canPop()) {
                          context.pop();
                          return;
                        }
                        _selected = null;
                        _load();
                      },
                icon: const Icon(Icons.arrow_back),
                label: Text(
                  widget.fromRequest ? 'Back to request' : 'Back to documents',
                ),
              ),
            ),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(28),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_selected == null) ...[
            const SizedBox(height: 14),
            InputDecorator(
              decoration: const InputDecoration(
                labelText: 'View',
                isDense: true,
                contentPadding: EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 4,
                ),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  key: const ValueKey('documents-view'),
                  value: _overdueOnly
                      ? 'overdue'
                      : views.containsKey(_tray)
                      ? _tray
                      : null,
                  hint: const Text('Choose view'),
                  isExpanded: true,
                  itemHeight: null,
                  borderRadius: BorderRadius.circular(10),
                  menuMaxHeight: MediaQuery.sizeOf(context).height * .6,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: SfColors.ink,
                    fontSize: 16,
                    height: 1.25,
                  ),
                  items: [
                    for (final value in views.keys)
                      DropdownMenuItem(
                        value: value,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 8),
                          child: Text(viewLabel(value)),
                        ),
                      ),
                  ],
                  onChanged: _busy
                      ? null
                      : (value) {
                          if (value == null) return;
                          setState(() {
                            _overdueOnly = value == 'overdue';
                            if (!_overdueOnly) _tray = value;
                          });
                          _filterChanged();
                        },
                ),
              ),
            ),
            if (_overdueOnly) ...[
              const SizedBox(height: 8),
              Text(
                widget.municipal && widget.initialOfficeId == null
                    ? 'Overdue folders across municipal offices'
                    : 'Overdue folders across active trays',
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchController,
                    decoration: const InputDecoration(
                      labelText: 'Search ID, title or reference',
                      prefixIcon: Icon(Icons.search),
                    ),
                    onChanged: (v) {
                      _searchTimer?.cancel();
                      _searchTimer = Timer(
                        const Duration(milliseconds: 400),
                        () {
                          setState(() => _query = v);
                          _filterChanged();
                        },
                      );
                    },
                  ),
                ),
                PopupMenuButton<String>(
                  tooltip:
                      'Sort folders · ${switch (_sort) {
                        'waiting' => 'Longest wait',
                        'recent' => 'Latest movement',
                        _ => 'Urgency',
                      }}',
                  icon: const Icon(Icons.sort),
                  initialValue: _sort,
                  onSelected: (value) {
                    setState(() => _sort = value);
                    _filterChanged();
                  },
                  itemBuilder: (_) => const [
                    PopupMenuItem(value: 'urgency', child: Text('Urgency')),
                    PopupMenuItem(
                      value: 'waiting',
                      child: Text('Longest wait'),
                    ),
                    PopupMenuItem(
                      value: 'recent',
                      child: Text('Latest movement'),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 8),
            if (_trayCounts.isEmpty || _total != 1 || _offset != 0)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Text(
                  _trayCounts.isEmpty
                      ? 'Document count unavailable'
                      : _total == 0
                      ? '0 documents'
                      : '${_offset + 1}–${_offset + rows.length} of $_total documents',
                  style: const TextStyle(fontSize: 14, color: SfColors.muted),
                ),
              ),
            if (rows.isEmpty && _error == null)
              SfEmptyState(
                icon: Icons.folder_open_outlined,
                title: _query.trim().isNotEmpty
                    ? 'No matching documents'
                    : _overdueOnly
                    ? 'No overdue folders'
                    : 'No documents in this tray.',
                subtitle: _query.trim().isNotEmpty
                    ? 'Try another search or choose another tray.'
                    : _overdueOnly
                    ? 'No overdue folders were found in this view. Choose a tray to browse other folders.'
                    : widget.municipal
                    ? 'Folders registered by municipal offices will appear here.'
                    : _tray == 'incoming'
                    ? 'Folders sent to your office will appear here when they are ready to receive.'
                    : _tray == 'completed'
                    ? 'Completed folders remain here with their QR and movement history.'
                    : readOnly
                    ? 'Office staff register folders and record receiving and sending. Use Scan to find a folder that has a label.'
                    : 'Scan a folder to check its status, or register a new document.',
                actionLabel: widget.municipal ? null : 'Scan a folder',
                onAction: widget.municipal
                    ? null
                    : () {
                        final role = context.read<AuthProvider>().user!.role;
                        context.go('${widget.homeRoute ?? '/$role'}/scan');
                      },
              ),
            for (final row in rows)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SfFormCard(
                  flat: true,
                  padding: row['tray'] == 'completed'
                      ? const EdgeInsets.symmetric(horizontal: 14, vertical: 8)
                      : const EdgeInsets.all(14),
                  child: ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: row['tray'] == 'completed'
                        ? Text(
                            row['title'].toString(),
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                              height: 1.35,
                            ),
                          )
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              // The same order as the web's phone list: ID and status, the papers flag, then the title.
                              Wrap(
                                spacing: 8,
                                runSpacing: 6,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  Text(
                                    '${row['id']}',
                                    style: const TextStyle(
                                      fontSize: 14,
                                      color: SfColors.muted,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  DocumentStatus(document: row),
                                  if (papersFlagLabel(row) != null)
                                    SfStatusPill(
                                      label: papersFlagLabel(row)!,
                                      tone: SfPillTone.warning,
                                    ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Text(
                                row['title'].toString(),
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 16,
                                  height: 1.35,
                                ),
                              ),
                            ],
                          ),
                    subtitle: row['tray'] == 'completed'
                        ? _CompletedFolderSummary(row: row)
                        : Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Reference: ${row['reference_no'] ?? '—'}',
                                  style: const TextStyle(
                                    fontSize: 14,
                                    color: SfColors.muted,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  '${row['is_overdue'] == true ? 'Overdue · ' : ''}Waiting ${elapsedLabel(row['hours_waiting'])}',
                                  style: TextStyle(
                                    fontSize: 14,
                                    color: row['is_overdue'] == true
                                        ? SfColors.red
                                        : SfColors.muted,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  '${row['tray'] == 'incoming'
                                      ? 'From ${row['current_office_name']}'
                                      : row['tray'] == 'forwarded'
                                      ? 'To ${row['destination_office_name'] ?? 'Unspecified office'}'
                                      : row['current_office_name']}',
                                  style: const TextStyle(
                                    fontSize: 14,
                                    color: SfColors.muted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () {
                      _selected = row['id'].toString();
                      _load();
                    },
                  ),
                ),
              ),
            if (_total > 50)
              Wrap(
                spacing: 12,
                children: [
                  OutlinedButton(
                    onPressed: _offset == 0
                        ? null
                        : () {
                            _offset = (_offset - 50).clamp(0, 1000000);
                            _load();
                          },
                    child: const Text('Previous page'),
                  ),
                  OutlinedButton(
                    onPressed: !_hasMore
                        ? null
                        : () {
                            _offset += 50;
                            _load();
                          },
                    child: const Text('Next page'),
                  ),
                ],
              ),
          ] else if (doc != null) ...[
            const SizedBox(height: 12),
            SfFormCard(
              child: DocumentSummary(
                document: doc,
                calm: true,
                action: isRestrictedFolder(doc)
                    ? null
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (!readOnly)
                            Text(
                              doc['tray'] == 'completed' &&
                                      doc['can_return_to_accounting'] != true
                                  ? 'Route complete.'
                                  : doc['can_return_to_accounting'] == true
                                  ? 'Route complete at Treasury. Return to Accounting only if it goes back.'
                                  : doc['tray'] == 'incoming'
                                  ? 'Next: receive this folder'
                                  : doc['can_file'] == true
                                  ? 'No fixed route. File it here when the work is done.'
                                  : doc['suggested_forward'] is Map
                                  ? 'Send to ${(doc['suggested_forward'] as Map)['office_name']}'
                                  : doc['tray'] == 'in_office'
                                  ? 'Next: send this folder'
                                  : 'Waiting on the next office',
                              style: const TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 16,
                                color: SfColors.ink,
                              ),
                            ),
                          if (!_docFresh)
                            Text(
                              readOnly
                                  ? 'We could not confirm where this folder is. Refresh to check again.'
                                  : 'We could not confirm where this folder is. The buttons stay off until it is checked again.',
                              style: TextStyle(color: SfColors.red),
                            ),
                          const SizedBox(height: 14),
                          if (readOnly)
                            const SizedBox.shrink()
                          else if (doc['tray'] == 'completed' &&
                              doc['can_return_to_accounting'] != true) ...[
                            const Text(
                              'Route complete. The QR label and the folder history stay available.',
                            ),
                          ] else if (doc['tray'] == 'incoming') ...[
                            SfPrimaryButton(
                              loading: _busy,
                              onPressed: _busy || !_docFresh ? null : _openScan,
                              label: 'Receive this folder',
                            ),
                            const SizedBox(height: 10),
                            const Text(
                              'This opens Scan. Scan the folder there. Nothing is recorded until you confirm.',
                            ),
                          ] else if (doc['tray'] == 'in_office' ||
                              doc['can_return_to_accounting'] == true) ...[
                            if (doc['can_file'] == true) ...[
                              SfPrimaryButton(
                                loading: _busy,
                                onPressed: _busy || !_docFresh
                                    ? null
                                    : _openScan,
                                label: 'File this folder',
                              ),
                              const SizedBox(height: 10),
                            ],
                            const Text(
                              'This opens Scan. Scan the folder there. Nothing is recorded until you confirm.',
                            ),
                            const SizedBox(height: 10),
                            Text(
                              doc['can_file'] == true
                                  ? 'Send it only if another office still needs the folder.'
                                  : 'Hand over the actual folder. It appears in that office’s Incoming tray.',
                            ),
                            const SizedBox(height: 10),
                            if (doc['can_file'] == true)
                              SfSecondaryOutlineButton(
                                onPressed: _busy || !_docFresh
                                    ? null
                                    : _openScan,
                                label: 'Send this folder',
                              )
                            else
                              SfPrimaryButton(
                                loading: _busy,
                                onPressed: _busy || !_docFresh
                                    ? null
                                    : _openScan,
                                label: doc['can_return_to_accounting'] == true
                                    ? 'Return to Accounting'
                                    : 'Send this folder',
                              ),
                          ] else
                            const Text(
                              'Awaiting the receiving office’s confirmation. Opening the QR does not receive the folder.',
                            ),
                        ],
                      ),
              ),
            ),
            const SizedBox(height: 18),
            DestinationCorrectionAction(
              document: doc,
              disabled: _busy || !_docFresh,
              onChanged: () => _load(),
            ),
            DelayReasonSection(
              document: doc,
              disabled: _busy || !_docFresh,
              onChanged: () => _load(),
            ),
            FolderReminderSection(
              document: doc,
              disabled: _busy || !_docFresh,
              onChanged: () => _load(),
            ),
            if (!isRestrictedFolder(doc))
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('Folder history'),
                children: [
                  DocumentJourney(document: doc),
                  TextButton(
                    onPressed: () {
                      final role = context.read<AuthProvider>().user!.role;
                      context.go(
                        '${widget.homeRoute ?? '/$role'}/history',
                        extra: {'documentId': doc['id']},
                      );
                    },
                    child: const Text('Open full activity history →'),
                  ),
                ],
              ),
            if (doc['qr_payload'] != null)
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('QR label'),
                children: [
                  DocumentQrCard(
                    id: doc['id'].toString(),
                    payload: doc['qr_payload'].toString(),
                    showId: false,
                  ),
                ],
              ),
            if (readOnly && !widget.municipal)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Text(
                  doc['tray'] == 'elsewhere'
                      ? 'View only · this folder is not at your office. The office holding it records receiving and sending.'
                      : 'Office oversight · office staff record receiving and sending.',
                  style: const TextStyle(fontSize: 14, color: SfColors.muted),
                ),
              ),
          ],
        ],
      ),
    );
  }
}
