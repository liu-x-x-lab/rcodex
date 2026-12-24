/// 1:1 对齐 Console 的聊天发送框壳层、动作钮组与通用紧凑搜索/表单输入原语。
library;

import 'package:flutter/material.dart';

import 'desktop_icon.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 三端（会话 / 智能体 / 协作群）共用的 16px 圆角发送框外框壳层。
/// - 默认：`bg-card` + 低对比度边线 + 轻投影 `0 1px 2px`；
/// - 聚焦：`focus-within:border-foreground/30`；
/// - 拖拽：`border-primary/60` + `bg-primary/[0.03]` + `2px primary/20` 柔光环。
final class DesktopComposerShell extends StatelessWidget {
  const DesktopComposerShell({
    super.key,
    required this.child,
    this.focused = false,
    this.dragging = false,
    this.topConnected = false,
  });

  final Widget child;
  final bool focused;
  final bool dragging;
  final bool topConnected;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final radius = topConnected
        ? const BorderRadius.vertical(bottom: Radius.circular(16))
        : BorderRadius.circular(16);
    final borderColor = switch ((dragging, focused, tokens.dark)) {
      (true, _, _) => tokens.primary.withValues(alpha: 0.60),
      (_, true, _) => tokens.textPrimary.withValues(alpha: 0.30),
      (_, _, true) => tokens.textPrimary.withValues(alpha: 0.22),
      _ => tokens.border.withValues(alpha: tokens.border.a * 0.90),
    };
    final bgColor = dragging
        ? Color.alphaBlend(tokens.primary.withValues(alpha: 0.03), tokens.card)
        : (focused
              ? tokens.card
              : Color.alphaBlend(
                  tokens.muted.withValues(alpha: 0.30),
                  tokens.card,
                ));
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: radius,
        border: Border.all(color: borderColor),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: tokens.dark ? 0.25 : 0.05),
            blurRadius: 3,
            offset: const Offset(0, 1),
          ),
          if (dragging)
            BoxShadow(
              color: tokens.primary.withValues(alpha: 0.20),
              spreadRadius: 2,
              blurRadius: 0,
            ),
        ],
      ),
      child: child,
    );
  }
}

/// 三端统一右侧发送 / 停止 / 打断动作区（1:1 对齐 Console `button.tsx size="icon-sm"`）。
final class DesktopComposerActionCluster extends StatelessWidget {
  const DesktopComposerActionCluster({
    super.key,
    required this.busy,
    required this.hasDraft,
    required this.sending,
    required this.canSend,
    this.onSend,
    this.onStop,
    this.onInterruptAndSend,
    this.interruptLabel = '打断并发送',
    this.sendTooltip = '发送 (Enter)',
    this.stopTooltip = '停止执行',
    this.sendButtonKey,
    this.interruptButtonKey,
  });

  final bool busy;
  final bool hasDraft;
  final bool sending;
  final bool canSend;
  final VoidCallback? onSend;
  final VoidCallback? onStop;
  final VoidCallback? onInterruptAndSend;
  final String interruptLabel;
  final String sendTooltip;
  final String stopTooltip;
  final Key? sendButtonKey;
  final Key? interruptButtonKey;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);

    if (busy && !hasDraft) {
      return Tooltip(
        message: stopTooltip,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: sending ? null : onStop,
            borderRadius: BorderRadius.circular(8),
            child: Ink(
              width: 28,
              height: 28,
              decoration: BoxDecoration(
                color: danger.base.withValues(alpha: tokens.dark ? 0.20 : 0.10),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Center(
                child: DesktopIcon(
                  DesktopGlyph.square,
                  size: 16,
                  color: danger.foreground,
                ),
              ),
            ),
          ),
        ),
      );
    }

    final sendButton = Tooltip(
      message: sendTooltip,
      child: Opacity(
        opacity: (canSend || sending) ? 1.0 : 0.50,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: sendButtonKey,
            onTap: canSend && !sending ? onSend : null,
            borderRadius: BorderRadius.circular(8),
            child: Ink(
              width: 28,
              height: 28,
              decoration: BoxDecoration(
                color: tokens.primary,
                borderRadius: BorderRadius.circular(8),
              ),
              child: Center(
                child: sending
                    ? SizedBox(
                        width: 13,
                        height: 13,
                        child: DesktopSpinner(size: 13),
                      )
                    : DesktopIcon(
                        DesktopGlyph.arrowUp,
                        size: 15,
                        color: tokens.onPrimary,
                      ),
              ),
            ),
          ),
        ),
      ),
    );

    if (busy && hasDraft) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (onInterruptAndSend != null) ...[
            Material(
              color: Colors.transparent,
              child: InkWell(
                key: interruptButtonKey,
                onTap: sending ? null : onInterruptAndSend,
                hoverColor: danger.base.withValues(alpha: 0.10),
                borderRadius: BorderRadius.circular(8),
                child: Ink(
                  height: 28,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  decoration: BoxDecoration(
                    color: tokens.dark
                        ? tokens.muted.withValues(alpha: 0.30)
                        : tokens.canvas,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: danger.base.withValues(alpha: 0.35),
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DesktopIcon(
                        DesktopGlyph.squareFilled,
                        size: 12,
                        color: danger.foreground,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        interruptLabel,
                        style: DesktopType.caption.copyWith(
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                          color: danger.foreground,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
          ],
          sendButton,
        ],
      );
    }

    return sendButton;
  }
}

/// 统一 32px 紧凑搜索框（严格垂直居中放大镜图标与文字）。
final class DesktopSearchInput extends StatelessWidget {
  const DesktopSearchInput({
    super.key,
    this.controller,
    this.hintText = '搜索…',
    this.onChanged,
    this.onSubmitted,
    this.width,
    this.suffixIcon,
  });

  final TextEditingController? controller;
  final String hintText;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final double? width;
  final Widget? suffixIcon;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final field = SizedBox(
      height: 32,
      child: TextField(
        controller: controller,
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        textAlignVertical: TextAlignVertical.center,
        style: DesktopType.caption.copyWith(fontSize: 13),
        decoration: InputDecoration(
          isDense: true,
          filled: tokens.dark,
          fillColor: tokens.dark
              ? tokens.muted.withValues(alpha: 0.35)
              : Colors.transparent,
          hintText: hintText,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 10,
            vertical: 0,
          ),
          prefixIcon: Align(
            alignment: Alignment.center,
            widthFactor: 1.0,
            child: Padding(
              padding: const EdgeInsets.only(left: 10, right: 6),
              child: DesktopIcon(
                DesktopGlyph.search,
                size: 13,
                color: tokens.textMuted,
              ),
            ),
          ),
          prefixIconConstraints: const BoxConstraints(
            minWidth: 30,
            minHeight: 32,
          ),
          suffixIcon: suffixIcon,
          suffixIconConstraints: const BoxConstraints(
            minWidth: 28,
            minHeight: 32,
          ),
        ),
      ),
    );
    return width != null ? SizedBox(width: width, child: field) : field;
  }
}

