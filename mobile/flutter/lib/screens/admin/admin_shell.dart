import '../../widgets/home_folder_actions.dart';
import '../../widgets/overdue_hero.dart';
import '../../utils/live_refresh.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../models/user.dart';
import '../../providers/auth_provider.dart';
import '../../services/api_client.dart';
import '../../services/smartflow_api.dart';
import '../../utils/format_time.dart';
import '../../utils/office_rules.dart';
import '../../utils/report_metrics.dart';
import '../../utils/user_directory.dart';
import '../../theme/sf_icons.dart';
import '../../theme/smartflow_theme.dart';
import '../shared/change_password_sheet.dart';
import '../shared/edit_profile_sheet.dart';
import '../shared/profile_photo.dart';
import '../../widgets/sf_help.dart';
import '../../widgets/sf_page.dart';
import '../../utils/api_error.dart';
import '../../widgets/sf_account_menu.dart';
import '../../widgets/sf_widgets.dart';
import '../../widgets/sf_pdf_chrome.dart';
import '../../widgets/profile_snapshot_feedback.dart';
import '../staff/clerk_widgets.dart';
import 'department_performance.dart';
import 'workflow_monitoring.dart';
import 'admin_widgets.dart';

// ─── Shell ───────────────────────────────────────────────────────────────────

class AdminShell extends StatefulWidget {
  const AdminShell({super.key, required this.child});

  final Widget child;

  @override
  State<AdminShell> createState() => _AdminShellState();
}

class _AdminShellState extends State<AdminShell> {
  int _pendingSignups = 0;
  int _pendingRequests = 0;

  @override
  void initState() {
    super.initState();
    _loadPendingBadge();
  }

  Future<void> _loadPendingBadge() async {
    final auth = context.read<AuthProvider>();
    if (!auth.isAuthenticated || auth.user!.role != 'admin') return;
    try {
      final dash = await auth.api.accountantDashboard();
      final n = (dash['stats']?['pending_signups'] as int?) ?? 0;
      if (mounted) refreshPendingBadge(n);
      if (!mounted) return;
      final pending = await sfPendingRequestCount(context);
      if (mounted) setState(() => _pendingRequests = pending);
    } catch (_) {}
  }

  void refreshPendingBadge(int count) {
    if (mounted) setState(() => _pendingSignups = count);
  }

  static const _primaryTabs = [
    '/admin',
    '/admin/history',
    '/admin/reports',
    '/admin/alerts',
  ];

  int _indexForPath(String loc) => _primaryTabs.indexWhere((t) => loc == t);

  void _onTab(int i) {
    context.go(_primaryTabs[i]);
    _loadPendingBadge();
  }

  @override
  Widget build(BuildContext context) {
    final loc = GoRouterState.of(context).uri.path;
    final index = _indexForPath(loc);
    final profileActive = sfIsOnProfilePage(loc, 'admin');

    return SfNavBadgeScope(
      alertCount: 0,
      child: SfAppScaffold(
        currentIndex: index,
        onTab: _onTab,
        onMenu: () => showSfRoleMoreSheet(
          context,
          pendingSignups: _pendingSignups,
          pendingRequests: _pendingRequests,
        ),
        onProfile: () => context.go(sfProfileRouteForRole('admin')),
        profileActive: profileActive,
        menuActive: index < 0 && !profileActive,
        tabs: [
          const SfNavTab(
            icon: SfIcons.adminHome,
            activeIcon: SfIcons.adminHomeActive,
            label: 'Home',
          ),
          const SfNavTab(
            icon: SfIcons.clerkHistory,
            activeIcon: SfIcons.clerkHistoryActive,
            label: 'History',
          ),
          const SfNavTab(
            icon: SfIcons.adminCoaSummary,
            activeIcon: SfIcons.adminCoaSummaryActive,
            label: 'Reports',
            elevated: true,
          ),
          const SfNavTab(
            icon: SfIcons.clerkAlerts,
            activeIcon: SfIcons.clerkAlertsActive,
            label: 'Alerts',
          ),
          SfNavTab(
            icon: SfIcons.menu,
            label: 'Menu',
            badge: _pendingSignups > 0 ? _pendingSignups : null,
          ),
        ],
        body: widget.child,
      ),
    );
  }
}

// ─── Profile (public for router) ───────────────────────────────────────────

class AdminProfileView extends StatefulWidget {
  const AdminProfileView({super.key, required this.user});

  final AppUser user;

  @override
  State<AdminProfileView> createState() => _AdminProfileViewState();
}

class _AdminProfileViewState extends State<AdminProfileView> {
  String? _activeDocs;
  String? _overdue;
  String? _pending;
  bool? _apiOnline;
  bool _statsLoading = true;
  String? _statsError;
  DateTime? _statsUpdated;
  int _statsRead = 0;
  late Object _statsIdentity;
  bool _photoBusy = false;

  @override
  void initState() {
    super.initState();
    _statsIdentity = context.read<AuthProvider>().sessionIdentity;
    _loadMunicipalStats();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final identity = context.read<AuthProvider>().sessionIdentity;
    if (_statsIdentity == identity) return;
    _statsIdentity = identity;
    _activeDocs = _overdue = _pending = null;
    _apiOnline = null;
    _statsUpdated = null;
    _statsError = null;
    _loadMunicipalStats();
  }

  Future<void> _loadMunicipalStats() async {
    if (!mounted) return;
    final auth = context.read<AuthProvider>();
    if (!auth.isAuthenticated || auth.loggingOut) return;
    final identity = auth.sessionIdentity;
    final api = auth.api;
    final read = ++_statsRead;
    bool current() =>
        mounted && read == _statsRead && auth.sessionIdentity == identity;
    setState(() {
      _statsLoading = true;
      _apiOnline = null;
    });
    try {
      final data = await api.accountantDashboard();
      if (!current()) return;
      final stats = data['stats'] as Map<String, dynamic>? ?? {};
      Map<String, dynamic> status;
      try {
        status = await api.systemStatus();
      } catch (error) {
        throw ApiException(
          'System status unavailable. ${apiErrorMessage(error)}',
        );
      }
      if (!mounted || !current()) return;
      final apiStatus = (status['status'] as Map?)?['api']?.toString();
      setState(() {
        _activeDocs = '${stats['active_documents'] ?? '—'}';
        _overdue = '${stats['overdue'] ?? '—'}';
        _pending = '${stats['pending_signups'] ?? '—'}';
        _statsError = null;
        _apiOnline = apiStatus?.startsWith('On') == true
            ? true
            : apiStatus?.startsWith('Off') == true
            ? false
            : null;
        _statsUpdated = DateTime.now();
      });
      final n = (stats['pending_signups'] as int?) ?? 0;
      context.findAncestorStateOfType<_AdminShellState>()?.refreshPendingBadge(
        n,
      );
    } catch (error) {
      if (current()) setState(() => _statsError = apiErrorMessage(error));
    } finally {
      if (current()) setState(() => _statsLoading = false);
    }
  }

  Future<void> _logout() async {
    await sfLogout(context);
  }

  Future<void> _openChangePassword() async {
    await ChangePasswordSheet.show(context);
  }

  Future<void> _openEditProfile() async {
    await EditProfileSheet.show(context);
  }

  Future<void> _changePhoto() async {
    setState(() => _photoBusy = true);
    await sfPickAndUploadProfilePhoto(context);
    if (mounted) setState(() => _photoBusy = false);
  }

