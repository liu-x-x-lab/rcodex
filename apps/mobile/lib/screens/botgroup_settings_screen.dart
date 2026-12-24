import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/botgroups/state/botgroup_settings_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/runtime_model_catalog.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/session_provider_model_picker.dart';
import '../widgets/settings_ui.dart';

/// 统一弹出全站通用的 [SessionProviderModelPicker]（完整展示所有已启用模型源与模型列表，不另造选择器）。
Future<SessionProviderModelSelection?> showBotGroupModelPickerSheet({
  required BuildContext context,
  required List<RuntimeModelProviderModel> catalogProviders,
  String? selectedProviderConfigId,
  String? selectedModel,
  bool fullPage = false,
}) {
  final enabledProviders = catalogProviders
      .where((p) => p.enabled && p.models.isNotEmpty)
      .toList(growable: false);
  Widget picker(BuildContext sheetContext) => SafeArea(
    top: false,
    child: LayoutBuilder(
      builder: (context, constraints) => SessionProviderModelPicker(
        providers: enabledProviders,
        selectedProviderConfigId: selectedProviderConfigId,
        selectedModel: selectedModel,
        selectReasoning: false,
        maxHeight: fullPage
            ? constraints.maxHeight
            : constraints.maxHeight.clamp(0.0, 480.0),
        onSelected: (selection) => Navigator.of(sheetContext).pop(selection),
      ),
    ),
  );
  if (fullPage) {
    return AppRouter.pushPage<SessionProviderModelSelection>(
      context,
      (ctx) => SettingsScaffold(
        appBar: AppFloatingAppBar(title: Text(ctx.tr('协作默认模型'))),
        body: picker(ctx),
      ),
    );
  }
  return showAppModalBottomSheet<SessionProviderModelSelection>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: picker,
  );
}

String describeBotGroupRouteModel({
  required List<RuntimeModelProviderModel> catalogProviders,
  String? providerConfigId,
  String? model,
  required String emptyLabel,
}) {
  final pid = providerConfigId?.trim() ?? '';
  final mid = model?.trim() ?? '';
  if (pid.isEmpty && mid.isEmpty) return emptyLabel;
  RuntimeModelProviderModel? provider;
  for (final p in catalogProviders) {
    if (p.providerConfigId == pid) {
      provider = p;
      break;
    }
  }
  final providerLabel = provider?.label.isNotEmpty == true
      ? provider!.label
      : pid;
  final modelLabel = mid.isNotEmpty
      ? mid
      : (provider?.defaultModel?.trim().isNotEmpty == true
            ? provider!.defaultModel!.trim()
            : '');
  return [
    if (providerLabel.isNotEmpty) providerLabel,
    if (modelLabel.isNotEmpty) modelLabel,
  ].join(' · ');
}

/// 移动端「群聊协作」系统设置页：复用全站通用模型选择器配置所有 BOT 群默认共享的轻量认领模型。
class CollaborationModelSection extends StatefulWidget {
  const CollaborationModelSection({
    super.key,
    required this.namespaceId,
    required this.config,
    this.gatewayApi = const GatewayApi(),
    this.providerRepository,
  });

  final String namespaceId;
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final AgentProviderRepository? providerRepository;

  @override
  State<CollaborationModelSection> createState() =>
      _CollaborationModelSectionState();
}

class _CollaborationModelSectionState extends State<CollaborationModelSection>
    with
        TargetControllerState<
          CollaborationModelSection,
          BotGroupSettingsController
        >,
        AutomaticKeepAliveClientMixin {
  BotGroupSettingsController get c => controller;
  @override
  Object identityOf(CollaborationModelSection page) =>
      (page.namespaceId, page.config, page.gatewayApi, page.providerRepository);
  @override
  BotGroupSettingsController createController() => BotGroupSettingsController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    repo:
        widget.providerRepository ??
        AppScope.read(context).agentProviderRepository,
    saved: () => AppToast.showSuccess(context, context.tr('群聊协作配置已保存。')),
    failure: (value) => AppToast.showError(context, value),
  );
  @override
  bool get wantKeepAlive => true;
  @override
  Widget build(BuildContext context) {
    super.build(context);
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) => buildPage(context, c),
    );
  }

  Future<void> _pickModel() async {
    final c = this.c;
    if (c.saving || c.loading) return;
    final picked = await showBotGroupModelPickerSheet(
      context: context,
      catalogProviders: c.catalogProviders,
      selectedProviderConfigId: c.providerConfigId,
      selectedModel: c.model,
      fullPage: true,
    );
    if (picked == null || !mounted || !c.active || c.saving) return;
    c.change(() {
      c.providerConfigId =
          picked.provider.providerConfigId ?? picked.provider.provider;
      c.model = picked.model.id;
    });
  }

  @override
  Widget buildPage(BuildContext context, BotGroupSettingsController c) {
    final hasSelection =
        (c.providerConfigId?.trim().isNotEmpty ?? false) ||
        (c.model?.trim().isNotEmpty ?? false);
    final summary = describeBotGroupRouteModel(
      catalogProviders: c.catalogProviders,
      providerConfigId: c.providerConfigId,
      model: c.model,
      emptyLabel: context.tr('默认由群负责人接手'),
    );

    return SettingsDraftGuard(
      busy: c.saving,
      dirty: () => c.initial != (c.providerConfigId, c.model),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SettingsSectionLabel(context.tr('协作默认模型')),
          if (c.error != null)
            SettingsErrorState(
              title: context.tr('无法加载协作默认模型'),
              message: c.error!,
              onRetry: c.load,
            )
          else
            SettingsPanel(
              children: [
                SettingsActionRow(
                  key: const ValueKey('botgroup-settings-pick-model-row'),
                  icon: Icons.auto_awesome_outlined,
                  title: context.tr('选择轻量模型'),
                  subtitle: c.loading ? context.tr('正在加载模型目录…') : summary,
                  loading: c.loading,
                  onTap: c.loading || c.saving ? null : _pickModel,
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (hasSelection) ...[
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton(
                            onPressed: c.saving
                                ? null
                                : () => c.change(() {
                                    c.providerConfigId = null;
                                    c.model = null;
                                  }),
                            child: Text(context.tr('清除设置')),
                          ),
                        ),
                        const SizedBox(height: 6),
                      ],
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton(
                          key: const ValueKey('botgroup-settings-save-btn'),
                          onPressed: c.loading || c.saving ? null : c.save,
                          child: c.saving
                              ? const SizedBox.square(
                                  dimension: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : Text(context.tr('保存配置')),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}
