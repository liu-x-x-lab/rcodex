import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';

enum ProviderPresetGroup { domestic, relay }

enum PresetRuntimeKind {
  openAiCompatible(AgentProviderType.openAiCompatible),
  claudeCode(AgentProviderType.claudeCode),
  piAgent(AgentProviderType.piAgent);

  const PresetRuntimeKind(this.providerType);

  final AgentProviderType providerType;

  String get id => providerType.wireValue;

  String get label => AppText.current(switch (this) {
    PresetRuntimeKind.openAiCompatible => 'Codex（OpenAI 兼容）',
    PresetRuntimeKind.claudeCode => 'Claude Code（CC）',
    PresetRuntimeKind.piAgent => 'PI Agent（多协议全模型）',
  });

  String get shortLabel => switch (this) {
    PresetRuntimeKind.openAiCompatible => 'Codex',
    PresetRuntimeKind.claudeCode => 'Claude Code',
    PresetRuntimeKind.piAgent => 'PI Agent',
  };

  String get summary => AppText.current(switch (this) {
    PresetRuntimeKind.openAiCompatible => 'OpenAI 兼容接口 · GPT / DeepSeek / Qwen 等通用模型',
    PresetRuntimeKind.claudeCode => 'Anthropic 兼容端点 · 自动注入环境变量，适配 Claude 编程代理',
    PresetRuntimeKind.piAgent => '原生多协议内核 · 适合 Gemini / Claude / OpenAI 混跑',
  });

  String get urlLabel => switch (this) {
    PresetRuntimeKind.openAiCompatible => 'OpenAI Base URL',
    PresetRuntimeKind.claudeCode => 'Anthropic Base URL',
    PresetRuntimeKind.piAgent => 'PI Agent Base URL',
  };
}

class PresetRuntimeEndpoint {
  const PresetRuntimeEndpoint({
    required this.runtime,
    required this.baseUrl,
    this.modelProvider,
    this.modelApi,
  });

  final PresetRuntimeKind runtime;
  final String baseUrl;
  final String? modelProvider;
  final String? modelApi;
}

class ProviderPreset {
  const ProviderPreset({
    required this.id,
    required this.name,
    required this.group,
    required this.domain,
    required this.baseUrl,
    required this.keyUrl,
    required this.desc,
    required this.brandKey,
    required this.badgeLabel,
    required this.supportedRuntimes,
    required this.runtimeEndpoints,
  });

  final String id;
  final String name;
  final ProviderPresetGroup group;
  final String domain;
  final String baseUrl;
  final String keyUrl;
  final String desc;
  final String brandKey;
  final String badgeLabel;
  final List<PresetRuntimeKind> supportedRuntimes;
  final Map<PresetRuntimeKind, PresetRuntimeEndpoint> runtimeEndpoints;

  PresetRuntimeEndpoint endpointFor(PresetRuntimeKind runtime) {
    return runtimeEndpoints[runtime] ??
        PresetRuntimeEndpoint(runtime: runtime, baseUrl: baseUrl);
  }
}

/// 开箱即用的明确供应商与精选聚合中转目录（对齐 Console `provider-presets.ts`）。
const List<ProviderPreset> featuredProviderPresets = [
  // ===== 分组 1：国内大厂直连（置顶） =====
  ProviderPreset(
    id: 'volcengine-ark',
    name: '火山引擎方舟',
    group: ProviderPresetGroup.domestic,
    domain: 'ark.cn-beijing.volces.com',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyUrl: 'https://console.volcengine.com/ark',
    desc: '豆包 / DeepSeek 企业级算力',
    brandKey: 'volcengine',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'aliyun-bailian',
    name: '阿里云百炼',
    group: ProviderPresetGroup.domestic,
    domain: 'dashscope.aliyuncs.com',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://bailian.console.aliyun.com/',
    desc: '通义千问 Qwen 全系直连',
    brandKey: 'qwen',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'deepseek-official',
    name: 'DeepSeek 官方',
    group: ProviderPresetGroup.domestic,
    domain: 'api.deepseek.com',
    baseUrl: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/',
    desc: 'DeepSeek 官方直连 API',
    brandKey: 'deepseek',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.deepseek.com/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.deepseek.com/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.deepseek.com/v1',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'zhipu-glm',
    name: '智谱 GLM',
    group: ProviderPresetGroup.domestic,
    domain: 'open.bigmodel.cn',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyUrl: 'https://open.bigmodel.cn/',
    desc: 'GLM 系列模型直连',
    brandKey: 'zhipu',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://open.bigmodel.cn/api/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'moonshot-kimi',
    name: '月之暗面 Kimi',
    group: ProviderPresetGroup.domestic,
    domain: 'api.moonshot.cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyUrl: 'https://platform.moonshot.cn/',
    desc: 'Kimi 长上下文模型',
    brandKey: 'moonshot',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.moonshot.cn/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.moonshot.cn/anthropic',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.moonshot.cn/v1',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'siliconflow',
    name: '硅基流动',
    group: ProviderPresetGroup.domestic,
    domain: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyUrl: 'https://cloud.siliconflow.cn/',
    desc: '高性价比开源模型托管',
    brandKey: 'siliconflow',
    badgeLabel: '官方直连',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://api.siliconflow.cn/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://api.siliconflow.cn',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://api.siliconflow.cn/v1',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),

  // ===== 分组 2：精选聚合中转站 =====
  ProviderPreset(
    id: 'tokenz-vip',
    name: 'TokenZ',
    group: ProviderPresetGroup.relay,
    domain: 'tokenz.vip',
    baseUrl: 'https://tokenz.vip/v1',
    keyUrl: 'https://tokenz.vip',
    desc: '多模型中转站 · 一个 API 极速稳连顶尖模型',
    brandKey: 'tokenz',
    badgeLabel: '第三方中转',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://tokenz.vip/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://tokenz.vip',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://tokenz.vip/v1',
        modelProvider: 'openai',
        modelApi: 'openai-completions',
      ),
    },
  ),
  ProviderPreset(
    id: 'openrouter',
    name: 'OpenRouter',
    group: ProviderPresetGroup.relay,
    domain: 'openrouter.ai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    desc: '国际全模型统一聚合路由',
    brandKey: 'openrouter',
    badgeLabel: '第三方中转',
    supportedRuntimes: [
      PresetRuntimeKind.openAiCompatible,
      PresetRuntimeKind.claudeCode,
      PresetRuntimeKind.piAgent,
    ],
    runtimeEndpoints: {
      PresetRuntimeKind.openAiCompatible: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.openAiCompatible,
        baseUrl: 'https://openrouter.ai/api/v1',
      ),
      PresetRuntimeKind.claudeCode: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.claudeCode,
        baseUrl: 'https://openrouter.ai/api',
      ),
      PresetRuntimeKind.piAgent: PresetRuntimeEndpoint(
        runtime: PresetRuntimeKind.piAgent,
        baseUrl: 'https://openrouter.ai/api/v1',
        modelProvider: 'openrouter',
        modelApi: 'openai-completions',
      ),
    },
  ),
];

