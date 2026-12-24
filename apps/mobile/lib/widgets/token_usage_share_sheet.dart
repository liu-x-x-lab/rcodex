import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../features/usage/state/poster_access.dart';
import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_toast.dart';
import 'settings_segmented_control.dart';
import 'token_usage_dashboard_sections.dart';
import 'token_usage_share_poster.dart';

Future<void> showTokenUsageShareSheet(
  BuildContext context, {
  required TokenUsageDashboardModel initialData,
  required TokenUsagePeriod initialPeriod,
  required Future<TokenUsageDashboardModel> Function(TokenUsagePeriod period)
  onLoadPeriod,
  TokenUsageDashboardModel? Function(TokenUsagePeriod period)? onPeekPeriod,
  String? displayName,
  TokenUsagePosterShareService? shareService,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.85,
    builder: (sheetContext) => _TokenUsageShareSheetBody(
      initialData: initialData,
      initialPeriod: initialPeriod,
      onLoadPeriod: onLoadPeriod,
      onPeekPeriod: onPeekPeriod,
      displayName: displayName,
      shareService: shareService ?? const TokenUsagePosterShareService(),
    ),
  );
}

class _TokenUsageShareSheetBody extends StatefulWidget {
  const _TokenUsageShareSheetBody({
    required this.initialData,
    required this.initialPeriod,
    required this.onLoadPeriod,
    required this.shareService,
    this.onPeekPeriod,
    this.displayName,
  });

  final TokenUsageDashboardModel initialData;
  final TokenUsagePeriod initialPeriod;
  final Future<TokenUsageDashboardModel> Function(TokenUsagePeriod period)
  onLoadPeriod;
  final TokenUsageDashboardModel? Function(TokenUsagePeriod period)?
  onPeekPeriod;
  final String? displayName;
  final TokenUsagePosterShareService shareService;

  @override
  State<_TokenUsageShareSheetBody> createState() =>
      _TokenUsageShareSheetBodyState();
}

class _TokenUsageShareSheetBodyState extends State<_TokenUsageShareSheetBody> {
  final GlobalKey _posterBoundaryKey = GlobalKey();

