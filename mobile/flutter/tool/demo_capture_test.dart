// Renders real SmartFlow Flutter screens with SAMPLE data to PNG files for the demo page.
// Not part of the normal suite (lives in tool/). Run from mobile/flutter:
//   flutter test tool/demo_capture_test.dart \
//     --dart-define=DEMO_RECORDED=<recorded.json> --dart-define=DEMO_OUT=<outDir> \
//     --dart-define=DEMO_ICONS=<MaterialIcons .otf> --dart-define=DEMO_FONT=<.ttf>
// Responses come from the in-memory web review fixture; no backend, account or session is touched.
// The run may print a failure because of platform-plugin errors (camera); check the PNGs in DEMO_OUT.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/head/head_shell.dart';
import 'package:smartflow/screens/shared/document_register_screen.dart';
import 'package:smartflow/screens/shared/document_requests_screen.dart';
import 'package:smartflow/screens/shared/documents_screen.dart';
import 'package:smartflow/screens/staff/scanner_screen.dart';
import 'package:smartflow/screens/staff/staff_shell.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';
import 'package:smartflow/utils/help_tips_store.dart';

const _recorded = String.fromEnvironment('DEMO_RECORDED');
const _out = String.fromEnvironment('DEMO_OUT');
const _icons = String.fromEnvironment('DEMO_ICONS');
const _font = String.fromEnvironment('DEMO_FONT');

late Map<String, Map<String, String>> _data;

http.Client _mock(String role) => MockClient((request) async {
  final endpoint = request.url.pathSegments.last;
  final query = request.url.queryParameters;
  String? best;
  var bestScore = -1;
  for (final key in _data[role]!.keys) {
    final cut = key.indexOf('?');
    final name = cut < 0 ? key : key.substring(0, cut);
    if (name != endpoint) continue;
    final params = cut < 0 ? <String, String>{} : Uri.splitQueryString(key.substring(cut + 1));
    if (params.entries.every((e) => (query[e.key] ?? '') == e.value) && params.length > bestScore) {
      best = key;
      bestScore = params.length;
    }
  }
  if (best == null) {
    return http.Response(jsonEncode({'success': false, 'message': 'Sample preview: not recorded ($endpoint)'}), 404, headers: {'content-type': 'application/json'});
  }
  return http.Response(_data[role]![best]!, 200, headers: {'content-type': 'application/json'});
});

class _Auth extends AuthProvider {
  _Auth(this.role, this._mock) : super(httpClient: _mock);
  final String role;
  final http.Client _mock;
  @override
  bool get isAuthenticated => true;
  @override
  String? get token => 'sample-session';
  @override
  AppUser get user => AppUser(
    id: 9002,
    username: 'sample.acc.$role',
    name: 'Sample Accounting $role',
    role: role,
    officeId: 103,
    officeCode: 'ACC',
    officeName: 'Accounting Office',
  );
  @override
  SmartflowApi get api => SmartflowApi(ApiClient(token: 'sample-session', client: _mock), movementScope: '9002_103');
}

final _key = GlobalKey();

// The test engine has no system font, so button text styles without a family would render as blocks.
// A device falls back to Roboto; give the buttons that same family here (test harness only).
ThemeData _demoTheme() {
  final base = buildSmartflowTheme();
  const text = TextStyle(fontFamily: 'Roboto', fontSize: 14, fontWeight: FontWeight.w700);
  ButtonStyle? fix(ButtonStyle? style) => style?.copyWith(textStyle: const WidgetStatePropertyAll(text));
  return base.copyWith(
    filledButtonTheme: FilledButtonThemeData(style: fix(base.filledButtonTheme.style)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: fix(base.outlinedButtonTheme.style)),
    textButtonTheme: TextButtonThemeData(style: fix(base.textButtonTheme.style) ?? ButtonStyle(textStyle: const WidgetStatePropertyAll(text))),
    elevatedButtonTheme: ElevatedButtonThemeData(style: fix(base.elevatedButtonTheme.style) ?? ButtonStyle(textStyle: const WidgetStatePropertyAll(text))),
  );
}

