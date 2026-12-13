import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/gateway_connection_qr.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/settings_ui.dart';

const gatewayQrScanResolution = zxing.ResolutionPreset.high;
const double gatewayQrScanCropPercent = 0.82;
const double gatewayQrScanGuideSize = 260;
const bool gatewayQrScanShowNativeOverlay = false;

class GatewayConnectionQrScanScreen extends StatefulWidget {
  const GatewayConnectionQrScanScreen({super.key});

  @override
  State<GatewayConnectionQrScanScreen> createState() =>
      _GatewayConnectionQrScanScreenState();
}

class _GatewayConnectionQrScanScreenState
    extends State<GatewayConnectionQrScanScreen> {
  bool _handlingScan = false;
  String? _error;

  Future<void> _handleScan(zxing.Code code) async {
    final value = code.text?.trim();
    if (!mounted || value == null || value.isEmpty || _handlingScan) {
      return;
    }

    setState(() {
      _handlingScan = true;
      _error = null;
    });

    try {
      final payload = GatewayConnectionQrPayload.parse(value);
      if (mounted) {
        Navigator.of(context).pop(payload);
      }
    } catch (_) {
      if (!mounted) {
        return;
      }
      setState(() {
        _handlingScan = false;
        _error = context.tr('这不是 rCodex Gateway 登录二维码');
      });
    }
  }

  void _handleScannerCreated(Object? controller, Exception? error) {
    if (!mounted || error == null) {
      return;
    }
    setState(() {
      _error = _scannerErrorMessage(error);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('扫码登录'))),
      body: SettingsPageBody(
        children: [
          Container(
            height: 360,
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              color: Colors.black,
              borderRadius: BorderRadius.circular(24),
            ),
            child: Stack(
              fit: StackFit.expand,
              children: [
                zxing.ReaderWidget(
                  onScan: (code) => unawaited(_handleScan(code)),
                  onControllerCreated: _handleScannerCreated,
                  codeFormat: zxing.Format.qrCode,
                  tryHarder: true,
                  tryDownscale: true,
                  tryRotate: true,
                  scanDelay: const Duration(milliseconds: 450),
                  scanDelaySuccess: const Duration(milliseconds: 900),
                  cropPercent: gatewayQrScanCropPercent,
                  resolution: gatewayQrScanResolution,
                  lensDirection: zxing.CameraLensDirection.back,
                  showScannerOverlay: gatewayQrScanShowNativeOverlay,
                  showGallery: true,
                  showToggleCamera: false,
                  actionButtonsAlignment: Alignment.bottomRight,
                  actionButtonsBackgroundColor: Colors.black.withValues(
                    alpha: 0.46,
                  ),
                  loading: const ColoredBox(
                    color: Colors.black,
                    child: Center(child: CircularProgressIndicator()),
                  ),
                ),
                Center(
                  child: IgnorePointer(
                    child: Container(
                      width: gatewayQrScanGuideSize,
                      height: gatewayQrScanGuideSize,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: tokens.warning, width: 3),
                      ),
                    ),
                  ),
                ),
                if (_handlingScan)
                  Container(
                    color: Colors.black.withValues(alpha: 0.54),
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
              ],
            ),
          ),
          const SizedBox(height: 16),
          SettingsNotice(
            icon: Icons.qr_code_scanner_rounded,
            title: context.tr('扫描 Console 登录二维码'),
            message: context.tr('扫码后会自动写入主地址和局域网地址，并完成登录。'),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            SettingsNotice(
              icon: Icons.error_outline_rounded,
              title: context.tr('无法识别'),
              message: _error!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
        ],
      ),
    );
  }
}

String _scannerErrorMessage(Object error) {
  final text = error.toString();
  if (text.contains('permission') || text.contains('Permission')) {
    return AppText.current('相机权限未开启。请在系统设置里允许 rCodex 使用相机。');
  }
  return AppText.current('扫码暂不可用。请手动填写 Gateway 地址。');
}
