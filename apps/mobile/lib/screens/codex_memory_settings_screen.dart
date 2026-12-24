import '../features/memory/state/codex_memory_settings_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../widgets/settings_ui.dart';

class CodexMemorySettingsScreen extends StatefulWidget {
  const CodexMemorySettingsScreen({
    super.key,
    required this.config,
    this.providerId,
    this.providerName,
    this.gatewayApi = const GatewayApi(),
  });

  final String? providerId;
  final String? providerName;
  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CodexMemorySettingsScreen> createState() =>
      _CodexMemorySettingsScreenState();
}

class _CodexMemorySettingsScreenState extends State<CodexMemorySettingsScreen>
    with
        TargetControllerState<
          CodexMemorySettingsScreen,
          CodexMemorySettingsController
        > {
  CodexMemorySettingsController get c => controller;
  @override
  Object identityOf(CodexMemorySettingsScreen page) =>
      (page.config, page.gatewayApi, page.providerId);
  @override
  CodexMemorySettingsController createController() =>
      CodexMemorySettingsController(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
        providerId: widget.providerId,
      );
  Future<void> _confirmReset() async {
    final c = this.c;
    if (c.resetting) return;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('清空会话记忆'),
      message: context.tr('这会删除该模型服务的全部记忆，不会删除会话记录。'),
      confirmLabel: context.tr('清空'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );
    if (!confirmed || !mounted) return;
    await c.reset();
  }

  @override
  Widget buildPage(BuildContext context, CodexMemorySettingsController c) {
    final settings = c.settings;
    final busy = c.saving || c.resetting;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(
          widget.providerName == null
              ? context.tr('记忆管理')
              : '${widget.providerName} · ${context.tr('记忆管理')}',
        ),
      ),
      body: c.loading
          ? const SettingsLoadingState()
          : settings == null
          ? SettingsErrorState(
              title: context.tr('加载记忆设置失败'),
              message: c.message,
              onRetry: () => unawaited(c.load()),
            )
          : SettingsPageBody(
              children: [
                if (!settings.supported)
                  SettingsNotice(
                    icon: Icons.info_outline_rounded,
                    message: context.tr('当前服务端暂不支持会话记忆，请先升级服务端。'),
                  )
                else ...[
                  SettingsSectionLabel(context.tr('配置')),
                  SettingsPanel(
                    children: [
                      SettingsSwitchRow(
                        key: const ValueKey('memory-enabled-switch'),
                        icon: Icons.psychology_alt_outlined,
                        title: context.tr('启用会话记忆'),
                        subtitle: context.tr('该模型服务的新会话默认使用并生成记忆'),
                        value: settings.enabled,
                        onChanged: busy
                            ? null
                            : (value) => unawaited(
                                c.save(settings.copyWith(enabled: value)),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-use-switch'),
                        icon: Icons.history_rounded,
                        title: context.tr('使用已有记忆'),
                        subtitle: context.tr('在新会话中引用之前整理的相关信息'),
                        value: settings.useMemories,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                c.save(settings.copyWith(useMemories: value)),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-generate-switch'),
                        icon: Icons.auto_awesome_outlined,
                        title: context.tr('从新会话生成记忆'),
                        subtitle: context.tr('后台自动整理符合条件的会话'),
                        value: settings.generateMemories,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                c.save(
                                  settings.copyWith(generateMemories: value),
                                ),
                              ),
                      ),
                      const SettingsItemGap(),
                      SettingsSwitchRow(
                        key: const ValueKey('memory-external-context-switch'),
                        icon: Icons.link_off_rounded,
                        title: context.tr('排除使用外部上下文的会话'),
                        subtitle: context.tr('使用外部工具或网页搜索的会话不参与记忆生成'),
                        value: settings.disableOnExternalContext,
                        enabled: settings.enabled && !busy,
                        onChanged: !settings.enabled || busy
                            ? null
                            : (value) => unawaited(
                                c.save(
                                  settings.copyWith(
                                    disableOnExternalContext: value,
                                  ),
                                ),
                              ),
                      ),
                    ],
                  ),
                  const SettingsSectionGap(),
                  SettingsSectionLabel(context.tr('状态与维护')),
                  SettingsActionRow(
                    key: const ValueKey('memory-reset-button'),
                    icon: Icons.delete_outline_rounded,
                    title: context.tr('清空会话记忆'),
                    subtitleMaxLines: 3,
                    destructive: true,
                    showChevron: false,
                    enabled: !busy,
                    loading: c.resetting,
                    onTap: () => unawaited(_confirmReset()),
                  ),
                ],
                if (c.message != null) ...[
                  const SettingsItemGap(),
                  SettingsNotice(
                    message: c.message!,
                    tone: c.messageIsError
                        ? SettingsNoticeTone.danger
                        : SettingsNoticeTone.success,
                  ),
                ],
              ],
            ),
    );
  }
}
