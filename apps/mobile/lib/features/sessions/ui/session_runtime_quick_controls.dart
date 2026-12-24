part of 'session_runtime_quick_selector_view.dart';

extension _QuickControls on _SessionRuntimeQuickSelectorState {
  static const double _anchorMaxWidth = 320;
  static const double _menuMaxHeight = 360;
  static const double _unifiedMenuMaxHeight = 416;
  static const double _unifiedCardMaxWidth = 280;
  static const double _unifiedDefaultInset = AppLayoutTokens.spaceLg;
  static const double _unifiedTrailingSnapAllowance = 120;
  static const ValueKey<String> _indicatorKey = ValueKey(
    'session-runtime-selector-indicator',
  );
  Widget _buildControls(BuildContext context) {
    final tokens = context.appThemeTokens;
    final modelLabel = compactModelLabel(widget.modelLabel);
    final hasReasoning =
        widget.supportsReasoningEffort &&
        (widget.reasoningEffort?.trim().isNotEmpty ?? false);
    final fastEnabled =
        widget.supportsServiceTier && widget.serviceTier == 'fast';
    final visibleModelLabel = widget.supportsModel && widget.showModelSelector
        ? modelLabel
        : null;
    final fallbackLabel =
        visibleModelLabel == null && !fastEnabled && !hasReasoning
        ? context.tr('选择推理强度')
        : null;
    final contextPercentage = widget.showContextUsage
        ? contextWindowUsagePercent(
            usedTokens: widget.contextUsedTokens,
            contextWindowTokens: widget.contextWindowTokens,
          )
        : null;
    final modelSelector = SessionRuntimePanelViewport(
      controllers: [_menuController, _contextUsageMenuController],
      builder: (menuContext) {
        final media = MediaQuery.of(menuContext);
        final effectiveInset = widget.unifiedPanel
            ? (widget.menuHorizontalInset > 0
                  ? widget.menuHorizontalInset
                  : _unifiedDefaultInset)
            : widget.menuHorizontalInset;
        final targetMaxWidth = widget.unifiedPanel
            ? math.min(widget.menuMaxWidth, _unifiedCardMaxWidth)
            : widget.menuMaxWidth;
        // 一体化面板收窄为精致悬浮卡片；键盘变化会重新计算高度和锚点位置。
        final menuWidth = math.max(
          0.0,
          math.min(
            targetMaxWidth + 2 * effectiveInset,
            media.size.width - media.padding.horizontal,
          ),
        );
        final menuMaxHeight = math.min(
          widget.unifiedPanel ? _unifiedMenuMaxHeight : _menuMaxHeight,
          math.max(
            0.0,
            media.size.height -
                media.padding.vertical -
                media.viewInsets.bottom -
                64,
          ),
        );
        // MenuAnchor 的 reservedPadding 只限制尺寸，不限制贴边定位。
        // 将悬浮间距放在透明菜单内部，确保背景表面在触边重定位后仍有屏幕边缘安全留白与完整阴影。
        final menuPadding = EdgeInsets.symmetric(
          horizontal: effectiveInset,
          vertical: widget.unifiedPanel ? 10 : (effectiveInset > 0 ? 8 : 0),
        );
        if (widget.unifiedPanel && _menuOpen) {
          AppScope.read(context).binding.addPostFrameCallback((_) {
            if (!mounted || !_menuOpen) return;
            final nextRect = _measureAnchorRectInOverlay();
            if (nextRect != null &&
                (_anchorRectInOverlay == null ||
                    (nextRect.left - _anchorRectInOverlay!.left).abs() > 0.5 ||
                    (nextRect.right - _anchorRectInOverlay!.right).abs() >
                        0.5)) {
              _updateMenu(() => _anchorRectInOverlay = nextRect);
            }
          });
        }
        final anchorRect = _anchorRectInOverlay;
        final textDirection = Directionality.of(menuContext);
        double horizontalOffset = -menuWidth;
        if (widget.unifiedPanel && anchorRect != null) {
          final allowedLeft = media.padding.left;
          final allowedRight = media.size.width - media.padding.right;
          final maxMenuLeft = math.max(allowedLeft, allowedRight - menuWidth);
          // 会话与新建页右侧还隔着上下文圆环和权限按钮，向右吸附至视口右侧安全线避免弹窗悬在屏幕中间。
          final desiredMenuLeft = switch ((
            widget.alignMenuToStart,
            textDirection,
          )) {
            (true, TextDirection.ltr) =>
              (anchorRect.left - effectiveInset).clamp(
                allowedLeft,
                maxMenuLeft,
              ),
            (false, TextDirection.ltr) =>
              (math.min(
                        allowedRight,
                        anchorRect.right + _unifiedTrailingSnapAllowance,
                      ) -
                      menuWidth)
                  .clamp(allowedLeft, maxMenuLeft),
            (true, TextDirection.rtl) =>
              (math.min(allowedRight, anchorRect.right + effectiveInset) -
                      menuWidth)
                  .clamp(allowedLeft, maxMenuLeft),
            (false, TextDirection.rtl) =>
              math
                  .max(
                    allowedLeft,
                    anchorRect.left - _unifiedTrailingSnapAllowance,
                  )
                  .clamp(allowedLeft, maxMenuLeft),
          };
          horizontalOffset = textDirection == TextDirection.rtl
              ? anchorRect.left - menuWidth - desiredMenuLeft
              : desiredMenuLeft - anchorRect.right;
        }
        return MenuAnchor(
          key: ValueKey(widget.providerConfigId),
          controller: _menuController,
          useRootOverlay: true,
          clipBehavior: widget.unifiedPanel ? Clip.none : Clip.hardEdge,
          animated:
              sessionSelectionMotionDuration(menuContext) != Duration.zero,
          onOpen: () {
            if (mounted && !_menuOpen) _updateMenu(() => _menuOpen = true);
          },
          onAnimationStatusChanged: (status) {
            if (status == AnimationStatus.reverse) {
              // 动画结束才触发 onClose，取消旧保存回调和翻转箭头必须在退出开始时完成。
              _cancelSelectionClose();
              if (mounted && _menuOpen) _updateMenu(() => _menuOpen = false);
            }
          },
          crossAxisUnconstrained: false,
          alignmentOffset: Offset(horizontalOffset, 4),
          reservedPadding: const EdgeInsets.symmetric(vertical: 8),
          style: MenuStyle(
            minimumSize: WidgetStatePropertyAll(Size(menuWidth, 0)),
            maximumSize: WidgetStatePropertyAll(Size(menuWidth, menuMaxHeight)),
            backgroundColor: const WidgetStatePropertyAll(Colors.transparent),
            surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
            shadowColor: const WidgetStatePropertyAll(Colors.transparent),
            elevation: const WidgetStatePropertyAll(0),
            side: const WidgetStatePropertyAll(BorderSide.none),
            padding: WidgetStatePropertyAll(menuPadding),
            shape: const WidgetStatePropertyAll(
              RoundedRectangleBorder(
                borderRadius: SessionRuntimePanelSurface.borderRadius,
              ),
            ),
            alignment: AlignmentDirectional.bottomEnd,
          ),
          onClose: () {
            _cancelSelectionClose();
            _feedbackModel = null;
            _savingModel = false;
            _showModels = false;
            if (mounted && _menuOpen) _updateMenu(() => _menuOpen = false);
          },
          menuChildren: _menuChildren(
            math.max(0, menuMaxHeight - menuPadding.vertical),
          ),
          builder: (context, controller, child) {
            final arrowDuration = sessionSelectionMotionDuration(context);
            final isDark = Theme.of(context).brightness == Brightness.dark;
            final isUltra =
                widget.reasoningEffort?.trim().toLowerCase() == 'ultra';
            final effortBadgeColor = isUltra
                ? (isDark ? const Color(0xFFC084FC) : const Color(0xFF9333EA))
                : (isDark ? const Color(0xFF8B9DFF) : const Color(0xFF4F46E5));
            final brandKey = widget.unifiedPanel
                ? ProviderIcon.resolveProviderKey(
                    provider:
                        widget.providerHint ?? _providerCatalog?.provider ?? '',
                    modelLabel:
                        '${widget.selectedModel ?? ''} ${widget.effectiveModel} $modelLabel',
                  )
                : '';
            return Tooltip(
              message: context.tr('选择模型、速度和推理强度'),
              child: TextButton(
                key: _anchorButtonKey,
                onPressed: widget.enabled && !_loading
                    ? () => unawaited(_handleAnchorPressed())
                    : null,
                style: TextButton.styleFrom(
                  minimumSize: Size(0, widget.minAnchorHeight),
                  padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 8, 4),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: _anchorMaxWidth),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      if (widget.unifiedPanel && visibleModelLabel != null) ...[
                        ProviderBrandMark(
                          key: const ValueKey(
                            'session-runtime-anchor-brand-icon',
                          ),
                          brandKey: brandKey,
                          size: 15,
                          selected: true,
                        ),
                        const SizedBox(width: 6),
                      ],
                      if (visibleModelLabel != null || fallbackLabel != null)
                        Flexible(
                          child: Text(
                            visibleModelLabel ?? fallbackLabel!,
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.ellipsis,
                            textAlign: TextAlign.right,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  color: widget.unifiedPanel
                                      ? tokens.textPrimary
                                      : tokens.accent,
                                  fontWeight: widget.unifiedPanel
                                      ? FontWeight.w700
                                      : FontWeight.w800,
                                ),
                          ),
                        ),
                      if (widget.unifiedPanel && hasReasoning) ...[
                        if (visibleModelLabel != null) const SizedBox(width: 5),
                        Text(
                          UsageText.reasoningEffortToken(widget.reasoningEffort),
                          key: const ValueKey(
                            'session-runtime-anchor-reasoning-badge',
                          ),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: effortBadgeColor,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                      ],
                      if (fastEnabled) ...[
                        if (visibleModelLabel != null ||
                            (widget.unifiedPanel && hasReasoning))
                          const SizedBox(width: 4),
                        Icon(
                          Icons.bolt_rounded,
                          key: const ValueKey(
                            'session-runtime-anchor-fast-icon',
                          ),
                          size: 14,
                          color: tokens.accent,
                        ),
                      ],
                      if (!widget.unifiedPanel && hasReasoning) ...[
                        if (visibleModelLabel != null || fastEnabled)
                          const SizedBox(width: 5),
                        SessionReasoningEffortIcon(
                          key: const ValueKey(
                            'session-runtime-anchor-reasoning-icon',
                          ),
                          effort: widget.reasoningEffort,
                        ),
                      ],
                      const SizedBox(width: 3),
                      // 只移动箭头绘制位置，保留模型文字和按钮总宽度的既有布局。
                      Transform.translate(
                        offset: const Offset(4, 0),
                        child: SizedBox.square(
                          key: _indicatorKey,
                          dimension: 18,
                          child: Center(
                            child: AnimatedRotation(
                              turns: _menuOpen ? 0.5 : 0,
                              duration: arrowDuration,
                              curve: AppMotion.stateCurve,
                              child: Icon(
                                Icons.keyboard_arrow_down_rounded,
                                size: 18,
                                color: widget.unifiedPanel
                                    ? tokens.textSecondary
                                    : null,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
    if (contextPercentage == null) {
      return modelSelector;
    }
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: _anchorMaxWidth + 28),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(child: modelSelector),
          _buildContextUsageButton(context, contextPercentage),
        ],
      ),
    );
  }
}
