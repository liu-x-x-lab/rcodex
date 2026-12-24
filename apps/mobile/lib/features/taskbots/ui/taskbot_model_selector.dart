import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../di/app_scope.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/provider_icon.dart';
import '../../../widgets/session_provider_model_picker.dart';
import '../../../widgets/session_runtime_config_sheet.dart';
import '../../../widgets/session_runtime_control_panel.dart';
import '../../../widgets/session_runtime_panel_surface.dart';
import '../../../widgets/session_runtime_reasoning_slider.dart';
import '../../../widgets/session_runtime_unified_panel.dart';
import '../../../widgets/session_selection_label.dart';

part 'taskbot_model_panel.dart';
part 'taskbot_model_list_widgets.dart';
part 'taskbot_model_effort_control.dart';

typedef TaskBotModelSelectionCallback =
    void Function(
      SessionProviderModelSelection selection, {
      required bool closeAfterSelection,
    });

/// 「我的智能体」底栏模型选择胶囊与右对齐锚定悬浮小窗（尺寸/材质与会话页 1:1 对齐）。
class TaskBotModelSelector extends StatefulWidget {
  const TaskBotModelSelector({
    super.key,
    required this.menuKey,
    required this.menuController,
    required this.catalog,
    required this.selection,
    required this.providerKey,
    required this.initialEffort,
    required this.modelTitle,
    required this.brandKey,
    required this.effortToken,
    required this.effortColor,
    required this.enabled,
    required this.busy,
    required this.refreshing,
    required this.onTriggerTap,
    required this.onSelected,
    this.onRefresh,
    this.onMenuOpenChanged,
    this.onMenuClosed,
  });

  final Key menuKey;
  final MenuController menuController;
  final RuntimeModelCatalogModel? catalog;
  final ValueNotifier<SessionProviderModelSelection?>? selection;
  final String providerKey;
  final String? initialEffort;
  final String modelTitle;
  final String brandKey;
  final String? effortToken;
  final Color effortColor;
  final bool enabled;
  final bool busy;
  final bool refreshing;
  final VoidCallback onTriggerTap;
  final TaskBotModelSelectionCallback onSelected;
  final VoidCallback? onRefresh;
  final ValueChanged<bool>? onMenuOpenChanged;
  final VoidCallback? onMenuClosed;

  @override
  State<TaskBotModelSelector> createState() => _TaskBotModelSelectorState();
}

class _TaskBotModelSelectorState extends State<TaskBotModelSelector> {
  static const double _menuMaxHeight = 416;
  static const double _cardMaxWidth = 280;
  static const double _defaultInset = AppLayoutTokens.spaceLg;
  static const double _trailingSnapAllowance = 120;

  final GlobalKey _anchorButtonKey = GlobalKey();
  Rect? _anchorRectInOverlay;
  bool _menuOpen = false;

  Rect? _measureAnchorRectInOverlay() {
    final buttonContext = _anchorButtonKey.currentContext;
    if (buttonContext == null) return null;
    final buttonBox = buttonContext.findRenderObject();
    if (buttonBox is! RenderBox || !buttonBox.hasSize || !buttonBox.attached) {
      return null;
    }
    final overlayState = Overlay.maybeOf(buttonContext, rootOverlay: true);
    final overlayBox = overlayState?.context.findRenderObject();
    if (overlayBox is! RenderBox ||
        !overlayBox.hasSize ||
        !overlayBox.attached) {
      return null;
    }
    final topLeft = buttonBox.localToGlobal(Offset.zero, ancestor: overlayBox);
    return topLeft & buttonBox.size;
  }

