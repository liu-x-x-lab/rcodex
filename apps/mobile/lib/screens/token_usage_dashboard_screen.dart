import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../di/app_scope.dart';
import '../features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../features/usage/leaderboard/data/leaderboard_repository.dart';
import '../features/usage/leaderboard/state/badges_controller.dart';
import '../features/usage/leaderboard/state/board_controller.dart';
import '../features/usage/leaderboard/state/public_profile_controller.dart';
import '../features/usage/leaderboard/ui/badge_sculpture.dart';
import '../features/usage/leaderboard/ui/badges_view.dart';
import '../features/usage/leaderboard/ui/board_view.dart';
import '../features/usage/leaderboard/ui/sheets/leaderboard_detail_sheets.dart';
import '../features/usage/leaderboard/ui/sheets/leaderboard_opt_in_sheet.dart';
import '../features/usage/leaderboard/ui/sheets/leaderboard_settings_sheet.dart';
import '../features/usage/state/token_usage_dashboard_controller.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/leaderboard_translations.dart';
import '../l10n/domains/usage_text.dart';
import '../models/auth_config.dart';
import '../models/token_usage_dashboard.dart';
import '../services/account_profile_store.dart';
import '../services/bot_avatar_cache_service.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/provider_quota_summary_sheet.dart';
import '../widgets/settings/account_profile_sheets.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_segmented_control.dart';
import '../widgets/settings_surface.dart';
import '../widgets/settings_ui.dart';
import '../widgets/token_usage_breakdown_chart.dart';
import '../widgets/token_usage_dashboard_sections.dart';
import '../widgets/token_usage_drawer_summary.dart';
import '../widgets/token_usage_heatmap_card.dart';
import '../widgets/token_usage_metrics_grid.dart';
import '../widgets/token_usage_rhythm_card.dart';
import '../widgets/token_usage_session_ranking.dart';
import '../widgets/token_usage_share_sheet.dart';
import '../widgets/token_usage_trend_chart.dart';

part '../features/usage/ui/token_usage_dashboard_cards.dart';
part '../features/usage/ui/token_usage_dashboard_share.dart';
part '../features/usage/ui/token_usage_personal_view.dart';

enum TokenUsageDashboardTab { personal, leaderboard, badges }

class TokenUsageDashboardScreen extends StatefulWidget {
  const TokenUsageDashboardScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.service,
    this.onOpenSession,
    this.onStartConversation,
    this.shareService,
    this.displayName,
    this.leaderboardRepository,
    this.leaderboardAvatarService,
    this.badgeCatalog,
    this.accountProfileStore,
    this.initialTab = TokenUsageDashboardTab.personal,
  });

  final String namespaceId;
  final AuthConfig config;
  final UsageService service;
  final ValueChanged<String>? onOpenSession;
  final VoidCallback? onStartConversation;
  final UsageShareService? shareService;
  final String? displayName;
  final LeaderboardRepository? leaderboardRepository;
  final LeaderboardAvatarService? leaderboardAvatarService;
  final LeaderboardBadgeCatalog? badgeCatalog;
  final AccountProfileStore? accountProfileStore;
  final TokenUsageDashboardTab initialTab;

  @override
  State<TokenUsageDashboardScreen> createState() =>
      _TokenUsageDashboardScreenState();
}

