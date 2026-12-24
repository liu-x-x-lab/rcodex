import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../widgets/taskbots/taskbot_pins.dart';
import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../models/taskbot.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/botgroups/botgroup_drawer_tile.dart';
import '../widgets/botgroups/botgroup_list_panel.dart';
import '../widgets/taskbots/taskbot_avatar.dart';
import '../widgets/taskbots/taskbot_drawer_tile.dart';
import '../widgets/taskbots/taskbot_skeleton_views.dart';
import 'taskbot_detail_screen.dart';
import '../features/taskbots/state/taskbots_list_controller.dart';
import '../routing/app_router.dart';
part '../features/taskbots/ui/taskbots_list_cards.dart';

/// 移动端小助手列表页：与会话列表同级，查看并进入全部小助手统一会话。
class TaskBotsScreen extends StatefulWidget {
  const TaskBotsScreen({
    super.key,
    required this.config,
    this.namespaceId = 'default',
    this.gatewayApi = const TaskListApi(),
    this.providerRepository,
    this.initialBots,
    this.initialGroups,
    this.fetchBots,
    this.fetchGroups,
    this.fetchChat,
  });

  final AuthConfig config;
  final String namespaceId;
  final TaskListApi gatewayApi;
  final TaskListRepository? providerRepository;
  final List<TaskBotModel>? initialBots;
  final List<BotGroupModel>? initialGroups;
  final Future<List<TaskBotModel>> Function()? fetchBots;
  final Future<List<BotGroupModel>> Function()? fetchGroups;
  final Future<TaskBotPrimaryChatView> Function(String botId)? fetchChat;

  @override
  State<TaskBotsScreen> createState() => _TaskBotsScreenState();
}

class _TaskBotsScreenState extends State<TaskBotsScreen> {
  final TextEditingController _searchController = TextEditingController();
  final GlobalKey<BotGroupListPanelState> _groupsKey =
      GlobalKey<BotGroupListPanelState>();

  late TaskBotPins _pins;
  late TaskBotsListController _list;
  void _bind() {
    final pins = _pins = TaskBotPins();
    _list = TaskBotsListController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      fetchBots: widget.fetchBots,
      bots: widget.initialBots ?? const [],
      pinRevision: () => pins.revision,
      syncPins: pins.sync,
      applyPin: pins.apply,
    );
    unawaited(_list.refresh());
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(TaskBotsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _list.dispose();
      _pins.dispose();
      _searchController.clear();
      _bind();
    }
  }

  @override
  void dispose() {
    _list.dispose();
    _pins.dispose();
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_list, _pins]),
    builder: (context, _) => _content(context),
  );
  Widget _content(BuildContext context) {
    final tokens = context.appThemeTokens;
    final filtered = _list.filteredBots();

    return TaskBotAvatarScope(
      config: widget.config,
      child: Scaffold(
        appBar: AppBar(
          title: Text(_list.showGroups ? context.tr('协作群') : context.tr('智能体')),
          actions: [
            if (_list.showGroups)
              IconButton(
                onPressed: () =>
                    unawaited(_groupsKey.currentState?.openCreateGroup()),
                tooltip: context.tr('新建协作群'),
                icon: const Icon(Icons.add_rounded),
              ),
            IconButton(
              onPressed: () {
                if (_list.showGroups) {
                  unawaited(_groupsKey.currentState?.refresh());
                } else {
                  unawaited(_list.refresh());
                }
              },
              tooltip: context.tr('刷新'),
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        body: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
              child: SegmentedButton<bool>(
                segments: [
                  ButtonSegment<bool>(
                    value: false,
                    label: Text(context.tr('智能体')),
                    icon: const Icon(Icons.smart_toy_outlined, size: 18),
                  ),
                  ButtonSegment<bool>(
                    value: true,
                    label: Text(context.tr('协作群')),
                    icon: const Icon(Icons.groups_outlined, size: 18),
                  ),
                ],
                selected: {_list.showGroups},
                onSelectionChanged: (selection) {
                  _list.selectGroups(selection.first);
                },
              ),
            ),
            if (_list.showGroups)
              Expanded(
                child: BotGroupListPanel(
                  key: _groupsKey,
                  config: widget.config,
                  availableBots: _list.bots,
                  gatewayApi: widget.gatewayApi,
                  initialGroups: widget.initialGroups,
                  fetchGroups: widget.fetchGroups,
                  loadModelCatalog: ({bool forceRefresh = false}) =>
                      (widget.providerRepository ??
                              TaskListRepository(api: widget.gatewayApi))
                          .loadModelCatalog(
                            widget.config,
                            forceRefresh: forceRefresh,
                          ),
                  onGroupCreated: (result) {
                    if (result.createdBots.isNotEmpty) {
                      unawaited(_list.refresh());
                    }
                  },
                ),
              )
            else ...[
              if (_list.bots.length >= 5)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
                  child: TextField(
                    controller: _searchController,
                    onChanged: _list.search,
                    decoration: InputDecoration(
                      isDense: true,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                      hintText: context.tr('搜索智能体名称、模型或仓库'),
                      filled: true,
                      fillColor: tokens.surfaceSoft,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide.none,
                      ),
                    ),
                  ),
                ),
              Expanded(
                child: _list.loading && _list.bots.isEmpty
                    ? const TaskBotListSkeleton()
                    : RefreshIndicator(
                        onRefresh: _list.refresh,
                        child: _list.error != null && _list.bots.isEmpty
                            ? ListView(
                                physics: const AlwaysScrollableScrollPhysics(),
                                padding: const EdgeInsets.all(24),
                                children: [
                                  const SizedBox(height: 60),
                                  Icon(
                                    Icons.cloud_off_rounded,
                                    size: 42,
                                    color: tokens.textMuted,
                                  ),
                                  const SizedBox(height: 12),
                                  Text(
                                    _list.error!,
                                    textAlign: TextAlign.center,
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodyMedium
                                        ?.copyWith(color: tokens.textSecondary),
                                  ),
                                  const SizedBox(height: 16),
                                  Center(
                                    child: FilledButton(
                                      onPressed: _list.refresh,
                                      child: Text(context.tr('重试')),
                                    ),
                                  ),
                                ],
                              )
                            : filtered.isEmpty
                            ? ListView(
                                physics: const AlwaysScrollableScrollPhysics(),
                                padding: const EdgeInsets.all(24),
                                children: [
                                  const SizedBox(height: 72),
                                  Icon(
                                    Icons.smart_toy_outlined,
                                    size: 46,
                                    color: tokens.textMuted,
                                  ),
                                  const SizedBox(height: 12),
                                  Text(
                                    _list.keyword.trim().isNotEmpty
                                        ? context.tr('没有匹配的智能体')
                                        : context.tr('当前还没有智能体'),
                                    textAlign: TextAlign.center,
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleSmall
                                        ?.copyWith(fontWeight: FontWeight.w600),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    context.tr('可在 Console 中创建智能体'),
                                    textAlign: TextAlign.center,
                                    style: Theme.of(context).textTheme.bodySmall
                                        ?.copyWith(color: tokens.textMuted),
                                  ),
                                ],
                              )
                            : ListView.separated(
                                physics: const AlwaysScrollableScrollPhysics(),
                                padding: const EdgeInsets.fromLTRB(
                                  16,
                                  10,
                                  16,
                                  28,
                                ),
                                itemCount: filtered.length,
                                separatorBuilder: (_, _) =>
                                    const SizedBox(height: 8),
                                itemBuilder: (context, index) =>
                                    _buildBotCard(context, filtered[index]),
                              ),
                      ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
