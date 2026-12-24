import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_settings_style.dart';

enum SessionDetailAction {
  browser,
  branch,
  branchSource,
  runtimeConfig,
  memoryMode,
  overview,
  fileChanges,
  diagnostics,
}

class SessionActionSheet extends StatelessWidget {
  const SessionActionSheet({
    super.key,
    this.browser = false,
    this.browserBadge,
    required this.canConfigureModel,
    this.supportsMemory = false,
    this.canConfigureMemory = false,
    this.showFileChanges = true,
    this.supportsBranch = false,
    this.canBranch = false,
    this.branching = false,
    this.hasBranchSource = false,
  });

  final bool browser;
  final String? browserBadge;
  final bool canConfigureModel;
  final bool supportsMemory;
  final bool canConfigureMemory;
  final bool showFileChanges;
  final bool supportsBranch;
  final bool canBranch;
  final bool branching;
  final bool hasBranchSource;

  @override
  Widget build(BuildContext context) {
    final mediaQuery = MediaQuery.of(context);
    final availableHeight = mediaQuery.size.height - mediaQuery.padding.top;
    final preferredMaxHeight = availableHeight * 0.86;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final maxHeight =
                constraints.maxHeight.isFinite &&
                    constraints.maxHeight < preferredMaxHeight
                ? constraints.maxHeight
                : preferredMaxHeight;

            return ConstrainedBox(
              constraints: BoxConstraints(maxHeight: maxHeight),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Flexible(
                    fit: FlexFit.loose,
                    // 小屏手机上入口会变成单列，内部滚动避免底部功能被裁切。
                    child: SingleChildScrollView(
                      child: LayoutBuilder(
                        builder: (context, constraints) {
                          final tileWidth =
                              constraints.maxWidth <
                                  360 *
                                      MediaQuery.textScalerOf(context).scale(1)
                              ? constraints.maxWidth
                              : (constraints.maxWidth - 12) / 2;
                          return Wrap(
                            spacing: 12,
                            runSpacing: 12,
                            children: [
                              if (browser)
                                _SessionActionTile(
                                  width: tileWidth,
                                  icon: Icons.language,
                                  title: context.tr('浏览器'),
                                  subtitle: browserBadge == null
                                      ? ''
                                      : context.tr(browserBadge!),
                                  action: SessionDetailAction.browser,
                                ),
                              if (supportsBranch)
                                _SessionActionTile(
                                  width: tileWidth,
                                  icon: Icons.call_split_rounded,
                                  title: context.tr(
                                    branching ? '正在创建分支' : '分支到新聊天',
                                  ),
                                  subtitle: context.tr('承接最近完成的上下文'),
                                  action: SessionDetailAction.branch,
                                  enabled: canBranch,
                                ),
                              if (hasBranchSource)
                                _SessionActionTile(
                                  width: tileWidth,
                                  icon: Icons.arrow_outward_rounded,
                                  title: context.tr('返回原聊天'),
                                  subtitle: context.tr('查看分支来源'),
                                  action: SessionDetailAction.branchSource,
                                ),
                              _SessionActionTile(
                                width: tileWidth,
                                icon: Icons.tune_rounded,
                                title: context.tr('运行配置'),
                                subtitle: context.tr('调整后续轮次'),
                                action: SessionDetailAction.runtimeConfig,
                                enabled: canConfigureModel,
                              ),
                              if (supportsMemory)
                                _SessionActionTile(
                                  width: tileWidth,
                                  icon: Icons.psychology_alt_outlined,
                                  title: context.tr('记忆设置'),
                                  subtitle: context.tr('控制本会话记忆'),
                                  action: SessionDetailAction.memoryMode,
                                  enabled: canConfigureMemory,
                                ),
                              _SessionActionTile(
                                width: tileWidth,
                                icon: Icons.dashboard_outlined,
                                title: context.tr('会话概览'),
                                subtitle: context.tr('查看状态和用量'),
                                action: SessionDetailAction.overview,
                              ),
                              if (showFileChanges)
                                _SessionActionTile(
                                  width: tileWidth,
                                  icon: Icons.folder_open_outlined,
                                  title: context.tr('文件改动'),
                                  subtitle: context.tr('查看工作区变更'),
                                  action: SessionDetailAction.fileChanges,
                                ),
                              _SessionActionTile(
                                width: tileWidth,
                                icon: Icons.receipt_long_outlined,
                                title: context.tr('诊断事件'),
                                subtitle: context.tr('查看原始事件'),
                                action: SessionDetailAction.diagnostics,
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                  ),
                  SizedBox(height: MediaQuery.viewInsetsOf(context).bottom),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

class _SessionActionTile extends StatelessWidget {
  const _SessionActionTile({
    required this.width,
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.action,
    this.enabled = true,
  });

  final double width;
  final IconData icon;
  final String title;
  final String subtitle;
  final SessionDetailAction action;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final foreground = enabled
        ? tokens.textPrimary
        : colorScheme.onSurfaceVariant.withValues(alpha: 0.42);
    final iconColor = enabled
        ? tokens.accent
        : colorScheme.onSurfaceVariant.withValues(alpha: 0.38);
    return SizedBox(
      width: width,
      child: Material(
        color: enabled
            ? tokens.surfaceSoft
            : colorScheme.surfaceContainerHighest.withValues(alpha: 0.3),
        borderRadius: AppSettingsStyle.controlRadius,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: enabled ? () => Navigator.of(context).pop(action) : null,
          borderRadius: AppSettingsStyle.controlRadius,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Icon(icon, color: iconColor, size: 22),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelLarge?.copyWith(
                          color: foreground,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (subtitle.isNotEmpty) const SizedBox(height: 3),
                      if (subtitle.isNotEmpty)
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                color: enabled
                                    ? tokens.textSecondary
                                    : colorScheme.onSurfaceVariant.withValues(
                                        alpha: 0.38,
                                      ),
                              ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