List<ProviderPreset> get domesticProviderPresets => featuredProviderPresets
    .where((preset) => preset.group == ProviderPresetGroup.domestic)
    .toList(growable: false);

List<ProviderPreset> get relayProviderPresets => featuredProviderPresets
    .where((preset) => preset.group == ProviderPresetGroup.relay)
    .toList(growable: false);

const Set<AgentProviderType> _presetCapableTypes = {
  AgentProviderType.openAiCompatible,
  AgentProviderType.claudeCode,
  AgentProviderType.piAgent,
};

String _normalizeBaseUrl(String? url) {
  return (url ?? '').trim().replaceAll(RegExp(r'/+$'), '').toLowerCase();
}

bool _providerMatchesPreset(
  AgentProviderConfigModel provider,
  ProviderPreset preset,
) {
  if (!_presetCapableTypes.contains(provider.type)) return false;
  final normUrl = _normalizeBaseUrl(provider.baseUrl);
  final normName = (provider.providerName ?? '').trim().toLowerCase();
  if (provider.type == AgentProviderType.openAiCompatible &&
      normName.isNotEmpty &&
      preset.id.toLowerCase() == normName) {
    return true;
  }
  if (normUrl.isEmpty) return false;
  if (_normalizeBaseUrl(preset.baseUrl) == normUrl) return true;
  for (final endpoint in preset.runtimeEndpoints.values) {
    if (_normalizeBaseUrl(endpoint.baseUrl) == normUrl) {
      return true;
    }
  }
  final parsed = Uri.tryParse(normUrl);
  if (parsed != null && parsed.host.isNotEmpty) {
    final host = parsed.host.replaceFirst(RegExp(r'^www\.'), '');
    final presetHost = preset.domain.replaceFirst(RegExp(r'^www\.'), '');
    if (host == presetHost) return true;
  }
  return false;
}

ProviderPreset? matchPresetForProvider(AgentProviderConfigModel provider) {
  if (!_presetCapableTypes.contains(provider.type)) return null;
  for (final preset in featuredProviderPresets) {
    if (_providerMatchesPreset(provider, preset)) return preset;
  }
  return null;
}

List<AgentProviderConfigModel> findProvidersForPreset(
  ProviderPreset preset,
  List<AgentProviderConfigModel> providers,
) {
  return providers
      .where((provider) => _providerMatchesPreset(provider, preset))
      .toList(growable: false);
}

/// 生成不重名的显示名称：多选运行时固定拼接 ` · 运行时` 后缀。
String nextPresetDisplayName(
  ProviderPreset preset,
  List<AgentProviderConfigModel> providers, {
  PresetRuntimeKind? runtime,
  bool withRuntimeSuffix = false,
  Iterable<String> reservedNames = const [],
}) {
  final existingNames = <String>{
    for (final p in providers) p.displayName.trim().toLowerCase(),
    for (final name in reservedNames)
      if (name.trim().isNotEmpty) name.trim().toLowerCase(),
  };

  final runtimeLabel = runtime?.shortLabel ?? '';
  final baseName = withRuntimeSuffix && runtimeLabel.isNotEmpty
      ? '${preset.name} · $runtimeLabel'
      : preset.name;
  if (!existingNames.contains(baseName.toLowerCase())) {
    return baseName;
  }

  if (!withRuntimeSuffix && runtimeLabel.isNotEmpty) {
    final suffixed = '${preset.name} · $runtimeLabel';
    if (!existingNames.contains(suffixed.toLowerCase())) {
      return suffixed;
    }
  }

  var index = 2;
  while (existingNames.contains('$baseName ($index)'.toLowerCase())) {
    index += 1;
  }
  return '$baseName ($index)';
}
