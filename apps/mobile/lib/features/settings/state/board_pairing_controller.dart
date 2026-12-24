import 'dart:async';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/board_pairing.dart';
import '../../../services/board_discovery_service.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_connection_resolver.dart';
import '../../../services/gateway_endpoint.dart';
import '../../shared/state/target_controller.dart';
import '../../auth/state/platform_qr_scanner_tools.dart';
export '../../../services/demo/demo_http_helpers.dart'
    show demoUnavailableMessage;
export '../../../services/demo/demo_mode_config.dart' show DemoModeConfig;
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/board_discovery_service.dart'
    show BoardDiscoveryService, BoardDiscoveryResult;
export '../../../services/gateway_connection_resolver.dart'
    show GatewayConnectionResolver;

class BoardPairingController extends TargetController {
  BoardPairingController({
    required this.config,
    required this.gatewayApi,
    required this.resolver,
    required this.discoveryService,
    required this.choose,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final GatewayConnectionResolver resolver;
  final BoardDiscoveryService discoveryService;
  bool pairing = false;
  bool discovering = false;
  String? message;
  String? error;

  Future<void> handleRawCode(String rawValue) async {
    final value = rawValue.trim();
    if (!active || config.isDemo || value.isEmpty || pairing || discovering) {
      return;
    }
    await _pairWithRawValue(value);
  }

  void handleScannerStateChanged(PlatformQrScannerState state) {
    if (!active) {
      return;
    }
    switch (state.status) {
      case PlatformQrScannerStateStatus.permissionDenied:
        change(() {
          error = AppText.current(
            '相机权限未开启。请在系统设置里允许 rCodex 使用相机，或使用“查找看板”完成绑定。',
          );
        });
      case PlatformQrScannerStateStatus.unavailable:
      case PlatformQrScannerStateStatus.error:
        change(() {
          error = _scannerErrorMessage(state.message ?? 'scanner_error');
        });
      case PlatformQrScannerStateStatus.initializing:
      case PlatformQrScannerStateStatus.ready:
        break;
    }
  }

  Future<void> _pairWithRawValue(String rawValue) async {
    change(() {
      pairing = true;
      message = null;
      error = null;
    });

    try {
      final payload = BoardPairingPayload.parse(rawValue);
      await _pairWithPayload(payload);
    } catch (error) {
      if (!active) {
        return;
      }
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) {
        change(() {
          pairing = false;
        });
      }
    }
  }

  Future<void> _pairWithPayload(BoardPairingPayload payload) async {
    try {
      final effectiveConfig = await resolver.resolve(config);
      if (!active) return;
      final boardGatewayUrl = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
      final pairing = await gatewayApi.createBoardPairing(
        effectiveConfig,
        payload,
      );

      if (!active) return;
      await gatewayApi.configureBoardPairing(
        payload: payload,
        // Board 不能复用 App 的自动 LAN 选择结果；它所在 WiFi 的可达路径可能不同。
        // 默认写入用户配置的主地址，避免手机能访问 LAN 但小看板访问不到。
        gatewayUrl: boardGatewayUrl,
        boardToken: pairing.token,
      );

      if (!active) {
        return;
      }
      change(() {
        message = UsageText.boardPaired(pairing.name);
      });
    } catch (error) {
      if (!active) {
        return;
      }
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) {
        change(() {
          pairing = false;
        });
      }
    }
  }

  Future<void> discoverBoards() async {
    if (!active || config.isDemo || pairing || discovering) {
      return;
    }
    change(() {
      discovering = true;
      message = null;
      error = null;
    });

    try {
      final results = await discoveryService.discover(config);
      if (!active) {
        return;
      }
      if (results.isEmpty) {
        change(() {
          error = AppText.current(
            '没有找到桌面看板。请确认手机、服务端和看板在同一个局域网，并且看板已经连上 WiFi。',
          );
        });
        return;
      }

      if (results.length == 1) {
        change(() {
          pairing = true;
        });
        await _pairWithPayload(results.first.payload);
        return;
      }

      final picked = await choose(results);
      if (!active || picked == null) return;
      change(() => pairing = true);
      await _pairWithPayload(picked.payload);
    } catch (error) {
      if (!active) {
        return;
      }
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) {
        change(() {
          discovering = false;
        });
      }
    }
  }

  final Future<BoardDiscoveryResult?> Function(List<BoardDiscoveryResult>)
  choose;
  String _scannerErrorMessage(Object error) {
    final text = error.toString();
    if (text.contains('Attempt to invoke virtual method') ||
        text.contains('null object reference') ||
        text.contains('BarcodeScanning.getClient')) {
      return AppText.current('扫码组件初始化失败。请点“查找看板”，App 会在局域网内自动找到小看板并完成绑定。');
    }
    if (text.contains('permission') || text.contains('Permission')) {
      return AppText.current('相机权限未开启。请在系统设置里允许 rCodex 使用相机，或使用“查找看板”完成绑定。');
    }
    return AppText.current('扫码暂不可用。请使用“查找看板”完成绑定。');
  }
}
