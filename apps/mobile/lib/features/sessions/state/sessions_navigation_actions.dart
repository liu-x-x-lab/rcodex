part of 'sessions_shell_controller.dart';

extension SessionsNavigationActions on SessionsShellController {
  Future<void> openTaskBotDetail(
    TaskBotModel bot, {
    bool refreshCatalog = true,
  }) async {
    final alreadyActive =
        home.selectedTaskBot?.id == bot.id &&
        home.selectedBotGroup == null &&
        home.restoringMainTarget == null &&
        !home.sessionCreateDraftOpen;
    if (alreadyActive) {
      if (home.selectedTaskBot != bot) {
        _change(() => home.selectedTaskBot = bot);
      }
      _view.closeDrawer();
      if (refreshCatalog) unawaited(catalog.loadBots());
      return;
    }
    _change(() {
      home.restoringMainTarget = null;
      creation.abandonAttachments();
      home.sessionCreateDraftOpen = false;
      home.selectedTaskBot = bot;
      home.selectedBotGroup = null;
    });
    unawaited(
      home.persistMainTarget(
        input.namespaceId,
        LastActiveMainTarget.taskbot(bot),
      ),
    );
    _view.closeDrawer();
    if (refreshCatalog) unawaited(catalog.loadBots());
  }

  void applyTaskBotSnapshot(String botId, TaskBotInteractionSnapshot snapshot) {
    if (!active) return;
    catalog.applySnapshot(botId, snapshot);
    if (home.selectedTaskBot?.id == botId) {
      _change(
        () => home.selectedTaskBot = SessionsDrawerCatalogController.updateBot(
          home.selectedTaskBot!,
          snapshot,
        ),
      );
    }
  }

  Future<void> openBotGroupDetail(
    BotGroupModel group, {
    bool refreshCatalog = true,
  }) async {
    final alreadyActive =
        home.selectedBotGroup?.id == group.id &&
        home.selectedTaskBot == null &&
        home.restoringMainTarget == null &&
        !home.sessionCreateDraftOpen;
    if (alreadyActive) {
      if (home.selectedBotGroup != group) {
        _change(() => home.selectedBotGroup = group);
      }
      _view.closeDrawer();
      if (refreshCatalog) unawaited(catalog.loadGroups());
      return;
    }
    _change(() {
      home.restoringMainTarget = null;
      creation.abandonAttachments();
      home.sessionCreateDraftOpen = false;
      home.selectedTaskBot = null;
      home.selectedBotGroup = group;
    });
    unawaited(
      home.persistMainTarget(
        input.namespaceId,
        LastActiveMainTarget.botgroup(group),
      ),
    );
    _view.closeDrawer();
    if (refreshCatalog) unawaited(catalog.loadGroups());
  }

  Future<void> openSession(RemoteSessionModel session) async {
    _change(() {
      home.restoringMainTarget = null;
      creation.abandonAttachments();
      home.sessionCreateDraftOpen = false;
      home.selectedTaskBot = null;
      home.selectedBotGroup = null;
    });
    home.markSessionInteraction(session.id);
    _view.closeDrawer();
  }

  Future<void> openSessionById(String sessionId) async {
    final feed = home;
    var target = home.sessions.cast<RemoteSessionModel?>().firstWhere(
      (item) => item?.id == sessionId,
      orElse: () => null,
    );
    if (target == null) {
      try {
        target = await gatewayApi.fetchSession(input.config, sessionId);
        if (!feed.active) return;
        if (target.isInternalManaged) return;
        if (active) {
          home.upsertSession(target);
        }
      } catch (_) {
        target = null;
      }
    }
    if (!active || !feed.active) return;
    if (target == null) {
      _view.sessionMissing();
      return;
    }
    await openSession(target);
  }

  void openSessionFromEdge(RemoteSessionModel session) {
    _change(() {
      home.restoringMainTarget = null;
      creation.abandonAttachments();
      home.sessionCreateDraftOpen = false;
      home.selectedTaskBot = null;
      home.selectedBotGroup = null;
    });
    home.markSessionInteraction(session.id);
  }

  void _scheduleRequestedSessionOpen() {
    _scheduler.addPostFrameCallback((_) {
      if (active) {
        _applyRequestedSessionOpen();
      }
    });
  }

