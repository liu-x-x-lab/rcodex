import '../di/app_scope.dart';
import '../features/settings/state/cache_management_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/app_cache_usage.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';

class CacheManagementScreen extends StatefulWidget {
  const CacheManagementScreen({
    super.key,
    required this.namespaceId,
    this.cacheManagement,
  });

  final String namespaceId;
  final AppCacheManagement? cacheManagement;

  @override
  State<CacheManagementScreen> createState() => _CacheManagementScreenState();
}

class _CacheManagementScreenState extends State<CacheManagementScreen>
    with
        TargetControllerState<
          CacheManagementScreen,
          CacheManagementController
        > {
  @override
  Object identityOf(CacheManagementScreen page) =>
      (page.namespaceId, page.cacheManagement);
  @override
  CacheManagementController createController() => CacheManagementController(
    namespaceId: widget.namespaceId,
    cache: widget.cacheManagement ?? AppScope.read(context).appCacheManagement,
  );
  Future<void> _confirmClear({required bool all}) async {
    final controller = this.controller;
    if (controller.clearing) {
      return;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr(all ? '清理全部缓存' : '清理当前空间缓存'),
      message: context.tr(
        all
            ? '将清理本机所有空间的图片、附件、智能体头像与外链图标缓存，不会删除服务端会话、账号、设置、相册或下载文件。'
            : '将清理当前空间的图片和附件缓存，不会删除服务端会话、账号、设置、相册或下载文件。',
      ),
      confirmLabel: context.tr('清理'),
      destructive: true,
      icon: all ? Icons.delete_forever_outlined : Icons.delete_sweep_outlined,
    );

    if (!confirmed || !mounted || !controller.active || controller.clearing) {
      return;
    }
    final success = await controller.clear(all: all);
    if (!mounted || !controller.active) return;
    if (success) {
      AppToast.showSuccess(context, context.tr('缓存已清理'));
    } else {
      AppToast.showError(context, context.tr('部分缓存未能清理，请重试'));
    }
  }

  @override
  Widget buildPage(BuildContext context, CacheManagementController controller) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('存储与缓存')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: controller.loading || controller.clearing
                ? null
                : controller.loadUsage,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(context),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (controller.loading && controller.usage == null) {
      return const SettingsLoadingState();
    }
    if (controller.loadFailed && controller.usage == null) {
      return SettingsErrorState(
        title: context.tr('无法读取缓存信息'),
        onRetry: controller.loadUsage,
        icon: Icons.storage_rounded,
      );
    }

    final usage = controller.usage!;
    return SettingsPageBody(
      onRefresh: controller.loadUsage,
      children: [
        SettingsSectionLabel(context.tr('存储概览')),
        KeyedSubtree(
          key: const ValueKey('cache-overview-section'),
          child: _CacheOverviewRow(
            total: AppCacheUsage.formatBytes(usage.totalBytes),
            currentNamespace: AppCacheUsage.formatBytes(
              usage.currentNamespaceBytes,
            ),
          ),
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('全部缓存')),
        KeyedSubtree(
          key: const ValueKey('cache-all-section'),
          child: SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.image_outlined,
                title: context.tr('生成图片'),
                value: AppCacheUsage.formatBytes(usage.imageBytes),
                subtitle: UsageText.cacheImageDetail(usage.imageFileCount),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.attach_file_rounded,
                title: context.tr('附件缓存'),
                value: AppCacheUsage.formatBytes(usage.attachmentBytes),
                subtitle: UsageText.cacheImageDetail(usage.attachmentFileCount),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.face_retouching_natural_outlined,
                title: context.tr('智能体头像缓存'),
                value: AppCacheUsage.formatBytes(usage.avatarBytes),
                subtitle: UsageText.cacheImageDetail(usage.avatarFileCount),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.public_rounded,
                title: context.tr('外链图标缓存'),
                value: AppCacheUsage.formatBytes(usage.faviconBytes),
                subtitle: UsageText.cacheImageDetail(usage.faviconFileCount),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.history_rounded,
                title: context.tr('最近清理'),
                value: usage.lastClearedAt == null
                    ? context.tr('从未清理')
                    : _formatDateTime(usage.lastClearedAt!),
              ),
            ],
          ),
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('缓存清理')),
        KeyedSubtree(
          key: const ValueKey('cache-cleanup-section'),
          child: SettingsPanel(
            children: [
              SettingsActionRow(
                key: const ValueKey('cache-clear-current-action'),
                icon: Icons.delete_sweep_outlined,
                title: context.tr('清理当前空间缓存'),
                enabled: !controller.clearing,
                onTap: () => unawaited(_confirmClear(all: false)),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                key: const ValueKey('cache-clear-all-action'),
                icon: Icons.delete_forever_outlined,
                title: context.tr(controller.clearing ? '正在清理...' : '清理全部缓存'),
                enabled: !controller.clearing,
                destructive: true,
                loading: controller.clearing,
                onTap: () => unawaited(_confirmClear(all: true)),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _CacheOverviewRow extends StatelessWidget {
  const _CacheOverviewRow({
    required this.total,
    required this.currentNamespace,
  });

  final String total;
  final String currentNamespace;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SettingsSurface(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Row(
        children: [
          Icon(Icons.storage_rounded, color: colorScheme.primary, size: 24),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  total,
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  UsageText.cacheTotalDetail(currentNamespace),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  String two(int number) => number.toString().padLeft(2, '0');
  return '${local.year}-${two(local.month)}-${two(local.day)} '
      '${two(local.hour)}:${two(local.minute)}';
}
