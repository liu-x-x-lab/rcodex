import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

enum DesktopCodeBlockSize { standard, sm }

enum DesktopCodeBlockVariant { standard, destructive }

typedef DesktopCodeSpanBuilder =
    TextSpan Function(String source, TextStyle baseStyle, Brightness brightness);

/// 桌面端统一代码块：支持亮暗语法高亮钩子、2000ms 复制绿勾反馈、紧凑变体与横向/换行切换。
final class DesktopCodeBlock extends StatefulWidget {
  const DesktopCodeBlock({
    super.key,
    required this.code,
    this.language,
    this.title,
    this.size = DesktopCodeBlockSize.standard,
    this.variant = DesktopCodeBlockVariant.standard,
    this.wrapLines = false,
    this.allowWrapToggle = false,
    this.showHeader = true,
    this.maxLines = 800,
    this.maxCharacters = 65536,
    this.maxHeight,
    this.showLineNumbers = true,
    this.spanBuilder,
    this.onCopy,
  });

  final String code;
  final String? language;
  final String? title;
  final DesktopCodeBlockSize size;
  final DesktopCodeBlockVariant variant;
  final bool wrapLines;
  final bool allowWrapToggle;
  final bool showHeader;
  final int maxLines;
  final int maxCharacters;
  final double? maxHeight;
  final bool showLineNumbers;
  final DesktopCodeSpanBuilder? spanBuilder;
  final VoidCallback? onCopy;

  @override
  State<DesktopCodeBlock> createState() => _DesktopCodeBlockState();
}

final class _DesktopCodeBlockState extends State<DesktopCodeBlock> {
  late bool _wrapLines = widget.wrapLines;

  @override
  void didUpdateWidget(covariant DesktopCodeBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.wrapLines != widget.wrapLines) {
      _wrapLines = widget.wrapLines;
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final isDestructive = widget.variant == DesktopCodeBlockVariant.destructive;
    final isCompact = widget.size == DesktopCodeBlockSize.sm;
    final bounded = widget.code.length > widget.maxCharacters
        ? '${widget.code.substring(0, widget.maxCharacters)}\n\n内容已截断。'
        : widget.code;
    final lines = bounded.split('\n').take(widget.maxLines).toList(growable: false);
    final displayTitle = widget.title?.trim().isNotEmpty == true
        ? widget.title!.trim()
        : widget.language?.trim().isNotEmpty == true
        ? widget.language!.trim()
        : '代码';

    final baseStyle = DesktopType.code.copyWith(
      fontSize: isCompact ? 11.5 : 12.5,
      color: isDestructive ? danger.foreground : tokens.textPrimary,
    );
    final highlighted = widget.spanBuilder != null
        ? widget.spanBuilder!(
            lines.join('\n'),
            baseStyle,
            Theme.of(context).brightness,
          )
        : null;

    final codeViewport = _wrapLines
        ? SelectionArea(
            child: Padding(
              padding: EdgeInsets.symmetric(
                horizontal: isCompact ? 10 : 12,
                vertical: isCompact ? 8 : 10,
              ),
              child: highlighted != null
                  ? Text.rich(highlighted)
                  : Text(lines.join('\n'), style: baseStyle),
            ),
          )
        : SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SelectionArea(
              child: Padding(
                padding: EdgeInsets.symmetric(vertical: isCompact ? 6 : 8),
                child: widget.showLineNumbers && highlighted == null
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          for (
                            var lineIndex = 0;
                            lineIndex < lines.length;
                            lineIndex++
                          )
                            _DesktopCodeLine(
                              lineNumber: lineIndex + 1,
                              content: lines[lineIndex],
                              showLineNumber: true,
                              style: baseStyle,
                            ),
                        ],
                      )
                    : Padding(
                        padding: EdgeInsets.symmetric(
                          horizontal: isCompact ? 10 : 12,
                        ),
                        child: highlighted != null
                            ? Text.rich(highlighted)
                            : Text(lines.join('\n'), style: baseStyle),
                      ),
              ),
            ),
          );

    final boundedBody = widget.maxHeight == null
        ? codeViewport
        : ConstrainedBox(
            constraints: BoxConstraints(maxHeight: widget.maxHeight!),
            child: SingleChildScrollView(child: codeViewport),
          );

    return DecoratedBox(
      decoration: BoxDecoration(
        color: isDestructive
            ? danger.soft.withValues(alpha: 0.45)
            : tokens.muted,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        border: Border.all(
          color: isDestructive ? danger.border : tokens.border,
        ),
      ),
      child: widget.showHeader
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                _DesktopCodeHeader(
                  title: displayTitle,
                  code: bounded,
                  compact: isCompact,
                  destructive: isDestructive,
                  wrapLines: _wrapLines,
                  onToggleWrap: widget.allowWrapToggle
                      ? () => setState(() => _wrapLines = !_wrapLines)
                      : null,
                  onCopy: widget.onCopy,
                ),
                Divider(
                  height: 1,
                  color: isDestructive ? danger.border : tokens.border,
                ),
                boundedBody,
              ],
            )
          : Stack(
              children: [
                boundedBody,
                Positioned(
                  right: 6,
                  top: 6,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: tokens.card.withValues(alpha: 0.92),
                      borderRadius: BorderRadius.circular(DesktopRadius.sm),
                      border: Border.all(color: tokens.border),
                    ),
                    child: _DesktopCodeCopyButton(
                      code: bounded,
                      compact: isCompact,
                      onCopy: widget.onCopy,
                    ),
                  ),
                ),
              ],
            ),
    );
  }
}

