part of 'sessions_shell_controller.dart';

extension SessionsConnection on SessionsShellController {
  GatewayConnectionPathSnapshot _matchingConnectionPath() {
    return _connectionPathTracker.matches(input.config)
        ? _connectionPathTracker.value
        : const GatewayConnectionPathSnapshot.unknown();
  }

  void _handleConnectionPathChanged() {
    final next = _matchingConnectionPath();
    if (identical(next, connectionPath) || !active) {
      return;
    }
    final previous = connectionPath;
    final now = DateTime.now();
    final shouldShowRelayNotice = shouldShowRelayConnectionNotice(
      previous: previous,
      next: next,
      lastShownAt: _lastRelayNoticeAt,
      now: now,
    );
    _change(() {
      connectionPath = next;
    });

    if (next.kind != GatewayConnectionPathKind.relay) {
      _relayNoticeGraceTimer?.cancel();
      _relayNoticeGraceTimer = null;
      _view.dismissRelay();
      if (next.kind == GatewayConnectionPathKind.lanDirect) {
        unawaited(p2pTunnel.stopIfConfigMatches(input.config));
      }
      return;
    }

    if (P2pTunnelService.supportsAutoTunnel(input.config)) {
      unawaited(p2pTunnel.ensureConnected(input.config));
    }

    final lifecycleState = _scheduler.lifecycleState;
    if (!shouldShowRelayNotice ||
        (lifecycleState != null &&
            lifecycleState != AppLifecycleState.resumed)) {
      return;
    }
    final noticeConfigIdentity = next.configIdentity;
    _relayNoticeGraceTimer?.cancel();
    _relayNoticeGraceTimer = Timer(
      SessionsShellController._relayNoticeGraceDuration,
      () {
        _relayNoticeGraceTimer = null;
        final currentLifecycle = _scheduler.lifecycleState;
        if (!active ||
            connectionPath.kind != GatewayConnectionPathKind.relay ||
            connectionPath.configIdentity != noticeConfigIdentity ||
            p2pTunnel.snapshot.isConnected ||
            (currentLifecycle != null &&
                currentLifecycle != AppLifecycleState.resumed)) {
          return;
        }
        final shownAt = DateTime.now();
        if (!shouldShowRelayConnectionNotice(
          previous: previous,
          next: connectionPath,
          lastShownAt: _lastRelayNoticeAt,
          now: shownAt,
        )) {
          return;
        }
        _lastRelayNoticeAt = shownAt;
        _view.showRelay();
      },
    );
  }

