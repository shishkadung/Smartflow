import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';

import '../config/api_config.dart';

/// A newer version of the app that the download page announces.
class AppUpdateInfo {
  const AppUpdateInfo({
    required this.version,
    required this.build,
    required this.pageUrl,
  });

  final String version;
  final int build;

  /// The download page the person is sent to. Always on the same HTTPS host as the API.
  final Uri pageUrl;
}

/// Looks once per app start at /download/version.json on the portal's own host. It only tells the person that
/// a newer version exists; it installs nothing, and any failure (offline, local API, bad file) means "no notice".
class AppUpdate {
  AppUpdate._();

  /// Set when a newer version exists; the Menu shows a quiet row while this is not null.
  static final ValueNotifier<AppUpdateInfo?> available =
      ValueNotifier<AppUpdateInfo?>(null);

  static bool _checked = false;

  /// The version file for an API base such as https://host/api, or null when it is not an HTTPS host.
  static Uri? sourceFor(String apiBase) {
    final base = Uri.tryParse(apiBase.trim());
    if (base == null || base.scheme != 'https' || base.host.isEmpty) {
      return null;
    }
    return Uri(
      scheme: 'https',
      host: base.host,
      port: base.hasPort ? base.port : null,
      path: '/download/version.json',
    );
  }

  /// Reads the version file and returns a notice, or null when there is nothing newer or anything is wrong.
  static Future<AppUpdateInfo?> read({
    required Uri source,
    required int installedBuild,
    required http.Client client,
  }) async {
    try {
      final response = await client
          .get(source, headers: const {'Accept': 'application/json'})
          .timeout(const Duration(seconds: 6));
      if (response.statusCode != 200) return null;
      final json = jsonDecode(response.body);
      if (json is! Map) return null;
      final build = json['build'];
      final version = json['version'];
      if (build is! int || build <= installedBuild) return null;
      if (version is! String || version.trim().isEmpty) return null;
      final page = Uri.tryParse('${json['page'] ?? ''}');
      final sameHost =
          page != null &&
          page.scheme == 'https' &&
          page.host == source.host &&
          page.port == source.port;
      return AppUpdateInfo(
        version: version.trim(),
        build: build,
        pageUrl: sameHost ? page : source.resolve('/download/'),
      );
    } catch (_) {
      return null;
    }
  }

  /// Called once after the app starts. Never throws and never blocks anything.
  static Future<void> checkOnce({
    String? apiBase,
    int? installedBuild,
    http.Client? client,
  }) async {
    if (_checked) return;
    _checked = true;
    final source = sourceFor(apiBase ?? ApiConfig.baseUrl);
    if (source == null) return;
    final ownClient = client ?? http.Client();
    try {
      final build =
          installedBuild ??
          int.tryParse((await PackageInfo.fromPlatform()).buildNumber);
      if (build == null) return;
      available.value = await read(
        source: source,
        installedBuild: build,
        client: ownClient,
      );
    } catch (_) {
      // No notice is the safe answer.
    } finally {
      if (client == null) ownClient.close();
    }
  }

  @visibleForTesting
  static void resetForTest() {
    _checked = false;
    available.value = null;
  }
}
