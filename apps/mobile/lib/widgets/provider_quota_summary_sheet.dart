import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../features/providers/state/provider_quota_controller.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/provider_quota_summary.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'provider_quota_card.dart';

Future<void> showProviderQuotaSummarySheet(
  BuildContext context, {
  required AuthConfig config,
  GatewayApi gatewayApi = const GatewayApi(),
  BuildContext? anchorContext,
}) {
  Rect? anchorRect;
  if (anchorContext != null && anchorContext.mounted) {
    final renderObject = anchorContext.findRenderObject();
    if (renderObject is RenderBox && renderObject.hasSize) {
      final offset = renderObject.localToGlobal(Offset.zero);
      anchorRect = offset & renderObject.size;
    }
  }

  return showGeneralDialog<void>(
    context: context,
    useRootNavigator: true,
    barrierDismissible: true,
    barrierLabel: MaterialLocalizations.of(context).modalBarrierDismissLabel,
    barrierColor: Colors.black.withValues(alpha: 0.08),
    transitionDuration: AppMotion.resolve(context, AppMotion.standard),
    pageBuilder: (dialogContext, _, _) {
      final media = MediaQuery.of(dialogContext);
      final screenSize = media.size;
      final padding = media.padding;
      const edge = AppLayoutTokens.spaceLg;
      final safeLeft = padding.left + edge;
      final safeRight = padding.right + edge;
      final safeTop = padding.top + edge;
      final safeBottom = padding.bottom + edge;
      final availableWidth = math.max(
        220.0,
        screenSize.width - safeLeft - safeRight,
      );
      final cardWidth = math.min(308.0, availableWidth);
      final availableHeight = math.max(
        180.0,
        screenSize.height - safeTop - safeBottom,
      );
      final maxCardHeight = math.min(360.0, availableHeight * 0.65);

      final left = anchorRect != null
          ? (anchorRect.right - cardWidth)
                .clamp(safeLeft, screenSize.width - safeRight - cardWidth)
                .toDouble()
          : ((screenSize.width - cardWidth) / 2)
                .clamp(safeLeft, screenSize.width - safeRight - cardWidth)
                .toDouble();
      final preferredTop = anchorRect != null
          ? anchorRect.bottom + 6
          : safeTop + 56;
      final maxTop = math.max(
        safeTop,
        screenSize.height - safeBottom - maxCardHeight,
      );
      final top = preferredTop.clamp(safeTop, maxTop).toDouble();

      return Stack(
        children: [
          Positioned(
            left: left,
            top: top,
            width: cardWidth,
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: maxCardHeight),
              child: _FloatingQuotaFrame(
                child: ProviderQuotaSummarySheet(
                  config: config,
                  gatewayApi: gatewayApi,
                ),
              ),
            ),
          ),
        ],
      );
    },
    transitionBuilder: (dialogContext, animation, _, child) {
      if (AppMotion.disabled(dialogContext)) {
        return child;
      }
      final curved = CurvedAnimation(
        parent: animation,
        curve: AppMotion.enterCurve,
        reverseCurve: AppMotion.exitCurve,
      );
      return FadeTransition(
        opacity: curved,
        child: ScaleTransition(
          scale: Tween<double>(begin: 0.96, end: 1.0).animate(curved),
          alignment: anchorRect != null
              ? Alignment.topRight
              : Alignment.topCenter,
          child: child,
        ),
      );
    },
  );
}

class _FloatingQuotaFrame extends StatelessWidget {
  const _FloatingQuotaFrame({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      key: const ValueKey('provider-quota-floating-card'),
      color: AppModalStyle.surface(tokens),
      surfaceTintColor: Colors.transparent,
      shadowColor: tokens.shadow.withValues(alpha: 0.22),
      elevation: 6,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: BorderSide(color: tokens.border.withValues(alpha: 0.85)),
      ),
      clipBehavior: Clip.antiAlias,
      child: child,
    );
  }
}

