import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

import '../l10n/app_text.dart';

typedef ApkDownloadProgress = void Function(int receivedBytes, int? totalBytes);

class ApkUpdateException implements Exception {
  const ApkUpdateException(this.message);

  final String message;

  @override
  String toString() => message;
}

class ApkInstallPermissionException extends ApkUpdateException {
  const ApkInstallPermissionException(super.message);
}

class ApkDownloadException extends ApkUpdateException {
  const ApkDownloadException(super.message);
}

class ApkInstallException extends ApkUpdateException {
  const ApkInstallException(super.message);
}

class ApkUpdateInstaller {
  ApkUpdateInstaller({http.Client? client}) : _client = client ?? http.Client();

  static const MethodChannel _channel = MethodChannel('rcodex/app_update');
  final http.Client _client;

  Future<void> downloadAndInstall(
    String url, {
    ApkDownloadProgress? onProgress,
  }) async {
    final apkFile = await downloadApkFile(url, onProgress: onProgress);
    await installApkFile(apkFile.path);
  }

  /// 仅执行 APK 流式下载到本地私有更新目录（不提前阻塞安装权限设置），供全局后台下载管理器复用。
  Future<File> downloadApkFile(
    String url, {
    ApkDownloadProgress? onProgress,
  }) async {
    if (!Platform.isAndroid) {
      throw ApkInstallException(AppText.current('当前平台不支持直接安装 APK'));
    }

    final uri = Uri.tryParse(url.trim());
    if (uri == null || !uri.hasAbsolutePath || !uri.hasScheme) {
      throw ApkDownloadException(AppText.current('APK 地址无效'));
    }
    if (uri.scheme != 'http' && uri.scheme != 'https') {
      throw ApkDownloadException(AppText.current('APK 地址无效'));
    }

    return _downloadApk(uri, onProgress: onProgress);
  }

  /// 校验系统安装未知应用权限后拉起 APK 安装器；若尚未授权则打开系统授权页并保留本地已下载包。
  Future<void> installApkFile(String path) async {
    if (!Platform.isAndroid) {
      throw ApkInstallException(AppText.current('当前平台不支持直接安装 APK'));
    }
    final canInstall = await canRequestPackageInstalls();
    if (!canInstall) {
      await openInstallPermissionSettings(apkPath: path);
      throw ApkInstallPermissionException(AppText.current('请允许安装应用后重试'));
    }
    await _installApk(File(path));
  }

  Future<void> notifyDownloadProgress({
    required String title,
    required String body,
    int? progressPercent,
  }) async {
    if (!Platform.isAndroid) return;
    try {
      await _channel.invokeMethod<bool>('showUpdateDownloadProgress', {
        'progressPercent': progressPercent ?? -1,
        'title': title,
        'body': body,
      });
    } catch (_) {}
  }

  Future<void> notifyDownloadComplete({
    required String title,
    required String body,
    String? apkPath,
  }) async {
    if (!Platform.isAndroid) return;
    final trimmedPath = apkPath?.trim() ?? '';
    try {
      await _channel.invokeMethod<bool>('showUpdateDownloadComplete', {
        'title': title,
        'body': body,
        if (trimmedPath.isNotEmpty) 'apkPath': trimmedPath,
      });
    } catch (_) {}
  }

  Future<void> cancelDownloadNotification() async {
    if (!Platform.isAndroid) return;
    try {
      await _channel.invokeMethod<bool>('cancelUpdateDownloadNotification');
    } catch (_) {}
  }

  Future<bool> canRequestPackageInstalls() async {
    if (!Platform.isAndroid) {
      return false;
    }
    final value = await _channel.invokeMethod<bool>(
      'canRequestPackageInstalls',
    );
    return value ?? false;
  }

  Future<void> openInstallPermissionSettings({String? apkPath}) async {
    if (!Platform.isAndroid) {
      return;
    }
    final trimmedPath = apkPath?.trim() ?? '';
    await _channel.invokeMethod<bool>(
      'openInstallPermissionSettings',
      trimmedPath.isEmpty ? null : <String, String>{'apkPath': trimmedPath},
    );
  }

  Future<File> _downloadApk(Uri uri, {ApkDownloadProgress? onProgress}) async {
    final cachePath = await _channel.invokeMethod<String>(
      'getApkCacheDirectory',
    );
    if (cachePath == null || cachePath.trim().isEmpty) {
      throw ApkDownloadException(AppText.current('无法准备下载目录'));
    }

    final directory = Directory(cachePath);
    await directory.create(recursive: true);
    final apkFile = File('${directory.path}/${_apkFileName(uri)}');
    final temporaryFile = File('${apkFile.path}.download');
    if (await temporaryFile.exists()) {
      await temporaryFile.delete();
    }

    IOSink? sink;
    try {
      final request = http.Request('GET', uri);
      // 只限制建立连接和拿到响应头的时间；大包下载过程按数据块空闲超时判断。
      final response = await _client
          .send(request)
          .timeout(const Duration(seconds: 20));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApkDownloadException(
          '${AppText.current('APK 下载失败')}: HTTP ${response.statusCode}',
        );
      }

      var received = 0;
      final total = response.contentLength;
      sink = temporaryFile.openWrite();
      await for (final chunk in response.stream.timeout(
        const Duration(seconds: 60),
      )) {
        received += chunk.length;
        sink.add(chunk);
        onProgress?.call(received, total);
      }
      await sink.flush();
      await sink.close();
      sink = null;

      final downloadedBytes = await temporaryFile.length();
      if (downloadedBytes <= 0) {
        throw ApkDownloadException(AppText.current('APK 下载失败'));
      }

      if (await apkFile.exists()) {
        await apkFile.delete();
      }
      return temporaryFile.rename(apkFile.path);
    } catch (error) {
      await sink?.close();
      if (await temporaryFile.exists()) {
        await temporaryFile.delete();
      }
      if (error is ApkUpdateException) {
        rethrow;
      }
      if (error is TimeoutException) {
        throw ApkDownloadException(AppText.current('APK 下载超时，请检查网络后重试。'));
      }
      throw ApkDownloadException(
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  Future<void> _installApk(File apkFile) async {
    try {
      await _channel.invokeMethod<bool>('installApk', <String, String>{
        'path': apkFile.path,
      });
    } on PlatformException catch (error) {
      if (error.code == 'install_permission_required') {
        await openInstallPermissionSettings(apkPath: apkFile.path);
        throw ApkInstallPermissionException(AppText.current('请允许安装应用后重试'));
      }
      throw ApkInstallException(error.message ?? AppText.current('安装器打开失败'));
    }
  }

  String _apkFileName(Uri uri) {
    final lastSegment = uri.pathSegments.isEmpty ? '' : uri.pathSegments.last;
    final normalized = lastSegment.trim().isEmpty
        ? 'rCodex-update.apk'
        : lastSegment;
    final safe = normalized.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    return safe.toLowerCase().endsWith('.apk') ? safe : 'rCodex-update.apk';
  }

  void close() {
    _client.close();
  }
}