Future<void> _loadFonts() async {
  if (_font.isNotEmpty) {
    final regular = ByteData.sublistView(File(_font).readAsBytesSync());
    final boldPath = _font.replaceFirst('regular', 'bold');
    final bold = File(boldPath).existsSync() ? ByteData.sublistView(File(boldPath).readAsBytesSync()) : regular;
    final families = <String, ByteData>{'Roboto': regular, 'Ahem': regular, 'FlutterTest': regular, 'SourceSans3': regular, 'ReviewSans': regular};
    for (final w in [100, 200, 300, 400, 500]) {
      families['SourceSans3_$w'] = regular;
      families['SourceSans3_${w}italic'] = regular;
    }
    for (final w in [600, 700, 800, 900]) {
      families['SourceSans3_$w'] = bold;
      families['SourceSans3_${w}italic'] = bold;
    }
    families['SourceSans3_regular'] = regular;
    families['SourceSans3_italic'] = regular;
    for (final e in families.entries) {
      await (FontLoader(e.key)..addFont(Future.value(e.value))).load();
    }
  }
  if (_icons.isNotEmpty) {
    final data = ByteData.sublistView(File(_icons).readAsBytesSync());
    await (FontLoader('MaterialIcons')..addFont(Future.value(data))).load();
  }
}

Future<void> _shoot(WidgetTester tester, String role, String name, String location, {Widget Function(Widget child)? shell}) async {
  tester.view.physicalSize = const Size(780, 1688);
  tester.view.devicePixelRatio = 2;
  final client = _mock(role);
  final auth = _Auth(role, client);
  Widget wrap(Widget child) => role == 'head' ? HeadShell(child: child) : StaffShell(child: child);
  final router = GoRouter(
    initialLocation: location,
    routes: [
      ShellRoute(
        builder: (_, _, child) => wrap(child),
        routes: [
          GoRoute(path: '/staff', builder: (_, _) => const StaffDashboardScreen()),
          GoRoute(path: '/staff/documents', builder: (_, s) => DocumentsScreen(initialDocumentId: s.uri.queryParameters['id'])),
          GoRoute(path: '/staff/scan', builder: (_, _) => const ScannerScreen()),
          GoRoute(path: '/staff/register', builder: (_, _) => const DocumentRegisterScreen(homeRoute: '/staff')),
          GoRoute(path: '/staff/alerts', builder: (_, _) => const StaffAlertsScreen()),
          GoRoute(path: '/staff/requests', builder: (_, s) => DocumentRequestsScreen(homeRoute: '/staff', initialRequestId: int.tryParse(s.uri.queryParameters['id'] ?? ''))),
          GoRoute(path: '/head', builder: (_, _) => const HeadDashboardScreen()),
          GoRoute(path: '/head/analytics', builder: (_, _) => const HeadAnalyticsScreen()),
        ],
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>.value(
      value: auth,
      child: RepaintBoundary(
        key: _key,
        child: MaterialApp.router(debugShowCheckedModeBanner: false, theme: _demoTheme(), routerConfig: router),
      ),
    ),
  );
  for (var i = 0; i < 12; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 60)));
    await tester.pump(const Duration(milliseconds: 120));
  }
  await tester.runAsync(() async {
    final boundary = _key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$_out/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
  await tester.pumpWidget(const SizedBox());
  await tester.pump();
}

void main() {
  setUp(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    SharedPreferences.setMockInitialValues({});
  });

  testWidgets('capture sample screens', (tester) async {
    // google_fonts cannot fetch Source Sans offline; the loaded fallback family renders instead.
    final previous = FlutterError.onError;
    FlutterError.onError = (details) {
      final text = details.exceptionAsString();
      if (text.contains('google_fonts') || text.contains('mobile_scanner')) return;
      stderr.writeln('UNEXPECTED: ${text.split(RegExp(r'[\r\n]')).first}');
      previous?.call(details);
    };
    expect(_recorded, isNotEmpty, reason: 'pass --dart-define=DEMO_RECORDED=<file>');
    final raw = jsonDecode(File(_recorded).readAsStringSync()) as Map<String, dynamic>;
    _data = {
      for (final e in raw.entries) e.key: {for (final r in (e.value as Map).entries) r.key as String: r.value as String},
    };
    await tester.runAsync(_loadFonts);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.runAsync(() async {
      for (final role in ['staff', 'head']) {
        await HelpTipsStore.markRoleTipSeen('sample.acc.$role');
      }
    });
    final jobs = <(String, String, String)>[
      ('staff', 'm-home', '/staff'),
      ('staff', 'm-documents', '/staff/documents'),
      ('staff', 'm-folder', '/staff/documents?id=DOC-2026-000002'),
      ('staff', 'm-scan', '/staff/scan'),
      ('staff', 'm-requests', '/staff/requests'),
      ('staff', 'm-alerts', '/staff/alerts'),
      ('staff', 'm-register', '/staff/register'),
      ('head', 'm-head', '/head'),
      ('head', 'm-analytics', '/head/analytics'),
    ];
    for (final (role, name, location) in jobs) {
      await _shoot(tester, role, name, location);
    }
    FlutterError.onError = previous;
  });
}