  late TokenUsagePeriod _period = widget.initialPeriod;
  late TokenUsageDashboardModel _data = widget.initialData;
  late TokenUsagePosterTheme _posterTheme;
  bool _initializedTheme = false;
  bool _hideCost = false;
  bool _loadingPeriod = false;
  bool _saving = false;
  bool _sharing = false;
  int _loadGeneration = 0;
  String? _inlineError;
  bool _needsSettingsAction = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_initializedTheme) {
      _initializedTheme = true;
      _posterTheme = Theme.of(context).brightness == Brightness.dark
          ? TokenUsagePosterTheme.editorialDark
          : TokenUsagePosterTheme.warmPaper;
    }
  }

  Future<void> _switchPeriod(TokenUsagePeriod next) async {
    if (_saving || _sharing || (_period == next && !_loadingPeriod)) return;
    final gen = ++_loadGeneration;
    final cached = widget.onPeekPeriod?.call(next);
    setState(() {
      _period = next;
      if (cached != null && cached.totalTokens > 0) _data = cached;
      _loadingPeriod = true;
      _inlineError = null;
      _needsSettingsAction = false;
    });
    try {
      final loaded = await widget.onLoadPeriod(next);
      if (!mounted || gen != _loadGeneration) return;
      setState(() {
        if (loaded.totalTokens <= 0) {
          _period = _data.period;
          _inlineError = context.tr('当前周期暂无战绩可分享');
          _loadingPeriod = false;
          return;
        }
        if (loaded.isPeriodFallback) {
          _inlineError = loaded.period == TokenUsagePeriod.today
              ? context.tr('当前网关暂不支持该周期，已为你切换回今日')
              : context.tr('当前服务端暂不支持 30 天，已展示近 7 天');
        }
        _data = loaded;
        _period = loaded.period;
        _loadingPeriod = false;
      });
    } catch (error) {
      if (!mounted || gen != _loadGeneration) return;
      setState(() {
        _loadingPeriod = false;
        _period = _data.period;
        _inlineError = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _handleSave() async {
    if (_saving || _sharing || _loadingPeriod) return;
    setState(() {
      _saving = true;
      _inlineError = null;
      _needsSettingsAction = false;
    });
    try {
      final png = await widget.shareService.capturePosterPng(
        _posterBoundaryKey,
      );
      await widget.shareService.savePosterToAlbum(
        png,
        fileName: 'rCodex-usage-${_period.apiValue}.png',
      );
      if (!mounted) return;
      AppToast.showSuccess(context, context.tr('已保存至系统相册'));
    } on TokenUsagePosterActionException catch (error) {
      if (!mounted) return;
      setState(() {
        _needsSettingsAction = error.needsSettingsAction;
        _inlineError = error.needsSettingsAction
            ? context.tr('需要相册写入权限')
            : (error.detail?.isNotEmpty == true
                  ? error.detail
                  : context.tr('保存失败，请稍后重试'));
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _inlineError = context.tr('保存失败，请稍后重试'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _handleShare() async {
    if (_saving || _sharing || _loadingPeriod) return;
    setState(() {
      _sharing = true;
      _inlineError = null;
      _needsSettingsAction = false;
    });
    try {
      final png = await widget.shareService.capturePosterPng(
        _posterBoundaryKey,
      );
      await widget.shareService.sharePosterImage(
        png,
        fileName: 'rCodex-usage-${_period.apiValue}.png',
        subject: 'rCodex Token Stats',
      );
    } on TokenUsagePosterActionException catch (error) {
      if (!mounted) return;
      setState(() {
        _inlineError =
            error.failure == TokenUsagePosterActionFailure.shareUnavailable
            ? context.tr('当前环境不支持系统分享')
            : (error.detail?.isNotEmpty == true
                  ? error.detail
                  : context.tr('导出分享图片失败'));
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _inlineError = context.tr('导出分享图片失败'));
    } finally {
      if (mounted) setState(() => _sharing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final screen = MediaQuery.sizeOf(context);
    final textScale = MediaQuery.textScalerOf(context).scale(1);
    final previewMaxHeight = math.max(
      190.0,
      math.min(420.0, screen.height * 0.48),
    );
    final hasCost = _data.estimatedCost != null;
    final busy = _saving || _sharing;

    return Padding(
      key: const ValueKey('token-usage-share-sheet'),
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 极简顶栏
            Row(
              children: [
                const SizedBox(width: 40),
                Expanded(
                  child: Text(
                    context.tr('分享战绩'),
                    textAlign: TextAlign.center,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
                IconButton(
                  key: const ValueKey('token-usage-share-close-button'),
                  tooltip: context.tr('关闭'),
                  constraints: const BoxConstraints(
                    minWidth: 44,
                    minHeight: 44,
                  ),
                  onPressed: () => Navigator.of(context).pop(),
                  icon: Icon(
                    Icons.close_rounded,
                    size: 20,
                    color: tokens.textSecondary,
                  ),
                ),
              ],
            ),
            if (_inlineError != null) ...[
              const SizedBox(height: 4),
              Container(
                key: const ValueKey('token-usage-share-error-banner'),
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: tokens.danger.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.error_outline_rounded,
                      size: 16,
                      color: tokens.danger,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _inlineError!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: textTheme.labelMedium?.copyWith(
                          color: tokens.danger,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (_needsSettingsAction) ...[
                      const SizedBox(width: 8),
                      TextButton(
                        key: const ValueKey(
                          'token-usage-share-settings-button',
                        ),
                        onPressed: () => widget.shareService.openAppSettings(),
                        style: TextButton.styleFrom(
                          minimumSize: const Size(56, 36),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                        ),
                        child: Text(context.tr('去设置')),
                      ),
                    ],
                  ],
                ),
              ),
            ],
            const SizedBox(height: 6),
            // 顶部紧凑周期快切
            TokenUsagePeriodRail(period: _period, onChanged: _switchPeriod),
            const SizedBox(height: 12),
            // 紧凑战绩海报预览舞台（所见即所得，>=1080px 宽高清离屏导出）
            Center(
              child: ConstrainedBox(
                constraints: BoxConstraints(maxHeight: previewMaxHeight),
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(20),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.12),
                            blurRadius: 18,
                            offset: const Offset(0, 6),
                          ),
                        ],
                      ),
                      // 圆角只裁剪预览，导出的图层保留完整矩形背景。
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(20),
                        child: RepaintBoundary(
                          key: _posterBoundaryKey,
                          child: TokenUsageSharePoster(
                            data: _data,
                            period: _data.period,
                            posterTheme: _posterTheme,
                            hideCost: _hideCost,
                            displayName: widget.displayName,
                          ),
                        ),
                      ),
                    ),
                    if (_loadingPeriod)
                      Positioned.fill(
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: tokens.surface.withValues(alpha: 0.72),
                            borderRadius: BorderRadius.circular(20),
                          ),
                          child: const Center(
                            child: SizedBox.square(
                              dimension: 24,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            // 底部控制行：双风格胶囊 + 隐藏费用开关
            LayoutBuilder(
              builder: (context, constraints) {
                final stackControls =
                    constraints.maxWidth < 290 || textScale > 1.35;
                final themeControl =
                    SettingsSegmentedControl<TokenUsagePosterTheme>(
                      key: const ValueKey('token-usage-poster-theme-switch'),
                      compact: true,
                      segments: [
                        ButtonSegment(
                          value: TokenUsagePosterTheme.editorialDark,
                          label: Text(context.tr('暗黑编辑')),
                        ),
                        ButtonSegment(
                          value: TokenUsagePosterTheme.warmPaper,
                          label: Text(context.tr('宣纸浅色')),
                        ),
                      ],
                      selected: {_posterTheme},
                      onSelectionChanged: (v) =>
                          setState(() => _posterTheme = v.first),
                    );
                if (!hasCost) {
                  return themeControl;
                }
                final hideCostToggle = InkWell(
                  key: const ValueKey('token-usage-hide-cost-toggle'),
                  borderRadius: BorderRadius.circular(10),
                  onTap: () => setState(() => _hideCost = !_hideCost),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(minHeight: 44),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            context.tr('隐藏费用'),
                            style: textTheme.labelMedium?.copyWith(
                              color: tokens.textSecondary,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Switch.adaptive(
                            value: _hideCost,
                            onChanged: (v) => setState(() => _hideCost = v),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
                if (stackControls) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      themeControl,
                      const SizedBox(height: 6),
                      Align(
                        alignment: Alignment.centerRight,
                        child: hideCostToggle,
                      ),
                    ],
                  );
                }
                return Row(
                  children: [
                    Expanded(child: themeControl),
                    const SizedBox(width: 8),
                    hideCostToggle,
                  ],
                );
              },
            ),
            const SizedBox(height: 10),
            // 4:6 双主次动作按钮（>= 48dp 触控热区）
            Row(
              children: [
                Expanded(
                  flex: 4,
                  child: FilledButton.tonalIcon(
                    key: const ValueKey('token-usage-poster-save-button'),
                    onPressed: busy || _loadingPeriod ? null : _handleSave,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    icon: _saving
                        ? const SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.download_outlined, size: 18),
                    label: Text(
                      context.tr('保存'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  flex: 6,
                  child: FilledButton.icon(
                    key: const ValueKey('token-usage-poster-share-button'),
                    onPressed: busy || _loadingPeriod ? null : _handleShare,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    icon: _sharing
                        ? SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Theme.of(context).colorScheme.onPrimary,
                            ),
                          )
                        : const Icon(Icons.ios_share_rounded, size: 18),
                    label: Text(
                      context.tr('分享'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
