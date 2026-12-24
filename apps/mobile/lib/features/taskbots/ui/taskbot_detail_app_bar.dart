part of 'taskbot_detail_sheets.dart';

/// 智能体详情页悬浮顶栏：对齐 SessionDetailScaffold / BotGroupDetailAppBar 三段胶囊结构，右侧上限 2 按钮。
class TaskBotDetailAppBar extends StatelessWidget
    implements PreferredSizeWidget {
  const TaskBotDetailAppBar({
    super.key,
    required this.bot,
    required this.avatarStateKey,
    this.heartbeatEnabled = false,
    this.heartbeatRunning = false,
    this.heartbeatEveryMinutes,
    this.scheduleSummary,
    this.canClearChat = false,
    this.onOpenSessionList,
    this.onScrollToTop,
    required this.onAvatarTap,
    required this.onOpenWorklogs,
    required this.onOpenBrain,
    required this.onOpenHeartbeat,
    required this.onOpenSchedules,
    required this.onOpenFiles,
    required this.onOpenAvatarPicker,
    this.onTogglePin,
    this.onOpenSettings,
    this.onOpenAvatarStates,
    this.onOpenWebhook,
    required this.onClearChat,
    this.showCenterSlot = true,
    this.showEdgeFade = true,
    this.centerMode = TaskBotHeaderMode.compact,
  });

  final TaskBotModel bot;
  final String avatarStateKey;
  final bool heartbeatEnabled;
  final bool heartbeatRunning;
  final int? heartbeatEveryMinutes;
  final TaskBotScheduleSummary? scheduleSummary;
  final bool canClearChat;
  final VoidCallback? onOpenSessionList;
  final VoidCallback? onScrollToTop;
  final VoidCallback onAvatarTap;
  final VoidCallback onOpenWorklogs;
  final VoidCallback onOpenBrain;
  final VoidCallback onOpenHeartbeat;
  final VoidCallback onOpenSchedules;
  final VoidCallback onOpenFiles;
  final VoidCallback onOpenAvatarPicker;
  final VoidCallback? onTogglePin;
  final VoidCallback? onOpenSettings;
  final VoidCallback? onOpenAvatarStates;
  final VoidCallback? onOpenWebhook;
  final VoidCallback onClearChat;
  final bool showCenterSlot;
  final bool showEdgeFade;
  final TaskBotHeaderMode centerMode;

  @override
  Size get preferredSize =>
      const Size.fromHeight(AppFloatingStyle.toolbarHeight);

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final canPop = Navigator.canPop(context);
    final Widget? leadingControl = onOpenSessionList != null
        ? IconButton(
            key: const ValueKey('taskbot-open-drawer-button'),
            tooltip: sessionMenuLabel(context),
            onPressed: onOpenSessionList,
            icon: const SessionMenuIcon(),
          )
        : (canPop ? const BackButton() : null);

    return AppBar(
      automaticallyImplyLeading: false,
      centerTitle: true,
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      toolbarHeight: AppFloatingStyle.toolbarHeight,
      systemOverlayStyle: AppSystemUi.overlayStyleFor(tokens),
      leadingWidth: leadingControl == null
          ? 0
          : AppFloatingStyle.navigationInset +
                AppFloatingStyle.controlHeight +
                AppFloatingStyle.groupGap,
      titleSpacing: 0,
      flexibleSpace: showEdgeFade
          ? const SizedBox.expand(
              child: AppFloatingEdgeFade(key: ValueKey('taskbot-app-bar-fade')),
            )
          : null,
      leading: leadingControl == null
          ? null
          : Padding(
              padding: const EdgeInsets.only(
                left: AppFloatingStyle.navigationInset,
              ),
              child: Align(
                alignment: Alignment.centerLeft,
                child: AppFloatingSurface(
                  key: const ValueKey('taskbot-floating-menu-surface'),
                  circular: true,
                  child: SizedBox.square(
                    dimension: AppFloatingStyle.controlHeight,
                    child: Center(child: leadingControl),
                  ),
                ),
              ),
            ),
      title: showCenterSlot
          ? TaskBotCenterStageSlot(
              key: const ValueKey('taskbot-floating-title-surface'),
              bot: bot,
              avatarStateKey: avatarStateKey,
              mode: centerMode,
              onTap: onAvatarTap,
              onLongPressAvatarPicker: onOpenAvatarPicker,
            )
          : null,
      actions: [
        Padding(
          padding: const EdgeInsets.only(
            left: AppFloatingStyle.groupGap,
            right: AppFloatingStyle.navigationInset,
          ),
          child: Center(
            child: AppFloatingSurface(
              key: const ValueKey('taskbot-floating-actions-surface'),
              child: SizedBox(
                height: AppFloatingStyle.controlHeight,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      key: const ValueKey('taskbot-worklogs-button'),
                      tooltip: context.tr('工作流水'),
                      onPressed: onOpenWorklogs,
                      icon: const Icon(Icons.assignment_outlined),
                    ),
                    IconButton(
                      key: const ValueKey('taskbot-more-menu-button'),
                      tooltip: context.tr('更多操作'),
                      onPressed: () => unawaited(
                        showTaskBotActionsSheet(
                          context,
                          bot: bot,
                          heartbeatEnabled: heartbeatEnabled,
                          heartbeatRunning: heartbeatRunning,
                          heartbeatEveryMinutes: heartbeatEveryMinutes,
                          scheduleSummary: scheduleSummary,
                          canClearChat: canClearChat,
                          onOpenBrain: onOpenBrain,
                          onOpenHeartbeat: onOpenHeartbeat,
                          onOpenSchedules: onOpenSchedules,
                          onOpenFiles: onOpenFiles,
                          onOpenAvatarPicker: onOpenAvatarPicker,
                          onTogglePin: onTogglePin,
                          onOpenSettings: onOpenSettings,
                          onOpenAvatarStates: onOpenAvatarStates,
                          onOpenWebhook: onOpenWebhook,
                          onClearChat: onClearChat,
                        ),
                      ),
                      icon: Stack(
                        clipBehavior: Clip.none,
                        children: [
                          const Icon(Icons.more_vert_rounded),
                          const Positioned(
                            right: -1,
                            top: -1,
                            child: BrowserDot(),
                          ),
                          if (BrowserScope.of(context)?.showCard != true &&
                              (((scheduleSummary ?? bot.scheduleSummary)
                                              ?.runningCount ??
                                          0) >
                                      0 ||
                                  heartbeatRunning))
                            Positioned(
                              right: -1,
                              top: -1,
                              child: Container(
                                key: const ValueKey('taskbot-more-running-dot'),
                                width: 6,
                                height: 6,
                                decoration: BoxDecoration(
                                  color: tokens.primary,
                                  shape: BoxShape.circle,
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
        ),
      ],
    );
  }
}