final class DesktopDiffBlock extends StatelessWidget {
  const DesktopDiffBlock({
    super.key,
    required this.diff,
    this.title,
    this.split = false,
    this.maxLines = 800,
    this.onCopy,
  });

  final String diff;
  final String? title;
  final bool split;
  final int maxLines;
  final VoidCallback? onCopy;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final lines = diff.split('\n').take(maxLines).toList(growable: false);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.muted,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        border: Border.all(color: tokens.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _DesktopCodeHeader(
            title: title ?? 'Diff',
            code: diff,
            onCopy: onCopy,
          ),
          Divider(height: 1, color: tokens.border),
          if (split)
            _DesktopSplitDiff(lines: lines)
          else
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: SelectionArea(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (
                      var lineIndex = 0;
                      lineIndex < lines.length;
                      lineIndex++
                    )
                      _DesktopDiffLine(
                        lineNumber: lineIndex + 1,
                        line: lines[lineIndex],
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

final class _DesktopCodeHeader extends StatelessWidget {
  const _DesktopCodeHeader({
    required this.title,
    required this.code,
    this.compact = false,
    this.destructive = false,
    this.wrapLines = false,
    this.onToggleWrap,
    this.onCopy,
  });

  final String title;
  final String code;
  final bool compact;
  final bool destructive;
  final bool wrapLines;
  final VoidCallback? onToggleWrap;
  final VoidCallback? onCopy;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 8 : 10,
        compact ? 4 : 6,
        6,
        compact ? 4 : 6,
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DesktopType.caption.copyWith(
                fontSize: compact ? 11 : 12,
                fontFamily: DesktopType.code.fontFamily,
                color: destructive ? danger.foreground : tokens.textMuted,
              ),
            ),
          ),
          if (onToggleWrap != null) ...[
            DesktopButton(
              tooltip: wrapLines ? '取消自动换行' : '自动换行',
              height: compact ? 22 : 24,
              selected: wrapLines,
              padding: const EdgeInsets.symmetric(horizontal: 6),
              onPressed: onToggleWrap,
              child: Text(
                wrapLines ? '换行' : '单行',
                style: DesktopType.micro,
              ),
            ),
            const SizedBox(width: 4),
          ],
          _DesktopCodeCopyButton(
            code: code,
            compact: compact,
            onCopy: onCopy,
          ),
        ],
      ),
    );
  }
}

final class _DesktopCodeCopyButton extends StatefulWidget {
  const _DesktopCodeCopyButton({
    required this.code,
    this.compact = false,
    this.onCopy,
  });

  final String code;
  final bool compact;
  final VoidCallback? onCopy;

  @override
  State<_DesktopCodeCopyButton> createState() => _DesktopCodeCopyButtonState();
}

final class _DesktopCodeCopyButtonState extends State<_DesktopCodeCopyButton> {
  Timer? _resetTimer;
  var _copied = false;

