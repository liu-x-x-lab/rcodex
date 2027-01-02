/// 全局 28px 底部额度状态栏（整合模型额度芯片、5 档响应式降级、上弹详情与插件状态槽）。
///
/// 安全与性能红线：
/// - 所有自动加载、切空间加载、切回前台与定时刷新硬编码传 `refresh: false`（零 CLI 热探测）；
/// - 后台/隐藏托盘或用户关闭额度栏时暂停轮询定时器。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import '../views/plugins/plugin_host_controller.dart';
import '../views/plugins/plugin_host_overlay.dart';
import 'desktop_quota_helpers.dart';
import 'desktop_quota_status_bar_model.dart';

part 'desktop_quota_detail_popover.dart';

final class DesktopQuotaStatusBar extends StatefulWidget {
  const DesktopQuotaStatusBar({
    super.key,
    required this.data,
    required this.connected,
    required this.foreground,
    required this.visible,
    required this.onOpenUsage,
  });

  final DesktopData? data;
  final bool connected;
  final bool foreground;
  final bool visible;
  final VoidCallback onOpenUsage;

  @override
  State<DesktopQuotaStatusBar> createState() => _DesktopQuotaStatusBarState();
}

final class _DesktopQuotaStatusBarState extends State<DesktopQuotaStatusBar> {
  Timer? _pollTimer;
  List<ProviderQuotaSummaryItem>? _rawItems;
  bool _loading = false;
  String? _error;
  DateTime? _lastFetchedAt;
  int _requestEpoch = 0;
  String? _focusedProviderId;

  static const _foregroundPollInterval = Duration(seconds: 120);
  static const _foregroundResumeThrottle = Duration(seconds: 60);

  @override
  void initState() {
    super.initState();
    _syncPolling(initial: true);
  }

  @override
  void didUpdateWidget(covariant DesktopQuotaStatusBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    final dataChanged = !identical(oldWidget.data, widget.data);
    final becameVisible = !oldWidget.visible && widget.visible;
    final becameForeground = !oldWidget.foreground && widget.foreground;
    final becameConnected = !oldWidget.connected && widget.connected;
    if (dataChanged) {
      _requestEpoch++;
      _rawItems = null;
      _error = null;
      _lastFetchedAt = null;
    }
    if (dataChanged ||
        becameVisible ||
        becameForeground ||
        becameConnected ||
        oldWidget.foreground != widget.foreground ||
        oldWidget.visible != widget.visible ||
        oldWidget.connected != widget.connected) {
      _syncPolling(
        initial: dataChanged || becameVisible || becameConnected,
        resumed: becameForeground,
      );
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _requestEpoch++;
    super.dispose();
  }

  void _syncPolling({bool initial = false, bool resumed = false}) {
    _pollTimer?.cancel();
    _pollTimer = null;
    if (!widget.visible ||
        !widget.foreground ||
        !widget.connected ||
        widget.data == null) {
      return;
    }
    final last = _lastFetchedAt;
    final shouldFetchNow =
        initial ||
        last == null ||
        (resumed && DateTime.now().difference(last) >= _foregroundResumeThrottle);
    if (shouldFetchNow) {
      unawaited(_fetchSnapshot());
    }
    _pollTimer = Timer.periodic(_foregroundPollInterval, (_) {
      if (mounted && widget.foreground && widget.visible && widget.connected) {
        unawaited(_fetchSnapshot());
      }
    });
  }

  /// 所有自动拉取路径硬编码 `refresh: false`，严禁触发外部 CLI 热探测。
  Future<void> _fetchSnapshot() async {
    final data = widget.data;
    if (data == null || !widget.connected) return;
    final epoch = ++_requestEpoch;
    if (mounted) {
      setState(() {
        _loading = _rawItems == null;
        _error = null;
      });
    }
    try {
      final summary = await data.api.fetchProviderQuotaSummary(
        data.endpoint,
        refresh: false,
      );
      if (!mounted || epoch != _requestEpoch || !identical(widget.data, data)) {
        return;
      }
      setState(() {
        _rawItems = summary.items;
        _loading = false;
        _error = null;
        _lastFetchedAt = DateTime.now();
      });
    } catch (err) {
      if (!mounted || epoch != _requestEpoch || !identical(widget.data, data)) {
        return;
      }
      setState(() {
        _loading = false;
        _error = err.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final host = PluginHostScope.maybeOf(context);
    final hasPluginSlots = host?.slots.statusBarPanels.isNotEmpty ?? false;
    if (!widget.visible && !hasPluginSlots) {
      return const SizedBox.shrink();
    }

    final tokens = RcodexDesktopTokens.of(context);
    final chips = buildQuotaBarChips(_rawItems);

    return Container(
      height: 28,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: tokens.surfaceL1.withValues(alpha: 0.75),
        border: Border(top: BorderSide(color: tokens.borderSubtle)),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final maxRightWidth = constraints.maxWidth * 0.40;
          return Row(
            children: [
              if (widget.visible)
                Expanded(
                  child: DesktopPopover(
                    width: 340,
                    targetAnchor: Alignment.topLeft,
                    followerAnchor: Alignment.bottomLeft,
                    offset: const Offset(0, -6),
                    triggerBuilder: (context, toggle, open) =>
                        LayoutBuilder(
                          builder: (context, leftBox) =>
                              _buildLeftQuotaRow(
                                tokens: tokens,
                                chips: chips,
                                availableWidth: leftBox.maxWidth,
                                openPopover: (providerId) {
                                  setState(
                                    () => _focusedProviderId = providerId,
                                  );
                                  toggle();
                                },
                              ),
                        ),
                    contentBuilder: (context, close) =>
                        _QuotaStatusDetailPopover(
                          chips: chips,
                          rawItems: _rawItems ?? const [],
                          focusedProviderId: _focusedProviderId,
                          loading: _loading,
                          error: _error,
                          lastFetchedAt: _lastFetchedAt,
                          onRefresh: () => unawaited(_fetchSnapshot()),
                          onOpenUsage: () {
                            close();
                            widget.onOpenUsage();
                          },
                        ),
                  ),
                )
              else
                const Spacer(),
              if (hasPluginSlots) ...[
                if (widget.visible)
                  Container(
                    width: 1,
                    height: 12,
                    margin: const EdgeInsets.symmetric(horizontal: 8),
                    color: tokens.border,
                  ),
                ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: maxRightWidth),
                  child: const PluginStatusBarStrip(),
                ),
              ],
            ],
          );
        },
      ),
    );
  }

