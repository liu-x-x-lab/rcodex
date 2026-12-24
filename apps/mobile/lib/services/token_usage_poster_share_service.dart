import '../di/platform_binding.dart';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';

import 'chat_image_save_service.dart';

enum TokenUsagePosterActionFailure {
  captureFailed,
  permissionDenied,
  permissionPermanentlyDenied,
  shareUnavailable,
  actionFailed,
}

class TokenUsagePosterActionException implements Exception {
  const TokenUsagePosterActionException(this.failure, [this.detail]);

  final TokenUsagePosterActionFailure failure;
  final String? detail;

  bool get needsSettingsAction =>
      failure == TokenUsagePosterActionFailure.permissionDenied ||
      failure == TokenUsagePosterActionFailure.permissionPermanentlyDenied;
}

class TokenUsagePosterShareService {
  final void Function() scheduleFrame;
  final Future<void> Function() endOfFrame;
  const TokenUsagePosterShareService({
    this.scheduleFrame = PlatformBinding.scheduleFrame,
    this.endOfFrame = PlatformBinding.endOfFrame,
    this.imageSaveService,
    MethodChannel? galleryChannel,
    MethodChannel? androidToolsChannel,
    MethodChannel? iosToolsChannel,
  }) : _galleryChannel = galleryChannel ?? _defaultGalleryChannel,
       _androidToolsChannel =
           androidToolsChannel ?? _defaultAndroidToolsChannel,
       _iosToolsChannel = iosToolsChannel ?? _defaultIosToolsChannel;

  static const MethodChannel _defaultGalleryChannel = MethodChannel(
    'rcodex/image_gallery',
  );
  static const MethodChannel _defaultAndroidToolsChannel = MethodChannel(
    'rcodex/android_qr_scanner_tools',
  );
  static const MethodChannel _defaultIosToolsChannel = MethodChannel(
    'rcodex/ios_qr_scanner_tools',
  );

  final ChatImageSaveService? imageSaveService;
  final MethodChannel _galleryChannel;
  final MethodChannel _androidToolsChannel;
  final MethodChannel _iosToolsChannel;

  Future<Uint8List> capturePosterPng(
    GlobalKey boundaryKey, {
    double pixelRatio = 3.0,
    double minWidthPx = 1080.0,
  }) async {
    // 废除仅在 debug 有效的 debugNeedsPaint 判断，显式调度并等待一帧绘制完成再离屏导出，保证 Release 包稳定出图。
    scheduleFrame();
    await endOfFrame();

    final context = boundaryKey.currentContext;
    final renderObject = context?.findRenderObject();
    if (renderObject is! RenderRepaintBoundary || !renderObject.hasSize) {
      throw const TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.captureFailed,
      );
    }
    final logicalWidth = renderObject.size.width;
    final targetRatio = logicalWidth > 0
        ? math.max(pixelRatio, minWidthPx / logicalWidth).clamp(2.0, 6.0)
        : pixelRatio;
    final ui.Image image = await renderObject.toImage(pixelRatio: targetRatio);
    try {
      final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
      if (byteData == null || byteData.lengthInBytes == 0) {
        throw const TokenUsagePosterActionException(
          TokenUsagePosterActionFailure.captureFailed,
        );
      }
      return byteData.buffer.asUint8List();
    } finally {
      image.dispose();
    }
  }

  Future<void> savePosterToAlbum(
    Uint8List pngBytes, {
    required String fileName,
  }) async {
    final saver = imageSaveService ?? ChatImageSaveService();
    try {
      await saver.save(
        ChatImageSaveSource.bytes(
          bytes: pngBytes,
          mimeType: 'image/png',
          suggestedFileName: fileName,
        ),
      );
    } on ChatImageSaveException catch (error) {
      switch (error.failure) {
        case ChatImageSaveFailure.permissionDenied:
          throw TokenUsagePosterActionException(
            TokenUsagePosterActionFailure.permissionDenied,
            error.detail,
          );
        case ChatImageSaveFailure.permissionPermanentlyDenied:
          throw TokenUsagePosterActionException(
            TokenUsagePosterActionFailure.permissionPermanentlyDenied,
            error.detail,
          );
        case ChatImageSaveFailure.unsupportedPlatform:
        case ChatImageSaveFailure.invalidImage:
        case ChatImageSaveFailure.imageUnavailable:
        case ChatImageSaveFailure.imageTooLarge:
        case ChatImageSaveFailure.saveFailed:
          throw TokenUsagePosterActionException(
            TokenUsagePosterActionFailure.actionFailed,
            error.detail,
          );
      }
    } catch (error) {
      throw TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.actionFailed,
        error.toString(),
      );
    }
  }

  Future<void> sharePosterImage(
    Uint8List pngBytes, {
    required String fileName,
    String? subject,
  }) async {
    if (kIsWeb || !(Platform.isAndroid || Platform.isIOS)) {
      throw const TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.shareUnavailable,
      );
    }
    try {
      final cachePath = await _galleryChannel.invokeMethod<String>(
        'getSaveCacheDirectory',
      );
      if (cachePath == null || cachePath.trim().isEmpty) {
        throw const TokenUsagePosterActionException(
          TokenUsagePosterActionFailure.actionFailed,
        );
      }
      final safeName = fileName.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final file = File(
        '${cachePath.trim()}${Platform.pathSeparator}${safeName.isEmpty ? 'rcodex-usage-poster.png' : safeName}',
      );
      await file.writeAsBytes(pngBytes, flush: true);
      await _galleryChannel.invokeMethod<bool>('shareImage', <String, Object?>{
        'path': file.path,
        'mimeType': 'image/png',
        if (subject != null && subject.trim().isNotEmpty) 'subject': subject,
      });
    } on TokenUsagePosterActionException {
      rethrow;
    } on PlatformException catch (error) {
      if (error.code == 'share_unavailable') {
        throw TokenUsagePosterActionException(
          TokenUsagePosterActionFailure.shareUnavailable,
          error.message,
        );
      }
      throw TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.actionFailed,
        error.message,
      );
    } catch (error) {
      throw TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.actionFailed,
        error.toString(),
      );
    }
  }

  Future<bool> openAppSettings() async {
    if (kIsWeb) return false;
    try {
      if (Platform.isAndroid) {
        return await _androidToolsChannel.invokeMethod<bool>(
              'openAppSettings',
            ) ??
            false;
      }
      if (Platform.isIOS) {
        return await _iosToolsChannel.invokeMethod<bool>('openAppSettings') ??
            false;
      }
    } catch (_) {}
    return false;
  }
}
