import 'dart:async';

import 'package:flutter/material.dart';

import '../../routing/app_router.dart';
import '../../features/botgroups/state/group_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/botgroup.dart';
import '../../models/botgroup_creation.dart';
import '../../models/runtime_model_catalog.dart';
import '../../models/taskbot.dart';
import '../../screens/botgroup_detail_screen.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_toast.dart';
import 'botgroup_create_sheet.dart';
import 'botgroup_drawer_tile.dart';

/// 移动端研发群列表面板：展示常驻项目研发群、成员堆叠头像、进行中需求与待审批计数。
class BotGroupListPanel extends StatefulWidget {
  const BotGroupListPanel({
    super.key,
    required this.config,
    required this.availableBots,
    this.gatewayApi = const GatewayApi(),
    this.initialGroups,
    this.fetchGroups,
    this.defaultWorkspaceRoot,
    this.loadModelCatalog,
    this.onGroupCreated,
  });

  final AuthConfig config;
  final List<TaskBotModel> availableBots;
  final GatewayApi gatewayApi;
  final List<BotGroupModel>? initialGroups;
  final Future<List<BotGroupModel>> Function()? fetchGroups;
  final String? defaultWorkspaceRoot;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;
  final ValueChanged<BotGroupCreateResult>? onGroupCreated;

  @override
  State<BotGroupListPanel> createState() => BotGroupListPanelState();
}

class BotGroupListPanelState extends State<BotGroupListPanel> {
  late List<BotGroupModel> _groups = widget.initialGroups ?? const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loading = _groups.isEmpty;
    unawaited(refresh());
  }

  Future<void> refresh() async {
    setState(() {
      if (_groups.isEmpty) _loading = true;
      _error = null;
    });
    try {
      final list = await (widget.fetchGroups != null
          ? widget.fetchGroups!()
          : widget.gatewayApi.fetchBotGroups(widget.config));
      if (!mounted) return;
      setState(() {
        _groups = list;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString();
        _loading = false;
      });
    }
  }

  Future<void> openCreateGroup() async {
    final created = await showBotGroupCreateSheet(
      context,
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      availableBots: widget.availableBots,
      defaultWorkspaceRoot: widget.defaultWorkspaceRoot,
      loadModelCatalog: widget.loadModelCatalog,
    );
    if (created == null || !mounted) return;
    widget.onGroupCreated?.call(created);
    await refresh();
    if (!mounted) return;
    await _openGroup(created.group);
    if (!mounted) return;
    if (created.missingSkills.isNotEmpty) {
      AppToast.show(
        context,
        '${context.tr('协作群已创建')}，${created.missingSkills.length} ${context.tr('项推荐技能待安装')}',
      );
    } else if (created.warnings.isNotEmpty) {
      AppToast.show(context, created.warnings.first);
    }
  }

  Future<void> _openGroup(BotGroupModel group) async {
    await AppRouter.pushPage<void>(
      context,
      (_) => BotGroupDetailScreen(
        config: widget.config,
        initialGroup: group,
        availableBots: widget.availableBots,
        gatewayApi: widget.gatewayApi,
      ),
    );
    if (mounted) unawaited(refresh());
  }

  Widget _buildCard(BuildContext context, BotGroupModel group) {
    final tokens = context.appThemeTokens;
    final sub = buildBotGroupListSubtitle(context, group);
    final timeLabel = formatBotGroupListClock(group.stats.lastMessageAt);
    final busy =
        group.stats.activeWorkerCount > 0 ||
        (group.scheduleSummary?.runningCount ?? 0) > 0;
    return Material(
      key: ValueKey('botgroup-list-card-${group.id}'),
      color: tokens.surfaceSoft,
      borderRadius: AppSettingsStyle.controlRadius,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        borderRadius: AppSettingsStyle.controlRadius,
        onTap: () => unawaited(_openGroup(group)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              BotGroupAvatarStackBox(
                members: group.members,
                size: 42,
                busy: busy,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            group.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        if (timeLabel.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Text(
                            timeLabel,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: tokens.textMuted),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      sub.text,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: sub.highlight
                            ? tokens.primary
                            : tokens.textSecondary,
                        fontWeight: sub.highlight
                            ? FontWeight.w600
                            : FontWeight.w400,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (_loading && _groups.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    return RefreshIndicator(
      onRefresh: refresh,
      child: _error != null && _groups.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(24),
              children: [
                const SizedBox(height: 60),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(color: tokens.textSecondary),
                ),
                const SizedBox(height: 16),
                Center(
                  child: FilledButton(
                    onPressed: refresh,
                    child: Text(context.tr('重试')),
                  ),
                ),
              ],
            )
          : _groups.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(24),
              children: [
                const SizedBox(height: 64),
                Icon(Icons.groups_outlined, size: 46, color: tokens.textMuted),
                const SizedBox(height: 12),
                Text(
                  context.tr('还没有协作群'),
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  context.tr('将多个智能体拉进同一个协作群，协同完成盲评讨论、隔离开发、Lead 审计与审批上线。'),
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 16),
                Center(
                  child: FilledButton.icon(
                    onPressed: openCreateGroup,
                    icon: const Icon(Icons.add_rounded),
                    label: Text(context.tr('新建协作群')),
                  ),
                ),
              ],
            )
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 28),
              itemCount: _groups.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (context, index) =>
                  _buildCard(context, _groups[index]),
            ),
    );
  }
}
