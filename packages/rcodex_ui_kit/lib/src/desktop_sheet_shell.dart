import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_tokens.dart';

class DesktopSheetOverlay extends StatefulWidget {
  const DesktopSheetOverlay({
    super.key,
    required this.child,
    required this.onClose,
  });
  final Widget child;
  final VoidCallback onClose;

  @override
  State<DesktopSheetOverlay> createState() => _DesktopSheetOverlayState();
}

class _DesktopSheetOverlayState extends State<DesktopSheetOverlay> {
  final portal = OverlayPortalController()..show();

  @override
  Widget build(BuildContext context) => OverlayPortal(
    controller: portal,
    overlayLocation: OverlayChildLocation.rootOverlay,
    overlayChildBuilder: (context) => Positioned.fill(
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.escape): widget.onClose,
        },
        child: FocusScope(
          autofocus: true,
          child: Stack(
            fit: StackFit.expand,
            children: [
              ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 4, sigmaY: 4),
                  child: ModalBarrier(
                    color: Colors.black.withValues(
                      alpha: RcodexDesktopTokens.of(context).dark ? .48 : .26,
                    ),
                    onDismiss: widget.onClose,
                    semanticsLabel: '关闭',
                  ),
                ),
              ),
              Align(
                alignment: Alignment.centerRight,
                child: TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: 1),
                  duration: MediaQuery.disableAnimationsOf(context)
                      ? Duration.zero
                      : const Duration(milliseconds: 200),
                  curve: Curves.easeInOut,
                  builder: (context, value, child) => Transform.translate(
                    offset: Offset(40 * (1 - value), 0),
                    child: Opacity(opacity: value, child: child),
                  ),
                  child: widget.child,
                ),
              ),
            ],
          ),
        ),
      ),
    ),
    child: const SizedBox.shrink(),
  );
}

class DesktopSheetShell extends StatelessWidget {
  const DesktopSheetShell({
    super.key,
    required this.width,
    required this.header,
    required this.body,
    required this.onClose,
    this.footer,
    this.headerPadding = const EdgeInsets.fromLTRB(16, 12, 48, 12),
  });
  final double width;
  final Widget header;
  final Widget body;
  final Widget? footer;
  final VoidCallback onClose;
  final EdgeInsets headerPadding;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final viewport = MediaQuery.sizeOf(context).width;
    return SizedBox(
      width: viewport < 640 ? viewport : width,
      height: double.infinity,
      child: DecoratedBox(
        decoration: BoxDecoration(
          boxShadow: [
            BoxShadow(
              blurRadius: 24,
              offset: const Offset(-6, 0),
              color: Colors.black.withValues(alpha: .14),
            ),
          ],
        ),
        child: Material(
          color: tokens.popover,
          child: Container(
            decoration: BoxDecoration(
              border: Border(left: BorderSide(color: tokens.border)),
            ),
            child: Stack(
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      constraints: const BoxConstraints(minHeight: 52),
                      padding: headerPadding,
                      decoration: BoxDecoration(
                        border: Border(
                          bottom: BorderSide(
                            color: tokens.border.withValues(alpha: .6),
                          ),
                        ),
                      ),
                      child: header,
                    ),
                    Expanded(child: body),
                    if (footer != null)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 20,
                          vertical: 12,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.canvas.withValues(alpha: .8),
                          border: Border(top: BorderSide(color: tokens.border)),
                        ),
                        child: footer,
                      ),
                  ],
                ),
                Positioned(
                  top: 12,
                  right: 12,
                  child: DesktopButton.icon(
                    tooltip: '关闭',
                    onPressed: onClose,
                    child: DesktopIcon(
                      DesktopGlyph.close,
                      size: 16,
                      color: tokens.textSecondary,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
