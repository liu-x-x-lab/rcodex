import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../theme/app_motion.dart';

enum AccountTierLevel { free, plus, team, pro, ultra }

typedef AccountTier = ({AccountTierLevel level, String label});

AccountTier? resolveAccountTier(String? value) {
  final raw = value?.trim() ?? '';
  if (raw.isEmpty) return null;
  // 按完整词匹配，避免 Google 命中 Go、profile 命中 Pro。
  final words = raw.toLowerCase().split(RegExp('[^a-z0-9+]+')).toSet();
  bool has(String keys) => keys.split(' ').any(words.contains);
  final premium = has('200 pro200');
  if (premium || has('ultra 20x pro+')) {
    return (
      level: AccountTierLevel.ultra,
      label: premium ? 'PRO 200' : 'ULTRA',
    );
  }
  if (has('pro max pro100')) {
    return (level: AccountTierLevel.pro, label: has('max') ? 'Max' : 'Pro');
  }
  if (has('team business enterprise edu org')) {
    return (
      level: AccountTierLevel.team,
      label: has('enterprise') ? 'Enterprise' : 'Team',
    );
  }
  if (has('plus standard go')) {
    return (level: AccountTierLevel.plus, label: 'Plus');
  }
  return (
    level: AccountTierLevel.free,
    label: has('free trial basic hobby') ? 'Free' : raw,
  );
}

// 档位专用材质，依次为文字色与底色渐变。
const _light = [
  [0xff6a6760, 0xffefeeea, 0xffefeeea],
  [0xff0f5e59, 0xffe7f2f0, 0xffdceae8],
  [0xff27364b, 0xffe6ebf2, 0xffcfd8e5, 0xffe8edf4],
  [0xfff7d78b, 0xff1d1b17, 0xff2e261b, 0xff181613],
  [0xffffeab0, 0xff1a1424, 0xff2e1e2e, 0xff3b251a],
];
const _dark = [
  [0xff9e9d97, 0xff2a2a27, 0xff2a2a27],
  [0xff7ae6dc, 0xff1a2b2a, 0xff1f3533],
  [0xffdae4f2, 0xff242b35, 0xff343e4d, 0xff222832],
  [0xfff9dc92, 0xff181612, 0xff2d2416, 0xff161410],
  [0xfffff0c2, 0xff16111f, 0xff2b1c2f, 0xff362218],
];

class AccountTierBadge extends StatelessWidget {
  const AccountTierBadge({
    super.key,
    required this.tier,
    required this.accountId,
    this.compact = false,
  });
  final AccountTier tier;
  final String accountId;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final index = tier.level.index;
    final palette =
        (Theme.of(context).brightness == Brightness.dark
                ? _dark
                : _light)[index]
            .map(Color.new)
            .toList();
    final icon = const [
      null,
      Icons.auto_awesome,
      Icons.shield_outlined,
      Icons.diamond_outlined,
    ][math.min(index, 3)];
    final child = Container(
      height: compact ? 20 : 22,
      constraints: BoxConstraints(maxWidth: compact ? 96 : 116),
      padding: EdgeInsets.symmetric(horizontal: compact ? 7 : 8),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (index == 4)
            CustomPaint(
              size: compact ? const Size(11, 10) : const Size(12, 11),
              painter: _Crown(palette.first),
            )
          else if (icon != null)
            Icon(icon, color: palette.first, size: compact ? 9.5 : 10.5),
          if (index > 0) const SizedBox(width: 3),
          Flexible(
            child: Text(
              tier.label,
              textScaler: TextScaler.noScaling,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: compact ? 10.5 : 11,
                letterSpacing: compact ? .25 : .3,
                color: palette.first,
              ),
            ),
          ),
        ],
      ),
    );
    return RepaintBoundary(
      child: ValueListenableBuilder(
        valueListenable: AppMotion.styleNotifier,
        child: child,
        builder: (context, _, content) {
          final animate =
              index >= 2 &&
              AppMotion.shouldRunAmbientLoop(context) &&
              AppMotion.isVivid(context) &&
              TickerMode.valuesOf(context).enabled;
          return _Finish(
            key: ValueKey((index, animate, accountId)),
            index: index,
            palette: palette,
            animate: animate,
            phase: (accountId.hashCode % 997) / 997,
            child: content!,
          );
        },
      ),
    );
  }
}

