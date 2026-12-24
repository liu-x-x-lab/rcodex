import 'package:flutter/material.dart';
import '../l10n/app_text.dart';

enum DynamicEffectStyle {
  liquidOrbs,
  auroraSilk,
  stardustDrift,
  liquidCaustics,
  kineticContours,
}

class DynamicGlowOrbSpec {
  const DynamicGlowOrbSpec({
    required this.anchorX,
    required this.anchorY,
    required this.radiusFactor,
    required this.colorStart,
    required this.colorEnd,
    required this.baseAlpha,
  });

  final double anchorX;
  final double anchorY;
  final double radiusFactor;
  final Color colorStart;
  final Color colorEnd;
  final double baseAlpha;
}

class DynamicGlowTopAccentSpec {
  const DynamicGlowTopAccentSpec({
    required this.anchorX,
    required this.anchorY,
    required this.radiusFactor,
    required this.color,
    required this.baseAlpha,
  });

  final double anchorX;
  final double anchorY;
  final double radiusFactor;
  final Color color;
  final double baseAlpha;
}

class DynamicGlowPalette {
  const DynamicGlowPalette({
    required this.backgroundColor,
    required this.orbA,
    required this.orbB,
    required this.orbC,
    required this.topAccent,
  });

  final Color backgroundColor;
  final DynamicGlowOrbSpec orbA;
  final DynamicGlowOrbSpec orbB;
  final DynamicGlowOrbSpec orbC;
  final DynamicGlowTopAccentSpec topAccent;
}

class DynamicGlowPreset {
  const DynamicGlowPreset({
    required this.id,
    required this.zhTitle,
    required this.enTitle,
    required this.preferredBrightness,
    this.effectStyle = DynamicEffectStyle.liquidOrbs,
    this.cycleSeconds = 8.5,
    required this.lightPalette,
    required this.darkPalette,
  });

  final String id;
  final String zhTitle;
  final String enTitle;
  final Brightness preferredBrightness;
  final DynamicEffectStyle effectStyle;
  final double cycleSeconds;
  final DynamicGlowPalette lightPalette;
  final DynamicGlowPalette darkPalette;

  String get displayName => AppText.isCurrentEnglish ? enTitle : zhTitle;

  DynamicGlowPalette paletteFor({required bool isDark}) =>
      isDark ? darkPalette : lightPalette;
}
