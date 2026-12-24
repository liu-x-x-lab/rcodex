part of 'session_detail_scaffold_view.dart';

extension _SessionBars on _SessionDetailScaffoldState {
  Widget _bottomBar(
    BuildContext context,
    SessionSubagentSnapshotModel? displaySnapshot,
  ) {
    final showSubagentPanel =
        displaySnapshot != null && !displaySnapshot.isEmpty;
    return RepaintBoundary(
      child: Padding(
        padding: EdgeInsets.only(bottom: AppSystemUi.bottomSafeInset(context)),
        child: FloatingDockMeasurer(
          onHeightChanged: _handleDockHeightChanged,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const BrowserCard(),
              if (showSubagentPanel)
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    AppLayoutTokens.spaceLg,
                    0,
                    AppLayoutTokens.spaceLg,
                    6,
                  ),
                  child: SessionSubagentFloatingPanel(
                    snapshot: displaySnapshot,
                    onRevealAgent:
                        widget.loading ||
                            (widget.errorMessage != null &&
                                widget.conversationRows.isEmpty)
                        ? null
                        : (agent) => widget.positionController.revealAgent
                              ?.call(agent.id),
                    gatewayConfig: widget.gatewayConfig,
                    sessionId: widget.sessionId,
                    namespaceId: widget.namespaceId,
                    liveEvents: widget.subagentLiveEvents,
                  ),
                ),
              // 问答已内联在时间线中，此处只为待处理授权保留固定入口条，确保随时可完成授权动作。
              if (widget.pendingApprovalCount > 0)
                PendingActionBar(
                  approvalCount: widget.pendingApprovalCount,
                  inputRequestCount: 0,
                  onTap: widget.onOpenPendingActions,
                ),
              ListenableBuilder(
                listenable: widget.attachments ?? widget.inputController,
                builder: (context, _) => SessionInputBar(
                  turnElapsed: widget.turnElapsed,
                  controller: widget.inputController,
                  enabled:
                      widget.canSubmitFollowUp &&
                      widget.attachments?.picking != true,
                  submitting: widget.submittingPrompt,
                  canInterrupt: widget.canInterruptTurn,
                  interrupting: widget.showInterruptProgress,
                  statusText: widget.statusText,
                  elapsedText: widget.elapsedText,
                  elapsedClock: widget.elapsedClock,
                  elapsedTextAt: widget.elapsedTextAt,
                  runtimeConfigControl: widget.runtimeConfigControl,
                  permissionControl: widget.permissionControl,
                  fastModeActive: widget.fastModeActive,
                  ultraModeActive: widget.ultraModeActive,
                  mascotState: widget.mascotState,
                  actionLabel: widget.inputActionLabel,
                  onSubmit: widget.onSubmitFollowUp,
                  onInterrupt: widget.onInterruptTurn,
                  pendingAttachments:
                      widget.attachments?.pendingAttachments ??
                      widget.pendingAttachments,
                  pendingWorkspaceFileRefs: widget.session.isAssistant
                      ? const []
                      : widget.attachments?.pendingWorkspaceFileRefs ??
                            widget.pendingWorkspaceFileRefs,
                  pickingAttachment:
                      widget.attachments?.picking ?? widget.pickingAttachment,
                  onOpenAddMenu: widget.onOpenAddActions,
                  onOpenAddMenuWithContext: widget.onOpenAddActionsWithContext,
                  onRemoveAttachment: widget.onRemoveAttachment,
                  onRemoveWorkspaceFileRef: widget.onRemoveWorkspaceFileRef,
                  applyBottomSafeInset: false,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  AppBar _appBar(BuildContext context) {
    final tokens = context.appThemeTokens;
    final searchToolbar = widget.searchToolbar;
    final onOpenSessionList = widget.onOpenSessionList;
    final title = widget.title;
    final workspaceBranch = widget.workspaceBranch;
    final onScrollToTop = widget.onScrollToTop;
    final titleAccessory = widget.titleAccessory;
    final onSearchMessages = widget.onSearchMessages;
    final onOpenActions = widget.onOpenActions;
    final statusBarStyle = AppSystemUi.overlayStyleFor(tokens);
    return AppBar(
      key: const ValueKey('session-floating-app-bar'),
      automaticallyImplyLeading: false,
      toolbarHeight: _sessionToolbarHeight,
      centerTitle: false,
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      shadowColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      systemOverlayStyle: statusBarStyle,
      flexibleSpace: SizedBox.expand(
        // AppBar 会给 flexibleSpace 松散的高度约束，必须显式铺满，
        // 否则无子节点的 DecoratedBox 会收缩成 0 高度而完全不绘制。
        child: DecoratedBox(
          key: const ValueKey('session-app-bar-fade'),
          decoration: BoxDecoration(
            gradient: AppFloatingStyle.edgeFade(tokens).gradient,
          ),
        ),
      ),
      leadingWidth: 68,
      leading: searchToolbar != null || onOpenSessionList == null
          ? null
          : Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
              child: AppFloatingSurface(
                key: const ValueKey('session-floating-menu-surface'),
                circular: true,
                child: IconButton(
                  tooltip: sessionMenuLabel(context),
                  onPressed: onOpenSessionList,
                  icon: const SessionMenuIcon(),
                ),
              ),
            ),
      titleSpacing: searchToolbar == null ? 0 : 12,
      title: searchToolbar == null
          ? Align(
              // 标题紧邻左侧会话按钮，短标题紧凑收缩，长标题自适应占满中间可用宽度并保留右侧呼吸间距。
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(right: 8),
                child: AppFloatingSurface(
                  key: const ValueKey('session-floating-title-surface'),
                  child: Tooltip(
                    message: (workspaceBranch?.trim().isNotEmpty ?? false)
                        ? '$title\n${workspaceBranch!.trim()}'
                        : title,
                    child: Semantics(
                      button: true,
                      label: context.tr('回到顶部'),
                      child: InkWell(
                        key: const ValueKey('session-app-bar-scroll-target'),
                        onTap: onScrollToTop,
                        borderRadius: BorderRadius.circular(999),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          child: Align(
                            widthFactor: 1,
                            child: _buildTitleContent(context, tokens),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : AppFloatingSurface(
              key: const ValueKey('session-floating-search-surface'),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(999),
                  child: searchToolbar,
                ),
              ),
            ),
      actions: searchToolbar != null
          ? const []
          : [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 8, 12, 8),
                child: KeyedSubtree(
                  key: widget.actionsAnchor,
                  child: AppFloatingSurface(
                    key: const ValueKey('session-floating-actions-surface'),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ?titleAccessory,
                        if (onSearchMessages != null)
                          CompactAppBarIconButton(
                            tooltip: context.tr('搜索当前会话'),
                            onPressed: onSearchMessages,
                            icon: Icons.search_rounded,
                          ),
                        Stack(
                          clipBehavior: Clip.none,
                          children: [
                            CompactAppBarIconButton(
                              tooltip: context.tr('更多操作'),
                              onPressed: onOpenActions,
                              icon: Icons.more_vert_rounded,
                            ),
                            const Positioned(
                              right: 6,
                              top: 6,
                              child: BrowserDot(),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
    );
  }

  Widget _buildTitleContent(BuildContext context, AppThemeTokens tokens) {
    final branch = widget.workspaceBranch?.trim();
    final titleStyle = Theme.of(context).textTheme.titleSmall?.copyWith(
      color: tokens.textPrimary,
      fontWeight: FontWeight.w600,
      height: branch != null && branch.isNotEmpty ? 1.15 : null,
    );
    final titleText = Text(
      widget.title,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: titleStyle,
    );
    if (branch == null || branch.isEmpty) {
      return titleText;
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        titleText,
        const SizedBox(height: 1),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.account_tree_outlined,
              size: 11,
              color: tokens.textSecondary,
            ),
            const SizedBox(width: 3),
            Flexible(
              child: Text(
                branch,
                key: const ValueKey('session-app-bar-git-branch'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontSize: 11,
                  height: 1.15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _jumpButton(BuildContext context) => LayoutBuilder(
    builder: (context, bodyConstraints) {
      final keyboardOpen = SessionKeyboardVisibilityScope.maybeOf(context);
      return ListenableBuilder(
        listenable: Listenable.merge([
          widget.positionController,
          _dockHeightNotifier,
        ]),
        builder: (context, child) {
          final dockHeight =
              _dockHeightNotifier.value + AppSystemUi.bottomSafeInset(context);
          final remainingHeight = bodyConstraints.maxHeight - dockHeight;
          final narrowKeyboard = keyboardOpen && remainingHeight < 220;

          final posController = widget.positionController;
          double distanceToBottom = 0;
          if (posController.scrollController.hasClients) {
            final pos = posController.scrollController.position;
            if (pos.hasContentDimensions && pos.hasPixels) {
              distanceToBottom = (pos.maxScrollExtent - pos.pixels)
                  .clamp(0.0, double.infinity)
                  .toDouble();
            }
          }
          if (!posController.showScrollToLatest || distanceToBottom <= 40) {
            _jumpButtonVisible = false;
          } else if (!_jumpButtonVisible && distanceToBottom > 160) {
            _jumpButtonVisible = true;
          }

          final show = _jumpButtonVisible && !narrowKeyboard;
          return IgnorePointer(
            ignoring: !show,
            child: AnimatedSlide(
              offset: show ? Offset.zero : const Offset(0, 1.4),
              duration: AppMotion.resolve(context, AppMotion.standard),
              curve: AppMotion.enterCurve,
              child: AnimatedOpacity(
                opacity: show ? 1 : 0,
                duration: AppMotion.resolve(context, AppMotion.standard),
                child: child,
              ),
            ),
          );
        },
        child: AppFloatingJumpBottomButton(
          label: context.trCompact('回到最新'),
          onPressed: () {
            AppHaptics.tick();
            widget.positionController.scrollToLatest();
          },
        ),
      );
    },
  );
}