  @override
  void dispose() {
    _resetTimer?.cancel();
    super.dispose();
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.code));
    widget.onCopy?.call();
    _resetTimer?.cancel();
    if (!mounted) return;
    setState(() => _copied = true);
    _resetTimer = Timer(const Duration(milliseconds: 2000), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final success = RcodexDesktopTokens.of(context).semantic(DesktopTone.success);
    return DesktopButton(
      tooltip: _copied ? '已复制' : '复制代码',
      height: widget.compact ? 22 : 24,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      onPressed: () => unawaited(_copy()),
      child: DesktopIcon(
        _copied ? DesktopGlyph.check : DesktopGlyph.copy,
        size: widget.compact ? 12 : 13,
        color: _copied ? success.foreground : null,
      ),
    );
  }
}

final class _DesktopCodeLine extends StatelessWidget {
  const _DesktopCodeLine({
    required this.lineNumber,
    required this.content,
    required this.showLineNumber,
    required this.style,
  });

  final int lineNumber;
  final String content;
  final bool showLineNumber;
  final TextStyle style;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 1),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (showLineNumber)
            SizedBox(
              width: 42,
              child: Text(
                '$lineNumber',
                textAlign: TextAlign.right,
                style: style.copyWith(color: tokens.textMuted),
              ),
            ),
          if (showLineNumber) const SizedBox(width: 12),
          Text(content, style: style),
        ],
      ),
    );
  }
}

final class _DesktopDiffLine extends StatelessWidget {
  const _DesktopDiffLine({required this.lineNumber, required this.line});

  final int lineNumber;
  final String line;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final tone = line.startsWith('+') && !line.startsWith('+++')
        ? DesktopTone.success
        : line.startsWith('-') && !line.startsWith('---')
        ? DesktopTone.danger
        : line.startsWith('@@')
        ? DesktopTone.info
        : DesktopTone.neutral;
    final colors = tokens.semantic(tone);
    return ColoredBox(
      color: tone == DesktopTone.neutral ? Colors.transparent : colors.soft,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 1),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 42,
              child: Text(
                '$lineNumber',
                textAlign: TextAlign.right,
                style: DesktopType.code.copyWith(color: tokens.textMuted),
              ),
            ),
            const SizedBox(width: 12),
            Text(
              line,
              style: DesktopType.code.copyWith(color: colors.foreground),
            ),
          ],
        ),
      ),
    );
  }
}

final class _DesktopSplitDiff extends StatelessWidget {
  const _DesktopSplitDiff({required this.lines});

  final List<String> lines;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final rows =
        <
          ({
            String left,
            String right,
            DesktopTone leftTone,
            DesktopTone rightTone,
          })
        >[];
    for (final line in lines) {
      if (line.startsWith('-') && !line.startsWith('---')) {
        rows.add((
          left: line,
          right: '',
          leftTone: DesktopTone.danger,
          rightTone: DesktopTone.neutral,
        ));
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        rows.add((
          left: '',
          right: line,
          leftTone: DesktopTone.neutral,
          rightTone: DesktopTone.success,
        ));
      } else {
        rows.add((
          left: line,
          right: line,
          leftTone: DesktopTone.neutral,
          rightTone: DesktopTone.neutral,
        ));
      }
    }
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: SelectionArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var rowIndex = 0; rowIndex < rows.length; rowIndex++)
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _DesktopSplitCell(
                    text: rows[rowIndex].left,
                    tone: rows[rowIndex].leftTone,
                    width: 360,
                    tokens: tokens,
                  ),
                  ColoredBox(
                    color: tokens.border,
                    child: const SizedBox(width: 1, height: 22),
                  ),
                  _DesktopSplitCell(
                    text: rows[rowIndex].right,
                    tone: rows[rowIndex].rightTone,
                    width: 360,
                    tokens: tokens,
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

final class _DesktopSplitCell extends StatelessWidget {
  const _DesktopSplitCell({
    required this.text,
    required this.tone,
    required this.width,
    required this.tokens,
  });

  final String text;
  final DesktopTone tone;
  final double width;
  final RcodexDesktopTokens tokens;

  @override
  Widget build(BuildContext context) {
    final colors = tokens.semantic(tone);
    return ColoredBox(
      color: tone == DesktopTone.neutral ? Colors.transparent : colors.soft,
      child: SizedBox(
        width: width,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 1),
          child: Text(
            text,
            style: DesktopType.code.copyWith(color: colors.foreground),
          ),
        ),
      ),
    );
  }
}
