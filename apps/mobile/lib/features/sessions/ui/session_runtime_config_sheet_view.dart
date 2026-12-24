import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../models/provider_capabilities.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_settings_style.dart';
import '../../../utils/model_display.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_sheet_content.dart';

export '../../../models/session_runtime_config_draft.dart';
import '../../../models/session_runtime_config_draft.dart';

part 'session_runtime_model_options.dart';

String? _normalizeKnownReasoningEffort(String? effort) {
  final normalized = effort?.trim();
  return normalized != null && normalized.isNotEmpty && normalized.length <= 64
      ? normalized
      : null;
}

Future<SessionRuntimeConfigResult?> showSessionRuntimeConfigSheet({
  required BuildContext context,
  required SessionRuntimeConfigDraft initialConfig,
  required String provider,
  required Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels,
  Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog,
  required String title,
  String? primaryLabel,
  String? secondaryLabel,
  bool preservePermissionMode = true,
  ProviderCapabilitiesModel? capabilities,
}) {
  final resolvedCapabilities =
      capabilities ??
      ProviderCapabilitiesModel.fallback(sessionProvider: provider);
  return showAppModalBottomSheet<SessionRuntimeConfigResult>(
    context: context,
    isScrollControlled: true,
    builder: (context) {
      return _SessionRuntimeConfigSheet(
        initialConfig: initialConfig,
        provider: provider,
        loadAvailableModels: loadAvailableModels,
        loadProviderCatalog: loadProviderCatalog,
        title: title,
        primaryLabel: primaryLabel,
        secondaryLabel: secondaryLabel,
        preservePermissionMode: preservePermissionMode,
        capabilities: resolvedCapabilities,
      );
    },
  );
}

class _SessionRuntimeConfigSheet extends StatefulWidget {
  const _SessionRuntimeConfigSheet({
    required this.initialConfig,
    required this.provider,
    required this.loadAvailableModels,
    this.loadProviderCatalog,
    required this.title,
    required this.preservePermissionMode,
    required this.capabilities,
    this.primaryLabel,
    this.secondaryLabel,
  });

  final SessionRuntimeConfigDraft initialConfig;
  final String provider;
  final Future<List<RuntimeModelOptionModel>> Function() loadAvailableModels;
  final Future<RuntimeModelProviderModel?> Function()? loadProviderCatalog;
  final String title;
  final String? primaryLabel;
  final String? secondaryLabel;
  final bool preservePermissionMode;
  final ProviderCapabilitiesModel capabilities;

  @override
  State<_SessionRuntimeConfigSheet> createState() =>
      _SessionRuntimeConfigSheetState();
}

