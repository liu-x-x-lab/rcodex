import '../di/app_scope.dart';
import '../routing/app_router.dart';
import '../features/schedules/state/schedules_list_controller.dart';
import '../widgets/target_controller_state.dart';
import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_task.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../theme/app_theme_tokens.dart';
import 'schedule_task_screen.dart';
import 'schedule_run_screen.dart';
import 'schedule_editor_screen.dart';

class SchedulesScreen extends StatefulWidget {
  const SchedulesScreen({super.key, required this.repository});
  final ScheduleRepository repository;
  @override
  State<SchedulesScreen> createState() => _SchedulesScreenState();
}

class _SchedulesScreenState extends State<SchedulesScreen>
    with
        SingleTickerProviderStateMixin,
        TargetControllerState<SchedulesScreen, SchedulesListController> {
  @override
  Object identityOf(SchedulesScreen page) => (page.repository,);
  @override
  SchedulesListController createController() => SchedulesListController(
    repository: widget.repository,
    binding: AppScope.read(context).binding,
  );
  late final TabController _tabController;
  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
  }

  @override
  void didUpdateWidget(SchedulesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.repository != widget.repository) _tabController.index = 0;
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _open(Widget page) async {
    final controller = this.controller;
    final result = await AppRouter.pushPage<Object?>(context, (_) => page);
    if (!mounted || !controller.active) return;
    controller.invalidateTabs();
    if (page is ScheduleEditorScreen && result is ScheduledTask) {
      await _open(
        ScheduleTaskScreen(repository: widget.repository, taskId: result.id),
      );
    } else {
      await controller.load();
    }
  }

  @override
  Widget buildPage(BuildContext context, SchedulesListController controller) {
    final count = controller.tab == 0
        ? controller.tasks.length
        : controller.runs.length;
    final filters = controller.tab == 0
        ? {
            '': AppText.current('全部'),
            'active': AppText.current('已启用'),
            'paused': AppText.current('已暂停'),
            'disabled': AppText.current('已停用'),
            'expired': AppText.current('已到期'),
          }
        : {
            '': AppText.current('全部'),
            'running': AppText.current('执行中'),
            'succeeded': AppText.current('已完成'),
            'failed': AppText.current('失败'),
            'needs_attention': AppText.current('需处理'),
            'queued': AppText.current('排队中'),
            'waiting_session': AppText.current('等待会话'),
            'cancelled': AppText.current('已取消'),
            'skipped_busy': AppText.current('已跳过'),
          };
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('定时任务')),
        actions: [
          IconButton(
            tooltip: AppText.current('刷新'),
            onPressed: controller.loading ? null : () => controller.load(),
            icon: const Icon(Icons.refresh_rounded),
          ),
          IconButton(
            tooltip: AppText.current('新建任务'),
            onPressed: () =>
                _open(ScheduleEditorScreen(repository: widget.repository)),
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        // 翻页阅读时保留列表；首屏才自动刷新，避免滚动被重置或页边界混乱。
        enabled:
            count <= 50 &&
            (!controller.scroll.hasClients || controller.scroll.offset < 40),
        onRefresh: () async {
          if (!controller.scroll.hasClients || controller.scroll.offset < 40) {
            await controller.load();
          }
        },
        child: SafeArea(
          top: false,
          child: LayoutBuilder(
            builder: (context, bounds) {
              final gutter = ((bounds.maxWidth - 680) / 2).clamp(
                16.0,
                double.infinity,
              );
              final tokens = context.appThemeTokens;
              return Column(
                children: [
                  Padding(
                    padding: EdgeInsets.fromLTRB(gutter, 8, gutter, 8),
                    child: TabBar(
                      controller: _tabController,
                      onTap: controller.switchTab,
                      labelColor: tokens.textPrimary,
                      unselectedLabelColor: tokens.textMuted,
                      labelStyle: ScheduleType.section(
                        context,
                      ).copyWith(height: 1.25),
                      unselectedLabelStyle: ScheduleType.body(
                        context,
                      ).copyWith(height: 1.25),
                      indicatorColor: tokens.primary,
                      indicatorWeight: 2.5,
                      indicatorSize: TabBarIndicatorSize.label,
                      dividerColor: Colors.transparent,
                      tabs: [
                        for (final label in [
                          AppText.current('任务'),
                          AppText.current('执行记录'),
                        ])
                          Tab(
                            height:
                                MediaQuery.textScalerOf(context).scale(1) > 1.3
                                ? 76
                                : 48,
                            child: Text(
                              label,
                              textAlign: TextAlign.center,
                              maxLines: 2,
                            ),
                          ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: RefreshIndicator(
                      onRefresh: () => controller.load(),
                      child: ListView.builder(
                        key: ValueKey('schedule-list-${controller.tab}'),
                        controller: controller.scroll,
                        physics: const AlwaysScrollableScrollPhysics(),
                        keyboardDismissBehavior:
                            ScrollViewKeyboardDismissBehavior.onDrag,
                        padding: EdgeInsets.fromLTRB(gutter, 8, gutter, 24),
                        itemCount: count + 2,
                        itemBuilder: (context, index) {
                          if (index == 0) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                if (controller.tab == 0)
                                  TextField(
                                    controller: controller.searchController,
                                    style: ScheduleType.body(context),
                                    textInputAction: TextInputAction.search,
                                    decoration: InputDecoration(
                                      hintText: AppText.current('搜索任务'),
                                      fillColor: tokens.surface,
                                      prefixIcon: const Icon(
                                        Icons.search_rounded,
                                        size: 20,
                                      ),
                                      suffixIcon: IconButton(
                                        tooltip: AppText.current('搜索'),
                                        icon: const Icon(
                                          Icons.arrow_forward_rounded,
                                          size: 20,
                                        ),
                                        onPressed: () {
                                          controller.search = controller
                                              .searchController
                                              .text
                                              .trim();
                                          FocusScope.of(context).unfocus();
                                          controller.reset();
                                        },
                                      ),
                                    ),
                                    onSubmitted: (value) {
                                      controller.search = value.trim();
                                      controller.reset();
                                    },
                                  ),
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        controller.tab == 0
                                            ? scheduleLocalized(
                                                '${controller.total} 项任务',
                                                '${controller.total} tasks',
                                              )
                                            : scheduleLocalized(
                                                '${controller.total} 次执行',
                                                '${controller.total} runs',
                                              ),
                                        style: ScheduleType.meta(context),
                                      ),
                                    ),
                                    Flexible(
                                      child: Align(
                                        alignment: Alignment.centerRight,
                                        child: TextButton.icon(
                                          key: const ValueKey(
                                            'schedule-status-filter',
                                          ),
                                          style: TextButton.styleFrom(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 12,
                                              vertical: 8,
                                            ),
                                            foregroundColor:
                                                controller.filter.isEmpty
                                                ? tokens.textSecondary
                                                : tokens.primary,
                                            textStyle: ScheduleType.secondary(
                                              context,
                                            ),
                                          ),
                                          onPressed: () async {
                                            final tab = controller.tab;
                                            final selected =
                                                await chooseScheduleValue(
                                                  context,
                                                  title: AppText.current(
                                                    '筛选状态',
                                                  ),
                                                  choices: filters,
                                                  selected: controller.filter,
                                                );
                                            if (!mounted ||
                                                selected == null ||
                                                tab != controller.tab ||
                                                selected == controller.filter) {
                                              return;
                                            }
                                            controller.filter = selected;
                                            controller.reset();
                                          },
                                          icon: const Icon(
                                            Icons.tune_rounded,
                                            size: 18,
                                          ),
                                          label: Text(
                                            filters[controller.filter] ??
                                                AppText.current('全部'),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                SizedBox(
                                  height: 2,
                                  child: controller.loading
                                      ? const LinearProgressIndicator(
                                          minHeight: 2,
                                        )
                                      : null,
                                ),
                                if (controller.error != null)
                                  ScheduleHint(
                                    controller.error!,
                                    error: true,
                                    onRetry: () => controller.load(),
                                  ),
                                const SizedBox(height: 12),
                              ],
                            );
                          }
                          if (index == count + 1) {
                            return count == 0 &&
                                    !controller.loading &&
                                    controller.error == null
                                ? ScheduleSection(
                                    children: [
                                      ScheduleHint(
                                        controller.tab == 0
                                            ? (controller.search.isNotEmpty ||
                                                      controller
                                                          .filter
                                                          .isNotEmpty
                                                  ? AppText.current(
                                                      '没有符合条件的任务。',
                                                    )
                                                  : AppText.current(
                                                      '还没有定时任务，点击右上角创建。',
                                                    ))
                                            : AppText.current('暂无执行记录。'),
                                      ),
                                    ],
                                  )
                                : controller.nextOffset < controller.total
                                ? TextButton(
                                    onPressed: controller.loading
                                        ? null
                                        : () => controller.load(more: true),
                                    child: Text(AppText.current('加载更多')),
                                  )
                                : const SizedBox(height: 8);
                          }
                          final item = index - 1;
                          return controller.tab == 0
                              ? ScheduleTaskTile(
                                  task: controller.tasks[item],
                                  onTap: () => _open(
                                    ScheduleTaskScreen(
                                      repository: widget.repository,
                                      taskId: controller.tasks[item].id,
                                    ),
                                  ),
                                )
                              : ScheduleRunTile(
                                  run: controller.runs[item],
                                  onTap: () => _open(
                                    ScheduleRunScreen(
                                      repository: widget.repository,
                                      runId: controller.runs[item].id,
                                    ),
                                  ),
                                );
                        },
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
