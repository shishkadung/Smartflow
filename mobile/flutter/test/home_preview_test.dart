import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smartflow/models/user.dart';
import 'package:smartflow/providers/auth_provider.dart';
import 'package:smartflow/screens/staff/staff_shell.dart';
import 'package:smartflow/services/api_client.dart';
import 'package:smartflow/services/smartflow_api.dart';
import 'package:smartflow/theme/smartflow_theme.dart';

class _Auth extends AuthProvider {
  _Auth(this.fixture);
  final SmartflowApi fixture;
  @override
  SmartflowApi get api => fixture;
  @override
  bool get isAuthenticated => true;
  @override
  AppUser get user => AppUser(
    id: 1,
    name: 'Desk test',
    username: 'desk.test',
    role: 'staff',
    officeId: 1,
    officeName: 'Engineering Office',
    officeCode: 'ENG',
  );
}

Future<void> _mount(WidgetTester tester, int folders) async {
  GoogleFonts.config.allowRuntimeFetching = false;
  SharedPreferences.setMockInitialValues({
    'sf_role_tip_seen_v2_desk.test': true,
  });
  tester.view.physicalSize = const Size(390, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final api = SmartflowApi(
    ApiClient(
      token: 'fixture',
      client: MockClient((request) async {
        var data = <String, dynamic>{};
        if (request.url.pathSegments.last == 'dashboard-stats.php') {
          data = {
            'stats': {'in_flow': 0, 'out_flow': 0, 'active_tags': folders},
            'active_documents': [
              for (var i = 1; i <= folders; i++)
                {
                  'document_id': 'DOC-2026-00000$i',
                  'title': 'Folder number $i',
                  'type': 'Others: Test',
                },
            ],
            'in_transit': [],
            'recent_movements': [],
          };
        }
        return http.Response(jsonEncode({'success': true, ...data}), 200);
      }),
    ),
  );
  await tester.pumpWidget(
    ChangeNotifierProvider<AuthProvider>(
      create: (_) => _Auth(api),
      child: MaterialApp(
        theme: buildSmartflowTheme(),
        home: const Scaffold(body: StaffDashboardScreen()),
      ),
    ),
  );
  await tester.pump(const Duration(milliseconds: 350));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Home shows three folders and the rest on request', (
    tester,
  ) async {
    await _mount(tester, 5);
    expect(find.text('Folder number 3'), findsOneWidget);
    expect(find.text('Folder number 4'), findsNothing);
    final more = find.text('Show all 5 folders');
    expect(more, findsOneWidget);
    await tester.ensureVisible(more);
    await tester.pumpAndSettle();
    await tester.tap(more);
    await tester.pumpAndSettle();
    expect(find.text('Folder number 5'), findsOneWidget);
    expect(find.text('Show fewer'), findsOneWidget);
  });

  testWidgets('Three folders or fewer show no extra button', (tester) async {
    await _mount(tester, 3);
    expect(find.text('Folder number 3'), findsOneWidget);
    expect(find.textContaining('Show all'), findsNothing);
  });
}