class _TokenUsageDashboardScreenState extends State<TokenUsageDashboardScreen>
    with SingleTickerProviderStateMixin {
  Future<void> _calendar() async {
    final selected = _c.selectedDate != null
        ? usageDay(_c.selectedDate!)
        : _c.period == TokenUsagePeriod.yesterday
        ? _c.today.subtract(const Duration(days: 1))
        : _c.today;
    final day = await pickUsageDay(context, _c.today, selected);
    if (mounted && day != null) _c.chooseDay(day);
  }

  bool _allowMotion = true;
  late TokenUsageDashboardTab _activeTab = widget.initialTab;

  final ScrollController _scrollController = ScrollController();
  final GlobalKey _rankRowAnchorKey = GlobalKey();
  final GlobalKey _meRowKey = GlobalKey();

  bool _showFloatingLocateCapsule = false;
  bool _highlightedMyRow = false;
  Timer? _highlightTimer;
  AppLifecycleListener? _lifecycleListener;

  late final AnimationController _refreshSpinController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 800),
  );

  late TokenUsageDashboardController _c;
  late LeaderboardRepository _leaderboardRepo;
  late LeaderboardAvatarService _avatarService;
  late AccountProfileStore _accountProfileStore;
  late BotAvatarCacheService _botAvatarCache;
  late LeaderboardBoardController _boardCtrl;
  late LeaderboardBadgesController _badgesCtrl;
  late LeaderboardPublicProfileController _profileCtrl;

  String get _identityKey => LeaderboardRepository.identityKey(
    namespaceId: widget.namespaceId,
    config: widget.config,
  );

  String get _accountDisplayName {
    final explicit = widget.displayName?.trim();
    if (explicit != null && explicit.isNotEmpty) return explicit;
    return _accountProfileStore.profileFor(widget.config).effectiveDisplayName;
  }

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_recomputeFloatingLocateVisibility);
    _lifecycleListener = AppLifecycleListener(
      onResume: () {
        if (mounted) _boardCtrl.onAppResumed();
      },
    );
    _bind();
  }

  void _bind() {
    final deps = AppScope.read(context);
    _leaderboardRepo =
        widget.leaderboardRepository ?? deps.leaderboardRepository;
    _avatarService =
        widget.leaderboardAvatarService ?? deps.leaderboardAvatarService;
    _accountProfileStore = widget.accountProfileStore ?? deps.accountProfile;
    _botAvatarCache = deps.botAvatarCache;

    _c = TokenUsageDashboardController(
      config: widget.config,
      namespaceId: widget.namespaceId,
      service: widget.service,
      onSuccess: () => AppToast.showSuccess(context, context.tr('已更新模型参考单价')),
      onError: (message) => AppToast.showError(context, message),
    )..addListener(_sync);
    unawaited(_c.load(fromInitState: true));

    final idKey = _identityKey;
    _boardCtrl = LeaderboardBoardController(
      identityKey: idKey,
      config: widget.config,
      repository: _leaderboardRepo,
      onLostCrowns: _handleLostCrowns,
      onNewlyUnlockedBadges: _handleNewlyUnlockedBadges,
    )..addListener(_handleBoardChanged);

    _badgesCtrl = LeaderboardBadgesController(
      identityKey: idKey,
      config: widget.config,
      repository: _leaderboardRepo,
    )..addListener(_sync);

    _profileCtrl = LeaderboardPublicProfileController(
      namespaceId: widget.namespaceId,
      identityKey: idKey,
      config: widget.config,
      repository: _leaderboardRepo,
      onAccountProfileMayHaveChanged: () async {
        await _accountProfileStore.ensureLoaded(
          widget.config,
          forceRefresh: true,
        );
      },
      onJoinedPublicLeaderboard: _backfillCustomAvatarOnJoin,
    );

    // 个人页首屏渲染完成后独立异步探测引导条状态，绝不阻塞本地统计首屏。
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(_profileCtrl.probeForPersonalBanner());
      _boardCtrl.setActive(_activeTab == TokenUsageDashboardTab.leaderboard);
      _badgesCtrl.setActive(_activeTab == TokenUsageDashboardTab.badges);
    });
  }

  /// 已有自定义账号头像的用户重新加入公开榜时，静默从本地缓存补传 96×96 缩略图。
  Future<void> _backfillCustomAvatarOnJoin() async {
    if (widget.config.isDemo) return;
    final profile = _accountProfileStore.profileFor(widget.config);
    if (profile.avatarMode != AccountAvatarMode.custom) return;
    final mediaPath = profile.resolvedAvatarMediaPath;
    if (mediaPath == null || mediaPath.isEmpty) return;
    final cachedBytes = await _botAvatarCache.loadCachedMediaBytes(mediaPath);
    if (!mounted || cachedBytes == null || cachedBytes.isEmpty) return;
    final idKey = _identityKey;
    final initialWriteGen = _leaderboardRepo.currentWriteGeneration(idKey);
    final res = await _avatarService.syncAccountAvatarThumbnail(
      identityKey: idKey,
      config: widget.config,
      profile: profile,
      sourceBytes: cachedBytes,
      telemetryEnabled: true,
      lockedByEnv: false,
      isPublicOptIn: true,
      isStillCurrent: () =>
          mounted &&
          _leaderboardRepo.currentWriteGeneration(idKey) == initialWriteGen &&
          _accountProfileStore.profileFor(widget.config).avatarVersion ==
              profile.avatarVersion,
    );
    if (res.uploaded && mounted) {
      _leaderboardRepo.notifyAvatarSynced(idKey);
    }
  }

  void _disposeControllers() {
    _c.dispose();
    _boardCtrl.dispose();
    _badgesCtrl.dispose();
    _profileCtrl.dispose();
  }

  void _handleBoardChanged() {
    _sync();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _recomputeFloatingLocateVisibility();
    });
  }

  void _sync() {
    final activeSpin = switch (_activeTab) {
      TokenUsageDashboardTab.personal => _c.loading,
      TokenUsageDashboardTab.leaderboard => _boardCtrl.syncing,
      TokenUsageDashboardTab.badges =>
        _badgesCtrl.status == LeaderboardLoadStatus.loading,
    };
    _syncRefreshSpin(activeSpin);
  }

  @override
  void didUpdateWidget(TokenUsageDashboardScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.service != widget.service ||
        oldWidget.leaderboardRepository != widget.leaderboardRepository ||
        oldWidget.leaderboardAvatarService != widget.leaderboardAvatarService ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.token != widget.config.token ||
        oldWidget.config.username != widget.config.username ||
        oldWidget.config.activeRemoteNodeId !=
            widget.config.activeRemoteNodeId) {
      _disposeControllers();
      _showFloatingLocateCapsule = false;
      _highlightedMyRow = false;
      _highlightTimer?.cancel();
      _bind();
      _sync();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _allowMotion = !AppMotion.isReduced(context);
    _sync();
  }

  @override
  void dispose() {
    _highlightTimer?.cancel();
    _lifecycleListener?.dispose();
    _scrollController
      ..removeListener(_recomputeFloatingLocateVisibility)
      ..dispose();
    _disposeControllers();
    _refreshSpinController.dispose();
    super.dispose();
  }

  void _syncRefreshSpin(bool active) {
    if (active && _allowMotion && AppMotion.shouldRunAmbientLoop(context)) {
      if (!_refreshSpinController.isAnimating) {
        _refreshSpinController.repeat();
      }
    } else {
      _refreshSpinController.stop();
      _refreshSpinController.value = 0;
    }
  }

  void _selectTab(TokenUsageDashboardTab next) {
    if (_activeTab == next) return;
    setState(() {
      _activeTab = next;
      if (next != TokenUsageDashboardTab.leaderboard) {
        _showFloatingLocateCapsule = false;
      }
    });
    _boardCtrl.setActive(next == TokenUsageDashboardTab.leaderboard);
    _badgesCtrl.setActive(next == TokenUsageDashboardTab.badges);
    _sync();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _recomputeFloatingLocateVisibility();
    });
  }

  /// 仅当状态卡锚点滑出顶部且本人行不在当前视口内时显示右下角悬浮「定位我 · #N」胶囊。
  void _recomputeFloatingLocateVisibility() {
    if (!mounted ||
        _activeTab != TokenUsageDashboardTab.leaderboard ||
        !_boardCtrl.canLocateMe) {
      if (_showFloatingLocateCapsule) {
        setState(() => _showFloatingLocateCapsule = false);
      }
      return;
    }

    final topEdge = MediaQuery.paddingOf(context).top + kToolbarHeight;
    final viewportHeight = MediaQuery.sizeOf(context).height;

    var anchorAboveTop = false;
    final anchorCtx = _rankRowAnchorKey.currentContext;
    if (anchorCtx != null) {
      final box = anchorCtx.findRenderObject() as RenderBox?;
      if (box != null && box.hasSize && box.attached) {
        final bottomY = box.localToGlobal(Offset(0, box.size.height)).dy;
        anchorAboveTop = bottomY < topEdge;
      }
    } else if (_scrollController.hasClients && _scrollController.offset > 180) {
      anchorAboveTop = true;
    }

    var meRowVisible = false;
    final meCtx = _meRowKey.currentContext;
    if (meCtx != null) {
      final box = meCtx.findRenderObject() as RenderBox?;
      if (box != null && box.hasSize && box.attached) {
        final topY = box.localToGlobal(Offset.zero).dy;
        final bottomY = topY + box.size.height;
        meRowVisible = bottomY > topEdge && topY < viewportHeight;
      }
    }

    final shouldShow = anchorAboveTop && !meRowVisible;
    if (shouldShow != _showFloatingLocateCapsule) {
      setState(() => _showFloatingLocateCapsule = shouldShow);
    }
  }

  Future<void> _handleLocateMe() async {
    final idx = await _boardCtrl.locateMe();
    if (!mounted) return;
    if (idx != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final meCtx = _meRowKey.currentContext;
        if (meCtx != null) {
          unawaited(
            Scrollable.ensureVisible(
              meCtx,
              alignment: 0.5,
              duration: AppMotion.isReduced(context)
                  ? Duration.zero
                  : const Duration(milliseconds: 260),
              curve: Curves.easeOutCubic,
            ),
          );
        }
        _triggerOneShotHighlight();
      });
    } else {
      AppToast.show(context, context.tr('未在当前周期公开榜前 100 名中找到你'));
    }
  }

  void _triggerOneShotHighlight() {
    _highlightTimer?.cancel();
    setState(() => _highlightedMyRow = true);
    _highlightTimer = Timer(const Duration(milliseconds: 600), () {
      if (mounted) {
        setState(() => _highlightedMyRow = false);
      }
    });
  }

  Future<void> _handleSyncNow() async {
    if (widget.config.isDemo) {
      AppToast.show(context, context.tr('演示模式下暂不可用，连接网关后即可使用'));
      return;
    }
    final res = await _boardCtrl.syncNow();
    if (!mounted) return;
    if (res.ok) {
      AppToast.showSuccess(context, context.tr('已同步最新榜单数据'));
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  Future<void> _handleTapFreeze() async {
    if (widget.config.isDemo) {
      AppToast.show(context, context.tr('演示模式下暂不可用，连接网关后即可使用'));
      return;
    }
    if (_boardCtrl.freezing) return;
    final freeze = _boardCtrl.board?.me?.rankStatus.freeze;
    final remaining = freeze?.quotaRemaining ?? 0;
    final total = freeze?.quotaTotal ?? 2;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('休假冻结'),
      message:
          '${LeaderboardText.freezeQuotaBalance(remaining, total)}\n'
          '${context.tr('暂停保级倒计时和降段 24 小时。确认后立即扣除一天，不可撤回。')}',
      confirmLabel: context.tr('确认冻结'),
      cancelLabel: context.tr('取消'),
      icon: Icons.ac_unit_rounded,
    );
    if (!confirmed || !mounted) return;
    final res = await _boardCtrl.freezeRank();
    if (!mounted) return;
    if (res.ok) {
      AppToast.showSuccess(
        context,
        context.tr('已开启休假冻结，保级倒计时已暂停 24 小时'),
      );
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  Future<void> _openOptInSheet() async {
    if (widget.config.isDemo) {
      AppToast.show(context, context.tr('演示模式下暂不可用，连接网关后即可使用'));
      return;
    }
    final me = _boardCtrl.board?.me ?? _profileCtrl.latestBoardProbe?.me;
    final joined = await showLeaderboardOptInSheet(
      context,
      controller: _profileCtrl,
      accountDisplayName:
          _profileCtrl.currentPublicDisplayName ?? _accountDisplayName,
      simulatedRank: me?.simulatedRank,
      beatPercent: me?.beatPercent,
    );
    if (mounted && joined == true) {
      AppToast.showSuccess(context, context.tr('已加入公开榜'));
    }
  }

  Future<void> _openLeaderboardSettings() {
    return showLeaderboardSettingsSheet(
      context,
      controller: _profileCtrl,
      accountDisplayName:
          _profileCtrl.currentPublicDisplayName ?? _accountDisplayName,
      config: widget.config,
      accountProfileStore: _accountProfileStore,
      onOpenAccountProfile: () {
        unawaited(
          openAccountProfile(
            context,
            config: widget.config,
            namespaceId: widget.namespaceId,
            initialProfile: _accountProfileStore.profileFor(widget.config),
            store: _accountProfileStore,
          ),
        );
      },
    );
  }

  Future<void> _handleTogglePin(String badgeId) async {
    final res = await _badgesCtrl.togglePin(badgeId);
    if (!mounted) return;
    if (!res.ok && res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  void _handleLostCrowns(List<LeaderboardLostCrownEventModel> events) {
    if (!mounted || events.isEmpty) return;
    final first = events.first;
    AppToast.show(
      context,
      LeaderboardText.lostCrownToast(
        crownId: first.crownId,
        crownNameFallback: first.crownName,
        takenByName: first.takenByName,
        gapLabel: first.gapLabel,
      ),
      notificationId: 'lost-crown-${first.dedupKey}',
    );
  }

  void _handleNewlyUnlockedBadges(List<LeaderboardBadgeSummaryModel> badges) {
    if (!mounted || badges.isEmpty) return;
    final first = badges.first;
    AppToast.show(
      context,
      LeaderboardText.unlockedBadgeToast(
        badgeId: first.id,
        badgeNameFallback: first.name,
        stage: first.stage,
      ),
      tone: AppToastTone.success,
      actionLabel: context.tr('查看'),
      onAction: () => _jumpToBadgeDetail(first.id),
      notificationId: 'badge-unlock-${first.id}-${first.stage ?? 0}',
    );
  }

  Future<void> _jumpToBadgeDetail(String badgeId) async {
    final needForceReload = _badgesCtrl.showcase == null || _badgesCtrl.dirty;
    _selectTab(TokenUsageDashboardTab.badges);
    if (needForceReload) {
      await _badgesCtrl.load(forceRefresh: true);
    }
    if (!mounted) return;
    final showcase = _badgesCtrl.showcase;
    if (showcase == null) return;
    for (final m in showcase.masteryBadges) {
      if (m.id == badgeId) {
        _openMasteryBadgeDetail(m);
        return;
      }
    }
    for (final c in showcase.challengeBadges) {
      if (c.id == badgeId) {
        _openChallengeBadgeDetail(c);
        return;
      }
    }
  }

  void _openMasteryBadgeDetail(LeaderboardMasteryBadgeModel badge) {
    unawaited(
      showLeaderboardBadgeDetailSheet(
        context,
        id: badge.id,
        name: badge.name,
        description: badge.description,
        ruleHint: badge.ruleHint,
        unlockRate: badge.unlockRate,
        unlocked: badge.unlocked,
        stage: badge.stage,
        equipped: badge.equipped,
        progressLabel: badge.progressLabel,
        stages: badge.stages,
        catalog: widget.badgeCatalog,
        onToggleEquip: () async {
          final res = await _badgesCtrl.togglePin(badge.id);
          if (mounted && !res.ok && res.errorMessage != null) {
            AppToast.showError(context, res.errorMessage!);
          }
          return res.ok;
        },
      ),
    );
  }

  void _openChallengeBadgeDetail(LeaderboardChallengeBadgeModel badge) {
    unawaited(
      showLeaderboardBadgeDetailSheet(
        context,
        id: badge.id,
        name: badge.name,
        description: badge.description,
        ruleHint: badge.ruleHint,
        unlockRate: badge.unlockRate,
        unlocked: badge.unlocked,
        stage: badge.unlocked ? 1 : 0,
        equipped: badge.equipped,
        progressLabel: badge.progress.label,
        catalog: widget.badgeCatalog,
        onToggleEquip: () async {
          final res = await _badgesCtrl.togglePin(badge.id);
          if (mounted && !res.ok && res.errorMessage != null) {
            AppToast.showError(context, res.errorMessage!);
          }
          return res.ok;
        },
      ),
    );
  }

  List<Widget> _buildAppBarActions(BuildContext context) {
    final tokens = context.appThemeTokens;
    switch (_activeTab) {
      case TokenUsageDashboardTab.personal:
        final isInitialLoading = _c.loading && _c.dashboard == null;
        final showShareDisabled =
            isInitialLoading || (_c.dashboard?.totalTokens ?? 0) <= 0;
        return <Widget>[
          IconButton(
            key: const ValueKey('token-usage-share-button'),
            tooltip: context.tr('分享战绩'),
            onPressed: isInitialLoading ? null : _openShareSheet,
            icon: Icon(
              Icons.ios_share_rounded,
              color: showShareDisabled
                  ? tokens.textMuted.withValues(alpha: 0.45)
                  : tokens.textPrimary,
            ),
          ),
          IconButton(
            key: const ValueKey('token-usage-refresh-button'),
            tooltip: context.tr('刷新'),
            onPressed: _c.loading ? null : () => _c.load(forceRefresh: true),
            icon: RotationTransition(
              turns: _refreshSpinController,
              child: const Icon(Icons.refresh_rounded),
            ),
          ),
        ];

      case TokenUsageDashboardTab.leaderboard:
        final showSyncButton =
            !widget.config.isDemo &&
            _boardCtrl.board?.telemetryEnabled == true &&
            _boardCtrl.board?.lockedByEnv != true;
        final cooldown = _boardCtrl.syncCooldownSeconds;
        return <Widget>[
          IconButton(
            key: const ValueKey('leaderboard-settings-button'),
            tooltip: context.tr('匿名统计与排行榜'),
            onPressed: _openLeaderboardSettings,
            icon: const Icon(Icons.tune_rounded),
          ),
          if (showSyncButton)
            cooldown > 0
                ? Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Center(
                      child: Text(
                        key: const ValueKey('leaderboard-sync-cooldown'),
                        '${cooldown}s',
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(
                              color: tokens.textMuted,
                              fontWeight: FontWeight.w600,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                      ),
                    ),
                  )
                : IconButton(
                    key: const ValueKey('leaderboard-sync-button'),
                    tooltip: context.tr('立即同步'),
                    onPressed: _boardCtrl.canSync ? _handleSyncNow : null,
                    icon: RotationTransition(
                      turns: _refreshSpinController,
                      child: const Icon(Icons.sync_rounded),
                    ),
                  ),
        ];

      case TokenUsageDashboardTab.badges:
        return <Widget>[
          IconButton(
            key: const ValueKey('badges-settings-button'),
            tooltip: context.tr('匿名统计与排行榜'),
            onPressed: _openLeaderboardSettings,
            icon: const Icon(Icons.tune_rounded),
          ),
          IconButton(
            key: const ValueKey('badges-refresh-button'),
            tooltip: context.tr('刷新'),
            onPressed: _badgesCtrl.status == LeaderboardLoadStatus.loading
                ? null
                : () => _badgesCtrl.load(forceRefresh: true),
            icon: RotationTransition(
              turns: _refreshSpinController,
              child: const Icon(Icons.refresh_rounded),
            ),
          ),
        ];
    }
  }

  Future<void> _onPullToRefresh() {
    return switch (_activeTab) {
      TokenUsageDashboardTab.personal => _c.load(forceRefresh: true),
      TokenUsageDashboardTab.leaderboard => _boardCtrl.load(forceRefresh: true),
      TokenUsageDashboardTab.badges => _badgesCtrl.load(forceRefresh: true),
    };
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge(<Listenable>[
        _c,
        _boardCtrl,
        _badgesCtrl,
        _profileCtrl,
      ]),
      builder: (context, _) => _body(context),
    );
  }

  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final myRank = _boardCtrl.board?.me?.rank;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      backgroundColor: tokens.pageBackground,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('Token 用量')),
        actions: _buildAppBarActions(context),
      ),
      body: Stack(
        children: <Widget>[
          SettingsPageBody(
            controller: _scrollController,
            onRefresh: _onPullToRefresh,
            topPadding: 6,
            bottomPadding: 36,
            children: <Widget>[
              SettingsSegmentedControl<TokenUsageDashboardTab>(
                key: const ValueKey('usage-dashboard-tab-segmented'),
                compact: true,
                segments: <ButtonSegment<TokenUsageDashboardTab>>[
                  ButtonSegment<TokenUsageDashboardTab>(
                    value: TokenUsageDashboardTab.personal,
                    label: Text(context.tr('个人')),
                  ),
                  ButtonSegment<TokenUsageDashboardTab>(
                    value: TokenUsageDashboardTab.leaderboard,
                    label: Text(context.tr('排行榜')),
                  ),
                  ButtonSegment<TokenUsageDashboardTab>(
                    value: TokenUsageDashboardTab.badges,
                    label: Text(context.tr('成就馆')),
                  ),
                ],
                selected: <TokenUsageDashboardTab>{_activeTab},
                onSelectionChanged: (selected) {
                  if (selected.isNotEmpty) _selectTab(selected.first);
                },
              ),
              const SizedBox(height: 10),
              if (_activeTab == TokenUsageDashboardTab.personal)
                ..._buildPersonalTabChildren(context)
              else if (_activeTab == TokenUsageDashboardTab.leaderboard)
                LeaderboardBoardView(
                  controller: _boardCtrl,
                  config: widget.config,
                  avatarService: _avatarService,
                  rankRowAnchorKey: _rankRowAnchorKey,
                  meRowKey: _meRowKey,
                  highlightedMyRow: _highlightedMyRow,
                  catalog: widget.badgeCatalog,
                  onTapTier: () {
                    final rankStatus = _boardCtrl.board?.me?.rankStatus;
                    if (rankStatus == null) return;
                    unawaited(
                      showLeaderboardTierSheet(
                        context,
                        rankStatus: rankStatus,
                        catalog: widget.badgeCatalog,
                      ),
                    );
                  },
                  onTapFreeze: _handleTapFreeze,
                  onTapLocateMe: _handleLocateMe,
                  onTapJoin: _openOptInSheet,
                  onTapCrown: (crown) => unawaited(
                    showLeaderboardCrownSheet(
                      context,
                      crown: crown,
                      config: widget.config,
                      avatarService: _avatarService,
                      catalog: widget.badgeCatalog,
                    ),
                  ),
                  onTapDeveloper: (row) => unawaited(
                    showLeaderboardDeveloperSheet(
                      context,
                      row: row,
                      config: widget.config,
                      avatarService: _avatarService,
                      catalog: widget.badgeCatalog,
                    ),
                  ),
                  onBackToPersonal: () =>
                      _selectTab(TokenUsageDashboardTab.personal),
                )
              else
                LeaderboardBadgesView(
                  controller: _badgesCtrl,
                  catalog: widget.badgeCatalog,
                  onTapMasteryBadge: _openMasteryBadgeDetail,
                  onTapChallengeBadge: _openChallengeBadgeDetail,
                  onTogglePin: _handleTogglePin,
                  onTapEnableJoin: _openOptInSheet,
                  onBackToPersonal: () =>
                      _selectTab(TokenUsageDashboardTab.personal),
                ),
            ],
          ),
          if (_activeTab == TokenUsageDashboardTab.leaderboard &&
              _boardCtrl.canLocateMe &&
              _showFloatingLocateCapsule &&
              myRank != null)
            PositionedDirectional(
              end: 16,
              bottom: MediaQuery.paddingOf(context).bottom + 16,
              child: _FloatingLocateMeCapsule(
                rank: myRank,
                loading: _boardCtrl.locatingMe,
                onTap: _handleLocateMe,
              ),
            ),
        ],
      ),
    );
  }
}

class _FloatingLocateMeCapsule extends StatelessWidget {
  const _FloatingLocateMeCapsule({
    required this.rank,
    required this.loading,
    required this.onTap,
  });

  final int rank;
  final bool loading;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return DecoratedBox(
      key: const ValueKey('leaderboard-floating-locate-btn'),
      decoration: AppFloatingStyle.surface(tokens),
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: loading ? null : onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Icon(
                  Icons.my_location_rounded,
                  size: 16,
                  color: tokens.primary,
                ),
                const SizedBox(width: 6),
                Text(
                  LeaderboardText.locateMeRank(rank),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w700,
                    fontFeatures: const [FontFeature.tabularFigures()],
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
