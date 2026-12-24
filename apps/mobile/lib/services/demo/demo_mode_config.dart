import 'package:rcodex_protocol/models/demo_identity.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/gateway_namespace.dart';
import '../token_input_parser.dart';

/// 本地离线「体验演示模式」的身份标识与凭据匹配工具。
///
/// 采用 `demo://local` 专属 scheme 并仅在内存态挂载，确保 0 真实网络请求与 0 磁盘残留。
class DemoModeConfig {
  const DemoModeConfig._();

  static const String demoBaseUrl = DemoIdentity.demoBaseUrl;
  static const String demoNamespaceId = DemoIdentity.demoNamespaceId;
  static const String demoUsername = 'demo';
  static const String demoToken = 'rcodex-demo';
  static const String demoWorkspacePath = '/workspace/rcodex-demo';

  static bool _isDemoActive = false;
  static void Function()? _onExitDemoRequested;

  static bool get isDemoActive => _isDemoActive;

  static void setDemoActive(bool active) {
    _isDemoActive = active;
  }

  static void registerExitHandler(void Function()? handler) {
    _onExitDemoRequested = handler;
  }

  static void requestExitDemo() {
    setDemoActive(false);
    _onExitDemoRequested?.call();
  }

  static bool isDemoBaseUrl(String? raw) => DemoIdentity.isDemoBaseUrl(raw);

  static bool isDemoNamespaceId(String? id) => DemoIdentity.isDemoNamespaceId(id);

  /// 通过 Token 清洗器归一化后不区分大小写匹配演示口令 `rcodex-demo`。
  static bool matchesDemoToken(String rawInput) {
    final parsed = extractAccessToken(rawInput);
    return parsed.token.trim().toLowerCase() == demoToken;
  }

  /// 账密模式匹配 `demo` / `rcodex-demo`（忽略首尾空白与口令大小写）。
  static bool matchesDemoCredentials({
    required String username,
    required String password,
  }) {
    return username.trim().toLowerCase() == demoUsername &&
        password.trim().toLowerCase() == demoToken;
  }

  static AuthConfig createDemoAuthConfig() {
    return const AuthConfig(
      baseUrl: demoBaseUrl,
      username: demoUsername,
      token: demoToken,
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
  }

  static GatewayNamespace createDemoNamespace({bool? english}) {
    final isEn = english ?? AppText.isCurrentEnglish;
    return GatewayNamespace(
      id: demoNamespaceId,
      name: isEn ? 'Demo Workspace' : '演示空间',
      config: createDemoAuthConfig(),
    );
  }
}
