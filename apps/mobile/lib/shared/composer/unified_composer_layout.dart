part of 'unified_chat_composer_view.dart';

extension _ComposerLayout on _UnifiedChatComposerShellState {
  Widget _attachmentButton(BuildContext anchor) {
    final tokens = anchor.appThemeTokens;
    final pick = widget.onPickAttachmentsWithContext;
    final enabled =
        widget.enabled && !widget.submitting && !widget.pickingAttachment;
    return IconButton(
      key: widget.attachButtonKey,
      tooltip: widget.attachTooltip ?? anchor.tr('添加'),
      onPressed: !enabled
          ? null
          : pick == null
          ? widget.onPickAttachments
          : () => pick(anchor),
      constraints: const BoxConstraints.tightFor(width: 44, height: 44),
      padding: EdgeInsets.zero,
      visualDensity: VisualDensity.standard,
      color: tokens.textSecondary,
      disabledColor: tokens.textSecondary.withValues(alpha: .42),
      icon: AnimatedSwitcher(
        duration: AppMotion.resolveCrossFade(anchor, normal: AppMotion.fast),
        child: _showPickerProgress
            ? const SizedBox.square(
                dimension: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.add_rounded),
      ),
    );
  }

  Widget _buildDock(BuildContext context, bool enterToSend) {
    final background = AppScope.of(context).chatBackgroundSettings;
    final scoped = AppScope.maybeOf(context) != null;
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;
    final composerTheme = Theme.of(context).extension<AppComposerTheme>();
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final width = AppPaneMetricsScope.widthOf(context);
    final height = AppViewportHeight.of(context);
    final compact = width <= 380 || height < 460;
    final margin = width < 360 ? 10.0 : AppLayoutTokens.spaceLg;
    final singleLineHeight = _resolveSingleLineHeight(
      context,
      compact: compact,
    );
    final composerRadius = BorderRadius.circular(
      singleLineHeight / 2 + (compact ? 3 : 4),
    );
    final actionSize = singleLineHeight - 2;
    final bottomSafe = widget.applyBottomSafeInset
        ? AppSystemUi.bottomSafeInset(context)
        : 0.0;
    final hasEmbeddedAttachments =
        widget.pendingAttachments.isNotEmpty ||
        widget.pendingWorkspaceFileRefs.isNotEmpty;
    final keyPrefix =
        widget.attachmentKeyPrefix ?? 'composer-pending-attachment';

    // 保持同一个输入子树，矮屏优先露出编辑行，仍能滚动访问附件和操作条。
    Widget limitDock(Widget child) => ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: height < 340 ? 110 : double.infinity,
      ),
      child: SingleChildScrollView(
        primary: false,
        reverse: true,
        physics: height < 340 ? null : const NeverScrollableScrollPhysics(),
        child: child,
      ),
    );

    // 仅测量不含动态 bottomSafe 的净输入区高度，让消息列表在 Build/Layout 当帧直接叠加
    // AppSystemUi.bottomSafeInset，彻底消除关闭输入法时 1 帧时序差引起的流水上下抖动。
    final measuredDock = FloatingDockMeasurer(
      onHeightChanged: widget.onDockHeightChanged,
      child: limitDock(
        SafeArea(
          top: false,
          bottom: false,
          minimum: EdgeInsets.fromLTRB(
            margin,
            0,
            margin,
            AppLayoutTokens.spaceSm,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ...widget.headerWidgets,
              ReeditBar(widget.controller, widget.focusNode),
              RepaintBoundary(
                // 选择手柄和复制菜单位于 Overlay，必须与输入框、胶囊留白使用原生默认分组。
                child: TextFieldTapRegion(
                  child: ListenableBuilder(
                    listenable: Listenable.merge([
                      widget.focusNode,
                      background,
                    ]),
                    builder: (context, child) {
                      final hasFocus = widget.focusNode.hasFocus;
                      final surface = AnimatedContainer(
                        key: widget.surfaceKey,
                        duration: AppMotion.resolve(context, AppMotion.fast),
                        curve: AppMotion.stateCurve,
                        decoration: AppFloatingStyle.surface(
                          tokens,
                          radius: composerRadius,
                          focused: hasFocus,
                          reserveFocusBorder: true,
                          wallpaperActive: scoped
                              ? background.hasActiveWallpaperFor(
                                  Theme.of(context).brightness,
                                )
                              : null,
                        ),
                        child: child,
                      );
                      if (widget.auraOverlayBuilder == null) {
                        return surface;
                      }
                      return Stack(
                        children: [
                          surface,
                          Positioned.fill(
                            child: widget.auraOverlayBuilder!(composerRadius),
                          ),
                        ],
                      );
                    },
                    child: GestureDetector(
                      // 实底胶囊内留白阻断向后方消息列表的幽灵点击，同时点选胶囊空白顺滑聚焦并将光标定位至文本末尾。
                      behavior: HitTestBehavior.opaque,
                      excludeFromSemantics: true,
                      onTap: () {
                        if (!widget.enabled || widget.submitting) return;
                        widget.controller.selection = TextSelection.collapsed(
                          offset: widget.controller.text.length,
                        );
                        if (!widget.focusNode.hasFocus) {
                          widget.focusNode.requestFocus();
                        }
                      },
                      child: Padding(
                        padding: EdgeInsets.all(compact ? 3 : 4),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (hasEmbeddedAttachments)
                              _attachmentStrip(keyPrefix, tokens),
                            if (widget.embeddedHeader != null)
                              widget.embeddedHeader!,
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                if (widget.showAttachButton)
                                  Builder(builder: _attachmentButton),
                                Expanded(
                                  child: ConstrainedBox(
                                    constraints: BoxConstraints(
                                      minHeight: actionSize,
                                    ),
                                    child: Align(
                                      alignment: Alignment.centerLeft,
                                      heightFactor: 1.0,
                                      child: TextField(
                                        key: widget.textFieldKey,
                                        controller: widget.controller,
                                        focusNode: widget.focusNode,
                                        enabled:
                                            widget.enabled &&
                                            !widget.submitting,
                                        minLines: 1,
                                        // 单行会让系统回车结束编辑，横屏也保留多行语义。
                                        maxLines: height < 460
                                            ? 2
                                            : compact
                                            ? 3
                                            : 4,
                                        // 单行时通过外层 minHeight + Align 居中，并与两侧 actionSize 按钮等高对齐；多行自然撑高。
                                        textAlignVertical:
                                            TextAlignVertical.center,
                                        keyboardType: enterToSend
                                            ? TextInputType.text
                                            : TextInputType.multiline,
                                        textInputAction: enterToSend
                                            ? TextInputAction.send
                                            : TextInputAction.newline,
                                        // Flutter 默认先清除组词范围；保留到发送守卫检查后再由输入法完成选词。
                                        onEditingComplete: enterToSend
                                            ? () {}
                                            : null,
                                        onSubmitted: enterToSend
                                            ? _handleKeyboardSubmit
                                            : null,
                                        onTapOutside: (_) => _dismissKeyboard(),
                                        decoration: InputDecoration(
                                          // 底栏外层已按按钮高度居中并承接点击，避免表单最小高度把空白留在文字下方。
                                          constraints: const BoxConstraints(),
                                          isDense: true,
                                          hintText: widget.hintText,
                                          hintMaxLines: 1,
                                          hintStyle: TextStyle(
                                            color: composerTheme == null
                                                ? tokens.textMuted.withValues(
                                                    alpha: 0.68,
                                                  )
                                                : tokens.textMuted,
                                          ),
                                          border: InputBorder.none,
                                          focusedBorder: composerTheme == null
                                              ? null
                                              : InputBorder.none,
                                          fillColor: composerTheme == null
                                              ? null
                                              : Colors.transparent,
                                          contentPadding: EdgeInsets.fromLTRB(
                                            widget.showAttachButton ? 0 : 16,
                                            compact
                                                ? 8
                                                : (composerTheme == null
                                                      ? 12
                                                      : 10),
                                            compact ? 2 : 4,
                                            compact
                                                ? 8
                                                : (composerTheme == null
                                                      ? 12
                                                      : 10),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                                ListenableBuilder(
                                  listenable: widget.focusNode,
                                  builder: (context, _) {
                                    if (!widget.focusNode.hasFocus) {
                                      return const SizedBox.shrink();
                                    }
                                    return SizedBox(
                                      width: compact ? 32 : 36,
                                      height: actionSize,
                                      child: IconButton(
                                        tooltip: context.tr('收起键盘'),
                                        onPressed: _dismissKeyboard,
                                        constraints: BoxConstraints.tightFor(
                                          width: compact ? 32 : 36,
                                          height: actionSize,
                                        ),
                                        padding: EdgeInsets.zero,
                                        visualDensity: VisualDensity.compact,
                                        color: tokens.textSecondary,
                                        icon: const Icon(
                                          Icons.keyboard_hide_rounded,
                                          size: 20,
                                        ),
                                      ),
                                    );
                                  },
                                ),
                                ValueListenableBuilder<bool>(
                                  valueListenable: widget.hasTextListenable,
                                  builder: (context, hasText, _) {
                                    final hasInput =
                                        hasText ||
                                        widget.pendingAttachments.isNotEmpty ||
                                        widget
                                            .pendingWorkspaceFileRefs
                                            .isNotEmpty;
                                    final busy =
                                        widget.submitting ||
                                        widget.interrupting;
                                    final canSubmit =
                                        widget.enabled && hasInput;
                                    final showInterrupt =
                                        widget.canInterrupt && !canSubmit;
                                    final VoidCallback? onPressed = busy
                                        ? null
                                        : showInterrupt
                                        ? () {
                                            AppHaptics.action();
                                            widget.onInterrupt?.call();
                                          }
                                        : canSubmit
                                        ? _handleGuardedSubmit
                                        : null;

                                    final disabledBg = busy
                                        ? (showInterrupt
                                              ? tokens.motion.stopActionBg
                                                    .withValues(alpha: 0.78)
                                              : tokens.warning)
                                        : (showInterrupt
                                              ? tokens.motion.stopActionBg
                                                    .withValues(alpha: 0.36)
                                              : tokens.primary.withValues(
                                                  alpha: isDark ? 0.22 : 0.16,
                                                ));
                                    final actionBg = showInterrupt
                                        ? tokens.motion.stopActionBg
                                        : tokens.primary;
                                    final actionFg = showInterrupt
                                        ? tokens.motion.stopActionFg
                                        : colorScheme.onPrimary;
                                    final tooltip = busy
                                        ? (widget.busyTooltip ??
                                              context.tr('正在等待当前轮终止'))
                                        : showInterrupt
                                        ? (widget.interruptTooltip ??
                                              context.tr('中断当前轮'))
                                        : (widget.sendTooltip ??
                                              context.tr('发送'));
                                    final effectiveButtonKey = showInterrupt
                                        ? (widget.stopButtonKey ??
                                              widget.actionButtonKey)
                                        : widget.actionButtonKey;

                                    return _MorphingComposerActionButton(
                                      buttonKey: effectiveButtonKey,
                                      tooltip: tooltip,
                                      actionSize: actionSize,
                                      compact: compact,
                                      canSubmit: canSubmit,
                                      busy: busy,
                                      showInterrupt: showInterrupt,
                                      backgroundColor: actionBg,
                                      disabledBackgroundColor: disabledBg,
                                      foregroundColor: actionFg,
                                      disabledForegroundColor: canSubmit || busy
                                          ? actionFg
                                          : tokens.textMuted.withValues(
                                              alpha: 0.72,
                                            ),
                                      iconKeyPrefix: widget.actionIconKeyPrefix,
                                      errorCount: widget.submitErrorCount,
                                      onPressed: onPressed,
                                    );
                                  },
                                ),
                              ],
                            ),
                          ],
                        ),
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

    final dockContent = RepaintBoundary(
      child: Container(
        key: widget.fadeKey,
        padding: EdgeInsets.only(bottom: bottomSafe),
        child: measuredDock,
      ),
    );

    if (widget.transientOverlayWidgets.isEmpty) {
      return dockContent;
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SafeArea(
          top: false,
          bottom: false,
          minimum: const EdgeInsets.symmetric(
            horizontal: AppLayoutTokens.spaceLg,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: widget.transientOverlayWidgets,
          ),
        ),
        dockContent,
      ],
    );
  }
}