class _SessionRuntimeConfigSheetState
    extends State<_SessionRuntimeConfigSheet> {
  String? _model;
  String? _reasoningEffort;
  String? _serviceTier;
  var _loadingModels = false;
  String? _modelLoadError;
  List<RuntimeModelOptionModel> _availableModels = const [];

  @override
  void initState() {
    super.initState();
    _model = _normalizeModel(widget.initialConfig.model);
    _reasoningEffort = _normalizeKnownReasoningEffort(
      widget.initialConfig.reasoningEffort,
    );
    _serviceTier = widget.initialConfig.serviceTier == 'fast' ? 'fast' : null;
    if (!widget.capabilities.runtimeConfig.reasoningEffort) {
      _reasoningEffort = null;
    }
    if (!widget.capabilities.runtimeConfig.serviceTier) {
      _serviceTier = null;
    }
    if (widget.capabilities.runtimeConfig.model) {
      _loadModels();
    }
  }

  String? _normalizeModel(String? value) {
    final model = value?.trim();
    return model == null || model.isEmpty ? null : model;
  }

  Future<void> _loadModels() async {
    setState(() {
      _loadingModels = true;
      _modelLoadError = null;
    });

    try {
      final providerCatalogLoader = widget.loadProviderCatalog;
      final providerCatalog = providerCatalogLoader == null
          ? null
          : await providerCatalogLoader();
      final models = providerCatalogLoader == null
          ? await widget.loadAvailableModels()
          : providerCatalog?.models ?? const <RuntimeModelOptionModel>[];
      if (!mounted) {
        return;
      }

      setState(() {
        _availableModels = models;
        final activeModel = _activeModelOption(models);
        _reasoningEffort = normalizeReasoningEffortForModel(
          _reasoningEffort,
          activeModel,
        );
        if (activeModel != null) {
          _serviceTier = normalizeServiceTierForModel(
            _serviceTier,
            activeModel,
          );
        }
        _loadingModels = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      setState(() {
        _availableModels = const [];
        // 模型目录不可用时保留会话已确认配置，但不展示新的 Fast 选择入口。
        _loadingModels = false;
        _modelLoadError = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  bool get _supportsFast =>
      widget.capabilities.runtimeConfig.serviceTier &&
      !_loadingModels &&
      _modelLoadError == null &&
      _activeSelectedModelOption?.supportedServiceTiers.contains('fast') ==
          true;

  SessionRuntimeConfigDraft _currentConfig() {
    return SessionRuntimeConfigDraft(
      model: widget.capabilities.runtimeConfig.model ? _model : null,
      reasoningEffort: widget.capabilities.runtimeConfig.reasoningEffort
          ? normalizeReasoningEffortForModel(
              _reasoningEffort,
              _activeSelectedModelOption,
            )
          : null,
      serviceTier: widget.capabilities.runtimeConfig.serviceTier
          ? _serviceTier
          : null,
      permissionMode: widget.preservePermissionMode
          ? widget.initialConfig.permissionMode
          : null,
    );
  }

  void _selectModel(String model) {
    setState(() {
      _model = model;
      _reasoningEffort = normalizeReasoningEffortForModel(
        _reasoningEffort,
        _activeSelectedModelOption,
      );
      _serviceTier = normalizeServiceTierForModel(
        _serviceTier,
        _activeSelectedModelOption,
      );
    });
  }

  void _finish(SessionRuntimeConfigAction action) {
    Navigator.of(
      context,
    ).pop(SessionRuntimeConfigResult(action: action, config: _currentConfig()));
  }

  Widget _buildActions() {
    final buttons = <Widget>[
      if (widget.primaryLabel != null)
        FilledButton.icon(
          onPressed: () => _finish(SessionRuntimeConfigAction.apply),
          icon: const Icon(Icons.check_rounded),
          label: Text(widget.primaryLabel!),
        ),
      if (widget.secondaryLabel != null)
        OutlinedButton.icon(
          onPressed: () => _finish(SessionRuntimeConfigAction.rebuild),
          icon: const Icon(Icons.call_split_rounded),
          label: Text(widget.secondaryLabel!),
        ),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        // 窄屏或大字号改为纵向操作，避免两个带图标的按钮挤压标签。
        if (buttons.length == 1 ||
            constraints.maxWidth < 320 ||
            MediaQuery.textScalerOf(context).scale(14) > 20) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < buttons.length; i++) ...[
                if (i > 0) const SizedBox(height: 8),
                buttons[i],
              ],
            ],
          );
        }
        return Row(
          children: [
            for (var i = 0; i < buttons.length; i++) ...[
              if (i > 0) const SizedBox(width: 10),
              Expanded(child: buttons[i]),
            ],
          ],
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          left: 20,
          right: 20,
          top: 0,
          bottom: MediaQuery.viewInsetsOf(context).bottom + 20,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // 操作区固定在正文外，长模型列表只滚动内容，不把确认按钮推离屏幕。
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    AppSheetHeader(
                      title: widget.title,
                      leading: Icon(
                        Icons.tune_rounded,
                        color: colorScheme.primary,
                      ),
                      padding: EdgeInsets.zero,
                    ),
                    if (widget.capabilities.runtimeConfig.model) ...[
                      const SizedBox(height: 18),
                      Text(
                        context.tr('模型'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      if (_loadingModels)
                        const _ModelLoadingTile()
                      else if (_modelLoadError != null)
                        _ModelErrorTile(
                          message: _modelLoadError!,
                          onRetry: _loadModels,
                        ),
                      for (final model in _modelOptions)
                        _ModelOptionTile(
                          label: model.label,
                          subtitle: model.subtitle,
                          selected: _model == model.id,
                          onTap: () => _selectModel(model.id),
                        ),
                    ],
                    if (_supportsFast) ...[
                      const SizedBox(height: 10),
                      Text(
                        context.tr('速度'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      _ModelOptionTile(
                        label: context.tr('标准'),
                        subtitle: context.tr('默认用量'),
                        selected: _serviceTier == null,
                        onTap: () => setState(() => _serviceTier = null),
                      ),
                      _ModelOptionTile(
                        label: context.tr('快速'),
                        subtitle: context.tr('响应更快，用量更高'),
                        selected: _serviceTier == 'fast',
                        onTap: () => setState(() => _serviceTier = 'fast'),
                      ),
                    ],
                    if (widget.capabilities.runtimeConfig.reasoningEffort) ...[
                      const SizedBox(height: 18),
                      Text(
                        context.tr('推理强度'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final item in reasoningEffortsForModel(
                            _activeSelectedModelOption,
                          ))
                            _EffortChip(
                              label: reasoningEffortLabelForModel(
                                _activeSelectedModelOption,
                                item,
                              ),
                              selected: _reasoningEffort == item,
                              onSelected: () =>
                                  setState(() => _reasoningEffort = item),
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
            if (widget.primaryLabel != null ||
                widget.secondaryLabel != null) ...[
              const SizedBox(height: 16),
              _buildActions(),
            ],
          ],
        ),
      ),
    );
  }
}
