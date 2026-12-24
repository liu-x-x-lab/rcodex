import 'package:flutter/material.dart';

import '../../theme/app_modal_style.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

import '../../utils/app_haptics.dart';

part 'app_action_sheet_items.dart';

/// Tier 1 悬浮操作菜单顶部紧凑上下文头：单行标题 + 可选副行 + 右侧轻量元信息胶囊。
class AppActionSheetHeader extends StatelessWidget {
  const AppActionSheetHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.metaLabel,
    this.onMetaTap,
  });

  final String title;
  final String? subtitle;
  final Widget? leading;
  final String? metaLabel;
  final VoidCallback? onMetaTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hasMeta = metaLabel != null && metaLabel!.trim().isNotEmpty;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          if (leading != null) ...[leading!, const SizedBox(width: 10)],
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontSize: 16.5,
                      height: 1.3,
                      fontWeight: FontWeight.w700,
                      color: tokens.textPrimary,
                    ),
                  ),
                ),
                if (subtitle != null && subtitle!.trim().isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      fontSize: 12,
                      color: tokens.textMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (hasMeta) ...[
            const SizedBox(width: 8),
            _HeaderMetaPill(label: metaLabel!, onTap: onMetaTap),
          ],
        ],
      ),
    );
  }
}

class _HeaderMetaPill extends StatelessWidget {
  const _HeaderMetaPill({required this.label, this.onTap});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final pill = Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          fontSize: 11.5,
          height: 1.2,
          fontWeight: FontWeight.w600,
          color: tokens.textSecondary,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
    if (onTap == null) return pill;
    return Semantics(
      button: true,
      label: label,
      child: InkWell(
        borderRadius: BorderRadius.circular(999),
        onTap: () {
          AppHaptics.tick();
          onTap!();
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Center(widthFactor: 1, child: pill),
        ),
      ),
    );
  }
}

/// 快捷双列磁贴的数据描述。
class AppActionSheetQuickItem {
  const AppActionSheetQuickItem({
    this.tileKey,
    required this.icon,
    required this.label,
    this.onTap,
    this.accent = false,
    this.enabled = true,
  });

  final Key? tileKey;
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool accent;
  final bool enabled;
}

/// Group 1A：双列快捷磁贴；系统大字号（>1.2x）或极窄屏自动折为单列，保证零截断。
class AppActionSheetQuickGrid extends StatelessWidget {
  const AppActionSheetQuickGrid({super.key, required this.items});

  final List<AppActionSheetQuickItem> items;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();
    final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    return LayoutBuilder(
      builder: (context, constraints) {
        final singleColumn =
            textScale > 1.2 || constraints.maxWidth < 250 || items.length == 1;
        if (singleColumn) {
          return Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < items.length; i++) ...[
                if (i > 0)
                  const SizedBox(height: AppModalStyle.sheetSectionGap),
                _AppActionSheetQuickTile(item: items[i], maxLines: 2),
              ],
            ],
          );
        }

        final rows = <Widget>[];
        for (var i = 0; i < items.length; i += 2) {
          final left = items[i];
          final right = i + 1 < items.length ? items[i + 1] : null;
          if (i > 0) {
            rows.add(const SizedBox(height: AppModalStyle.sheetSectionGap));
          }
          if (right == null) {
            rows.add(_AppActionSheetQuickTile(item: left, maxLines: 1));
          } else {
            rows.add(
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(
                      child: _AppActionSheetQuickTile(item: left, maxLines: 1),
                    ),
                    const SizedBox(width: AppModalStyle.sheetSectionGap),
                    Expanded(
                      child: _AppActionSheetQuickTile(item: right, maxLines: 1),
                    ),
                  ],
                ),
              ),
            );
          }
        }
        return Column(mainAxisSize: MainAxisSize.min, children: rows);
      },
    );
  }
}

/// 零边框轻状态胶囊：支持静息浅底态与运行中光学主色脉动点。
class AppActionSheetStatusPill extends StatelessWidget {
  const AppActionSheetStatusPill({
    super.key,
    required this.label,
    this.running = false,
  });

  final String label;
  final bool running;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = AppModalStyle.isDark(tokens);
    final bgColor = running
        ? tokens.motion.opticalAccent.withValues(alpha: dark ? 0.15 : 0.12)
        : AppModalStyle.statusPillColor(tokens);
    final fgColor = running
        ? tokens.motion.opticalAccent
        : tokens.textSecondary;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (running) ...[
            _PulsingStatusDot(color: fgColor),
            const SizedBox(width: 5),
          ],
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11,
                height: 1.2,
                fontWeight: FontWeight.w600,
                color: fgColor,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PulsingStatusDot extends StatefulWidget {
  const _PulsingStatusDot({required this.color});

  final Color color;

  @override
  State<_PulsingStatusDot> createState() => _PulsingStatusDotState();
}

class _PulsingStatusDotState extends State<_PulsingStatusDot>
    with SingleTickerProviderStateMixin {
  AnimationController? _controller;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!AppMotion.shouldRunAmbientLoop(context)) {
      _controller?.dispose();
      _controller = null;
    } else {
      _controller ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1600),
      )..repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dot = Container(
      width: 6,
      height: 6,
      decoration: BoxDecoration(color: widget.color, shape: BoxShape.circle),
    );
    final controller = _controller;
    if (controller == null) return dot;
    return AnimatedBuilder(
      animation: controller,
      builder: (context, child) {
        final t = Curves.easeInOut.transform(controller.value);
        return Opacity(
          opacity: 1.0 - (t * 0.45),
          child: Transform.scale(scale: 1.0 + (t * 0.35), child: child),
        );
      },
      child: dot,
    );
  }
}

/// 零边框单层分组卡片，内部条目标配 0.5dp 左缩进分割线与圆角裁切。
class AppActionSheetSection extends StatelessWidget {
  const AppActionSheetSection({super.key, required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    if (children.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final dividerColor = AppModalStyle.innerDividerColor(tokens);
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(AppModalStyle.sheetSectionRadius),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0)
              Container(
                height: 0.5,
                margin: const EdgeInsets.only(left: 58, right: 12),
                color: dividerColor,
              ),
            children[i],
          ],
        ],
      ),
    );
  }
}

/// 分组卡内的标准操作行：轻底座图标 + 主标题 + 可选状态胶囊 + 左对齐副行 + 可选尾件与右箭头。
