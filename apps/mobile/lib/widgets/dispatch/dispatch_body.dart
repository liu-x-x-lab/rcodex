import 'package:flutter/rendering.dart' show OverflowBoxFit;
import 'package:flutter/material.dart';
import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';

class DispatchBody extends StatefulWidget {
  const DispatchBody({
    super.key,
    required this.child,
    required this.background,
  });
  final Widget child;
  final Color background;
  @override
  State<DispatchBody> createState() => _DispatchBodyState();
}

class _DispatchBodyState extends State<DispatchBody> {
  static const limit = 280.0;
  final body = GlobalKey();
  bool expanded = false, overflows = false;

  // 用正文实际高度判断，图片加载或字号变化也重新测量，不复制 Markdown 树。
  void measure() {
    AppScope.read(context).binding.addPostFrameCallback((_) {
      final height = body.currentContext?.size?.height;
      if (!mounted || height == null || overflows == (height > limit)) return;
      setState(() {
        overflows = height > limit;
        if (!overflows) expanded = false;
      });
    });
  }

  @override
  void initState() {
    super.initState();
    measure();
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Stack(
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: expanded ? double.infinity : limit,
            ),
            child: ClipRect(
              child: OverflowBox(
                fit: OverflowBoxFit.deferToChild,
                alignment: Alignment.topLeft,
                maxHeight: double.infinity,
                child: NotificationListener<SizeChangedLayoutNotification>(
                  onNotification: (_) {
                    measure();
                    return false;
                  },
                  child: SizeChangedLayoutNotifier(
                    key: body,
                    child: widget.child,
                  ),
                ),
              ),
            ),
          ),
          if (overflows && !expanded)
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: 44,
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [
                        widget.background.withValues(alpha: 0),
                        widget.background,
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
      if (overflows)
        TextButton(
          style: TextButton.styleFrom(minimumSize: const Size(0, 44)),
          onPressed: () {
            setState(() => expanded = !expanded);
            if (!expanded) {
              AppScope.read(context).binding.addPostFrameCallback((_) {
                if (mounted) {
                  Scrollable.ensureVisible(
                    context,
                    alignmentPolicy:
                        ScrollPositionAlignmentPolicy.keepVisibleAtStart,
                  );
                }
              });
            }
          },
          child: Text(context.tr(expanded ? '收起' : '展开全文')),
        ),
    ],
  );
}
