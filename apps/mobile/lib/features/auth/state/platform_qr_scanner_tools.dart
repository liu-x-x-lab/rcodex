import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import '../../../services/app_media_picker_service.dart';

enum PlatformQrScannerStateStatus {
  initializing,
  ready,
  permissionDenied,
  unavailable,
  error,
}

class PlatformQrScannerState {
  const PlatformQrScannerState({
    required this.status,
    this.hasTorch = false,
    this.maxZoom = 1.0,
    this.message,
  });

  final PlatformQrScannerStateStatus status;
  final bool hasTorch;
  final double maxZoom;
  final String? message;
}

class PlatformQrImageNotFoundException implements Exception {
  const PlatformQrImageNotFoundException();
}

typedef PlatformQrDecodeImagePath =
    Future<zxing.Code> Function(String path, zxing.DecodeParams params);

class PlatformQrScannerTools {
  const PlatformQrScannerTools({
    this.channel = const MethodChannel('rcodex/ios_qr_scanner_tools'),
    this.androidChannel = const MethodChannel(
      'rcodex/android_qr_scanner_tools',
    ),
    this.galleryChannel = const MethodChannel('rcodex/media_picker'),
    this.decodeImagePath,
  });

  final MethodChannel channel;
  final MethodChannel androidChannel;
  final MethodChannel galleryChannel;
  final PlatformQrDecodeImagePath? decodeImagePath;

  static bool get isIosNative =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  static bool get isAndroidNative =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  Future<String> getCameraPermissionStatus() async {
    if (isIosNative) {
      final status = await channel.invokeMethod<String>(
        'getCameraPermissionStatus',
      );
      return status ?? 'denied';
    }
    if (isAndroidNative) {
      try {
        final status = await androidChannel.invokeMethod<String>(
          'getCameraPermissionStatus',
        );
        return status ?? 'denied';
      } on MissingPluginException {
        return 'authorized';
      }
    }
    return 'authorized';
  }

  Future<bool> openAppSettings() async {
    if (isIosNative) {
      return (await channel.invokeMethod<bool>('openAppSettings')) ?? false;
    }
    if (isAndroidNative) {
      try {
        return (await androidChannel.invokeMethod<bool>('openAppSettings')) ??
            false;
      } on MissingPluginException {
        return false;
      }
    }
    return false;
  }

  Future<String?> pickAndScanImage() async {
    if (!isIosNative && !isAndroidNative) return null;
    final image = await AppMediaPickerService(
      channel: galleryChannel,
    ).pickSingleImage(maxSide: 2048, maxBytes: 8 * 1024 * 1024);
    if (image == null) return null;
    final tempFile = File(image.path);
    try {
      if (isIosNative) {
        try {
          return await channel.invokeMethod<String>(
            'scanImagePath',
            image.path,
          );
        } on PlatformException catch (error) {
          if (error.code == 'qr_not_found') {
            throw const PlatformQrImageNotFoundException();
          }
          rethrow;
        }
      }
      final params = zxing.DecodeParams(
        format: zxing.Format.qrCode,
        tryHarder: true,
        tryRotate: true,
        tryInverted: true,
        tryDownscale: true,
        maxSize: 2048,
      );
      final code = decodeImagePath != null
          ? await decodeImagePath!(tempFile.path, params)
          : await Isolate.run(
              () => zxing.zx.readBarcodeImagePathString(tempFile.path, params),
            );
      final text = code.text?.trim() ?? '';
      if (code.isValid && text.isNotEmpty) {
        return text;
      }
      final err = code.error?.trim() ?? '';
      if (err.startsWith('Failed to decode image') ||
          err.startsWith('Failed to read image')) {
        throw StateError(err);
      }
      throw const PlatformQrImageNotFoundException();
    } finally {
      try {
        if (await tempFile.exists()) {
          await tempFile.delete();
        }
      } catch (_) {
        // 忽略临时文件清理异常
      }
    }
  }
}