  Widget _buildLeftQuotaRow({
    required RcodexDesktopTokens tokens,
    required List<QuotaBarChipModel> chips,
    required double availableWidth,
    required ValueChanged<String?> openPopover,
  }) {
    if (_loading && chips.isEmpty) {
      return const Row(
        children: [
          DesktopSkeleton(width: 80, height: 16, radius: 5),
          SizedBox(width: 6),
          DesktopSkeleton(width: 64, height: 16, radius: 5),
        ],
      );
    }

    if (_error != null && chips.isEmpty) {
      return Row(
        children: [
          _SmallBarButton(
            onTap: () => openPopover(null),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                DesktopIcon(
                  DesktopGlyph.alertTriangle,
                  size: 12,
                  color: tokens.semantic(DesktopTone.warning).foreground,
                ),
                const SizedBox(width: 5),
                Text(
                  '额度暂不可用',
                  style: DesktopType.micro.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w400,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 4),
          _buildRefreshButton(tokens),
        ],
      );
    }

    if (chips.isEmpty) {
      return Row(
        children: [
          _SmallBarButton(
            onTap: () => openPopover(null),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                DesktopIcon(
                  DesktopGlyph.coins,
                  size: 12,
                  color: tokens.textMuted,
                ),
                const SizedBox(width: 5),
                Text(
                  '模型额度',
                  style: DesktopType.micro.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w400,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 4),
          _buildRefreshButton(tokens),
        ],
      );
    }

    final layout = computeQuotaStatusBarLayout(
      chips,
      availableWidth: availableWidth,
    );
    return Row(
      children: [
        for (var i = 0; i < layout.visibleChips.length; i++) ...[
          if (i > 0) const SizedBox(width: 6),
          _QuotaChipButton(
            chip: layout.visibleChips[i],
            tier: layout.tier,
            onTap: () => openPopover(layout.visibleChips[i].providerId),
          ),
        ],
        if (layout.overflowCount > 0) ...[
          if (layout.visibleChips.isNotEmpty) const SizedBox(width: 6),
          _SmallBarButton(
            onTap: () => openPopover(null),
            child: Text(
              '+${layout.overflowCount}',
              style: DesktopType.micro.copyWith(
                fontSize: 11,
                fontFeatures: DesktopType.figures,
                color: tokens.textMuted,
              ),
            ),
          ),
        ],
        const SizedBox(width: 4),
        _buildRefreshButton(tokens),
      ],
    );
  }

  Widget _buildRefreshButton(RcodexDesktopTokens tokens) {
    final ago = _lastFetchedAt != null
        ? formatQuotaCheckedAgo(_lastFetchedAt!.toIso8601String())
        : '';
    return Tooltip(
      message: ago.isNotEmpty ? '更新于 $ago · 点击刷新' : '刷新模型额度',
      child: InkWell(
        borderRadius: BorderRadius.circular(5),
        onTap: widget.connected ? () => unawaited(_fetchSnapshot()) : null,
        child: SizedBox(
          width: 20,
          height: 20,
          child: Center(
            child: DesktopIcon(
              DesktopGlyph.refresh,
              size: 12,
              color: tokens.textMuted,
            ),
          ),
        ),
      ),
    );
  }
}

