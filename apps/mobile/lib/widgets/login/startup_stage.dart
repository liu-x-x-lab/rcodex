import 'package:flutter/material.dart';
import '../../theme/app_motion.dart';
import '../app_brand_mark.dart';
import 'login_hero.dart';

/// 只在第一次引导期间注册登录页的实际落点，避免按状态栏高度猜测。
class StartupTarget extends InheritedWidget {
  const StartupTarget({
    super.key,
    required this.destination,
    required super.child,
  });
  final GlobalKey? destination;
  static StartupTarget? maybeOf(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<StartupTarget>();
    return scope?.destination == null ? null : scope;
  }

  @override
  bool updateShouldNotify(StartupTarget old) => old.destination != destination;
}

class StartupStage extends StatefulWidget {
  const StartupStage({
    super.key,
    required this.ready,
    required this.login,
    required this.hasRequest,
    required this.child,
  });
  final bool ready, login;
  final bool Function() hasRequest;
  final Widget child;
  @override
  State<StartupStage> createState() => _StartupStageState();
}

class _StartupStageState extends State<StartupStage>
    with TickerProviderStateMixin {
  final target = GlobalKey();
  late final intro = AnimationController(
    vsync: this,
    animationBehavior: AnimationBehavior.preserve,
    duration: const Duration(milliseconds: 550),
  );
  late final exit = AnimationController(
    vsync: this,
    animationBehavior: AnimationBehavior.preserve,
  );
  late final pulse = AnimationController(
    vsync: this,
    animationBehavior: AnimationBehavior.preserve,
    duration: const Duration(milliseconds: 900),
  );
  bool done = false;
  @override
  void initState() {
    super.initState();
    intro.addListener(_tryExit);
    intro.forward();
  }

  @override
  void didUpdateWidget(StartupStage old) {
    super.didUpdateWidget(old);
    _tryExit();
  }

  void _tryExit() {
    if (done || exit.isAnimating || !widget.ready) return;
    // 与引导并行，已收到的外部目标优先于常规展示时长。
    final minimum = widget.hasRequest()
        ? 220
        : AppMotion.isReduced(context)
        ? 300
        : 550;
    if (intro.value * 550 < minimum) return;
    intro.stop();
    exit.duration = Duration(
      milliseconds: AppMotion.isReduced(context)
          ? 150
          : widget.login
          ? 280
          : 240,
    );
    exit.forward().whenComplete(() {
      if (mounted) {
        pulse.stop();
        setState(() => done = true);
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!done && AppMotion.shouldRunAmbientLoop(context)) {
      if (!pulse.isAnimating) pulse.repeat(reverse: true);
    } else {
      pulse.stop();
    }
  }

  @override
  void dispose() {
    intro.dispose();
    exit.dispose();
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduced = AppMotion.isReduced(context);
    final shared = widget.login && !reduced && !done;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Stack(
      fit: StackFit.expand,
      children: [
        StartupTarget(destination: shared ? target : null, child: widget.child),
        if (!done)
          AnimatedBuilder(
            animation: Listenable.merge([intro, exit]),
            builder: (context, _) {
              final t = exit.value;
              final position = Curves.easeOutCubic.transform(t);
              final box =
                  target.currentContext?.findRenderObject() as RenderBox?;
              final size = MediaQuery.sizeOf(context);
              final center = size.center(Offset.zero);
              final end = shared && box != null && box.hasSize
                  ? box.localToGlobal(box.size.center(Offset.zero))
                  : null;
              final delta = end == null
                  ? Offset.zero
                  : (end - center) * position;
              final entrance = reduced
                  ? 1.0
                  : (intro.value / .4).clamp(0.0, 1.0);
              final fade = 1 - t;
              final word = reduced
                  ? 1.0
                  : ((intro.value * 550 - 100) / 240 + t).clamp(0.0, 1.0);
              final wide = size.width >= 720 && size.height >= 520;
              final mark = 72 + (shared && wide ? 4 : 0) * position;
              final font =
                  24 +
                  (shared
                          ? wide
                                ? 6
                                : 4
                          : 0) *
                      position;
              final wordHeight =
                  MediaQuery.textScalerOf(context).scale(font) * 1.2;
              final y = shared
                  ? delta.dy - (14 + wordHeight) * position / 2
                  : 0.0;
              return IgnorePointer(
                ignoring: t >= .47,
                child: Material(
                  type: MaterialType.transparency,
                  child: Stack(
                    alignment: Alignment.center,
                    fit: StackFit.expand,
                    children: [
                      ColoredBox(
                        key: const ValueKey('app-shell-loading'),
                        color:
                            (dark
                                    ? const Color(0xFF141413)
                                    : const Color(0xFFF7F7F5))
                                .withValues(
                                  alpha: 1 - ((t - .28) / .72).clamp(0.0, 1.0),
                                ),
                      ),
                      Opacity(
                        opacity: entrance * fade,
                        child: Transform.scale(
                          scale: .92 + .08 * entrance,
                          child: const BrandSky(launch: true),
                        ),
                      ),
                      Center(
                        child: Opacity(
                          opacity: shared ? 1 : fade,
                          child: Transform.translate(
                            offset: Offset(delta.dx, y),
                            child: AppBrandMark(size: mark, showSurface: false),
                          ),
                        ),
                      ),
                      Center(
                        child: Opacity(
                          opacity: word * (shared ? 1 : fade),
                          child: Transform.translate(
                            offset: Offset(
                              delta.dx,
                              y +
                                  mark / 2 +
                                  14 +
                                  wordHeight / 2 +
                                  (1 - word) * 6,
                            ),
                            child: BrandName(size: font),
                          ),
                        ),
                      ),
                      Positioned(
                        bottom: 40,
                        child: Opacity(
                          opacity: fade,
                          child: FadeTransition(
                            opacity: Tween(begin: .4, end: 1.0).animate(pulse),
                            child: Container(
                              width: 6,
                              height: 6,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: Theme.of(context).colorScheme.primary,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
      ],
    );
  }
}