  Future<void> _removePhoto() async {
    setState(() => _photoBusy = true);
    await sfRemoveProfilePhoto(context);
    if (mounted) setState(() => _photoBusy = false);
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AuthProvider>().user ?? widget.user;
    final bottomInset = MediaQuery.paddingOf(context).bottom;
    final isSecurity = sfIsProfileSecurityView(context);

    return RefreshIndicator(
      onRefresh: _loadMunicipalStats,
      color: SfColors.blue,
      child: ListView(
        padding: EdgeInsets.fromLTRB(18, 18, 18, 32 + bottomInset),
        children: [
          const SfAuthenticatedPageHeader(),
          if (isSecurity) ...[
            const SizedBox(height: 4),
            const SfPageTitle(
              title: 'Account & security',
              subtitle: 'Your account details, photo and sign-in settings.',
            ),
            const SizedBox(height: 16),
            SfProfilePhotoCard(
              user: user,
              onChangePhoto: _changePhoto,
              onRemovePhoto: _removePhoto,
              photoBusy: _photoBusy,
            ),
            const SizedBox(height: 14),
            SfProfileSessionCard(
              user: user,
              onLogout: _logout,
              onChangePassword: _openChangePassword,
              onEditProfile: _openEditProfile,
              onShowTips: () => showSfRoleTipAgain(context),
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: () => context.go(sfProfileRouteForRole(user.role)),
              child: const Text('Back to profile'),
            ),
          ] else ...[
            const SizedBox(height: 4),
            const SfPageTitle(title: 'Profile'),
            const SizedBox(height: 16),
            ProfileSnapshotFeedback(
              updatedAt: _statsUpdated,
              error: _statsError,
              loading: _statsLoading,
              onRetry: _loadMunicipalStats,
              label: 'Municipal overview',
            ),
            if (_apiOnline == false) ...[
              SfAdminSystemStatusBanner(
                apiOnline: _apiOnline!,
                onTap: () => context.go('/admin/system'),
              ),
              const SizedBox(height: 14),
            ],
            if (_apiOnline == null && !_statsLoading)
              const Padding(
                padding: EdgeInsets.only(bottom: 12),
                child: Text(
                  'System status unknown.',
                  style: TextStyle(color: SfColors.muted),
                ),
              ),
            if (_statsLoading && _statsUpdated == null)
              const SfLoadingCard()
            else
              SfProfileAccountCard(
                user: user,
                roleLabel:
                    'Administrator · ${user.officeName} (${user.officeCode})',
                deskSectionTitle: 'Municipal overview',
                stat1Label: 'Active',
                stat2Label: 'Overdue',
                stat3Label: 'Sign-ups',
                inFlow: _activeDocs,
                outFlow: _overdue,
                activeTags: _pending,
              ),
            const SizedBox(height: 16),
            SfNavigationRow(
              icon: Icons.manage_accounts_outlined,
              title: 'Account & security',
              subtitle: 'Photo, account details, password and sign out',
              onTap: () =>
                  context.go(sfProfileRouteForRole(user.role, security: true)),
            ),
          ],
        ],
      ),
    );
  }
}

// ─── Home ───────────────────────────────────────────────────────────────────

class AdminDashboardScreen extends StatefulWidget {
  const AdminDashboardScreen({super.key});

  @override
  State<AdminDashboardScreen> createState() => _AdminDashboardScreenState();
}

class _AdminDashboardScreenState extends State<AdminDashboardScreen>
    with LiveRefresh<AdminDashboardScreen> {
  @override
  Future<void> refreshLiveData() => _load(silent: true);

  Map<String, dynamic>? _dash;
  String? _error;
  bool _loading = true;
  bool _loadInFlight = false;

  @override
  void initState() {
    super.initState();
    _load();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) maybeShowSfRoleTip(context);
    });
  }

  Future<void> _load({bool silent = false}) async {
    if (!mounted ||
        !context.read<AuthProvider>().isAuthenticated ||
        _loadInFlight) {
      return;
    }
    _loadInFlight = true;
    setState(() {
      if (!silent) {
        _loading = true;
      }
    });
    try {
      final api = context.read<AuthProvider>().api;
      final dash = await api.accountantDashboard();
      if (!mounted) return;
      final pending = (dash['stats']?['pending_signups'] as int?) ?? 0;
      context.findAncestorStateOfType<_AdminShellState>()?.refreshPendingBadge(
        pending,
      );
      setState(() {
        _dash = dash;
        _loading = false;
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = apiErrorMessage(e);
          _loading = false;
        });
      }
    } finally {
      _loadInFlight = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final stats = _dash?['stats'] as Map<String, dynamic>?;
    final offices = _dash?['office_totals'] as List<dynamic>? ?? [];
    final rawMonth = _dash?['month']?.toString();
    final parsedMonth = rawMonth == null
        ? null
        : DateTime.tryParse('$rawMonth-01');
    final month = parsedMonth != null
        ? DateFormat('MMMM yyyy').format(parsedMonth)
        : rawMonth;
    final pending = (stats?['pending_signups'] as int?) ?? 0;
    final active = (stats?['active_documents'] as int?) ?? 0;
    final overdue = (stats?['overdue'] as int?) ?? 0;
    final pilotOffices = (stats?['pilot_offices'] as int?) ?? offices.length;

    return RefreshIndicator(
      onRefresh: _load,
      color: SfColors.blue,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          const SfAdminPageOverviewCard(screen: SfAdminScreen.home),
          const SizedBox(height: 16),
          if (_error != null) ...[
            SfErrorBanner(
              message: _dash == null
                  ? 'Dashboard unavailable. $_error'
                  : 'Refresh failed. Showing previously loaded data; counts may be out of date.\n$_error',
            ),
            const SizedBox(height: 8),
            SfSecondaryOutlineButton(
              label: _loading ? 'Retrying…' : 'Try again',
              onPressed: _loading ? null : _load,
            ),
            const SizedBox(height: 12),
          ],
          HomeFolderActions(
            overview: _loading
                ? const SfLoadingCard()
                : stats == null
                ? null
                : SfOverdueHero(
                    caption: 'Overdue across offices',
                    value: overdue,
                    sub: '$active active ${active == 1 ? 'folder' : 'folders'}',
                    onTap: () => context.push(
                      '/admin/documents?scope=municipal&overdue=1',
                    ),
                  ),
          ),
          if (pending > 0) ...[
            SfAdminStartHereCard(pendingSignups: pending),
            const SizedBox(height: 12),
          ],
          if (month != null && month.isNotEmpty) ...[
            Text(
              '$month · $pilotOffices office${pilotOffices == 1 ? '' : 's'}',
              style: const TextStyle(fontSize: 14, color: SfColors.muted),
            ),
          ],
          if (!_loading && offices.isNotEmpty) ...[
            const SizedBox(height: 20),
            SfClerkSectionHeader(
              title: 'By office',
              link: 'All offices',
              onLinkTap: () => context.go('/admin/offices'),
            ),
            const SizedBox(height: 8),
            ...offices.map((o) {
              final m = o as Map<String, dynamic>;
              final overdue = (m['overdue'] as int?) ?? 0;
              return SfAdminOfficeHealthTile(
                name: m['office_name']?.toString() ?? '',
                code: m['office_code']?.toString() ?? '',
                docsProcessed: (m['docs_processed'] as int?) ?? 0,
                inOffice: (m['in_office'] as int?) ?? 0,
                overdue: overdue,
                // An office that needs follow-up opens its overdue folders; a quiet one opens what is on its desk.
                onTap: () => context.push(
                  '/admin/documents?scope=municipal&office_id=${m['office_id']}&${overdue > 0 ? 'overdue=1' : 'tray=in_office'}',
                ),
              );
            }),
          ] else if (!_loading && _error == null && offices.isEmpty) ...[
            const SizedBox(height: 16),
            const SfEmptyState(
              icon: Icons.domain_outlined,
              title: 'No office activity yet',
              subtitle: 'Counts appear after folders are received or sent.',
            ),
          ],
        ],
      ),
    );
  }
}

// ─── Users ──────────────────────────────────────────────────────────────────

enum _AdminUserFilter { all, pending, active, inactive }

class AdminUsersScreen extends StatefulWidget {
  const AdminUsersScreen({super.key});

  @override
  State<AdminUsersScreen> createState() => _AdminUsersScreenState();
}

class _AdminUsersScreenState extends State<AdminUsersScreen> {
  List<Map<String, dynamic>> _users = [];
  List<Map<String, dynamic>> _pending = [];
  final _searchCtrl = TextEditingController();
  String _search = '';
  String _office = '';
  String _role = '';
  _AdminUserFilter _filter = _AdminUserFilter.all;
  String? _error;
  String? _readError;
  bool _hasLoaded = false;
  bool _readFresh = false;
  bool _loading = true;
  int _loadGeneration = 0;
  int? _updatingUser;
  int? _decidingSignup;
  String? _signupAction;
  bool _signupSubmitted = false;