/// 侧栏顶栏轻量额度浮窗：仅展示有限额度的 Provider，打开或刷新时按需拉取。
class ProviderQuotaSummarySheet extends StatefulWidget {
  const ProviderQuotaSummarySheet({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<ProviderQuotaSummarySheet> createState() =>
      _ProviderQuotaSummarySheetState();
}

class _ProviderQuotaSummarySheetState extends State<ProviderQuotaSummarySheet> {
  late ProviderQuotaSummaryController _controller =
      ProviderQuotaSummaryController(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
      );

  @override
  void initState() {
    super.initState();
    unawaited(_controller.load(refresh: false));
  }

  @override
  void didUpdateWidget(covariant ProviderQuotaSummarySheet oldWidget){
    super.didUpdateWidget(oldWidget);
    if(widget.config!=oldWidget.config||widget.gatewayApi!=oldWidget.gatewayApi){
      _controller.dispose();
      _controller=ProviderQuotaSummaryController(config:widget.config,gatewayApi:widget.gatewayApi)..load();
    }
  }
  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;

    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) {
        final rawItems =
            _controller.summary?.items ?? const <ProviderQuotaSummaryItem>[];
        final visibleItems = filterVisibleQuotaItems(rawItems);

        return Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 6, 6),
              child: Row(
                children: [
                  Icon(
                    Icons.account_balance_wallet_outlined,
                    size: 16,
                    color: tokens.primary,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      context.tr('模型额度'),
                      style: textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  SizedBox.square(
                    dimension: 30,
                    child: IconButton(
                      key: const ValueKey('provider-quota-refresh-button'),
                      tooltip: context.tr('刷新'),
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints(),
                      onPressed: _controller.loading
                          ? null
                          : () => unawaited(_controller.load(refresh: true)),
                      icon: _controller.loading
                          ? const SizedBox.square(
                              dimension: 15,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Icon(
                              Icons.refresh_rounded,
                              size: 18,
                              color: tokens.textSecondary,
                            ),
                    ),
                  ),
                ],
              ),
            ),
            Divider(
              height: 1,
              thickness: 1,
              color: tokens.border.withValues(alpha: 0.6),
            ),
            if (_controller.error != null && _controller.summary != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                child: Text(
                  context.tr('刷新失败，当前显示上次读取的数据。'),
                  style: textTheme.bodySmall?.copyWith(color: tokens.danger),
                ),
              ),
            Flexible(
              child: _buildBody(
                context,
                rawItems: rawItems,
                visibleItems: visibleItems,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildBody(
    BuildContext context, {
    required List<ProviderQuotaSummaryItem> rawItems,
    required List<ProviderQuotaSummaryItem> visibleItems,
  }) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final summary = _controller.summary;
    final loading = _controller.loading;
    final error = _controller.error;

    if (loading && summary == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 20),
        child: Text(
          context.tr('正在获取最新额度…'),
          textAlign: TextAlign.center,
          style: textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
        ),
      );
    }

    if (error != null && summary == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              context.tr('获取额度失败，请点击刷新重试'),
              style: textTheme.bodySmall?.copyWith(color: tokens.danger),
              textAlign: TextAlign.center,
            ),
            if (error.trim().isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                error,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                textAlign: TextAlign.center,
              ),
            ],
          ],
        ),
      );
    }

    if (visibleItems.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 18),
        child: Text(
          context.tr(
            rawItems.isEmpty ? '当前没有可查询额度的已启用 Provider' : '当前没有有限额度的 Provider',
          ),
          textAlign: TextAlign.center,
          style: textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
        ),
      );
    }

    return ListView.separated(
      shrinkWrap: true,
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
      itemCount: visibleItems.length,
      separatorBuilder: (_, _) => const SizedBox(height: 8),
      itemBuilder: (context, index) => ProviderQuotaCard(
        key: ValueKey(visibleItems[index].itemKey),
        controller:_controller,
                item: visibleItems[index],
        compact: true,
        config: widget.config,
        gatewayApi: widget.gatewayApi,
        onCooldownCleared: () => unawaited(_controller.load(refresh: false)),
      ),
    );
  }
}