  void _applyRequestedSessionOpen() {
    final requestId = input.requestedSessionRequestId;
    if (requestId <= _handledSessionOpenRequestId) {
      return;
    }
    final targetId = input.requestedSessionId?.trim() ?? '';
    if (targetId.isEmpty) {
      _handledSessionOpenRequestId = requestId;
      return;
    }

    final route = AppRouter.sessionTarget(
      input.namespaceId,
      input.requestedTargetKind,
      targetId,
    );
    if (route.kind != AppRouteKind.session) {
      _handledSessionOpenRequestId = requestId;
      unawaited(_openCatalogTarget(route, requestId));
      return;
    }
    _openingCatalogRequestId = null;

    for (final session in home.sessions) {
      if (session.id == targetId && !session.isHidden) {
        _handledSessionOpenRequestId = requestId;
        final alreadyActive =
            home.selectedSessionId == session.id &&
            home.selectedTaskBot == null &&
            home.selectedBotGroup == null &&
            home.restoringMainTarget == null &&
            !home.sessionCreateDraftOpen;
        if (alreadyActive) {
          _view.closeDrawer();
          return;
        }
        // 通知或深链与列表点击一致：退出草稿视图，但保留本地输入。
        unawaited(openSession(session));
        return;
      }
    }
    if (home.loading) {
      return;
    }

    _handledSessionOpenRequestId = requestId;
    _view.unavailable(AppRouteKind.session);
  }

  Future<void> _openCatalogTarget(AppRouteTarget route, int requestId) async {
    final selectedCatalog = catalog;
    final hasCachedMatch = route.kind == AppRouteKind.botgroup
        ? home.selectedBotGroup?.id == route.targetId &&
            home.selectedTaskBot == null
        : home.selectedTaskBot?.id == route.targetId &&
            home.selectedBotGroup == null;
    if (hasCachedMatch) {
      // 当前已停留在目标群/智能体时保留页面与滚动状态，仅后台静默刷新增量。
      _openingCatalogRequestId = null;
      _view.closeDrawer();
      unawaited(
        route.kind == AppRouteKind.botgroup
            ? selectedCatalog.loadGroups()
            : selectedCatalog.loadBots(),
      );
      return;
    }

    // 目标已存在于本地目录缓存或详情热缓存时直接同步切换（零骨架帧），后台静默同步列表。
    final cachedTarget = route.kind == AppRouteKind.botgroup
        ? selectedCatalog.groups
              .where((g) => g.id == route.targetId)
              .firstOrNull ??
            _dependencies.botGroupDetailCache
                .get(input.config.baseUrl, input.namespaceId, route.targetId)
                ?.group
        : selectedCatalog.bots
              .where((b) => b.id == route.targetId)
              .firstOrNull;
    if (cachedTarget is BotGroupModel) {
      _openingCatalogRequestId = null;
      await openBotGroupDetail(cachedTarget);
      return;
    }
    if (cachedTarget is TaskBotModel) {
      _openingCatalogRequestId = null;
      await openTaskBotDetail(cachedTarget);
      return;
    }

    _change(() {
      _openingCatalogRequestId = requestId;
      home.selectedTaskBot = null;
      home.selectedBotGroup = null;
    });

    try {
      var result = route.kind == AppRouteKind.botgroup
          ? await selectedCatalog.findGroupResult(route.targetId)
          : await selectedCatalog.findBotResult(route.targetId);
      if (!active ||
          selectedCatalog != catalog ||
          requestId != input.requestedSessionRequestId) {
        return;
      }
      // 冷启动时局域网探测/隧道可能尚未就绪，遇瞬时加载失败延迟重试一次，避免误报已移除。
      if (result.item == null && result.loadFailed) {
        await Future<void>.delayed(const Duration(milliseconds: 800));
        if (!active ||
            selectedCatalog != catalog ||
            requestId != input.requestedSessionRequestId) {
          return;
        }
        result = route.kind == AppRouteKind.botgroup
            ? await selectedCatalog.findGroupResult(route.targetId)
            : await selectedCatalog.findBotResult(route.targetId);
        if (!active ||
            selectedCatalog != catalog ||
            requestId != input.requestedSessionRequestId) {
          return;
        }
      }

      if (result.item case final BotGroupModel group) {
        _openingCatalogRequestId = null;
        await openBotGroupDetail(group, refreshCatalog: false);
        return;
      }
      if (result.item case final TaskBotModel bot) {
        _openingCatalogRequestId = null;
        await openTaskBotDetail(bot, refreshCatalog: false);
        return;
      }

      _openingCatalogRequestId = null;
      final stillShowingCached = route.kind == AppRouteKind.botgroup
          ? home.selectedBotGroup?.id == route.targetId
          : home.selectedTaskBot?.id == route.targetId;
      if (result.loadFailed) {
        if (!stillShowingCached) {
          home.fallbackToDefaultAfterFailedOpen();
        }
        _view.catalogLoadFailed(route.kind);
      } else {
        if (stillShowingCached) {
          _change(() {
            if (route.kind == AppRouteKind.botgroup) {
              home.selectedBotGroup = null;
            } else {
              home.selectedTaskBot = null;
            }
          });
        }
        home.fallbackToDefaultAfterFailedOpen();
        _view.unavailable(route.kind);
      }
    } finally {
      if (active && _openingCatalogRequestId == requestId) {
        _change(() => _openingCatalogRequestId = null);
      }
    }
  }