  Future<void> _toggleUser(Map<String, dynamic> user) async {
    final auth = context.read<AuthProvider>();
    final identity = auth.sessionIdentity;
    final api = auth.api;
    bool current() => mounted && auth.sessionIdentity == identity;
    final id = (user['id'] as num).toInt();
    if (auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null ||
        id == context.read<AuthProvider>().user?.id) {
      return;
    }
    final active = user['is_active'] != true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          '${active ? 'Activate' : 'Deactivate'} ${user['username']}?',
        ),
        content: Text(
          active
              ? 'This account can sign in again with its existing role and office.'
              : 'This account will lose access. Its documents and audit history remain available.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(active ? 'Activate account' : 'Deactivate account'),
          ),
        ],
      ),
    );
    if (ok != true ||
        !mounted ||
        !current() ||
        auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null) {
      return;
    }
    setState(() {
      _updatingUser = id;
      _error = null;
    });
    try {
      await api.setUserActive(id, active);
      if (!mounted || !current()) return;
      sfShowSuccessSnack(
        context,
        message: '${user['username']} ${active ? 'activated' : 'deactivated'}',
      );
      await _load();
    } catch (e) {
      if (current()) setState(() => _error = apiErrorMessage(e));
    } finally {
      if (current()) setState(() => _updatingUser = null);
    }
  }

  Future<void> _manageUser(Map<String, dynamic> user) async {
    final auth = context.read<AuthProvider>();
    if (auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null ||
        !sfAdminCanManageUser(user)) {
      return;
    }
    final canReset = sfAdminCanResetPassword(user, auth.user?.id);
    final email = user['email']?.toString() ?? '';
    final choice = await showModalBottomSheet<String>(
      context: context,
      useRootNavigator: true,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Manage ${user['username']}',
                style: const TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 17,
                  color: SfColors.navy,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                '${user['role']} · ${user['office_name'] ?? ''}',
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
              const SizedBox(height: 4),
              Text(
                'Reset email: ${email.isEmpty ? 'not set' : email}${sfEmailNeedsCheck(user) ? ' · check this address' : ''}',
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
              const SizedBox(height: 8),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.mail_outline_rounded),
                title: const Text('Edit reset email'),
                onTap: () => Navigator.pop(ctx, 'email'),
              ),
              if (canReset)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.lock_reset_rounded),
                  title: const Text('Reset password'),
                  subtitle: const Text('Issue a temporary password'),
                  onTap: () => Navigator.pop(ctx, 'reset'),
                )
              else
                const Padding(
                  padding: EdgeInsets.only(top: 4),
                  child: Text(
                    'Password reset is available for active accounts only.',
                    style: TextStyle(fontSize: 14, color: SfColors.muted),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    if (!mounted || choice == null) return;
    if (choice == 'email') {
      await _editEmail(user);
    } else if (choice == 'reset') {
      await _resetPassword(user);
    }
  }

  Future<void> _editEmail(Map<String, dynamic> user) async {
    final auth = context.read<AuthProvider>();
    final identity = auth.sessionIdentity;
    final api = auth.api;
    bool current() => mounted && auth.sessionIdentity == identity;
    final id = (user['id'] as num).toInt();
    final next = await showDialog<String>(
      context: context,
      builder: (ctx) => _AdminEditEmailDialog(
        name: (user['name'] ?? user['username']).toString(),
        username: user['username'].toString(),
        initial: user['email']?.toString() ?? '',
      ),
    );
    if (next == null ||
        !current() ||
        auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null) {
      return;
    }
    setState(() {
      _updatingUser = id;
      _error = null;
    });
    try {
      final data = await api.adminSetUserEmail(id, next);
      if (!mounted || !current()) return;
      sfShowSuccessSnack(
        context,
        message: data['unchanged'] == true
            ? '${user['username']} already has that email address'
            : 'Email address for ${user['username']} updated',
      );
      await _load();
    } catch (e) {
      if (current()) setState(() => _error = apiErrorMessage(e));
    } finally {
      if (current()) setState(() => _updatingUser = null);
    }
  }

  Future<void> _resetPassword(Map<String, dynamic> user) async {
    final auth = context.read<AuthProvider>();
    final identity = auth.sessionIdentity;
    final api = auth.api;
    bool current() => mounted && auth.sessionIdentity == identity;
    final id = (user['id'] as num).toInt();
    if (auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null ||
        !sfAdminCanResetPassword(user, auth.user?.id)) {
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Issue a temporary password?'),
        content: Text(
          '${user['name'] ?? user['username']} (@${user['username']}) will be signed out everywhere and their current password will stop working. '
          'You will see a temporary password once.\n\n'
          'Use this only when the emailed reset code does not reach the user. Prefer the Forgot password email when it works.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Issue temporary password'),
          ),
        ],
      ),
    );
    if (ok != true ||
        !current() ||
        auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null) {
      return;
    }
    setState(() {
      _updatingUser = id;
      _error = null;
    });
    try {
      final data = await api.adminResetPassword(id);
      if (!mounted || !current()) return;
      final password = data['temporary_password']?.toString() ?? '';
      if (password.isEmpty) {
        setState(
          () => _error = 'No temporary password was returned. Try again.',
        );
        return;
      }
      final target = data['user'] is Map
          ? Map<String, dynamic>.from(data['user'] as Map)
          : <String, dynamic>{};
      // The password lives only in this call; it is not stored or logged.
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => SfTemporaryPasswordDialog(
          name: (target['name'] ?? user['name'] ?? user['username']).toString(),
          username: (target['username'] ?? user['username']).toString(),
          password: password,
          expires: data['expires_at']?.toString(),
        ),
      );
    } catch (e) {
      if (current()) setState(() => _error = apiErrorMessage(e));
    } finally {
      if (current()) setState(() => _updatingUser = null);
    }
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool afterDecision = false}) async {
    if (_decidingSignup != null && !afterDecision) return;
    final generation = ++_loadGeneration;
    final auth = context.read<AuthProvider>();
    final identity = auth.sessionIdentity;
    final api = auth.api;
    bool currentRead() =>
        mounted &&
        generation == _loadGeneration &&
        auth.sessionIdentity == identity;
    setState(() {
      _loading = true;
      _error = null;
      _readError = null;
      _readFresh = false;
    });
    try {
      final users = await api.usersList();
      if (!mounted || !currentRead()) return;
      final pending = await api.signupPending();
      if (!mounted || !currentRead()) return;
      final pCount = (pending['pending'] as List<dynamic>? ?? []).length;
      context.findAncestorStateOfType<_AdminShellState>()?.refreshPendingBadge(
        pCount,
      );
      setState(() {
        _users = (users['users'] as List<dynamic>? ?? [])
            .map((e) => Map<String, dynamic>.from(e as Map))
            .toList();
        _pending = (pending['pending'] as List<dynamic>? ?? [])
            .map((e) => Map<String, dynamic>.from(e as Map))
            .toList();
        _loading = false;
        _hasLoaded = true;
        _readFresh = true;
      });
    } on ApiException catch (e) {
      if (currentRead()) {
        setState(() {
          _readError = e.message;
          _loading = false;
        });
      }
    } catch (e) {
      if (currentRead()) {
        setState(() {
          _readError = apiErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _approve(int id, String action) async {
    final auth = context.read<AuthProvider>();
    final identity = auth.sessionIdentity;
    final api = auth.api;
    bool current() => mounted && auth.sessionIdentity == identity;
    if (auth.loggingOut ||
        !_readFresh ||
        _loading ||
        _decidingSignup != null ||
        _updatingUser != null) {
      return;
    }
    setState(() {
      _decidingSignup = id;
      _signupAction = action;
      _signupSubmitted = false;
      _error = null;
    });
    final label = action == 'approve' ? 'Approve' : 'Reject';
    try {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('$label sign-up?'),
          content: Text(
            action == 'approve'
                ? 'This will create an active account with the requested role and office.'
                : 'The request will be marked rejected.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(label),
            ),
          ],
        ),
      );
      if (ok != true ||
          !mounted ||
          !current() ||
          auth.loggingOut ||
          !_readFresh ||
          _loading ||
          _decidingSignup != id ||
          _signupAction != action) {
        return;
      }
      setState(() => _signupSubmitted = true);
      await api.signupApprove(id, action);
      if (!mounted || !current()) return;
      sfShowSuccessSnack(
        context,
        message: action == 'approve'
            ? 'Sign-up approved — account is active'
            : 'Sign-up rejected',
        backgroundColor: action == 'approve' ? SfColors.green : SfColors.gold,
      );
      await _load(afterDecision: true);
    } catch (error) {
      if (current()) setState(() => _error = apiErrorMessage(error));
    } finally {
      if (current() && _decidingSignup == id && _signupAction == action) {
        setState(() {
          _decidingSignup = null;
          _signupAction = null;
          _signupSubmitted = false;
        });
      }
    }
  }

  /// What the Active and Inactive chips mean as a status; the other chips are not a status.
  String get _status => switch (_filter) {
    _AdminUserFilter.active => 'active',
    _AdminUserFilter.inactive => 'inactive',
    _ => '',
  };

  AccountFilters get _filters => AccountFilters(
    query: _search,
    office: _office,
    role: _role,
    status: _status,
  );

  void _clearFilters() {
    _searchCtrl.clear();
    setState(() {
      _search = '';
      _office = '';
      _role = '';
      if (_filter == _AdminUserFilter.active ||
          _filter == _AdminUserFilter.inactive) {
        _filter = _AdminUserFilter.all;
      }
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final showPending =
        _filter == _AdminUserFilter.all || _filter == _AdminUserFilter.pending;
    final showActive = _filter != _AdminUserFilter.pending;
    final filters = _filters;
    // Sign-up requests have no status; their role is the one they asked for.
    final filteredPending = _pending
        .where(
          (p) => matchesAccountFilters(
            p,
            filters,
            roleKey: 'requested_role',
            checkStatus: false,
          ),
        )
        .toList(growable: false);
    final filteredUsers = filterAccounts(_users, filters);
    final narrowed = filters.active;

    return RefreshIndicator(
      onRefresh: _load,
      color: SfColors.blue,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          const SfPageTitle(title: 'Users'),
          if (_readError != null) ...[
            const SizedBox(height: 12),
            SfErrorBanner(
              message: _hasLoaded
                  ? 'Refresh failed. Previously loaded accounts and sign-ups may be stale. $_readError'
                  : 'Accounts and sign-ups unavailable. $_readError',
            ),
            TextButton(
              onPressed: _loading || _decidingSignup != null ? null : _load,
              child: const Text('Retry accounts'),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            SfErrorBanner(message: _error!),
          ],
          const SizedBox(height: 12),
          TextField(
            controller: _searchCtrl,
            decoration: const InputDecoration(
              labelText: 'Search accounts',
              hintText: 'Name, username, email or office',
              border: OutlineInputBorder(),
              prefixIcon: Icon(Icons.search_rounded, size: 20),
              isDense: true,
            ),
            onChanged: (v) => setState(() => _search = v.trim()),
          ),
          if (_hasLoaded && _users.isNotEmpty) ...[
            const SizedBox(height: 10),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: DropdownButtonFormField<String>(
                    key: ValueKey('users-office-$_office'),
                    isExpanded: true,
                    initialValue: _office,
                    decoration: const InputDecoration(
                      labelText: 'Office',
                      isDense: true,
                    ),
                    items: [
                      const DropdownMenuItem(
                        value: '',
                        child: Text(
                          'All offices',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      for (final code in officeCodes(_users))
                        DropdownMenuItem(
                          value: code,
                          child: Text(code, overflow: TextOverflow.ellipsis),
                        ),
                    ],
                    onChanged: (v) => setState(() => _office = v ?? ''),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: DropdownButtonFormField<String>(
                    key: ValueKey('users-role-$_role'),
                    isExpanded: true,
                    initialValue: _role,
                    decoration: const InputDecoration(
                      labelText: 'Role',
                      isDense: true,
                    ),
                    items: const [
                      DropdownMenuItem(
                        value: '',
                        child: Text(
                          'All roles',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      DropdownMenuItem(value: 'staff', child: Text('Staff')),
                      DropdownMenuItem(value: 'head', child: Text('Head')),
                      DropdownMenuItem(value: 'admin', child: Text('Admin')),
                    ],
                    onChanged: (v) => setState(() => _role = v ?? ''),
                  ),
                ),
              ],
            ),
          ],
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _filterChip('All', _AdminUserFilter.all),
              _filterChip(
                !_hasLoaded
                    ? 'Pending'
                    : _readFresh
                    ? 'Pending (${_pending.length})'
                    : 'Pending (${_pending.length} · stale)',
                _AdminUserFilter.pending,
              ),
              _filterChip('Active', _AdminUserFilter.active),
              _filterChip('Inactive', _AdminUserFilter.inactive),
            ],
          ),
          if (_loading)
            const Padding(
              padding: EdgeInsets.only(top: 16),
              child: SfLoadingCard(),
            )
          else if (_hasLoaded) ...[
            if (showPending && filteredPending.isNotEmpty) ...[
              const SizedBox(height: 16),
              Text(
                'Pending sign-up · ${filteredPending.length}${_readFresh ? '' : ' · may be stale'}',
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 16,
                  color: SfColors.navy,
                ),
              ),
              const SizedBox(height: 4),
              const Text(
                'Check the requested office and role before approving access.',
                style: TextStyle(
                  fontSize: 14,
                  color: SfColors.muted,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 8),
              ...filteredPending.map(
                (p) => AbsorbPointer(
                  absorbing: !_readFresh,
                  child: Opacity(
                    opacity: _readFresh ? 1 : 0.55,
                    child: SfAdminPendingSignupCard(
                      request: p,
                      enabled: _decidingSignup == null && _updatingUser == null,
                      pendingAction:
                          _signupSubmitted && _decidingSignup == p['id']
                          ? _signupAction
                          : null,
                      onApprove: () => _approve(p['id'] as int, 'approve'),
                      onReject: () => _approve(p['id'] as int, 'reject'),
                    ),
                  ),
                ),
              ),
            ],
            if (showPending &&
                _readFresh &&
                _filter != _AdminUserFilter.active &&
                filteredPending.isEmpty &&
                _pending.isNotEmpty &&
                narrowed)
              const Padding(
                padding: EdgeInsets.only(top: 12),
                child: SfEmptyState(
                  icon: Icons.search_off_rounded,
                  title: 'No pending match',
                  subtitle: 'Try a different search, office or role.',
                ),
              ),
            if (_filter == _AdminUserFilter.pending &&
                _readFresh &&
                filteredPending.isEmpty &&
                (_pending.isEmpty || !narrowed))
              const Padding(
                padding: EdgeInsets.only(top: 16),
                child: SfEmptyState(
                  icon: Icons.person_add_alt_1_outlined,
                  title: 'No pending sign-ups',
                  subtitle: 'Accounts awaiting approval will appear here.',
                ),
              ),
            if (showActive) ...[
              const SizedBox(height: 16),
              Text(
                'Directory · ${filteredUsers.length}${_readFresh ? '' : ' · may be stale'}',
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 16,
                  color: SfColors.navy,
                ),
              ),
              if (_users.isNotEmpty) ...[
                const SizedBox(height: 4),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (narrowed)
                      Text(
                        'Showing ${filteredUsers.length} of ${_users.length} accounts',
                        style: const TextStyle(
                          fontSize: 14,
                          color: SfColors.muted,
                        ),
                      ),
                    if (narrowed)
                      TextButton(
                        onPressed: _clearFilters,
                        child: const Text('Clear filters'),
                      ),
                  ],
                ),
              ],
              const SizedBox(height: 8),
              if (filteredUsers.isEmpty && _readFresh)
                SfEmptyState(
                  icon: Icons.people_outline_rounded,
                  title: 'No users found',
                  subtitle: narrowed && _users.isNotEmpty
                      ? 'No accounts match these filters.'
                      : 'Adjust filters or search.',
                  actionLabel: narrowed && _users.isNotEmpty
                      ? 'Clear filters'
                      : null,
                  onAction: narrowed && _users.isNotEmpty
                      ? _clearFilters
                      : null,
                )
              else
                ...filteredUsers.map(
                  (m) => SfAdminUserCard(
                    user: m,
                    isSelf: m['id'] == context.read<AuthProvider>().user?.id,
                    busy: _updatingUser != null,
                    onToggleActive: !_readFresh || _decidingSignup != null
                        ? null
                        : () => _toggleUser(m),
                    onManage:
                        !_readFresh ||
                            _decidingSignup != null ||
                            !sfAdminCanManageUser(m)
                        ? null
                        : () => _manageUser(m),
                  ),
                ),
            ],
          ],
        ],
      ),
    );
  }

  Widget _filterChip(String label, _AdminUserFilter value) {
    final selected = _filter == value;
    return FilterChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => setState(() => _filter = value),
      selectedColor: SfColors.navy.withValues(alpha: 0.12),
      checkmarkColor: SfColors.navy,
      labelStyle: TextStyle(
        fontSize: 14,
        fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
        color: selected ? SfColors.navy : SfColors.ink,
      ),
    );
  }
}

