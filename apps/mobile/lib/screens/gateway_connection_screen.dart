import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/auth/state/gateway_connection_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/gateway_connection_path_status.dart';
import 'diagnostics_screen.dart';
import 'board_pairing_screen.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/gateway_namespace_card.dart';
import '../widgets/settings_ui.dart';
import '../widgets/app_toast.dart';
import 'gateway_namespace_add_screen.dart';

class GatewayConnectionScreen extends StatefulWidget {
  const GatewayConnectionScreen({
    super.key,
    required this.namespace,
    this.connectionLabel,
    this.lastRefreshAt,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
  });

  final String? connectionLabel;
  final DateTime? lastRefreshAt;
  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;

  @override
  State<GatewayConnectionScreen> createState() =>
      _GatewayConnectionScreenState();
}

class _GatewayConnectionScreenState extends State<GatewayConnectionScreen>
    with
        TargetControllerState<
          GatewayConnectionScreen,
          GatewayConnectionController
        > {
  @override
  Object identityOf(GatewayConnectionScreen page) => (
    page.namespace.id,
    page.namespace.name,
    page.namespace.config,
    page.namespaceRepository,
    page.storageService,
  );
  @override
  GatewayConnectionController createController() => GatewayConnectionController(
    namespace: widget.namespace,
    namespaceRepository: widget.namespaceRepository,
    onNamespaceChanged: (value) => widget.onNamespaceChanged(value),
    success: (name) => AppToast.showSuccess(context, name),
    failure: (text) => AppToast.showError(context, text),
  );
  Future<bool> _requestDelete(GatewayNamespace namespace) async {
    final controller = this.controller;
    if (controller.actionsDisabled) {
      return false;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: SessionText.deleteNamespaceTitle(namespace.name),
      message: context.tr('将清除这个空间在手机上的登录信息和本地缓存，不会删除服务端上的会话与数据。'),
      confirmLabel: SessionText.deleteActionLabel,
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );

    if (!mounted || !controller.active || !confirmed) return false;
    return controller.requestDelete(namespace);
  }

  Future<void> _openAddNamespace() async {
    final controller = this.controller;
    if (controller.actionsDisabled) return;
    final added = await AppRouter.pushPage<GatewayNamespace>(
      context,
      (context) => GatewayNamespaceAddScreen(
        namespaceRepository: widget.namespaceRepository,
        storageService: widget.storageService,
      ),
    );
    if (!mounted || !controller.active || added == null) {
      return;
    }
    await controller.reloadNamespaces();
    if (mounted && controller.active) {
      controller.applyActiveNamespace(added);
    }
  }

  @override
  Widget buildPage(
    BuildContext context,
    GatewayConnectionController controller,
  ) {
    final atLimit =
        controller.namespaces.length >=
        GatewayNamespaceRepository.maxNamespaces;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('空间与连接'))),
      body: SettingsPageBody(
        children: [
          SettingsPanel(
            children: [
              ListenableBuilder(
                listenable: AppScope.read(context).connectionPathTracker,
                builder: (context, _) {
                  final tracker = AppScope.read(context).connectionPathTracker;
                  final current = controller.activeNamespace.config;
                  final same = current == widget.namespace.config;
                  final label = tracker.matches(current)
                      ? gatewayConnectionPathLabel(tracker.value.kind)
                      : (same ? widget.connectionLabel : null) ??
                            context.tr('未知');
                  return SettingsActionRow(
                    key: const ValueKey('settings-diagnostics-row'),
                    title: context.tr('连接诊断'),
                    icon: Icons.monitor_heart_outlined,
                    value: label,
                    onTap: () => AppRouter.pushPage<void>(
                      context,
                      (_) => DiagnosticsScreen(
                        config: current,
                        spaceName: controller.activeNamespace.name,
                        namespaceId: controller.activeNamespace.id,
                        connectionLabel: label,
                        lastRefreshAt: same ? widget.lastRefreshAt : null,
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
          const SettingsSectionGap(),
          Row(
            children: [
              Expanded(child: SettingsSectionLabel(context.tr('空间'))),
              Text(
                '${controller.namespaces.length}/${GatewayNamespaceRepository.maxNamespaces}',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: context.appThemeTokens.textMuted,
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          if (controller.loadingNamespaces)
            const SizedBox(
              height: 132,
              child: Center(child: CircularProgressIndicator()),
            )
          else
            Column(
              key: const ValueKey('gateway-namespace-card-list'),
              children: [
                for (final space in controller.namespaces) ...[
                  GatewayNamespaceCard(
                    key: ValueKey('gateway-namespace-card-${space.id}'),
                    namespace: space,
                    storageService: widget.storageService,
                    selected: space.id == controller.activeNamespace.id,
                    actionsDisabled: controller.actionsDisabled,
                    onSave: (name, config) {
                      FocusScope.of(context).unfocus();
                      return controller.saveNamespace(space.id, name, config);
                    },
                    onSwitch: () => unawaited(controller.requestSwitch(space)),
                    onDelete: () => _requestDelete(space),
                  ),
                  if (space != controller.namespaces.last)
                    const SizedBox(height: 10),
                ],
              ],
            ),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton.tonalIcon(
              onPressed: atLimit || controller.actionsDisabled
                  ? null
                  : () => unawaited(_openAddNamespace()),
              icon: const Icon(Icons.add_rounded),
              label: Text(context.tr('添加空间')),
            ),
          ),
          if (controller.namespaceError != null) ...[
            const SizedBox(height: 8),
            SettingsNotice(
              message: controller.namespaceError!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
          if (atLimit) ...[
            const SizedBox(height: 6),
            SettingsNotice(
              message: context.tr('最多可以保存 20 个空间。'),
              tone: SettingsNoticeTone.warning,
            ),
          ],
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('外部设备')),
          SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.qr_code_scanner_rounded,
                title: context.tr('桌面看板配对'),
                onTap: () => AppRouter.pushPage<void>(
                  context,
                  (_) => BoardPairingScreen(
                    config: controller.activeNamespace.config,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
