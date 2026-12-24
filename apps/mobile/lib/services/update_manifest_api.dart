import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:pub_semver/pub_semver.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/update_manifest.dart';

class UpdateManifestApi {
  Map<String, dynamic>? _tryDecodeJsonObject(String body) {
    final trimmed = body.trim();
    if (trimmed.isEmpty ||
        (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return null;
    }

    try {
      final decoded = jsonDecode(trimmed);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }

  // 构建元数据不参与升级排序。非法版本不能误触发强制升级。
  static int? compareAppVersions(String left, String right) {
    Version? parse(String raw) {
      final value = raw.trim().replaceFirst(RegExp(r'^[vV]'), '');
      final parsed = Version.parse(value);
      final core = value.split('+').first;
      // 校验完整版本后去掉构建元数据，并拒绝版本号与预发布数字的前导零。
      if (parsed.canonicalizedVersion.split('+').first != core) return null;
      return Version.parse(core);
    }

    try {
      final a = parse(left);
      final b = parse(right);
      return a == null || b == null ? null : a.compareTo(b);
    } on FormatException {
      return null;
    }
  }

  Future<UpdateManifestModel> fetchManifest(String url) async {
    final response = await http
        .get(Uri.parse(url), headers: const {'Accept': 'application/json'})
        .timeout(const Duration(seconds: 15));
    if (response.statusCode != 200) {
      throw Exception(UsageText.versionManifestHttp(response.statusCode));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('版本清单不是合法 JSON。'));
    }

    return UpdateManifestModel.fromJson(json);
  }

  Future<AppUpdateStatusModel> buildAppStatus(
    UpdateManifestModel manifest,
  ) async {
    final packageInfo = await PackageInfo.fromPlatform();
    final currentVersion = packageInfo.version;
    final latestVersion = manifest.app.latestVersion;
    final minSupportedVersion = manifest.compatibility.minAppVersion;

    return AppUpdateStatusModel(
      currentVersion: currentVersion,
      latestVersion: latestVersion,
      minSupportedVersion: minSupportedVersion,
      hasUpdate:
          latestVersion.isNotEmpty &&
          (compareAppVersions(latestVersion, currentVersion) ?? 0) > 0,
      forceUpgrade:
          minSupportedVersion.isNotEmpty &&
          (compareAppVersions(currentVersion, minSupportedVersion) ?? 0) < 0,
      apkUrl: manifest.app.apkUrl,
      ipaUrl: manifest.app.ipaUrl,
      releaseNotesUrl: manifest.app.releaseNotesUrl,
    );
  }
}
