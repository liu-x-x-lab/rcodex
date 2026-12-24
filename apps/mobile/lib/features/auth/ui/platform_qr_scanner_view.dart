import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import '../state/platform_qr_scanner_tools.dart';
export '../state/platform_qr_scanner_tools.dart';
import '../state/platform_qr_scanner_controller.dart';
export '../state/platform_qr_scanner_controller.dart';

class PlatformQrScannerView extends StatefulWidget {
  const PlatformQrScannerView({
    super.key,
    required this.onDetect,
    this.controller,
    this.onStateChanged,
    this.resolution = zxing.ResolutionPreset.high,
    this.cropPercent = 0.82,
    this.scanDelay = const Duration(milliseconds: 450),
    this.scanDelaySuccess = const Duration(milliseconds: 900),
    this.showNativeOverlay = false,
    this.showAndroidFlashlight = true,
    this.loading,
  });

  final ValueChanged<String> onDetect;
  final PlatformQrScannerController? controller;
  final ValueChanged<PlatformQrScannerState>? onStateChanged;
  final zxing.ResolutionPreset resolution;
  final double cropPercent;
  final Duration scanDelay;
  final Duration scanDelaySuccess;
  final bool showNativeOverlay;
  final bool showAndroidFlashlight;
  final Widget? loading;

  @override
  State<PlatformQrScannerView> createState() => _PlatformQrScannerViewState();
}

class PlatformQrZoomThrottler {
  PlatformQrZoomThrottler({this.threshold = 0.03});

  final double threshold;
  double _startZoom = 1.0;
  double _lastSentZoom = 1.0;

  void begin(double currentZoom) {
    _startZoom = currentZoom;
    _lastSentZoom = currentZoom;
  }

  double? nextZoom(double scale, {double maxZoom = 5.0}) {
    if (scale == 1.0) {
      return null;
    }
    final upper = maxZoom > 1.0 ? maxZoom : 5.0;
    final target = (_startZoom * scale).clamp(1.0, upper).toDouble();
    final hitBoundary =
        (target == 1.0 || target == upper) && target != _lastSentZoom;
    if (!hitBoundary && (target - _lastSentZoom).abs() < threshold) {
      return null;
    }
    _lastSentZoom = target;
    return target;
  }
}

class _PlatformQrScannerViewState extends State<PlatformQrScannerView> {
  final PlatformQrZoomThrottler _zoomThrottler = PlatformQrZoomThrottler();
  PlatformQrScannerController? _ownedController;

  PlatformQrScannerController get _effectiveController =>
      widget.controller ?? (_ownedController ??= PlatformQrScannerController());

  @override
  void dispose() {
    _effectiveController.detach();
    _ownedController?.dispose();
    super.dispose();
  }

  void _handleTapUp(TapUpDetails details, BoxConstraints constraints) {
    if (constraints.maxWidth <= 0 || constraints.maxHeight <= 0) {
      return;
    }
    final normalized = Offset(
      details.localPosition.dx / constraints.maxWidth,
      details.localPosition.dy / constraints.maxHeight,
    );
    unawaited(_effectiveController.focusAt(normalized));
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      return LayoutBuilder(
        builder: (context, constraints) {
          return GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapUp: (details) => _handleTapUp(details, constraints),
            onScaleStart: (_) =>
                _zoomThrottler.begin(_effectiveController.zoomFactor),
            onScaleUpdate: (details) {
              final next = _zoomThrottler.nextZoom(
                details.scale,
                maxZoom: _effectiveController.maxZoom,
              );
              if (next != null) {
                unawaited(_effectiveController.setZoom(next));
              }
            },
            child: UiKitView(
              viewType: 'rcodex/ios_qr_scanner',
              creationParamsCodec: const StandardMessageCodec(),
              onPlatformViewCreated: (viewId) {
                final channel = MethodChannel('rcodex/ios_qr_scanner_$viewId');
                _effectiveController.attachIosChannel(
                  channel,
                  (code) {
                    if (mounted) {
                      widget.onDetect(code);
                    }
                  },
                  (state) {
                    if (mounted) {
                      widget.onStateChanged?.call(state);
                    }
                  },
                );
              },
            ),
          );
        },
      );
    }

    return zxing.ReaderWidget(
      onScan: (code) {
        if (_effectiveController.isAndroidPaused) {
          return;
        }
        final text = code.text?.trim();
        if (text != null && text.isNotEmpty) {
          widget.onDetect(text);
        }
      },
      onControllerCreated: (controller, error) {
        _effectiveController.attachAndroidController(
          controller,
          error,
          widget.onStateChanged,
        );
      },
      codeFormat: zxing.Format.qrCode,
      tryHarder: true,
      tryDownscale: true,
      tryRotate: true,
      tryInverted: true,
      scanDelay: widget.scanDelay,
      scanDelaySuccess: widget.scanDelaySuccess,
      cropPercent: widget.cropPercent,
      resolution: widget.resolution,
      lensDirection: zxing.CameraLensDirection.back,
      showScannerOverlay: widget.showNativeOverlay,
      showFlashlight: widget.showAndroidFlashlight,
      showGallery: false,
      showToggleCamera: false,
      actionButtonsAlignment: Alignment.bottomRight,
      actionButtonsBackgroundColor: Colors.black.withValues(alpha: 0.46),
      loading:
          widget.loading ??
          const ColoredBox(
            color: Colors.black,
            child: Center(child: CircularProgressIndicator()),
          ),
    );
  }
}
