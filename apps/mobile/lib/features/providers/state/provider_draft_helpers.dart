import '../../../models/auth_config.dart';
import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';

String agentProviderTypeLabel(AgentProviderType type) {
  return AppText.current(switch (type) {
    AgentProviderType.codex => 'Codex 官方',
    AgentProviderType.openAiCompatible => 'OpenAI 兼容 API',
    AgentProviderType.claudeCode => 'Claude Code',
    AgentProviderType.piAgent => 'PI Agent',
    AgentProviderType.deepSeekHarness => 'DeepSeek Harness',
    AgentProviderType.antigravity => 'Antigravity CLI',
    AgentProviderType.devecoCode => 'DevEco Code',
  });
}

const maxProviderModels = 256;

List<String> normalizeProviderModels(Iterable<String> models) => models
    .map((value) => value.trim())
    .where((value) => value.isNotEmpty)
    .toSet()
    .take(maxProviderModels)
    .toList(growable: false);

// 父层重建可能传入等值的新对象，不能据此重置正在编辑的草稿。
bool sameProviderConnection(AuthConfig a, AuthConfig b) =>
    a.baseUrl == b.baseUrl &&
    a.username == b.username &&
    a.token == b.token &&
    a.lanBaseUrl == b.lanBaseUrl &&
    a.connectionMode == b.connectionMode &&
    a.activeRemoteNodeId == b.activeRemoteNodeId;
