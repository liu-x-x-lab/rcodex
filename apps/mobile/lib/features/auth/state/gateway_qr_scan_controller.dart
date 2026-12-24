import 'dart:async';
import 'package:flutter/material.dart';
import '../../../features/auth/state/platform_qr_scanner_tools.dart';
import '../../../features/auth/state/platform_qr_scanner_controller.dart';
import 'package:flutter/services.dart';
import '../../../utils/view_controller.dart';
import '../../../l10n/app_text.dart';
import '../../../models/gateway_connection_qr.dart';

class QrInvalidScanDebouncer {
  QrInvalidScanDebouncer({this.cooldown = const Duration(milliseconds: 1500)});

  final Duration cooldown;
  String? _lastRaw;
  DateTime? _lastAt;

  bool shouldReport(String raw, DateTime now) {
    if (_lastRaw == raw &&
        _lastAt != null &&
        now.difference(_lastAt!) < cooldown) {
      return false;
    }
    _lastRaw = raw;
    _lastAt = now;
    return true;
  }

  void reset() {
    _lastRaw = null;
    _lastAt = null;
  }
}

class GatewayQrScanController extends ViewController
    with WidgetsBindingObserver {
  GatewayQrScanController({
    required this.tools,
    required this.now,
    required this.complete,
    required this.binding,
  });
  final PlatformQrScannerTools tools;
  final DateTime Function() now;
  final ValueChanged<GatewayConnectionQrPayload> complete;
  final WidgetsBinding binding;
  final PlatformQrScannerController scannerController =
      PlatformQrScannerController();
  final QrInvalidScanDebouncer _invalidDebouncer = QrInvalidScanDebouncer();

  Timer? _noticeTimer;
  bool handlingScan = false;
  bool pickingGallery = false;
  int scannerGeneration = 0;
  PlatformQrScannerStateStatus scannerStatus =
      PlatformQrScannerStateStatus.initializing;
  String? notice;

  void start() {
    binding.addObserver(this);
    scannerController.addListener(_onControllerUpdated);
  }

  @override
  void dispose() {
    binding.removeObserver(this);
    _noticeTimer?.cancel();
    scannerController.removeListener(_onControllerUpdated);
    scannerController.dispose();
    super.dispose();
  }

  void _onControllerUpdated() {
    if (mounted) {
      update(() {});
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed ||
        scannerStatus != PlatformQrScannerStateStatus.permissionDenied) {
      return;
    }
    unawaited(_recheckPermissionOnResume());
  }

  Future<void> _recheckPermissionOnResume() async {
    final status = await tools.getCameraPermissionStatus();
    if (!mounted || status != 'authorized') {
      return;
    }
    update(() {
      scannerStatus = PlatformQrScannerStateStatus.initializing;
      scannerGeneration += 1;
      notice = null;
    });
  }

  void handleScannerState(PlatformQrScannerState next) {
    if (!mounted) {
      return;
    }
    update(() {
      scannerStatus = next.status;
    });
  }

  void _showTransientNotice(String message) {
    _noticeTimer?.cancel();
    update(() {
      notice = message;
    });
    _noticeTimer = Timer(const Duration(milliseconds: 2200), () {
      if (mounted) {
        update(() {
          notice = null;
        });
      }
    });
  }

  Future<void> handleRawCode(String raw, {bool fromGallery = false}) async {
    final value = raw.trim();
    if (!mounted ||
        pasting ||
        (pickingGallery && !fromGallery) ||
        value.isEmpty ||
        handlingScan) {
      return;
    }

    try {
      final payload = GatewayConnectionQrPayload.parse(value);
      if (!mounted) {
        return;
      }
      _noticeTimer?.cancel();
      update(() {
        handlingScan = true;
        notice = null;
      });
      unawaited(HapticFeedback.mediumImpact());
      await scannerController.pause();
      if (mounted) {
        complete(payload);
      }
    } catch (_) {
      if (!mounted) {
        return;
      }
      handlingScan = false;
      if (!fromGallery && !_invalidDebouncer.shouldReport(value, now())) {
        return;
      }
      _showTransientNotice(AppText.current('这不是 rCodex 连接二维码'));
    }
  }

  Future<void> pickFromGallery() async {
    if (pasting || pickingGallery || handlingScan) {
      return;
    }
    update(() {
      pickingGallery = true;
    });
    try {
      await scannerController.pause();
      if (!mounted) return;
      final raw = await tools.pickAndScanImage();
      if (!mounted) {
        return;
      }
      if (raw != null && raw.trim().isNotEmpty) {
        await handleRawCode(raw, fromGallery: true);
        return;
      }
    } on PlatformQrImageNotFoundException {
      if (mounted) {
        _showTransientNotice(AppText.current('图片中未识别到二维码'));
      }
    } catch (_) {
      if (mounted) {
        _showTransientNotice(AppText.current('无法读取所选图片'));
      }
    } finally {
      if (mounted) {
        update(() {
          pickingGallery = false;
        });
        if (!handlingScan) {
          unawaited(scannerController.resume());
        }
      }
    }
  }

  bool pasting = false;
}