  bool get _shouldTrackP2pLifecycle =>
      P2pTunnelService.supportsAutoTunnel(input.config) &&
      (connectionPath.kind == GatewayConnectionPathKind.relay ||
          connectionPath.kind == GatewayConnectionPathKind.p2pDirect ||
          p2pTunnel.snapshot.isConnected);

  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      if (_shouldTrackP2pLifecycle) {
        p2pTunnel.handleAppPaused();
      }
      return;
    }
    if (state != AppLifecycleState.resumed) {
      return;
    }

    // App 回到前台说明用户已经重新建立交互上下文，立即尝试刷新桌面小组件与账号资料，
    // 避免小组件或个人头像/昵称停留在后台前的旧缓存状态。
    if (_shouldTrackP2pLifecycle) {
      unawaited(p2pTunnel.handleAppResumed(input.config));
    }
    unawaited(_gatewaySocket.reconnect());
    unawaited(_widgetRefreshService.refreshNow());
    unawaited(_dependencies.accountProfile.refreshIfStale(input.config));
    unawaited(home.loadSessions());
  }

  void _syncP2pTunnelLifecycle() {
    // 仅在已确认走 Relay 时才启动自动打洞，严禁在 unknown 态抢跑。
    if (P2pTunnelService.supportsAutoTunnel(input.config) &&
        connectionPath.kind == GatewayConnectionPathKind.relay) {
      unawaited(p2pTunnel.ensureConnected(input.config));
    } else if (connectionPath.kind == GatewayConnectionPathKind.lanDirect ||
        !P2pTunnelService.supportsAutoTunnel(input.config)) {
      unawaited(p2pTunnel.stopIfConfigMatches(input.config));
    }
  }

  void _handleP2pTunnelChanged() {
    final snapshot = p2pTunnel.snapshot;
    final nextState = snapshot.state;
    final prevState = _lastP2pTunnelState;
    if (!active) return;
    if (snapshot.configIdentity != null &&
        snapshot.configIdentity != p2pTunnel.identityFor(input.config)) {
      return;
    }
    _lastP2pTunnelState = nextState;
    if (nextState != prevState) {
      _change(() {});
    }
    final becameConnected =
        prevState != P2pTunnelState.connected &&
        nextState == P2pTunnelState.connected;
    final leftConnected =
        prevState == P2pTunnelState.connected &&
        nextState != P2pTunnelState.connected;
    if ((becameConnected &&
            connectionPath.kind != GatewayConnectionPathKind.lanDirect) ||
        leftConnected) {
      unawaited(_gatewaySocket.reconnect());
      if (detailGatewaySocket.hasActiveTarget) {
        unawaited(detailGatewaySocket.reconnect());
      }
      if (becameConnected) {
        unawaited(_widgetRefreshService.refreshNow());
      }
    }
  }

  void _bindSocket() {
    final generation = namespaceGeneration;
    final namespaceId = input.namespaceId;
    _socketStateSubscription?.cancel();
    _socketConnected = false;
    var socketDisconnected = false;
    _socketStateSubscription = _gatewaySocket.connectionState.listen((online) {
      if (!isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      final wasConnected = _socketConnected;
      _socketConnected = online;
      if (!online && wasConnected) {
        socketDisconnected = true;
      }
      if (online && !wasConnected) {
        if (socketDisconnected) {
          socketDisconnected = false;
          if (P2pTunnelService.supportsAutoTunnel(input.config) &&
              connectionPath.kind == GatewayConnectionPathKind.relay) {
            unawaited(p2pTunnel.handleNetworkReconnected(input.config));
          }
        }
        // 初次连通若首屏列表刚刚完成（3 秒内）则不重复发第一页请求；断线重连仍统一对账。
        final recentlyRefreshed =
            home.lastRefreshAt != null &&
            DateTime.now().difference(home.lastRefreshAt!) <
                const Duration(seconds: 3);
        if (!recentlyRefreshed) {
          unawaited(home.loadSessions());
        }
      }
    });
    // 列表只需要状态和通知，正文由详情连接接收，避免重复传输与解码。
    final stream = _gatewaySocket.connect(input.config, summaryOnly: true);
    _eventSubscription = stream.listen((event) {
      if (event.isInternalSessionEvent) return;
      if (!isCurrentNamespace(generation, namespaceId)) {
        return;
      }

      _widgetRefreshService.requestRefreshForEvent(event);
      _dependencies.apnsPush.sessionActivity(input.namespace, event);
      if (event.type == 'botgroup-update') {
        final deletedGroupId = event.payload?['groupId'];
        if (event.payload?['reason'] == 'deleted' &&
            deletedGroupId is String &&
            deletedGroupId.isNotEmpty) {
          home.handleBotGroupDeleted(deletedGroupId);
          return;
        }
        if (catalog.groupsLoaded) {
          unawaited(catalog.loadGroups());
        }
        return;
      }

      if (event.type == 'taskbot-update') {
        if (catalog.loadingBots && event.payload?['reason'] == 'pin') {
          catalog.pinRefreshQueued = true;
        }
        if (catalog.botsLoaded) {
          unawaited(catalog.loadBots());
        }
        return;
      }

      if (event.type == 'session-status' || event.type == 'session-finished') {
        final sessionJson = (event.payload?['session'] as Map?)
            ?.cast<String, dynamic>();
        if (sessionJson != null) {
          home.upsertSession(RemoteSessionModel.fromJson(sessionJson));
        }
        if (event.type == 'session-finished') {
          // 声音服务内部会做设置开关、通知权限和事件去重判断；
          // 这里不能再用页面可见性拦截，否则锁屏/后台时会话完成不会触发系统通知。
          unawaited(_soundCueService.playForEvent(event));
        }
        return;
      }

      if (event.type == 'input-requested') {
        unawaited(_soundCueService.playForEvent(event));
      }

      if (event.type == 'approval-requested' ||
          event.type == 'approval-resolved') {
        final approvalJson = (event.payload?['approval'] as Map?)
            ?.cast<String, dynamic>();
        if (approvalJson == null) {
          return;
        }

        final approval = ApprovalRequestModel.fromJson(approvalJson);
        if (event.type == 'approval-requested') {
          // 授权声音提醒需要覆盖后台和锁屏场景，前台弹窗仍只在页面可见时展示。
          unawaited(_soundCueService.playForEvent(event));
          _showForegroundApprovalAlert(
            approval,
            sessionId: event.sessionId ?? approval.sessionId,
          );
        } else {
          _foregroundApprovalAlertService.clearAlert(approval.id);
          if (active) _change(() {});
        }
      }
    });
  }

  bool approvalStillPending(String sessionId, String approvalId) =>
      _foregroundApprovalAlertService.hasAlert(sessionId, approvalId);

  void _showForegroundApprovalAlert(
    ApprovalRequestModel approval, {
    required String sessionId,
  }) {
    if (!_foregroundApprovalAlertService.shouldAlert(approval)) {
      return;
    }

    if (!_view.routeVisible) {
      return;
    }

    _foregroundApprovalAlertService.markAlerted(
      approval.id,
      sessionId: sessionId,
    );

    final session = home.sessions.cast<RemoteSessionModel?>().firstWhere(
      (item) => item?.id == sessionId,
      orElse: () => null,
    );
    final alertMessage = _foregroundApprovalAlertService.buildMessage(
      sessionTitle: session?.displayTitle ?? AppText.current('AI 助手'),
      approval: approval,
    );

    final generation = namespaceGeneration;
    _view.showApproval(alertMessage, () {
      if (!active || generation != namespaceGeneration) return;
      // 列表可能已翻页或刚同步；内部执行会话不能插入普通会话列表。
      final target = home.sessions.where((s) => s.id == sessionId).firstOrNull;
      if (target != null && !target.isInternalManaged && !target.isHidden) {
        unawaited(openSession(target));
      } else {
        _view.locateApproval(sessionId, approval.id);
      }
    });
  }
}