// ─── Offices ────────────────────────────────────────────────────────────────

class AdminOfficesScreen extends StatefulWidget {
  const AdminOfficesScreen({super.key});

  @override
  State<AdminOfficesScreen> createState() => _AdminOfficesScreenState();
}

class _AdminOfficesScreenState extends State<AdminOfficesScreen> {
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  List<Map<String, dynamic>> _offices = [];
  String? _error;
  bool _loading = true;
  DateTime? _updated;
  int _request = 0;

  bool get _current => mounted && _auth.sessionIdentity == _identity;

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
    _load();
  }

  Future<void> _load() async {
    if (!_current) return;
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.adminOffices();
      if (!_current || request != _request) return;
      setState(() {
        _offices = (data['offices'] as List<dynamic>? ?? [])
            .map((e) => Map<String, dynamic>.from(e as Map))
            .toList();
        _loading = false;
        _updated = DateTime.now();
      });
    } catch (e) {
      if (_current && request == _request) {
        setState(() {
          _error = apiErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  /// One office: its name and code, its custom rules (or that it has none) and a way to change them.
  Widget _officeCard(Map<String, dynamic> m) {
    final code = m['office_code']?.toString() ?? '';
    final name = m['office_name']?.toString() ?? '';
    final id = m['office_id'];
    final rules = (m['thresholds'] as List<dynamic>? ?? []).cast<Map>();
    final dept = SfColors.dept(code.isNotEmpty ? code : 'ENG');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SfFormCard(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 40,
              height: 40,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: dept.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                code.isNotEmpty ? code : '?',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                  color: dept,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    name,
                    style: const TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 16,
                      color: SfColors.ink,
                    ),
                  ),
                  // No status pill: every office used to show a fixed "Active" that no data backed.
                  const SizedBox(height: 8),
                  if (rules.isEmpty)
                    const Text(
                      'No custom alert rules configured.',
                      style: TextStyle(
                        fontSize: 14,
                        color: SfColors.muted,
                        height: 1.35,
                      ),
                    )
                  else
                    for (final rule in rules)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${rule['document_type']}',
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                                color: SfColors.ink,
                              ),
                            ),
                            Text(
                              ruleSummary(rule),
                              style: const TextStyle(
                                fontSize: 14,
                                color: SfColors.muted,
                                height: 1.35,
                              ),
                            ),
                          ],
                        ),
                      ),
                  if (id != null)
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => context.push(
                          '/admin/thresholds?office=${Uri.encodeQueryComponent('$id')}',
                        ),
                        child: Semantics(
                          label:
                              '${rules.isEmpty ? 'Add' : 'Edit'} limits for ${name.isEmpty ? code : name}',
                          excludeSemantics: true,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Flexible(
                                child: Text(
                                  rules.isEmpty ? 'Add limits' : 'Edit limits',
                                ),
                              ),
                              const Icon(Icons.chevron_right, size: 18),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final updated = _updated;
    return RefreshIndicator(
      onRefresh: _load,
      color: SfColors.blue,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(child: SfPageTitle(title: 'Offices')),
              IconButton(
                tooltip: 'Refresh offices',
                icon: const Icon(Icons.refresh_rounded),
                onPressed: _loading ? null : _load,
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 4),
            SfErrorBanner(
              message: updated != null
                  ? 'Office refresh failed. $_error Previously loaded office rules may be out of date.'
                  : 'Offices unavailable. $_error',
            ),
            TextButton(
              onPressed: _loading ? null : _load,
              child: Text(_loading ? 'Retrying…' : 'Retry offices'),
            ),
          ],
          if (_loading && updated != null) ...[
            const SizedBox(height: 4),
            const Text(
              'Refreshing offices. Previously loaded rules may be out of date.',
              style: TextStyle(fontSize: 14, color: SfColors.muted),
            ),
          ],
          if (updated != null && (_loading || _error != null)) ...[
            const SizedBox(height: 4),
            Text(
              'Last successful update ${formatSmartflowTime(updated.toIso8601String())} · pull to refresh',
              style: const TextStyle(fontSize: 14, color: SfColors.muted),
            ),
          ],
          const SizedBox(height: 12),
          SfNavigationRow(
            icon: Icons.schedule_outlined,
            title: 'Alert time limits',
            subtitle: 'Manage processing and receipt limits by office',
            onTap: () => context.push('/admin/thresholds'),
          ),
          const SizedBox(height: 14),
          if (_loading && updated == null)
            const SfLoadingCard()
          else if (_offices.isEmpty)
            if (!_loading && _error == null)
              const SfEmptyState(
                icon: Icons.business_rounded,
                title: 'No offices configured',
                subtitle: 'Pull to refresh or check the API connection.',
              )
            else
              const SizedBox.shrink()
          else
            ..._offices.map(_officeCard),
        ],
      ),
    );
  }
}

