import 'dart:async';

import '../widgets/field_clear_action.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;

import '../l10n/app_text.dart';
import '../models/gateway_connection_qr.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_surface.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/platform_qr_scanner_view.dart';
import '../widgets/settings_ui.dart';
import '../features/auth/state/gateway_qr_scan_controller.dart';
import '../di/app_scope.dart';
import '../routing/app_router.dart';
export '../features/auth/state/gateway_qr_scan_controller.dart'
    show QrInvalidScanDebouncer;
part '../features/auth/ui/paste_pairing_link_sheet.dart';

const gatewayQrScanResolution = zxing.ResolutionPreset.high;
const double gatewayQrScanCropPercent = 0.82;
const double gatewayQrScanGuideSize = 260;
const bool gatewayQrScanShowNativeOverlay = false;

class GatewayConnectionQrScanScreen extends StatefulWidget {
  const GatewayConnectionQrScanScreen({
    super.key,
    this.tools = const PlatformQrScannerTools(),
    this.now = DateTime.now,
    this.scannerBuilder,
  });

  final PlatformQrScannerTools tools;
  final DateTime Function() now;
  final Widget Function(
    BuildContext context,
    PlatformQrScannerController controller,
    ValueChanged<String> onDetect,
    ValueChanged<PlatformQrScannerState> onStateChanged,
  )?
  scannerBuilder;

  @override
  State<GatewayConnectionQrScanScreen> createState() =>
      _GatewayConnectionQrScanScreenState();
}

