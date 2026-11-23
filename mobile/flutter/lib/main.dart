import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import 'providers/auth_provider.dart';
import 'router.dart';
import 'services/app_update.dart';
import 'services/push_service.dart';
import 'theme/smartflow_theme.dart';
import 'widgets/api_connection_banner.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  runApp(const SmartflowApp());
}

class SmartflowApp extends StatefulWidget {
  const SmartflowApp({super.key});

  @override
  State<SmartflowApp> createState() => _SmartflowAppState();
}

class _SmartflowAppState extends State<SmartflowApp>
    with WidgetsBindingObserver {
  late final AuthProvider _auth = AuthProvider();
  late final GoRouter _router = createRouter(_auth);
  late final FirebasePushPlatform _pushPlatform = FirebasePushPlatform();
  late final PushCoordinator _push = PushCoordinator(
    auth: _auth,
    platform: _pushPlatform,
    onOpen: _openFromNotification,
    onArrive: _showArrived,
  );
  final _messengerKey = GlobalKey<ScaffoldMessengerState>();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _auth.bootstrap();
    _push; // starts listening for sign-in so this phone can get notifications
    unawaited(
      AppUpdate.checkOnce(),
    ); // only a quiet notice in Menu if a newer version exists
  }

  /// A notice that arrives while the app is open shows as a banner at the bottom, with an Open button.
  void _showArrived(Map<String, String> data) {
    if (!_auth.isAuthenticated) return;
    final title = data['title'] ?? '';
    final body = data['body'] ?? '';
    if (title.isEmpty && body.isEmpty) return;
    final messenger = _messengerKey.currentState;
    if (messenger == null) return;
    messenger
      ..clearSnackBars()
      ..showSnackBar(
        SnackBar(
          duration: const Duration(seconds: 8),
          behavior: SnackBarBehavior.floating,
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (title.isNotEmpty)
                Text(
                  title,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              if (body.isNotEmpty) Text(body),
            ],
          ),
          action: SnackBarAction(
            label: 'Open',
            onPressed: () => _openFromNotification(data),
          ),
        ),
      );
  }

  /// A tapped notification opens the page that matches it: Documents, Requests or Users.
  void _openFromNotification(Map<String, String> data) {
    if (!_auth.isAuthenticated) return;
    final role = _auth.user?.role;
    _router.go(
      pushRouteFor(
        data['type'],
        role ?? 'staff',
        accountingAdmin: _auth.user?.canManageAccountingOffice ?? false,
      ),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _auth.checkSession();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _push.dispose();
    _pushPlatform.dispose();
    _router.dispose();
    _auth.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider.value(
      value: _auth,
      child: AnimatedBuilder(
        animation: _auth,
        builder: (context, _) {
          return MaterialApp.router(
            title: 'SmartFlow',
            theme: buildSmartflowTheme(),
            themeMode: ThemeMode.light,
            debugShowCheckedModeBanner: false,
            routerConfig: _router,
            scaffoldMessengerKey: _messengerKey,
            // One MaterialApp for the whole session — swapping MaterialApp vs
            // MaterialApp.router was leaving a 0×0 surface on some devices.
            builder: (context, child) {
              // Keep the router subtree mounted with expand constraints. Replacing
              // `child` entirely during bootstrap left a 0×0 surface on emulators.
              return ColoredBox(
                color: SfColors.bg,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    if (child != null)
                      Positioned.fill(
                        child: Column(
                          children: [
                            const ApiConnectionBanner(),
                            Expanded(child: child),
                          ],
                        ),
                      ),
                    if (_auth.loading)
                      const Positioned.fill(child: _BootstrapSplash()),
                  ],
                ),
              );
            },
          );
        },
      ),
    );
  }
}

/// Shown while the saved session is restored. It continues the Android launch screen (the SmartFlow mark, same size and
/// place, on the brand navy) so opening the app never flashes a different screen. Android 12 and newer draw the mark on
/// their launch screen (dot, S, QR square); this screen starts from the finished mark.
class _BootstrapSplash extends StatelessWidget {
  const _BootstrapSplash();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: SfColors.navy,
      body: Stack(
        children: [
          Center(
            child: Image.asset(
              'assets/brand/smartflow_splash.png',
              width: 134,
              semanticLabel: 'SmartFlow',
            ),
          ),
          const Align(
            alignment: Alignment(0, 0.42),
            child: SizedBox(
              width: 26,
              height: 26,
              child: CircularProgressIndicator(
                strokeWidth: 3,
                color: Color(0xFF9EC0EA),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