  void exitDemoMode() {
    DemoModeConfig.setDemoActive(false);
    _dependencies.demoGateway.reset();
    input.onNamespaceChanged(null);
  }

  void ensureRailData() {
    if (_drawerOpened) return;
    // 展开直接进入常驻列表，复用抽屉的节流窗口，避免旋转重复拉取。
    final now = DateTime.now();
    if (!shouldRefreshSessionDrawer(
      lastRefreshAt: _lastDrawerRefreshAt,
      now: now,
    )) {
      return;
    }
    _lastDrawerRefreshAt = now;
    final tab = resolveContextDrawerTab(
      selectedTaskBot: home.selectedTaskBot,
      selectedBotGroup: home.selectedBotGroup,
    );
    if (activeDrawerTab != tab) _change(() => activeDrawerTab = tab);
    unawaited(catalog.loadUsage(forceRefresh: true));
    unawaited(catalog.loadBots());
    unawaited(catalog.loadGroups());
  }

  void handleSessionDrawerChanged(bool isOpened) {
    if (_view.split) {
      _drawerOpened = false;
      return;
    }
    if (isOpened != _drawerOpened) {
      _drawerOpened = isOpened;
      // 统一在抽屉态真正翻转时触发轻量触觉，避免点按钮/半拉回弹重复或误震。
      if (isOpened) {
        AppHaptics.confirm();
        final targetTab = resolveContextDrawerTab(
          selectedTaskBot: home.selectedTaskBot,
          selectedBotGroup: home.selectedBotGroup,
        );
        if (activeDrawerTab != targetTab) {
          _change(() => activeDrawerTab = targetTab);
        }
      } else {
        AppHaptics.tick();
        if (hidden.managing && !hidden.deleting) {
          hidden.exit();
        }
      }
    }
    if (isOpened) {
      final now = DateTime.now();
      if (!shouldRefreshSessionDrawer(
        lastRefreshAt: _lastDrawerRefreshAt,
        now: now,
      )) {
        return;
      }

      _lastDrawerRefreshAt = now;
      // 侧栏先展示现有数据；会话、智能体与协作群在后台对账，避免打开动画等待网络。
      unawaited(creation.ensureCreationMetadataLoaded());
      unawaited(home.loadSessions());
      unawaited(catalog.loadUsage(forceRefresh: true));
      unawaited(catalog.loadBots());
      unawaited(catalog.loadGroups());
      return;
    }

    if (hidden.managing && !hidden.deleting) {
      hidden.exit();
    }
  }

  void selectTab(DrawerCategoryTab tab) {
    if (activeDrawerTab == DrawerCategoryTab.sessions &&
        hidden.managing &&
        !hidden.deleting) {
      hidden.exit();
    }
    _change(() => activeDrawerTab = tab);
  }

  Future<void> refreshAllDrawerLists() async {
    AppHaptics.tick();
    await Future.wait([
      home.loadSessions(),
      catalog.loadBots(),
      catalog.loadGroups(),
    ]);
  }
}