class _Finish extends StatefulWidget {
  const _Finish({
    super.key,
    required this.index,
    required this.palette,
    required this.animate,
    required this.phase,
    required this.child,
  });
  final int index;
  final List<Color> palette;
  final bool animate;
  final double phase;
  final Widget child;
  @override
  State<_Finish> createState() => _FinishState();
}

class _FinishState extends State<_Finish> with SingleTickerProviderStateMixin {
  AnimationController? controller;
  @override
  void initState() {
    super.initState();
    // 最高档用 8.4 秒公周期驱动三次扫光与两圈边光。静态模式不创建 ticker。
    if (widget.animate) {
      controller = AnimationController(
        vsync: this,
        value: widget.phase,
        duration: Duration(
          milliseconds: const [0, 0, 5500, 3800, 8400][widget.index],
        ),
      )..repeat();
    }
  }

  @override
  void dispose() {
    controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CustomPaint(
    painter: _Metal(widget.index, widget.palette, controller),
    child: widget.child,
  );
}

class _Metal extends CustomPainter {
  _Metal(this.index, this.palette, this.clock) : super(repaint: clock);
  final int index;
  final List<Color> palette;
  final Animation<double>? clock;
  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final pill = RRect.fromRectAndRadius(rect, const Radius.circular(11));
    final t = clock?.value ?? 0;
    final paint = Paint();
    if (index == 4) {
      paint.shader = SweepGradient(
        colors: const [
          Color(0xfff5c660),
          Color(0xfff06440),
          Color(0xffc084fc),
          Color(0xff60a5fa),
          Color(0xfff5c660),
        ],
        transform: GradientRotation(4 * math.pi * t),
      ).createShader(rect);
      canvas.drawRRect(pill, paint);
    } else if (index > 0) {
      canvas.drawRRect(
        pill,
        paint..color = palette.first.withValues(alpha: index == 3 ? 0.58 : .22),
      );
    }
    final inner = pill.deflate(const [0.0, .8, .8, 1.0, 1.25][index]);
    paint.shader = LinearGradient(
      begin: Alignment.topLeft,
      end: Alignment.bottomRight,
      colors: palette.sublist(1),
    ).createShader(rect);
    canvas.drawRRect(inner, paint..color = Colors.white);
    if (clock == null) return;
    final progress = (index == 4 ? t * 3 % 1 : t) / (index == 2 ? 0.2 : .36);
    if (progress > 1) return;
    canvas.save();
    canvas.clipRRect(inner);
    canvas.translate((size.width + 60) * progress - 30, 0);
    canvas.skew(-.4, 0);
    final beam = index == 2 ? const Color(0x38ffffff) : const Color(0x61ffe8a3);
    for (final x in [0.0, if (index == 4) 14.0]) {
      final band = Rect.fromLTWH(x - 7, 0, x == 0 ? 16 : 5, size.height);
      paint.shader = LinearGradient(
        colors: [beam.withAlpha(0), beam, beam.withAlpha(0)],
      ).createShader(band);
      canvas.drawRect(band, paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_Metal old) =>
      old.palette.first != palette.first ||
      old.clock != clock ||
      old.index != index;
}

class _Crown extends CustomPainter {
  const _Crown(this.color);
  final Color color;
  @override
  void paint(Canvas c, Size size) {
    c.scale(size.width / 12, size.height / 11);
    c.drawPath(
      Path()
        ..moveTo(0, 2)
        ..lineTo(3.5, 5)
        ..lineTo(6, 0)
        ..lineTo(8.5, 5)
        ..lineTo(12, 2)
        ..lineTo(10, 9)
        ..lineTo(2, 9)
        ..close(),
      Paint()..color = color,
    );
    c.drawRect(const Rect.fromLTWH(2, 10, 8, 1), Paint()..color = color);
  }

  @override
  bool shouldRepaint(_Crown old) => old.color != color;
}

/// 账号面板和额度卡共用的生效态高光，不参与手势命中。
class AccountTierGlow extends StatelessWidget {
  const AccountTierGlow({super.key});
  @override
  Widget build(BuildContext context) => const IgnorePointer(
    child: DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0x14f5c660), Color(0x00f5c660)],
        ),
      ),
      child: Align(
        alignment: Alignment.topCenter,
        child: SizedBox(
          height: 1.5,
          width: double.infinity,
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [
                  Colors.transparent,
                  Color(0xa6f5c660),
                  Color(0x73e879f9),
                  Colors.transparent,
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