/// Console 风格上置标签表单容器（避免 Material 浮动 `labelText` 压字）。
final class DesktopFormField extends StatelessWidget {
  const DesktopFormField({
    super.key,
    required this.label,
    required this.child,
    this.required = false,
  });

  final String label;
  final Widget child;
  final bool required;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            if (required) ...[
              const SizedBox(width: 2),
              Text(
                '*',
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  color: danger.foreground,
                ),
              ),
            ],
          ],
        ),
        const SizedBox(height: 6),
        child,
      ],
    );
  }
}

/// 干净的 32px 单行 / 多行输入控件，带柔和 2px 聚焦外光环（无浮动标签）。
final class DesktopTextInput extends StatefulWidget {
  const DesktopTextInput({
    super.key,
    this.controller,
    this.hintText,
    this.onChanged,
    this.enabled = true,
    this.minLines = 1,
    this.maxLines = 1,
    this.obscureText = false,
    this.style,
    this.suffixIcon,
    this.maxLength,
  });

  final TextEditingController? controller;
  final String? hintText;
  final ValueChanged<String>? onChanged;
  final bool enabled;
  final int minLines;
  final int maxLines;
  final bool obscureText;
  final TextStyle? style;
  final Widget? suffixIcon;
  final int? maxLength;

  @override
  State<DesktopTextInput> createState() => _DesktopTextInputState();
}

final class _DesktopTextInputState extends State<DesktopTextInput> {
  final _focusNode = FocusNode();
  bool _focused = false;

  @override
  void initState() {
    super.initState();
    _focusNode.addListener(_onFocus);
  }

  void _onFocus() {
    if (mounted) setState(() => _focused = _focusNode.hasFocus);
  }

  @override
  void dispose() {
    _focusNode.removeListener(_onFocus);
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final singleLine = widget.maxLines == 1;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      constraints: BoxConstraints(minHeight: singleLine ? 32 : 68),
      decoration: BoxDecoration(
        color: tokens.dark ? tokens.muted.withValues(alpha: 0.35) : tokens.card,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: _focused ? tokens.borderStrong : tokens.border,
        ),
        boxShadow: _focused
            ? [
                BoxShadow(
                  color: tokens.focusRing.withValues(alpha: 0.25),
                  spreadRadius: 2,
                ),
              ]
            : null,
      ),
      child: TextField(
        focusNode: _focusNode,
        controller: widget.controller,
        enabled: widget.enabled,
        onChanged: widget.onChanged,
        minLines: widget.minLines,
        maxLines: widget.maxLines,
        obscureText: widget.obscureText,
        maxLength: widget.maxLength,
        textAlignVertical: singleLine
            ? TextAlignVertical.center
            : TextAlignVertical.top,
        style:
            widget.style ??
            DesktopType.ui.copyWith(fontWeight: FontWeight.w400),
        decoration: InputDecoration(
          isDense: true,
          filled: false,
          hintText: widget.hintText,
          counterText: widget.maxLength != null ? '' : null,
          suffixIcon: widget.suffixIcon,
          suffixIconConstraints: const BoxConstraints(
            minWidth: 32,
            minHeight: 32,
          ),
          contentPadding: EdgeInsets.symmetric(
            horizontal: 10,
            vertical: singleLine ? 7 : 8,
          ),
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          disabledBorder: InputBorder.none,
        ),
      ),
    );
  }
}