// ─── System ─────────────────────────────────────────────────────────────────

class AdminSystemScreen extends StatefulWidget {
  const AdminSystemScreen({super.key});

  @override
  State<AdminSystemScreen> createState() => _AdminSystemScreenState();
}

class _AdminSystemScreenState extends State<AdminSystemScreen> {
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;
  DateTime? _lastLoaded;
  int _request = 0;
  bool _testing = false;
  Map<String, dynamic>? _testResult;
  String _testError = '';

  bool get _current => mounted && _auth.sessionIdentity == _identity;

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
    _load();
  }

  Future<void> _load() async {
    if (!_current) return;
    final request = ++_request;
    // The earlier answer stays on screen while this check runs, and is marked as unverified until it succeeds.
    setState(() => _loading = true);
    try {
      final data = await _api.systemStatus();
      if (!_current || request != _request) return;
      setState(() {
        _data = data;
        _loading = false;
        _error = null;
        _lastLoaded = DateTime.now();
      });
    } catch (e) {
      if (_current && request == _request) {
        setState(() {
          _error = apiErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _sendTestEmail() async {
    if (!_current || _testing) return;
    setState(() {
      _testing = true;
      _testResult = null;
      _testError = '';
    });
    try {
      final result = await _api.systemEmailTest();
      if (!_current) return;
      setState(() {
        _testResult = result;
        final email = result['email'];
        if (email is Map && _data != null) {
          _data = {..._data!, 'email': email};
        }
      });
    } catch (e) {
      if (_current) {
        setState(() {
          final message = apiErrorMessage(e);
          _testError = message.isEmpty
              ? 'Could not send the test email. Check the connection and try again.'
              : message;
        });
      }
    } finally {
      if (_current) setState(() => _testing = false);
    }
  }

  Widget _row(String title, String body, {Widget? pill}) => SfFormCard(
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontWeight: FontWeight.w800,
                  color: SfColors.navy,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                body,
                style: const TextStyle(fontSize: 14, color: SfColors.muted),
              ),
            ],
          ),
        ),
        if (pill != null) ...[const SizedBox(width: 8), pill],
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final st = data?['status'] as Map?;
    final ops = data?['operations'] as Map?;
    final users = data?['users'] as Map?;
    final roles = data?['role_counts'] as Map?;
    final apiOk = st?['api']?.toString().startsWith('On') == true;
    // Health and counts from an earlier check are unverified while a new check runs or after it failed.
    final stale = data != null && (_loading || _error != null);

    return RefreshIndicator(
      onRefresh: _load,
      color: SfColors.blue,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(child: SfPageTitle(title: 'System')),
              IconButton(
                tooltip: 'Refresh status',
                icon: const Icon(Icons.refresh_rounded),
                onPressed: _loading ? null : _load,
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 4),
            SfErrorBanner(
              message: data != null
                  ? 'Status refresh failed. $_error Showing the last successful check; current health and counts are unverified.'
                  : 'System status unavailable. $_error API and database health could not be checked. Retry with Refresh status.',
            ),
          ],
          if (_loading && data != null && _error == null) ...[
            const SizedBox(height: 4),
            const SfInfoBanner(
              text:
                  'Checking current health. Showing the last successful check; health and counts are unverified.',
            ),
          ],
          const SizedBox(height: 12),
          if (_loading && data == null)
            const SfLoadingCard()
          else if (data != null && st != null) ...[
            SfFormCard(
              child: Row(
                children: [
                  Icon(
                    stale
                        ? Icons.cloud_sync_outlined
                        : apiOk
                        ? Icons.cloud_done_rounded
                        : Icons.cloud_off_rounded,
                    color: stale
                        ? SfColors.muted
                        : apiOk
                        ? SfColors.green
                        : SfColors.red,
                    size: 32,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'API / PHP',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            color: SfColors.navy,
                          ),
                        ),
                        Text(
                          '${stale ? 'Last reported: ' : ''}${st['api'] ?? '—'}',
                          style: const TextStyle(
                            fontSize: 14,
                            color: SfColors.muted,
                          ),
                        ),
                        Text(
                          st['php_version']?.toString() ?? '',
                          style: const TextStyle(
                            fontSize: 14,
                            color: SfColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  SfStatusPill(
                    label: stale
                        ? 'Unverified'
                        : apiOk
                        ? 'online'
                        : 'offline',
                    tone: stale
                        ? SfPillTone.warning
                        : apiOk
                        ? SfPillTone.success
                        : SfPillTone.danger,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
            _row(
              'MySQL',
              '${st['mysql_version'] ?? '—'} · ${st['documents'] ?? 0} documents in DB',
            ),
            if (users != null) ...[
              const SizedBox(height: 10),
              _row(
                'Accounts by role',
                '${roles?['staff'] ?? 0} clerks · ${roles?['head'] ?? 0} heads · ${roles?['admin'] ?? 0} admin',
              ),
            ],
            if (ops != null) ...[
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: SfStatCard(
                      value:
                          '${users?['active'] ?? ops['pending_signups'] ?? 0}',
                      label: 'Active users',
                      color: SfColors.countInk(
                        users?['active'] ?? ops['pending_signups'] ?? 0,
                        live: SfColors.blue,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: SfStatCard(
                      value: '${ops['movements_today'] ?? 0}',
                      label: 'Movements today',
                      color: SfColors.countInk(
                        ops['movements_today'] ?? 0,
                        live: SfColors.green,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              _row(
                'Flagged documents',
                '${ops['flagged_total'] ?? 0} total in system',
              ),
            ],
            const SizedBox(height: 10),
            SfEmailChannelCard(
              email: data['email'] as Map?,
              testing: _testing,
              result: _testResult,
              testError: _testError,
              onTest: _sendTestEmail,
              stale: stale,
            ),
            const SizedBox(height: 8),
            if (_lastLoaded != null && stale)
              Text(
                'Last successful check ${formatSmartflowTime(_lastLoaded!.toIso8601String())} · pull to refresh',
                style: const TextStyle(
                  fontSize: 14,
                  color: SfColors.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
          ] else if (!_loading && _error == null) ...[
            const SizedBox(height: 12),
            const SfEmptyState(
              icon: Icons.cloud_off_outlined,
              title: 'Status unavailable',
              subtitle:
                  'Could not read system status. Pull to refresh or check Apache/MySQL.',
            ),
          ],
        ],
      ),
    );
  }
}

// ─── Reports ────────────────────────────────────────────────────────────────

class AdminReportsScreen extends StatefulWidget {
  const AdminReportsScreen({super.key});

  @override
  State<AdminReportsScreen> createState() => _AdminReportsScreenState();
}

class _AdminReportsScreenState extends State<AdminReportsScreen> {
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  bool get _current => mounted && _auth.sessionIdentity == _identity;
  Map<String, dynamic>? _report;
  String _month = DateFormat('yyyy-MM').format(DateTime.now());
  String _period = 'month';
  int _year = DateTime.now().year;
  int _quarterYear = DateTime.now().year;
  int _quarter = ((DateTime.now().month - 1) ~/ 3) + 1;
  String? _error;
  bool _loading = true;
  bool _exporting = false;
  String? _exportError;
  int _request = 0;
  int _departmentRefresh = 0;

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
    _load();
  }

  Future<void> _load() async {
    if (!_current) return;
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
      _exportError = null;
      _report = null;
    });
    try {
      final user = _auth.user!;
      final api = _api;
      final data = switch (_period) {
        'year' => await api.reportsSummaryAnnual(user.officeId, _year),
        'quarter' => await api.reportsSummaryQuarterly(
          user.officeId,
          _quarterYear,
          _quarter,
        ),
        _ => await api.reportsSummary(user.officeId, _month),
      };
      if (!_current || request != _request) return;
      setState(() {
        _report = data;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (_current && request == _request) {
        setState(() {
          _error = e.message;
          _loading = false;
        });
      }
    } catch (e) {
      if (_current && request == _request) {
        setState(() {
          _error = apiErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _pickMonth() async {
    if (!_current || _auth.loggingOut) return;
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.parse('$_month-01'),
      firstDate: DateTime(now.year - 14),
      lastDate: now,
      initialDatePickerMode: DatePickerMode.year,
    );
    if (picked == null || !_current) return;
    setState(() => _month = DateFormat('yyyy-MM').format(picked));
    await _load();
  }

  Future<void> _pickYear() async {
    if (!_current || _auth.loggingOut) return;
    final now = DateTime.now();
    final picked = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Report year'),
        content: SizedBox(
          width: 300,
          height: 300,
          child: YearPicker(
            firstDate: DateTime(now.year - 14),
            lastDate: now,
            selectedDate: DateTime(_year),
            onChanged: (d) => Navigator.pop(ctx, d.year),
          ),
        ),
      ),
    );
    if (picked == null || !_current) return;
    setState(() => _year = picked);
    await _load();
  }

  Future<void> _pickQuarter() async {
    if (!_current || _auth.loggingOut) return;
    final now = DateTime.now();
    final currentQuarter = ((now.month - 1) ~/ 3) + 1;
    final options = <(int, int)>[
      for (var y = now.year; y >= now.year - 14; y--)
        for (var q = y == now.year ? currentQuarter : 4; q >= 1; q--) (y, q),
    ];
    final picked = await showDialog<(int, int)>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('Report quarter'),
        children: [
          SizedBox(
            width: 300,
            height: 300,
            child: ListView(
              children: [
                for (final (y, q) in options)
                  ListTile(
                    title: Text('Q$q $y'),
                    selected: y == _quarterYear && q == _quarter,
                    onTap: () => Navigator.pop(ctx, (y, q)),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
    if (picked == null || !_current) return;
    setState(() {
      _quarterYear = picked.$1;
      _quarter = picked.$2;
    });
    await _load();
  }

  Future<void> _setPeriod(String period) async {
    if (!_current || period == _period) return;
    setState(() => _period = period);
    await _load();
  }

  Future<void> Function() get _pickPeriod => switch (_period) {
    'year' => _pickYear,
    'quarter' => _pickQuarter,
    _ => _pickMonth,
  };

  String get _pickerLabel => switch (_period) {
    'year' => 'Year',
    'quarter' => 'Quarter',
    _ => 'Month',
  };

  String get _periodLabel => switch (_period) {
    'year' => 'Annual $_year',
    'quarter' => 'Q$_quarter $_quarterYear',
    _ => DateFormat('MMMM yyyy').format(DateTime.parse('$_month-01')),
  };

  Future<void> _export(String format) async {
    final report = _report;
    if (!_current ||
        _auth.loggingOut ||
        report == null ||
        report['export_allowed'] != true ||
        _loading ||
        _exporting) {
      return;
    }
    setState(() {
      _exporting = true;
      _exportError = null;
    });
    try {
      final text = await _api.reportExport({
        'office_id': '${report['office_id']}',
        'period': '${report['period']}',
        if (report['month'] != null) 'month': '${report['month']}',
        if (report['year'] != null) 'year': '${report['year']}',
        if (report['quarter'] != null) 'quarter': '${report['quarter']}',
        if (report['as_of'] != null || report['period_end'] != null)
          'as_of': '${report['as_of'] ?? report['period_end']}',
        if (report['movement_watermark'] != null)
          'movement_watermark': '${report['movement_watermark']}',
        if (report['correction_watermark'] != null)
          'correction_watermark': '${report['correction_watermark']}',
      }, format);
      if (!_current) return;
      const channel = MethodChannel('smartflow/report_export');
      final done = format == 'print'
          ? await channel.invokeMethod<bool>('printReport', {'html': text})
          : await channel.invokeMethod<bool>('saveCsv', {
              'filename':
                  'SmartFlow-custody-${report['period']}-${'${report['period_start']}'.substring(0, 10)}.csv',
              'bytes': Uint8List.fromList(
                utf8.encode(text.startsWith('\uFEFF') ? text : '\uFEFF$text'),
              ),
            });
      if (mounted && _current && done == true && format == 'csv') {
        sfShowSuccessSnack(context, message: 'Report CSV saved');
      }
    } catch (e) {
      if (_current) {
        setState(
          () => _exportError = e is PlatformException
              ? e.message ?? 'Could not export report'
              : apiErrorMessage(e),
        );
      }
    } finally {
      if (_current) setState(() => _exporting = false);
    }
  }

  String get _periodNoun => switch (_period) {
    'year' => 'year',
    'quarter' => 'quarter',
    _ => 'month',
  };

  /// Refresh report: reads the summary again.
  Future<void> _refresh() {
    // An opened Departments row reads its own figures again with the report.
    setState(() => _departmentRefresh++);
    return _load();
  }

  static const _sectionTitle = TextStyle(
    fontWeight: FontWeight.w700,
    fontSize: 16,
    color: SfColors.navy,
  );

  /// A small count with "folders · %" under it, then the label: one of the three plain figures of the summary.
  Widget _figure(String label, Map? bucket, Color tone) {
    final count = (bucket?['count'] as num?)?.toInt();
    final percent = (bucket?['percent'] as num?)?.round();
    return Expanded(
      child: Column(
        children: [
          Text(
            count == null ? '—' : '$count',
            style: TextStyle(
              fontSize: 34,
              height: 1.1,
              fontWeight: FontWeight.w800,
              color: count == null || count == 0 ? SfColors.ink : tone,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            '${count == 1 ? 'folder' : 'folders'} · ${percent == null ? '—' : '$percent%'}',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13, color: SfColors.muted),
          ),
          const SizedBox(height: 6),
          Text(
            label,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
          ),
        ],
      ),
    );
  }

  /// The offices that handled folders, one row each. Offices with no folders are folded into one closed row, never
  /// dropped, and a figure the report did not send is a dash, never a zero.
  Widget _byOffice(List<dynamic> offices) {
    int? count(Map row) =>
        ((row['docs_processed'] ?? row['processed']) as num?)?.toInt();
    bool idle(Map row) =>
        count(row) == 0 && !((row['forwarded_stays'] as num? ?? 0) > 0);
    final rows = offices.whereType<Map>().toList();
    final busy = rows.where((row) => !idle(row)).toList();
    final quiet = rows.where(idle).toList();
    Widget line(Map row) {
      final forwarded = row['forwarded_stays'];
      final average = row['avg_hours_at_office'];
      final time = forwarded == null
          ? '—'
          : average == null
          ? 'None sent'
          : formatHours(average);
      final n = count(row);
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 12),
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
                    '${row['office_name'] ?? row['office_code']}',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if ('${row['office_code'] ?? ''}'.isNotEmpty)
                    Text(
                      '${row['office_code']}',
                      style: const TextStyle(
                        fontSize: 13,
                        color: SfColors.muted,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Flexible(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    n == null ? '—' : '$n ${n == 1 ? 'folder' : 'folders'}',
                    textAlign: TextAlign.end,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    time == '—' || time == 'None sent'
                        ? time
                        : '$time before sending',
                    textAlign: TextAlign.end,
                    style: const TextStyle(fontSize: 14, color: SfColors.muted),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return SfFormCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('By office', style: _sectionTitle),
          const SizedBox(height: 4),
          if (_report == null)
            Text(
              _loading
                  ? 'Loading office totals…'
                  : 'Office totals are unavailable until the report loads.',
              style: const TextStyle(color: SfColors.muted, fontSize: 14),
            )
          else if (rows.isEmpty)
            Text(
              'No office totals for this $_periodNoun.',
              style: const TextStyle(color: SfColors.muted, fontSize: 15),
            )
          else ...[
            if (busy.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text('No office had folders this $_periodNoun.'),
              ),
            for (final row in busy) line(row),
            if (quiet.isNotEmpty)
              Theme(
                data: Theme.of(
                  context,
                ).copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  dense: true,
                  title: Text(
                    '${quiet.length} ${quiet.length == 1 ? 'office' : 'offices'} with no folders',
                    style: const TextStyle(fontSize: 14),
                  ),
                  children: [for (final row in quiet) line(row)],
                ),
              ),
            const SizedBox(height: 10),
            const Text(
              'A folder can appear under several offices. These counts do not mean completed work.',
              style: TextStyle(
                fontSize: 13,
                color: SfColors.muted,
                height: 1.35,
              ),
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final comp = _report?['compliance'] as Map?;
    final offices = _report?['office_totals'] as List<dynamic>? ?? [];
    final totals = _report?['totals'] as Map?;
    final summary = _report?['summary'] as Map?;
    // Unknown stays unknown: a missing count or rate is a dash, never 0.
    final docsInPeriod =
        ((totals?['documents_in_period'] ?? summary?['documents_in_period'])
                as num?)
            ?.toInt();
    final exportAllowed = _report?['export_allowed'] == true;

    return RefreshIndicator(
      onRefresh: _refresh,
      color: SfColors.blue,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Custody reports',
                  style: TextStyle(
                    fontSize: 28,
                    fontWeight: FontWeight.w800,
                    color: SfColors.navy,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Refresh',
                icon: const Icon(Icons.refresh_rounded),
                onPressed: _loading ? null : _refresh,
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            SfErrorBanner(message: 'Custody report unavailable. $_error'),
            TextButton(onPressed: _refresh, child: const Text('Retry report')),
          ],
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final period in const {
                'month': 'Monthly',
                'quarter': 'Quarterly',
                'year': 'Annual',
              }.entries)
                ChoiceChip(
                  label: Text(period.value),
                  selected: _period == period.key,
                  onSelected: (_) => _setPeriod(period.key),
                ),
            ],
          ),
          const SizedBox(height: 10),
          InkWell(
            onTap: _loading ? null : _pickPeriod,
            borderRadius: BorderRadius.circular(12),
            child: Container(
              constraints: const BoxConstraints(minHeight: 48),
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: SfColors.border),
              ),
              child: Row(
                children: [
                  Text(
                    _pickerLabel,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      _periodLabel,
                      textAlign: TextAlign.end,
                      style: const TextStyle(fontSize: 16),
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Icon(Icons.calendar_month_outlined, size: 20),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          SfFormCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'COA support summary',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                    color: SfColors.navy,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  docsInPeriod == null
                      ? 'Activity count not verified'
                      : '$docsInPeriod ${docsInPeriod == 1 ? 'document' : 'documents'} with activity · municipal system',
                  style: const TextStyle(fontSize: 14, color: SfColors.muted),
                ),
                const SizedBox(height: 16),
                if (_loading)
                  const SfLoadingCard()
                else if (comp != null)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _figure(
                        'On time / in process',
                        comp['on_time'] as Map?,
                        SfColors.green,
                      ),
                      _figure(
                        'Awaiting receipt',
                        comp['unforwarded'] as Map?,
                        SfColors.acc,
                      ),
                      _figure(
                        'Late receipt',
                        comp['delayed'] as Map?,
                        SfColors.red,
                      ),
                    ],
                  )
                else
                  const Text(
                    'Load the report to verify activity and rates for this period.',
                    style: TextStyle(color: SfColors.muted),
                  ),
                if (_exportError != null) ...[
                  const SizedBox(height: 12),
                  SfErrorBanner(message: 'Export failed. $_exportError'),
                ],
                if (_exporting) ...[
                  const SizedBox(height: 12),
                  const LinearProgressIndicator(),
                ],
                const SizedBox(height: 16),
                if (exportAllowed) ...[
                  SfPrimaryButton(
                    label: 'Download CSV',
                    onPressed: _exporting ? null : () => _export('csv'),
                  ),
                  const SizedBox(height: 8),
                  SfSecondaryOutlineButton(
                    label: 'Print / Save PDF',
                    icon: Icons.print_outlined,
                    onPressed: _exporting ? null : () => _export('print'),
                  ),
                ] else if (_report != null)
                  const Text(
                    'Only Accounting administrators can export municipal COA summaries.',
                    style: TextStyle(fontSize: 14, color: SfColors.muted),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          _byOffice(offices),
          const SizedBox(height: 14),
          // The same two closed rows as the web page; each reads its figures only once it is opened.
          _ReportFold(
            title: 'How the work moves: refused scans, workload, waiting time',
            child: WorkflowMonitoringSection(reloadKey: _departmentRefresh),
          ),
          const SizedBox(height: 10),
          _ReportFold(
            title: 'Offices month by month',
            child: DepartmentPerformanceSection(reloadKey: _departmentRefresh),
          ),
        ],
      ),
    );
  }
}

/// A closed row that builds its content on first opening, then keeps it, so a closed page makes no extra request.
class _ReportFold extends StatefulWidget {
  const _ReportFold({required this.title, required this.child});
  final String title;
  final Widget child;

  @override
  State<_ReportFold> createState() => _ReportFoldState();
}

class _ReportFoldState extends State<_ReportFold> {
  bool _opened = false;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: SfColors.border),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          tilePadding: const EdgeInsets.symmetric(horizontal: 14),
          childrenPadding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
          onExpansionChanged: (open) {
            if (open && !_opened) setState(() => _opened = true);
          },
          title: Text(
            widget.title,
            style: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: SfColors.navy,
            ),
          ),
          children: [if (_opened) widget.child],
        ),
      ),
    );
  }
}

// ─── Thresholds ─────────────────────────────────────────────────────────────

class AdminThresholdsScreen extends StatefulWidget {
  const AdminThresholdsScreen({super.key, this.initialOfficeId});

  /// The Offices page opens this screen on one office, as the web does with ?office=.
  final int? initialOfficeId;

  @override
  State<AdminThresholdsScreen> createState() => _AdminThresholdsScreenState();
}

class _AdminThresholdsScreenState extends State<AdminThresholdsScreen> {
  late final AuthProvider _auth;
  late final Object _identity;
  late final SmartflowApi _api;
  bool get _current => mounted && _auth.sessionIdentity == _identity;
  List<dynamic> _offices = [];
  int? _officeId;
  final _typeCtrl = TextEditingController();
  final _hoursCtrl = TextEditingController();
  final _receiptHoursCtrl = TextEditingController();
  String? _error;
  bool _loading = true;
  bool _saving = false;
  bool _limitsFresh = false;

  List<Map<String, dynamic>> get _rules {
    for (final office in _offices) {
      if (office['office_id'] == _officeId || office['id'] == _officeId) {
        return (office['thresholds'] as List? ?? [])
            .map((rule) => Map<String, dynamic>.from(rule as Map))
            .toList();
      }
    }
    return [];
  }

  void _editRule(Map<String, dynamic>? rule) {
    _typeCtrl.text = rule?['document_type']?.toString() ?? '';
    _hoursCtrl.text = rule?['max_hours']?.toString() ?? '48';
    _receiptHoursCtrl.text = rule == null
        ? '$defaultReceiptHours'
        : '${ruleReceiptHours(rule)}';
  }

  @override
  void initState() {
    super.initState();
    _auth = context.read<AuthProvider>();
    _identity = _auth.sessionIdentity;
    _api = _auth.api;
    _load();
  }

  @override
  void dispose() {
    _typeCtrl.dispose();
    _hoursCtrl.dispose();
    _receiptHoursCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!_current) return;
    setState(() {
      _loading = true;
      _error = null;
      _limitsFresh = false;
    });
    try {
      final data = await _api.adminOffices();
      if (!_current) return;
      setState(() {
        _offices = data['offices'] as List<dynamic>? ?? [];
        if (_offices.isNotEmpty && _officeId == null) {
          final requested = widget.initialOfficeId;
          final match = requested == null
              ? null
              : _offices.cast<Map>().where(
                  (o) => (o['office_id'] ?? o['id']) == requested,
                );
          final office = match != null && match.isNotEmpty
              ? match.first
              : _offices.first;
          _officeId = (office['office_id'] ?? office['id']) as int;
        }
        final matches = _rules.where(
          (r) => r['document_type'] == _typeCtrl.text,
        );
        _editRule(matches.isNotEmpty ? matches.first : _rules.firstOrNull);
        _loading = false;
        _limitsFresh = true;
      });
    } catch (e) {
      if (_current) {
        setState(() {
          _error = apiErrorMessage(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _save() async {
    if (!_current || _auth.loggingOut || !_limitsFresh || _loading || _saving) {
      return;
    }
    final type = _typeCtrl.text.trim();
    final hours = int.tryParse(_hoursCtrl.text.trim());
    final receiptHours = int.tryParse(_receiptHoursCtrl.text.trim());
    if (_officeId == null || type.isEmpty) {
      setState(() => _error = 'Select an office and enter a document type.');
      return;
    }
    if (hours == null ||
        hours < 1 ||
        hours > 720 ||
        receiptHours == null ||
        receiptHours < 1 ||
        receiptHours > 168) {
      setState(
        () => _error = 'Use 1–720 processing hours and 1–168 receipt hours.',
      );
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await _api.updateThreshold(
        officeId: _officeId!,
        documentType: type,
        maxHours: hours,
        outHours: receiptHours,
      );
      if (!mounted || !_current) return;
      sfShowSuccessSnack(context, message: 'Alert time limits saved');
      await _load();
    } catch (e) {
      if (_current) setState(() => _error = apiErrorMessage(e));
    } finally {
      if (_current) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: _load,
      color: SfColors.blue,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          const SfAuthenticatedPageHeader(),
          const SizedBox(height: 12),
          const SfPageTitle(title: 'Alert time limits'),
          const SizedBox(height: 12),
          const Text(
            'These are elapsed calendar hours, including nights and weekends. 48 hours = 2 days. A folder’s own deadline takes priority.',
            style: TextStyle(color: SfColors.muted),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            SfErrorBanner(
              message: !_limitsFresh && _offices.isNotEmpty
                  ? 'Refresh failed. Previously loaded rules may be stale. $_error'
                  : _error!,
            ),
            TextButton(
              onPressed: _saving ? null : _load,
              child: const Text('Retry'),
            ),
          ],
          const SizedBox(height: 14),
          if (_loading)
            const SfLoadingCard()
          else if (_offices.isEmpty && _error == null)
            const SfEmptyState(
              icon: Icons.business_outlined,
              title: 'No offices loaded',
              subtitle: 'Pull to refresh or check the API connection.',
            )
          else if (_offices.isNotEmpty) ...[
            DropdownButtonFormField<int>(
              isExpanded: true,
              initialValue: _officeId,
              decoration: const InputDecoration(labelText: 'Office'),
              items: _offices.map((o) {
                final id = (o['office_id'] ?? o['id']) as int;
                return DropdownMenuItem(
                  value: id,
                  child: Text(
                    '${o['office_name'] ?? o['name']} (${o['office_code'] ?? o['code']})',
                    overflow: TextOverflow.ellipsis,
                  ),
                );
              }).toList(),
              onChanged: _saving || !_limitsFresh
                  ? null
                  : (v) => setState(() {
                      _officeId = v;
                      _editRule(_rules.firstOrNull);
                    }),
            ),
            const SizedBox(height: 16),
            const Text(
              'Saved rules',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: SfColors.navy,
              ),
            ),
            const SizedBox(height: 8),
            if (_rules.isEmpty)
              const Text(
                'No custom rules for this office. The starting limits apply: 48 processing hours and 24 hours to record receipt. Add one below.',
              ),
            for (final rule in _rules)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SfFormCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    title: Text('${rule['document_type']}'),
                    subtitle: Text(ruleSummary(rule)),
                    trailing: const Icon(Icons.edit_outlined),
                    onTap: _saving || !_limitsFresh
                        ? null
                        : () => setState(() => _editRule(rule)),
                  ),
                ),
              ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: _saving || !_limitsFresh
                    ? null
                    : () => setState(() => _editRule(null)),
                icon: const Icon(Icons.add),
                label: const Text('Add a rule'),
              ),
            ),
            const SizedBox(height: 8),
            SfFormCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Time limit settings',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: SfColors.navy,
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Save both limits for the selected office and document type.',
                    style: TextStyle(
                      fontSize: 14,
                      color: SfColors.muted,
                      height: 1.4,
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: _typeCtrl,
                    enabled: !_saving && _limitsFresh,
                    decoration: const InputDecoration(
                      labelText: 'Document type',
                      hintText: 'e.g. Disbursement Voucher',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _hoursCtrl,
                    enabled: !_saving && _limitsFresh,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Processing time limit (hours)',
                      helperText:
                          'Time after receipt before processing is flagged. 1–720 hours.',
                      helperMaxLines: 3,
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _receiptHoursCtrl,
                    enabled: !_saving && _limitsFresh,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Receipt time limit (hours)',
                      helperText:
                          'Time after sending before a missing receipt is flagged. 1–168 hours.',
                      helperMaxLines: 3,
                    ),
                  ),
                  const SizedBox(height: 16),
                  SfPrimaryButton(
                    label: _saving ? 'Saving…' : 'Save time limits',
                    loading: _saving,
                    onPressed: _saving || !_limitsFresh ? null : _save,
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Owns its text controller so it is disposed with the dialog, not while the close animation runs.
class _AdminEditEmailDialog extends StatefulWidget {
  const _AdminEditEmailDialog({
    required this.name,
    required this.username,
    required this.initial,
  });

  final String name;
  final String username;
  final String initial;

  @override
  State<_AdminEditEmailDialog> createState() => _AdminEditEmailDialogState();
}

class _AdminEditEmailDialogState extends State<_AdminEditEmailDialog> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.initial,
  );
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _save() {
    final value = _controller.text.trim();
    if (value.length > 120 || !sfEmailPattern.hasMatch(value)) {
      setState(
        () => _error =
            'Enter a valid email address, for example name@example.com.',
      );
      return;
    }
    Navigator.pop(context, value);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Edit reset email'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '${widget.name} (@${widget.username}) receives the password reset code at this address.',
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _controller,
              keyboardType: TextInputType.emailAddress,
              autocorrect: false,
              autofocus: true,
              maxLength: 120,
              onChanged: (_) {
                if (_error != null) setState(() => _error = null);
              },
              onSubmitted: (_) => _save(),
              decoration: InputDecoration(
                labelText: 'Email address',
                errorText: _error,
                border: const OutlineInputBorder(),
              ),
            ),
            const Text(
              'Use an address the person can open. Any unused reset code sent to the old address stops working.',
              style: TextStyle(
                fontSize: 14,
                color: SfColors.muted,
                height: 1.4,
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(onPressed: _save, child: const Text('Save email')),
      ],
    );
  }
}
