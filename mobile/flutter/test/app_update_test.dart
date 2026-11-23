import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:smartflow/services/app_update.dart';
import 'package:smartflow/widgets/sf_page.dart';

final source = Uri.parse('https://example.test/download/version.json');

MockClient fileSays(Object? body, {int status = 200}) => MockClient(
  (http.Request request) async =>
      http.Response(body is String ? body : jsonEncode(body), status),
);

Future<AppUpdateInfo?> read(MockClient client, {int installed = 2}) =>
    AppUpdate.read(source: source, installedBuild: installed, client: client);

void main() {
  setUp(AppUpdate.resetForTest);

  group('where the version file is', () {
    test('it is on the portal host, next to the download page', () {
      expect(
        AppUpdate.sourceFor('https://example.test/api')?.toString(),
        'https://example.test/download/version.json',
      );
      expect(AppUpdate.sourceFor('https://example.test:8443/api/')?.port, 8443);
    });

    test('a local or plain HTTP address never asks', () {
      expect(AppUpdate.sourceFor('http://10.0.2.2/Smartflow/api'), isNull);
      expect(AppUpdate.sourceFor('http://example.test/api'), isNull);
      expect(AppUpdate.sourceFor(''), isNull);
      expect(AppUpdate.sourceFor('not a url'), isNull);
    });
  });

  group('reading the version file', () {
    test('a higher build is announced with its download page', () async {
      final info = await read(
        fileSays({
          'build': 3,
          'version': '1.1.0',
          'page': 'https://example.test/download/',
        }),
      );
      expect(info?.version, '1.1.0');
      expect(info?.build, 3);
      expect(info?.pageUrl.toString(), 'https://example.test/download/');
    });

    test('the same or an older build shows nothing', () async {
      expect(await read(fileSays({'build': 2, 'version': '1.0.1'})), isNull);
      expect(await read(fileSays({'build': 1, 'version': '1.0.0'})), isNull);
    });

    test('a page on another host is replaced by the portal page', () async {
      final info = await read(
        fileSays({
          'build': 3,
          'version': '1.1.0',
          'page': 'https://elsewhere.test/get',
        }),
      );
      expect(info?.pageUrl.toString(), 'https://example.test/download/');
    });

    test('a plain HTTP page is replaced by the portal page', () async {
      final info = await read(
        fileSays({
          'build': 3,
          'version': '1.1.0',
          'page': 'http://example.test/download/',
        }),
      );
      expect(info?.pageUrl.scheme, 'https');
    });

    test('anything unusual means no notice and no error', () async {
      expect(await read(fileSays('not json')), isNull);
      expect(await read(fileSays([1, 2])), isNull);
      expect(await read(fileSays({'build': '3', 'version': '1.1.0'})), isNull);
      expect(await read(fileSays({'build': 3})), isNull);
      expect(await read(fileSays({'build': 3, 'version': ' '})), isNull);
      expect(
        await read(fileSays({'build': 3, 'version': '1'}, status: 404)),
        isNull,
      );
      expect(
        await read(MockClient((request) async => throw Exception('offline'))),
        isNull,
      );
    });
  });

  group('checking once', () {
    test('it publishes the notice for a newer build', () async {
      await AppUpdate.checkOnce(
        apiBase: 'https://example.test/api',
        installedBuild: 2,
        client: fileSays({'build': 3, 'version': '1.1.0'}),
      );
      expect(AppUpdate.available.value?.version, '1.1.0');
    });

    test('it asks only once per start', () async {
      var asked = 0;
      final counting = MockClient((request) async {
        asked++;
        return http.Response(jsonEncode({'build': 3, 'version': '1.1.0'}), 200);
      });
      await AppUpdate.checkOnce(
        apiBase: 'https://example.test/api',
        installedBuild: 2,
        client: counting,
      );
      await AppUpdate.checkOnce(
        apiBase: 'https://example.test/api',
        installedBuild: 2,
        client: counting,
      );
      expect(asked, 1);
    });

    test('a local API sends no request at all', () async {
      var asked = 0;
      await AppUpdate.checkOnce(
        apiBase: 'http://10.0.2.2/api',
        installedBuild: 2,
        client: MockClient((request) async {
          asked++;
          return http.Response('{}', 200);
        }),
      );
      expect(asked, 0);
      expect(AppUpdate.available.value, isNull);
    });
  });

  group('the Menu', () {
    Future<void> openMenu(WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () => showSfMoreSheet(
                context,
                title: 'Menu',
                destinations: const [
                  SfMoreDestination(
                    icon: Icons.help_outline,
                    title: 'Help',
                    route: '/help',
                  ),
                ],
              ),
              child: const Text('open'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
    }

    testWidgets('has no update row when the app is current', (tester) async {
      await openMenu(tester);
      expect(find.text('Help'), findsOneWidget);
      expect(find.text('A new version is available'), findsNothing);
    });

    testWidgets('shows a quiet update row first when a newer version exists', (
      tester,
    ) async {
      AppUpdate.available.value = AppUpdateInfo(
        version: '1.1.0',
        build: 3,
        pageUrl: Uri.parse('https://example.test/download/'),
      );
      await openMenu(tester);
      expect(find.text('A new version is available'), findsOneWidget);
      expect(
        find.text('Version 1.1.0. Open the download page.'),
        findsOneWidget,
      );
      expect(
        tester.getTopLeft(find.text('A new version is available')).dy,
        lessThan(tester.getTopLeft(find.text('Help')).dy),
      );
    });
  });
}
