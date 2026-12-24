import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import 'provider_capabilities.dart';
import 'runtime_model_catalog.dart';

class SessionRuntimeConfigDraft {
  const SessionRuntimeConfigDraft({
    this.model,
    this.reasoningEffort,
    this.serviceTier,
    this.permissionMode,
  });

  final String? model;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? permissionMode;

  /// 新建临时选择只属于这一次；不影响权限草稿或已有会话的运行配置。
  SessionRuntimeConfigDraft forNewSession() =>
      SessionRuntimeConfigDraft(permissionMode: permissionMode);

  /// 只补全空草稿的模型；目录刷新不能覆盖用户本次选择或替用户指定推理。
  SessionRuntimeConfigDraft withDefaultModel(String? defaultModel) {
    final normalized = defaultModel?.trim() ?? '';
    if ((model?.trim().isNotEmpty ?? false) || normalized.isEmpty) return this;
    return SessionRuntimeConfigDraft(
      model: normalized,
      reasoningEffort: reasoningEffort,
      serviceTier: serviceTier,
      permissionMode: permissionMode,
    );
  }

  String? validateForCreation({
    required bool assistantSession,
    required ProviderRuntimeConfigCapabilitiesModel capabilities,
    required List<RuntimeModelOptionModel> models,
  }) {
    final selectedModel = model?.trim() ?? '';
    if ((assistantSession || capabilities.model) && selectedModel.isEmpty) {
      return '请选择模型。';
    }
    final option = models.where((item) => item.id == selectedModel).firstOrNull;
    // 对话的空值表示省略推理参数，不使用模型目录中的默认强度补齐。
    if (!assistantSession &&
        capabilities.reasoningEffort &&
        reasoningEffortsForModel(option).isNotEmpty &&
        (reasoningEffort?.trim().isEmpty ?? true)) {
      return '请选择推理强度。';
    }
    return null;
  }

  // 只有 Provider 未提供有效默认模型时，才需要用户手动选择。
  String get modelLabel {
    final value = model?.trim();
    return value == null || value.isEmpty ? AppText.current('选择模型') : value;
  }

  String get reasoningEffortLabel {
    return reasoningEffortDisplayName(reasoningEffort);
  }

  bool get isFast => serviceTier == 'fast';

  String get serviceTierLabel {
    return isFast ? AppText.current('快速') : AppText.current('标准');
  }
}

enum SessionRuntimeConfigAction { apply, rebuild }

class SessionRuntimeConfigResult {
  const SessionRuntimeConfigResult({
    required this.action,
    required this.config,
  });

  final SessionRuntimeConfigAction action;
  final SessionRuntimeConfigDraft config;
}

String reasoningEffortDisplayName(String? value) {
  return UsageText.reasoningEffortDisplayName(value);
}

String reasoningEffortCompactLabel(String? value) {
  return UsageText.reasoningEffortCompactLabel(value);
}

String reasoningEffortLabelForModel(
  RuntimeModelOptionModel? model,
  String? effort,
) {
  final label = model?.reasoningEffortLabels[effort];
  return label != null && label != effort
      ? label
      : reasoningEffortCompactLabel(effort);
}

List<String> reasoningEffortsForModel(RuntimeModelOptionModel? model) {
  final metadata = model?.supportedReasoningEfforts ?? const <String>[];
  final result = <String>[];
  final seen = <String>{};
  for (final effort in metadata.take(32)) {
    final normalized = effort.trim();
    if (normalized.isNotEmpty &&
        normalized.length <= 64 &&
        seen.add(normalized)) {
      result.add(normalized);
    }
  }
  return result;
}

String? normalizeReasoningEffortForModel(
  String? effort,
  RuntimeModelOptionModel? model,
) {
  final normalized = effort?.trim();
  if (normalized == null || normalized.isEmpty) {
    return null;
  }
  return reasoningEffortsForModel(model).contains(normalized)
      ? normalized
      : null;
}

String? normalizeServiceTierForModel(
  String? serviceTier,
  RuntimeModelOptionModel? model,
) {
  if (serviceTier != 'fast') {
    return null;
  }
  return model?.supportedServiceTiers.contains('fast') == true ? 'fast' : null;
}