  void _setMenuOpen(bool open) {
    if (_menuOpen == open) return;
    setState(() => _menuOpen = open);
    widget.onMenuOpenChanged?.call(open);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SessionRuntimePanelViewport(
      controllers: [widget.menuController],
      builder: (menuContext) {
        final media = MediaQuery.of(menuContext);
        final effectiveSize = (media.size.width > 0 && media.size.height > 0)
            ? media.size
            : MediaQueryData.fromView(View.of(menuContext)).size;
        final menuWidth = math.max(
          0.0,
          math.min(
            _cardMaxWidth + 2 * _defaultInset,
            effectiveSize.width - media.padding.horizontal,
          ),
        );
        final menuMaxHeight = math.min(
          _menuMaxHeight,
          math.max(
            0.0,
            effectiveSize.height -
                media.padding.vertical -
                media.viewInsets.bottom -
                64,
          ),
        );
        const menuPadding = EdgeInsets.symmetric(
          horizontal: _defaultInset,
          vertical: 10,
        );
        if (_menuOpen) {
          AppScope.read(context).binding.addPostFrameCallback((_) {
            if (!mounted || !_menuOpen) return;
            final nextRect = _measureAnchorRectInOverlay();
            if (nextRect != null &&
                (_anchorRectInOverlay == null ||
                    (nextRect.left - _anchorRectInOverlay!.left).abs() > 0.5 ||
                    (nextRect.right - _anchorRectInOverlay!.right).abs() >
                        0.5)) {
              setState(() => _anchorRectInOverlay = nextRect);
            }
          });
        }
        final anchorRect = _anchorRectInOverlay;
        final textDirection = Directionality.of(menuContext);
        double horizontalOffset = -menuWidth;
        if (anchorRect != null) {
          final allowedLeft = media.padding.left;
          final allowedRight = effectiveSize.width - media.padding.right;
          final maxMenuLeft = math.max(allowedLeft, allowedRight - menuWidth);
          // 贴齐视口右侧安全线弹出，确保卡片右缘与底栏保留等距呼吸空间。
          final desiredMenuLeft = switch (textDirection) {
            TextDirection.ltr =>
              (math.min(
                        allowedRight,
                        anchorRect.right + _trailingSnapAllowance,
                      ) -
                      menuWidth)
                  .clamp(allowedLeft, maxMenuLeft),
            TextDirection.rtl =>
              math
                  .max(allowedLeft, anchorRect.left - _trailingSnapAllowance)
                  .clamp(allowedLeft, maxMenuLeft),
          };
          horizontalOffset = textDirection == TextDirection.rtl
              ? anchorRect.left - menuWidth - desiredMenuLeft
              : desiredMenuLeft - anchorRect.right;
        }
        final catalog = widget.catalog;
        final selection = widget.selection;
        final contentMaxHeight = math.max(
          0.0,
          menuMaxHeight - menuPadding.vertical,
        );

        return MenuAnchor(
          key: widget.menuKey,
          controller: widget.menuController,
          useRootOverlay: true,
          clipBehavior: Clip.none,
          animated:
              sessionSelectionMotionDuration(menuContext) != Duration.zero,
          onOpen: () {
            if (!mounted) return;
            final measured = _measureAnchorRectInOverlay();
            if (measured != null) {
              _anchorRectInOverlay = measured;
            }
            _setMenuOpen(true);
          },
          onAnimationStatusChanged: (status) {
            if (status == AnimationStatus.reverse && mounted) {
              _setMenuOpen(false);
            }
          },
          onClose: () {
            if (mounted) _setMenuOpen(false);
            widget.onMenuClosed?.call();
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
            padding: const WidgetStatePropertyAll(menuPadding),
            shape: const WidgetStatePropertyAll(
              RoundedRectangleBorder(
                borderRadius: SessionRuntimePanelSurface.borderRadius,
              ),
            ),
            alignment: AlignmentDirectional.bottomEnd,
          ),
          menuChildren: [
            if (catalog != null && selection != null)
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: contentMaxHeight),
                child: _TaskBotModelPanel(
                  catalog: catalog,
                  selection: selection,
                  providerKey: widget.providerKey,
                  initialEffort: widget.initialEffort,
                  refreshing: widget.refreshing,
                  onRefresh: widget.onRefresh,
                  onSelected: widget.onSelected,
                ),
              )
            else
              const SizedBox.shrink(),
          ],
          builder: (context, controller, child) {
            return Material(
              key: _anchorButtonKey,
              color: Colors.transparent,
              borderRadius: BorderRadius.circular(8),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                key: const ValueKey('taskbot-model-selector'),
                onTap: widget.enabled
                    ? () {
                        final measured = _measureAnchorRectInOverlay();
                        if (measured != null) {
                          _anchorRectInOverlay = measured;
                        }
                        widget.onTriggerTap();
                      }
                    : null,
                borderRadius: BorderRadius.circular(8),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: 30,
                    maxHeight: 34,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 4,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ProviderBrandMark(
                          brandKey: widget.brandKey,
                          size: 15,
                          selected: true,
                        ),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            widget.modelTitle,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ),
                        if (widget.effortToken != null &&
                            widget.effortToken!.isNotEmpty) ...[
                          const SizedBox(width: 5),
                          Text(
                            widget.effortToken!,
                            key: const ValueKey('taskbot-model-effort-badge'),
                            maxLines: 1,
                            overflow: TextOverflow.clip,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: widget.effortColor,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                        const SizedBox(width: 2),
                        if (widget.busy)
                          const SizedBox.square(
                            dimension: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        else
                          Icon(
                            _menuOpen
                                ? Icons.expand_less_rounded
                                : Icons.expand_more_rounded,
                            key: const ValueKey('taskbot-model-selector-arrow'),
                            size: 16,
                            color: tokens.textSecondary,
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }
}
