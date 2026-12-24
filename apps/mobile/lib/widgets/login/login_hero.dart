import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../di/app_scope.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_brand_mark.dart';
import 'startup_stage.dart';

class LoginHero extends StatelessWidget {
  const LoginHero({super.key, required this.wide, required this.manual});
  final bool wide, manual;

  @override
  Widget build(BuildContext context) {
    final small = manual && !wide;
    final target = StartupTarget.maybeOf(context);
    return Stack(
      key: const ValueKey('login-hero'),
      alignment: Alignment.center,
      children: [
        Positioned.fill(
          child: Opacity(opacity: small ? 0.42 : 1, child: const BrandSky()),
        ),
        Opacity(
          opacity: target == null ? 1 : 0,
          child: Flex(
            key: target?.destination,
            mainAxisSize: MainAxisSize.min,
            direction: small ? Axis.horizontal : Axis.vertical,
            children: [
              AppBrandMark(
                size: small
                    ? 42
                    : wide
                    ? 76
                    : 72,
                showSurface: false,
              ),
              SizedBox(width: small ? 6 : 0, height: small ? 0 : 14),
              BrandName(
                size: small
                    ? 21
                    : wide
                    ? 30
                    : 28,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class BrandName extends StatelessWidget {
  const BrandName({super.key, required this.size});
  final double size;
  @override
  Widget build(BuildContext context) => Text(
    'rCodex',
    style: TextStyle(
      color: context.appThemeTokens.textPrimary,
      fontSize: size,
      letterSpacing: -.75,
      height: 1.2,
      fontWeight: FontWeight.w600,
      decoration: TextDecoration.none,
    ),
  );
}

class BrandSky extends StatelessWidget {
  const BrandSky({super.key, this.launch = false});
  final bool launch;
  @override
  Widget build(BuildContext context) {
    final settings = AppScope.of(context).appearanceSettings;
    return ExcludeSemantics(
      child: RepaintBoundary(
        child: ListenableBuilder(
          listenable: settings,
          builder: (context, _) {
            final t = context.appThemeTokens;
            final brightness = Theme.of(context).brightness;
            return CustomPaint(
              painter: _SkyPainter(
                t.textPrimary,
                AppBrandMark.resolveDotColor(
                  t,
                  brightness,
                  iconPreset: settings.appIconPreset,
                ),
                brightness == Brightness.dark,
                launch,
              ),
            );
          },
        ),
      ),
    );
  }
}

class _SkyPainter extends CustomPainter {
  const _SkyPainter(this.ink, this.accent, this.dark, this.launch);
  final Color ink, accent;
  final bool dark, launch;
  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.translate(size.width / 2, size.height / 2);
    final paint = Paint();
    void glow(Offset p, double r, double alpha) {
      final bounds = Rect.fromCircle(center: p, radius: r);
      canvas.drawCircle(
        p,
        r,
        Paint()
          ..shader = RadialGradient(
            colors: [
              accent.withValues(alpha: alpha),
              accent.withValues(alpha: 0),
            ],
          ).createShader(bounds),
      );
    }

    if (launch) {
      glow(Offset.zero, 172, dark ? 0.22 : .14);
      // 从左下经正上到右下，底部留下字标净空。
      for (int i = -6; i <= 6; i++) {
        final a = i * math.pi / 8;
        final main = i.abs() == 4;
        canvas.drawCircle(
          Offset(84 * math.sin(a), -84 * math.cos(a)),
          main ? 2.8 : 1.6,
          paint
            ..color = (main ? accent : ink).withValues(
              alpha: main ? 0.85 : .19,
            ),
        );
      }
    } else {
      final scale = math.min(size.width * 1.12 / 420, size.height / 220);
      canvas.scale(scale);
      canvas.save();
      canvas.scale(1, 88 / 148);
      glow(Offset.zero, 148, dark ? 0.22 : .14);
      canvas.restore();
      for (final x in [-66.0, 66.0]) {
        glow(Offset(x, 0), 12, dark ? 0.46 : .34);
      }
      const rings = [
        (66.0, 48.0, 2.5, .21, .25),
        (102.0, 70.0, 2.0, .16, .19),
        (142.0, 92.0, 1.5, .11, .13),
        (182.0, 104.0, 1.1, .06, .08),
      ];
      for (int j = 0; j < rings.length; j++) {
        final (rx, ry, r, light, night) = rings[j];
        final count = 16 + j * 8;
        for (int i = 0; i < count; i++) {
          final a = i * 2 * math.pi / count;
          final p = Offset(rx * math.cos(a), ry * math.sin(a));
          if (p.dy > 0 && p.dx.abs() * scale < 64 || p.distance * scale < 36) {
            continue;
          }
          final bright = j == 1
              ? i % (count ~/ 4) == count ~/ 8
              : j != 3 && i % (count ~/ 2) == 0;
          final alpha = bright
              ? (dark ? const [.88, .64, .44] : const [.8, .56, .38])[j]
              : dark
              ? night
              : light;
          canvas.drawCircle(
            p,
            bright ? const [3.3, 2.6, 2.1][j] : r,
            paint..color = (bright ? accent : ink).withValues(alpha: alpha),
          );
        }
      }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_SkyPainter old) =>
      ink != old.ink ||
      accent != old.accent ||
      dark != old.dark ||
      launch != old.launch;
}
