import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

@immutable
final class DesktopSessionTab {
  const DesktopSessionTab({
    required this.id,
    required this.title,
    this.subtitle,
    this.badge,
    this.tone = DesktopTone.neutral,
    this.running = false,
    this.draft = false,
    this.unread = false,
    this.closable = true,
  });

  final String id;
  final String title;
  final String? subtitle;
  final String? badge;
  final DesktopTone tone;
  final bool running;
  final bool draft;
  final bool unread;
  final bool closable;
}

/// 对齐 Console `SessionTabsBar`：亮底凸起激活标签 + 右侧 `+` 与 `...` 批量关闭菜单。
final class DesktopTabBar extends StatelessWidget {
  const DesktopTabBar({
    super.key,
    required this.tabs,
    required this.activeId,
    required this.onSelect,
    this.onClose,
    this.onNewTab,
    this.onCloseOthers,
    this.onCloseAll,
    this.height = 40,
  });

  final List<DesktopSessionTab> tabs;
  final String? activeId;
  final ValueChanged<String> onSelect;
  final ValueChanged<String>? onClose;
  final VoidCallback? onNewTab;
  final VoidCallback? onCloseOthers;
  final VoidCallback? onCloseAll;
  final double height;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (tabs.isEmpty) return const SizedBox.shrink();
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.muted.withValues(alpha: 0.28),
        border: Border(bottom: BorderSide(color: tokens.borderSubtle)),
      ),
      child: SizedBox(
        height: height,
        child: Row(
          children: [
            Expanded(
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                itemCount: tabs.length,
                separatorBuilder: (context, index) => const SizedBox(width: 4),
                itemBuilder: (context, index) {
                  final tab = tabs[index];
                  return _TabItem(
                    tab: tab,
                    selected: tab.id == activeId,
                    onSelect: () => onSelect(tab.id),
                    onClose: tab.closable && onClose != null
                        ? () => onClose!(tab.id)
                        : null,
                  );
                },
              ),
            ),
            if (onNewTab != null ||
                onCloseOthers != null ||
                onCloseAll != null) ...[
              Container(
                width: 1,
                height: 18,
                color: tokens.border,
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (onNewTab != null)
                      DesktopButton(
                        tooltip: '新建会话',
                        height: 28,
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        onPressed: onNewTab,
                        child: const DesktopIcon(DesktopGlyph.plus, size: 14),
                      ),
                    if (onCloseOthers != null || onCloseAll != null)
                      PopupMenuButton<String>(
                        tooltip: '标签操作',
                        padding: EdgeInsets.zero,
                        color: tokens.popover,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(DesktopRadius.lg),
                          side: BorderSide(color: tokens.border),
                        ),
                        onSelected: (action) {
                          if (action == 'others') onCloseOthers?.call();
                          if (action == 'all') onCloseAll?.call();
                        },
                        itemBuilder: (context) => [
                          if (onCloseOthers != null)
                            const PopupMenuItem(
                              value: 'others',
                              child: Text('关闭其他标签', style: DesktopType.caption),
                            ),
                          if (onCloseAll != null)
                            const PopupMenuItem(
                              value: 'all',
                              child: Text('关闭全部标签', style: DesktopType.caption),
                            ),
                        ],
                        child: SizedBox(
                          width: 28,
                          height: 28,
                          child: Center(
                            child: DesktopIcon(
                              DesktopGlyph.moreHorizontal,
                              size: 14,
                              color: tokens.textSecondary,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

final class _TabItem extends StatefulWidget {
  const _TabItem({
    required this.tab,
    required this.selected,
    required this.onSelect,
    this.onClose,
  });

  final DesktopSessionTab tab;
  final bool selected;
  final VoidCallback onSelect;
  final VoidCallback? onClose;

  @override
  State<_TabItem> createState() => _TabItemState();
}

final class _TabItemState extends State<_TabItem> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final semantic = tokens.semantic(widget.tab.tone);
    final showClose = widget.onClose != null && (widget.selected || _hovered);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Listener(
        onPointerDown: (event) {
          // 中键快速关闭标签
          if (event.buttons == kMiddleMouseButton) {
            widget.onClose?.call();
          }
        },
        child: Semantics(
          button: true,
          selected: widget.selected,
          label: widget.tab.title,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: widget.onSelect,
            child: Container(
              height: 28,
              padding: const EdgeInsets.only(left: 10, right: 6),
              decoration: BoxDecoration(
                color: widget.selected
                    ? tokens.canvas
                    : _hovered
                    ? tokens.hover.withValues(alpha: 0.65)
                    : Colors.transparent,
                borderRadius: BorderRadius.circular(DesktopRadius.sm),
                border: Border.all(
                  color: widget.selected
                      ? tokens.borderStrong
                      : Colors.transparent,
                ),
                boxShadow: widget.selected
                    ? [
                        BoxShadow(
                          color: Colors.black.withValues(
                            alpha: tokens.dark ? 0.24 : 0.06,
                          ),
                          blurRadius: 3,
                          offset: const Offset(0, 1),
                        ),
                      ]
                    : null,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  _leadingStatus(tokens, semantic),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 164),
                    child: Text(
                      widget.tab.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.caption.copyWith(
                        fontWeight: widget.selected
                            ? FontWeight.w500
                            : FontWeight.w400,
                        color: widget.selected
                            ? tokens.textPrimary
                            : tokens.textSecondary,
                      ),
                    ),
                  ),
                  if (widget.tab.badge != null) ...[
                    const SizedBox(width: 6),
                    DesktopBadge(widget.tab.badge!, tone: widget.tab.tone),
                  ],
                  if (widget.onClose != null) ...[
                    const SizedBox(width: 4),
                    AnimatedOpacity(
                      duration: const Duration(milliseconds: 100),
                      opacity: showClose ? (widget.selected ? 0.75 : 0.65) : 0,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: widget.onClose,
                        child: Padding(
                          padding: const EdgeInsets.all(2),
                          child: DesktopIcon(
                            DesktopGlyph.close,
                            size: 12,
                            color: tokens.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _leadingStatus(RcodexDesktopTokens tokens, DesktopSemantic semantic) {
    if (widget.tab.draft) {
      return Padding(
        padding: const EdgeInsets.only(right: 6),
        child: DesktopIcon(
          DesktopGlyph.pencil,
          size: 12,
          color: tokens.textMuted,
        ),
      );
    }
    if (widget.tab.running) {
      return Padding(
        padding: const EdgeInsets.only(right: 6),
        child: DesktopSpinner(size: 11, color: semantic.base),
      );
    }
    if (widget.tab.tone == DesktopTone.warning ||
        widget.tab.tone == DesktopTone.danger) {
      return Padding(
        padding: const EdgeInsets.only(right: 6),
        child: Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(
            color: semantic.base,
            shape: BoxShape.circle,
          ),
        ),
      );
    }
    if (widget.tab.unread) {
      return Padding(
        padding: const EdgeInsets.only(right: 6),
        child: Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(
            color: tokens.primary,
            shape: BoxShape.circle,
          ),
        ),
      );
    }
    return const SizedBox.shrink();
  }
}