class _GatewayConnectionQrScanScreenState
    extends State<GatewayConnectionQrScanScreen> {
  late GatewayQrScanController _c;
  void _bind() {
    _c = GatewayQrScanController(
      tools: widget.tools,
      now: widget.now,
      complete: (result) => Navigator.of(context).pop(result),
      binding: AppScope.read(context).binding,
    );
    _c.start();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _showPasteLinkSheet() async {
    if (_c.pasting || _c.handlingScan || _c.pickingGallery) return;
    _c.pasting = true;
    unawaited(_c.scannerController.pause());
    if (!mounted) {
      return;
    }

    final result = await AppRouter.pushPage<GatewayConnectionQrPayload>(
      context,
      (_) => const _PastePairingLinkSheet(),
    );
    if (!mounted) {
      return;
    }
    _c.pasting = false;
    if (result != null) {
      _c.update(() {
        _c.handlingScan = true;
      });
      unawaited(HapticFeedback.mediumImpact());
      Navigator.of(context).pop(result);
      return;
    }
    if (!_c.handlingScan) {
      unawaited(_c.scannerController.resume());
    }
  }

  Widget _buildScanner() {
    if (widget.scannerBuilder != null) {
      return widget.scannerBuilder!(
        context,
        _c.scannerController,
        (code) => unawaited(_c.handleRawCode(code)),
        _c.handleScannerState,
      );
    }
    return PlatformQrScannerView(
      key: ValueKey(_c.scannerGeneration),
      controller: _c.scannerController,
      onDetect: (code) => unawaited(_c.handleRawCode(code)),
      onStateChanged: _c.handleScannerState,
      resolution: gatewayQrScanResolution,
      cropPercent: gatewayQrScanCropPercent,
      showNativeOverlay: gatewayQrScanShowNativeOverlay,
      showAndroidFlashlight: false,
    );
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final tokens = context.appThemeTokens;
    final isIos = PlatformQrScannerTools.isIosNative;
    final isAndroid = PlatformQrScannerTools.isAndroidNative;
    final showPermissionFallback =
        _c.scannerStatus == PlatformQrScannerStateStatus.permissionDenied ||
        _c.scannerStatus == PlatformQrScannerStateStatus.unavailable ||
        _c.scannerStatus == PlatformQrScannerStateStatus.error;

    return Scaffold(
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('扫码登录'))),
      body: Stack(
        fit: StackFit.expand,
        children: [
          _buildScanner(),
          if (!showPermissionFallback)
            IgnorePointer(
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: gatewayQrScanGuideSize,
                      height: gatewayQrScanGuideSize,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                          color: Colors.white.withValues(alpha: 0.72),
                          width: 2,
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 6,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.black.withValues(alpha: 0.52),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        context.tr('对准连接二维码'),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 13,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (showPermissionFallback)
            Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 320),
                child: Container(
                  margin: const EdgeInsets.symmetric(horizontal: 24),
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: tokens.surface.withValues(alpha: 0.94),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        _c.scannerStatus ==
                                PlatformQrScannerStateStatus.permissionDenied
                            ? Icons.no_photography_outlined
                            : Icons.videocam_off_outlined,
                        size: 36,
                        color: tokens.textSecondary,
                      ),
                      const SizedBox(height: 12),
                      Text(
                        _c.scannerStatus ==
                                PlatformQrScannerStateStatus.permissionDenied
                            ? context.tr(
                                '相机权限未开启，请前往系统设置允许使用相机，也可从相册选择二维码或粘贴链接登录。',
                              )
                            : context.tr('相机暂不可用，可从相册选择二维码或粘贴链接登录。'),
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          color: tokens.textPrimary,
                          fontSize: 14,
                          height: 1.45,
                        ),
                      ),
                      if ((isIos || isAndroid) &&
                          _c.scannerStatus ==
                              PlatformQrScannerStateStatus
                                  .permissionDenied) ...[
                        const SizedBox(height: 16),
                        FilledButton.icon(
                          onPressed: () =>
                              unawaited(widget.tools.openAppSettings()),
                          icon: const Icon(Icons.settings_rounded),
                          label: Text(context.tr('去设置')),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          if (_c.handlingScan)
            ColoredBox(
              color: Colors.black.withValues(alpha: 0.56),
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const CircularProgressIndicator(),
                    const SizedBox(height: 12),
                    Text(
                      context.tr('正在登录...'),
                      style: const TextStyle(color: Colors.white),
                    ),
                  ],
                ),
              ),
            ),
          SafeArea(
            top: false,
            child: Align(
              alignment: Alignment.bottomCenter,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 18),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_c.notice != null) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.danger.withValues(alpha: 0.92),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          _c.notice!,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    AppFloatingSurface(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (_c.scannerController.hasTorch &&
                                !showPermissionFallback) ...[
                              IconButton(
                                tooltip: context.tr('手电筒'),
                                constraints: const BoxConstraints(
                                  minWidth: 48,
                                  minHeight: 48,
                                ),
                                style: IconButton.styleFrom(
                                  fixedSize: const Size(48, 48),
                                  minimumSize: const Size(48, 48),
                                  tapTargetSize: MaterialTapTargetSize.padded,
                                  backgroundColor:
                                      _c.scannerController.torchEnabled
                                      ? tokens.primarySoft
                                      : null,
                                  foregroundColor:
                                      _c.scannerController.torchEnabled
                                      ? tokens.primary
                                      : null,
                                ),
                                onPressed: () => unawaited(
                                  _c.scannerController.setTorch(
                                    !_c.scannerController.torchEnabled,
                                  ),
                                ),
                                icon: Icon(
                                  _c.scannerController.torchEnabled
                                      ? Icons.flashlight_on_rounded
                                      : Icons.flashlight_off_rounded,
                                ),
                              ),
                              const SizedBox(width: 4),
                            ],
                            IconButton(
                              tooltip: context.tr('从相册选择'),
                              constraints: const BoxConstraints(
                                minWidth: 48,
                                minHeight: 48,
                              ),
                              style: IconButton.styleFrom(
                                fixedSize: const Size(48, 48),
                                minimumSize: const Size(48, 48),
                                tapTargetSize: MaterialTapTargetSize.padded,
                              ),
                              onPressed: _c.pickingGallery
                                  ? null
                                  : () => unawaited(_c.pickFromGallery()),
                              icon: const Icon(Icons.photo_library_outlined),
                            ),
                            const SizedBox(width: 4),
                            IconButton(
                              tooltip: context.tr('粘贴链接'),
                              constraints: const BoxConstraints(
                                minWidth: 48,
                                minHeight: 48,
                              ),
                              style: IconButton.styleFrom(
                                fixedSize: const Size(48, 48),
                                minimumSize: const Size(48, 48),
                                tapTargetSize: MaterialTapTargetSize.padded,
                              ),
                              onPressed: () => unawaited(_showPasteLinkSheet()),
                              icon: const Icon(Icons.link_rounded),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
