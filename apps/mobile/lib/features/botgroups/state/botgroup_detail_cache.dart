part of 'botgroup_detail_coordinator.dart';

extension BotGroupDetailCache<T extends BotGroupDetailTarget>
    on BotGroupDetailCoordinator<T> {
  BotGroupDetailCacheService? get effectiveDetailCache =>
      widget.detailCache ??
      (widget.fetchTimeline == null
          ? effects.dependencies.botGroupDetailCache
          : null);

  bool _restoreCachedData() {
    final cache = effectiveDetailCache;
    if (cache == null) return false;
    final cached = cache.get(
      widget.config.baseUrl,
      widget.namespaceId,
      widget.initialGroup.id,
    );
    if (cached == null) return false;

    effects.seen.clear();
    for (final m in cached.messages) {
      effects.seen.add(m.seq > 0 ? 'msg-${m.seq}' : 'msg-id-${m.id}');
    }
    effects.clearKeys();
    detailChat.group = detailChat.mergeInitialGroup(
      widget.initialGroup,
      cached.group,
    );
    detailChat.messages = cached.messages;
    detailChat.latestSeq = cached.latestSeq;
    hasMore = cached.hasMore;
    liveActivities = cached.liveActivities;
    detailLoading = false;
    detailError = null;
    _hasLoadedOnce = true;
    deleted = false;
    _publishLiveSheetSnapshot();
    detailTrace.syncLiveTraceTimer();
    effects.scroll(immediate: true);
    return true;
  }

  void saveDetailCache({bool immediate = false}) {
    final cache = effectiveDetailCache;
    if (cache == null || deleted || !_hasLoadedOnce || detailLoading) return;
    detailCacheSaveTimer?.cancel();
    if (immediate) {
      _writeDetailCacheFor(widget.config.baseUrl, widget.namespaceId);
      return;
    }
    detailCacheSaveTimer = Timer(const Duration(milliseconds: 400), () {
      if (!mounted || deleted) return;
      _writeDetailCacheFor(widget.config.baseUrl, widget.namespaceId);
    });
  }

  void _writeDetailCacheFor(String baseUrl, String namespaceId) {
    final cache = effectiveDetailCache;
    if (cache == null || deleted || !_hasLoadedOnce || detailLoading) return;
    if (detailChat.group.id.trim().isEmpty) return;
    cache.put(
      baseUrl,
      namespaceId,
      detailChat.group.id,
      BotGroupDetailCacheEntry(
        group: detailChat.group,
        messages: detailChat.messages,
        latestSeq: detailChat.latestSeq,
        hasMore: hasMore,
        liveActivities: liveActivities,
      ),
    );
  }

  void _bindSocket() {
    if (widget.gatewaySocket == null && widget.fetchTimeline != null) {
      return;
    }
    final epoch = activeGroupEpoch;
    final groupId = detailChat.group.id;
    _ownsGatewaySocket = widget.gatewaySocket == null;
    final socket = widget.gatewaySocket ?? GatewaySocket();
    _gatewaySocket = socket;
    _socketStateSubscription = socket.connectionState.listen((online) {
      if (!mounted ||
          epoch != activeGroupEpoch ||
          detailChat.group.id != groupId) {
        return;
      }
      final wasConnected = _socketConnected;
      if (online != wasConnected) mutate(() => _socketConnected = online);
      _syncPolling();
      if (online && !wasConnected) {
        unawaited(syncIncremental());
      }
    });
    final stream = socket.connect(widget.config, summaryOnly: true);
    _socketEventSubscription = stream.listen((event) {
      if (!mounted ||
          epoch != activeGroupEpoch ||
          detailChat.group.id != groupId) {
        return;
      }
      if (event.type == 'memory') {
        final payload = event.payload;
        if (payload != null &&
            payload['eventType']?.toString() == 'memory.turn_captured') {
          final targetGroupId = payload['groupId']?.toString().trim();
          if (targetGroupId == null ||
              targetGroupId.isEmpty ||
              targetGroupId == detailChat.group.id) {
            final parsed = BotGroupMemoryCaptureModel.tryParse(payload);
            if (parsed != null &&
                parsed.turnId.isNotEmpty &&
                parsed.hasActivity) {
              mutate(() {
                memoryCapturesByTurnId[parsed.turnId] = parsed;
              });
            }
          }
        }
        return;
      }
      if (event.type == 'ask_updated') {
        final targetGroupId = event.payload?['groupId']?.toString().trim();
        if (targetGroupId != null &&
            targetGroupId.isNotEmpty &&
            targetGroupId != detailChat.group.id) {
          return;
        }
        unawaited(syncIncremental());
        return;
      }
      if (event.type != 'botgroup-update') return;
      final targetGroupId = event.payload?['groupId']?.toString().trim();
      if (targetGroupId != null &&
          targetGroupId.isNotEmpty &&
          targetGroupId != detailChat.group.id) {
        return;
      }
      if (event.payload?['reason'] == 'todos_changed') {
        // 加密中继只送摘要，直连已由群流按版本增量更新。
        if (!todos.streaming && !todos.busy) unawaited(todos.load());
        return;
      }
      unawaited(syncIncremental());
    });
  }

  void _syncPolling() {
    _pollTimer?.cancel();
    _pollTimer = null;
    if (!mounted || _isPaused || _socketConnected) return;
    _pollTimer = Timer.periodic(
      const Duration(milliseconds: 3000),
      (_) => unawaited(syncIncremental()),
    );
  }
}
