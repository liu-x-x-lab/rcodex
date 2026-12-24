import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_system_ui.dart';

/// 仅在没有可展示内容时传入空 child。缓存命中和后台刷新沿用原列表节点。
class ChatMessageRegion extends StatefulWidget {
  const ChatMessageRegion({
    super.key,
    required this.topPadding,
    this.dockHeight,
    this.error,
    this.child,
  }) : assert(error == null || child == null);

  final ValueListenable<double>? dockHeight;
  final Widget? error;
  bool get waiting => child == null && error == null;
  final double topPadding;
  final Widget? child;

  @override
  State<ChatMessageRegion> createState() => _ChatMessageRegionState();
}

class _ChatMessageRegionState extends State<ChatMessageRegion>
    with SingleTickerProviderStateMixin {
  Timer? _delay;
  bool _visible = false;
  late final _fade = AnimationController(
    vsync: this,
    duration: AppMotion.standard,
    value: 1,
  );

  @override
  void initState() {
    super.initState();
    if (widget.waiting) _wait();
  }

  void _wait() {
    _fade.value = 1;
    _delay = Timer(AppMotion.standard, () {
      setState(() => _visible = true);
    });
  }

  @override
  void didUpdateWidget(ChatMessageRegion oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.waiting && !widget.waiting) {
      _delay?.cancel();
      // 快速响应直接显示，慢响应只淡入正文，不保留旧列表或旧目标的交互。
      if (_visible && widget.child != null && !AppMotion.isReduced(context)) {
        _fade.forward(from: 0);
      }
      _visible = false;
    } else if (!oldWidget.waiting && widget.waiting) {
      _wait();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.isReduced(context)) _fade.value = 1;
  }

  @override
  void dispose() {
    _delay?.cancel();
    _fade.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.waiting && !_visible) return const SizedBox.expand();
    final content = widget.child ?? _placeholder(context);
    return FadeTransition(
      opacity: _fade.drive(CurveTween(curve: AppMotion.enterCurve)),
      child: widget.child != null && widget.dockHeight != null
          ? _MessageBottomFade(child: content)
          : content,
    );
  }

  Widget _placeholder(BuildContext context) {
    final placeholder =
        widget.error ??
        Semantics(
          liveRegion: true,
          excludeSemantics: true,
          label: context.tr('正在加载消息…'),
          child: const ChatSkeleton(),
        );
    final dock = widget.dockHeight;
    if (dock == null) {
      return Padding(
        padding: EdgeInsets.only(top: widget.topPadding),
        child: placeholder,
      );
    }
    // 只有占位与错误态需要额外避让浮动输入栏，正文列表自行处理底部留白。
    return ValueListenableBuilder<double>(
      valueListenable: dock,
      child: placeholder,
      builder: (context, height, child) => Padding(
        padding: EdgeInsets.only(
          top: widget.topPadding,
          bottom: height + AppSystemUi.bottomSafeInset(context),
        ),
        child: child,
      ),
    );
  }
}

/// 只在消息层擦除胶囊下沿的内容，保留壁纸、输入框与系统手势区原色。
class _MessageBottomFade extends StatelessWidget {
  const _MessageBottomFade({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final bottomSafe = AppSystemUi.bottomSafeInset(context);
    return ShaderMask(
      blendMode: BlendMode.dstIn,
      // 沿用底栏下沿的 24dp 渐变带，超出渐变的区域由 clamp 保持全透或不透明。
      shaderCallback: (bounds) => const LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Colors.white, Colors.transparent],
      ).createShader(
        Rect.fromLTWH(
          bounds.left,
          bounds.bottom - bottomSafe - 48,
          bounds.width,
          24,
        ),
      ),
      child: child,
    );
  }
}

/// 呼吸态占位骨架包装器，自动尊重系统减少动效设置。
class PulseSkeleton extends StatefulWidget {
  const PulseSkeleton({super.key, required this.child});

  final Widget child;

  @override
  State<PulseSkeleton> createState() => _PulseSkeletonState();
}

class _PulseSkeletonState extends State<PulseSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.isReduced(context)) {
      _controller.stop();
      _controller.value = 0.6;
    } else if (!_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: _controller
          .drive(CurveTween(curve: Curves.easeInOut))
          .drive(Tween<double>(begin: 0.42, end: 0.92)),
      child: widget.child,
    );
  }
}

class SkeletonBar extends StatelessWidget {
  const SkeletonBar({super.key, required this.widthFactor, this.height = 10});

  final double widthFactor;
  final double height;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return FractionallySizedBox(
      widthFactor: widthFactor,
      alignment: Alignment.centerLeft,
      child: Container(
        height: height,
        decoration: BoxDecoration(
          color: tokens.textMuted.withValues(alpha: 0.16),
          borderRadius: BorderRadius.circular(5),
        ),
      ),
    );
  }
}

/// 聊天消息加载骨架屏。
class ChatSkeleton extends StatelessWidget {
  const ChatSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    return PulseSkeleton(
      child: SingleChildScrollView(
        key: const ValueKey('chat-skeleton'),
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        child: const Column(
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SkeletonBar(widthFactor: 0.34, height: 10),
                SizedBox(height: 10),
                SkeletonBar(widthFactor: 0.92, height: 10),
                SizedBox(height: 8),
                SkeletonBar(widthFactor: 0.74, height: 10),
              ],
            ),
            SizedBox(height: 24),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                SkeletonBar(widthFactor: 0.62, height: 10),
                SizedBox(height: 8),
                SkeletonBar(widthFactor: 0.42, height: 10),
              ],
            ),
            SizedBox(height: 24),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SkeletonBar(widthFactor: 0.3, height: 10),
                SizedBox(height: 10),
                SkeletonBar(widthFactor: 0.88, height: 10),
                SizedBox(height: 8),
                SkeletonBar(widthFactor: 0.95, height: 10),
                SizedBox(height: 8),
                SkeletonBar(widthFactor: 0.58, height: 10),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
