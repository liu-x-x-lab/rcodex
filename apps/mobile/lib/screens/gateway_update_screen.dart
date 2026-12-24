import '../di/app_scope.dart';
import '../features/settings/state/gateway_update_page_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';

class GatewayUpdateScreen extends StatefulWidget {
  const GatewayUpdateScreen({
    super.key,
    required this.namespace,
    this.api = const GatewayApi(),
  });
  final GatewayNamespace namespace;
  final GatewayApi api;

  @override
  State<GatewayUpdateScreen> createState() => _GatewayUpdateScreenState();
}

class _GatewayUpdateScreenState extends State<GatewayUpdateScreen>
    with
        TargetControllerState<
          GatewayUpdateScreen,
          GatewayUpdatePageController
        > {
  @override
  Object identityOf(GatewayUpdateScreen page) =>
      (page.namespace.id, page.namespace.config, page.api);
  @override
  GatewayUpdatePageController createController() => GatewayUpdatePageController(
    namespace: widget.namespace,
    api: widget.api,
    binding: AppScope.read(context).binding,
  );
  Future<void> _restart() async {
    final controller = this.controller;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('重启并生效'),
      message: context.tr('重启会短暂断开连接，正在运行的任务可能中断。是否继续？'),
      confirmLabel: context.tr('重启并生效'),
      icon: Icons.restart_alt_rounded,
    );
    if (mounted && controller.active && confirmed) {
      await controller.update.restart();
    }
  }

  @override
  Widget buildPage(
    BuildContext context,
    GatewayUpdatePageController controller,
  ) {
    final status = controller.update.status;
    final stage = controller.update.stage;
    final requiresManualUpdate =
        status?.supported == false &&
        controller.update.errorMessage == null &&
        controller.update.manifest?.hasUpdate == true;
    final label = switch (stage) {
      'checking' => '正在检查更新',
      'installing' => '正在下载并安装',
      'verifying' => '正在校验安装',
      'ready' => '安装完成，等待重启',
      'restarting' || 'reconnecting' => '正在重连服务端',
      'confirming' => '正在确认安装状态',
      'completed' => '新版本已生效',
      'failed' => '更新未完成',
      _ =>
        controller.update.errorMessage != null
            ? '请重新检查更新状态'
            : requiresManualUpdate
            ? '请在部署设备上更新'
            : controller.update.manifest?.hasUpdate == true
            ? '发现新版本'
            : controller.update.manifest != null
            ? '已是最新版本'
            : '正在检查更新',
    };
    final stages = <String>['检查更新', '下载并安装', '校验安装', '等待重启'];
    final stageIndex = status?.canRestart == true
        ? 3
        : switch (stage) {
            'installing' || 'confirming' => 1,
            'verifying' => 2,
            'ready' || 'restarting' || 'reconnecting' || 'completed' => 3,
            _ => 0,
          };
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('更新服务端'))),
      body: SettingsPageBody(
        children: [
          if (controller.update.errorMessage case final error?) ...[
            SettingsNotice(
              message: context.tr(error),
              tone: SettingsNoticeTone.danger,
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: controller.update.busy
                    ? null
                    : () => controller.update.refresh(),
                child: Text(context.tr('重试')),
              ),
            ),
          ],
          SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.dns_outlined,
                title: widget.namespace.name,
                value: widget.namespace.config.baseUrl,
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsPanel(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      context.tr(label),
                      key: const ValueKey('gateway-update-stage'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    if (status != null) ...[
                      const SizedBox(height: 12),
                      Text('${context.tr('当前运行版本')}：${status.currentVersion}'),
                    ],
                    if (controller.update.targetVersion.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        '${context.tr('目标版本')}：${controller.update.targetVersion}',
                      ),
                    ],
                    if (controller.update.busy ||
                        (controller.update.working &&
                            controller.update.errorMessage == null)) ...[
                      const SizedBox(height: 16),
                      const LinearProgressIndicator(),
                    ],
                    if (status?.installing == true ||
                        status?.canRestart == true) ...[
                      const SizedBox(height: 16),
                      for (var index = 0; index < stages.length; index++)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 5),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(
                                index < stageIndex
                                    ? Icons.check_circle_outline_rounded
                                    : index == stageIndex
                                    ? Icons.radio_button_checked
                                    : Icons.radio_button_unchecked,
                                size: 18,
                                color: index <= stageIndex
                                    ? Theme.of(context).colorScheme.primary
                                    : Theme.of(context).disabledColor,
                              ),
                              const SizedBox(width: 8),
                              Expanded(child: Text(context.tr(stages[index]))),
                            ],
                          ),
                        ),
                    ],
                    if (requiresManualUpdate) ...[
                      const SizedBox(height: 12),
                      Text(context.tr('当前服务端非托管安装，请在部署设备上手动更新。')),
                    ],
                    if (status?.canRestart == true) ...[
                      const SizedBox(height: 12),
                      Text(context.tr('安装已完成，点击“重启并生效”后启用新版本。')),
                    ],
                    const SizedBox(height: 14),
                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      children: [
                        if (controller.update.canInstall)
                          FilledButton.icon(
                            onPressed: controller.update.install,
                            icon: const Icon(Icons.system_update_alt_rounded),
                            label: Text(
                              context.tr(
                                status?.phase == 'failed' ? '重试安装' : '下载并安装',
                              ),
                            ),
                          ),
                        if (status?.canRestart == true)
                          FilledButton.icon(
                            onPressed: controller.update.canRestart
                                ? _restart
                                : null,
                            icon: const Icon(Icons.restart_alt_rounded),
                            label: Text(context.tr('重启并生效')),
                          ),
                        FilledButton.tonal(
                          onPressed: controller.update.busy
                              ? null
                              : () => controller.update.refresh(),
                          child: Text(context.tr('重新检查')),
                        ),
                      ],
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
