import 'package:flutter/material.dart';

@immutable
class AppMascotTokens {
  const AppMascotTokens({
    required this.halo,
    required this.start,
    required this.middle,
    required this.end,
    required this.shadow,
    required this.badge,
    required this.eye,
  });

  final Color halo;
  final Color start;
  final Color middle;
  final Color end;
  final Color shadow;
  final Color badge;
  final Color eye;

  AppMascotTokens lerp(AppMascotTokens other, double t) {
    Color blend(Color a, Color b) => Color.lerp(a, b, t) ?? a;

    return AppMascotTokens(
      halo: blend(halo, other.halo),
      start: blend(start, other.start),
      middle: blend(middle, other.middle),
      end: blend(end, other.end),
      shadow: blend(shadow, other.shadow),
      badge: blend(badge, other.badge),
      eye: blend(eye, other.eye),
    );
  }
}

/// 方案 B 光学微光与状态动效色表（精确对应 暖纸浅色 / 暖炭深色、Professional Light、Developer Dark）。
@immutable
class AppMotionVisualTokens {
  const AppMotionVisualTokens({
    required this.opticalAccent,
    required this.opticalAccentBright,
    required this.opticalAccentTail,
    required this.opticalGlow,
    required this.shimmerBase,
    required this.shimmerHighlight,
    required this.ringSuccess,
    required this.ringSuccessGlow,
    required this.ringWarning,
    required this.ringWarningGlow,
    required this.ringDanger,
    required this.ringDangerGlow,
    required this.ringThinking,
    required this.ringThinkingGlow,
    required this.ringWarming,
    required this.ringWarmingGlow,
    required this.ringPatrolling,
    required this.ringPatrollingGlow,
    required this.stopActionBg,
    required this.stopActionFg,
    required this.chargeRingStart,
    required this.chargeRingEnd,
    required this.sweepLight,
    required this.skeletonBase,
  });

  final Color opticalAccent;
  final Color opticalAccentBright;
  final Color opticalAccentTail;
  final Color opticalGlow;
  final Color shimmerBase;
  final Color shimmerHighlight;
  final Color ringSuccess;
  final Color ringSuccessGlow;
  final Color ringWarning;
  final Color ringWarningGlow;
  final Color ringDanger;
  final Color ringDangerGlow;
  final Color ringThinking;
  final Color ringThinkingGlow;
  final Color ringWarming;
  final Color ringWarmingGlow;
  final Color ringPatrolling;
  final Color ringPatrollingGlow;
  final Color stopActionBg;
  final Color stopActionFg;
  final Color chargeRingStart;
  final Color chargeRingEnd;
  final Color sweepLight;
  final Color skeletonBase;

  static const warmPaper = AppMotionVisualTokens(
    opticalAccent: Color(0xFF0891B2),
    opticalAccentBright: Color(0xFF0284C7),
    opticalAccentTail: Color(0xFFBAE6FD),
    opticalGlow: Color(0x330891B2),
    shimmerBase: Color(0xFF5B5954),
    shimmerHighlight: Color(0xFF0284C7),
    ringSuccess: Color(0xFF1F7A4D),
    ringSuccessGlow: Color(0x291F7A4D),
    ringWarning: Color(0xFFB45309),
    ringWarningGlow: Color(0x24D97706),
    ringDanger: Color(0xFFC23B32),
    ringDangerGlow: Color(0x38C23B32),
    ringThinking: Color(0xFF7C3AED),
    ringThinkingGlow: Color(0x387C3AED),
    ringWarming: Color(0xFFEA580C),
    ringWarmingGlow: Color(0x3DEA580C),
    ringPatrolling: Color(0xFF0D9488),
    ringPatrollingGlow: Color(0x380D9488),
    stopActionBg: Color(0xFFC23B32),
    stopActionFg: Color(0xFFFFFFFF),
    chargeRingStart: Color(0xFFC23B32),
    chargeRingEnd: Color(0xFFEA580C),
    sweepLight: Color(0xADFFFFFF),
    skeletonBase: Color(0xA6E3E1DC),
  );

  static const warmCharcoal = AppMotionVisualTokens(
    opticalAccent: Color(0xFF22D3EE),
    opticalAccentBright: Color(0xFF67E8F9),
    opticalAccentTail: Color(0xFF0E7490),
    opticalGlow: Color(0x5722D3EE),
    shimmerBase: Color(0xFFB4B3AE),
    shimmerHighlight: Color(0xFFE0F7FA),
    ringSuccess: Color(0xFF4ADE80),
    ringSuccessGlow: Color(0x3D4ADE80),
    ringWarning: Color(0xFFFBBF24),
    ringWarningGlow: Color(0x2EFBBF24),
    ringDanger: Color(0xFFFB7185),
    ringDangerGlow: Color(0x5CFB7185),
    ringThinking: Color(0xFFC084FC),
    ringThinkingGlow: Color(0x52C084FC),
    ringWarming: Color(0xFFFB923C),
    ringWarmingGlow: Color(0x57FB923C),
    ringPatrolling: Color(0xFF2DD4BF),
    ringPatrollingGlow: Color(0x522DD4BF),
    stopActionBg: Color(0xFFE05248),
    stopActionFg: Color(0xFFFFFFFF),
    chargeRingStart: Color(0xFFFB7185),
    chargeRingEnd: Color(0xFFFBBF24),
    sweepLight: Color(0x5C4ADE80),
    skeletonBase: Color(0xD92C2C2A),
  );

  static const professionalLight = AppMotionVisualTokens(
    opticalAccent: Color(0xFF0284C7),
    opticalAccentBright: Color(0xFF2563EB),
    opticalAccentTail: Color(0xFFBFDBFE),
    opticalGlow: Color(0x332563EB),
    shimmerBase: Color(0xFF475569),
    shimmerHighlight: Color(0xFF1D4ED8),
    ringSuccess: Color(0xFF16A34A),
    ringSuccessGlow: Color(0x2916A34A),
    ringWarning: Color(0xFFD97706),
    ringWarningGlow: Color(0x24D97706),
    ringDanger: Color(0xFFDC2626),
    ringDangerGlow: Color(0x38DC2626),
    ringThinking: Color(0xFF7C3AED),
    ringThinkingGlow: Color(0x387C3AED),
    ringWarming: Color(0xFFEA580C),
    ringWarmingGlow: Color(0x3DEA580C),
    ringPatrolling: Color(0xFF0D9488),
    ringPatrollingGlow: Color(0x380D9488),
    stopActionBg: Color(0xFFDC2626),
    stopActionFg: Color(0xFFFFFFFF),
    chargeRingStart: Color(0xFFDC2626),
    chargeRingEnd: Color(0xFFEA580C),
    sweepLight: Color(0xADFFFFFF),
    skeletonBase: Color(0xA6D8E0EA),
  );

  static const developerDark = AppMotionVisualTokens(
    opticalAccent: Color(0xFF22D3EE),
    opticalAccentBright: Color(0xFF67E8F9),
    opticalAccentTail: Color(0xFF0E7490),
    opticalGlow: Color(0x5722D3EE),
    shimmerBase: Color(0xFFCBD5E1),
    shimmerHighlight: Color(0xFFE0F7FA),
    ringSuccess: Color(0xFF34D399),
    ringSuccessGlow: Color(0x3D34D399),
    ringWarning: Color(0xFFF59E0B),
    ringWarningGlow: Color(0x2EF59E0B),
    ringDanger: Color(0xFFFB7185),
    ringDangerGlow: Color(0x5CFB7185),
    ringThinking: Color(0xFFC084FC),
    ringThinkingGlow: Color(0x52C084FC),
    ringWarming: Color(0xFFFB923C),
    ringWarmingGlow: Color(0x57FB923C),
    ringPatrolling: Color(0xFF2DD4BF),
    ringPatrollingGlow: Color(0x522DD4BF),
    stopActionBg: Color(0xFFE05248),
    stopActionFg: Color(0xFFFFFFFF),
    chargeRingStart: Color(0xFFFB7185),
    chargeRingEnd: Color(0xFFFBBF24),
    sweepLight: Color(0x5C34D399),
    skeletonBase: Color(0xD9263244),
  );

  AppMotionVisualTokens lerp(AppMotionVisualTokens other, double t) {
    Color blend(Color a, Color b) => Color.lerp(a, b, t) ?? a;
    return AppMotionVisualTokens(
      opticalAccent: blend(opticalAccent, other.opticalAccent),
      opticalAccentBright: blend(
        opticalAccentBright,
        other.opticalAccentBright,
      ),
      opticalAccentTail: blend(opticalAccentTail, other.opticalAccentTail),
      opticalGlow: blend(opticalGlow, other.opticalGlow),
      shimmerBase: blend(shimmerBase, other.shimmerBase),
      shimmerHighlight: blend(shimmerHighlight, other.shimmerHighlight),
      ringSuccess: blend(ringSuccess, other.ringSuccess),
      ringSuccessGlow: blend(ringSuccessGlow, other.ringSuccessGlow),
      ringWarning: blend(ringWarning, other.ringWarning),
      ringWarningGlow: blend(ringWarningGlow, other.ringWarningGlow),
      ringDanger: blend(ringDanger, other.ringDanger),
      ringDangerGlow: blend(ringDangerGlow, other.ringDangerGlow),
      ringThinking: blend(ringThinking, other.ringThinking),
      ringThinkingGlow: blend(ringThinkingGlow, other.ringThinkingGlow),
      ringWarming: blend(ringWarming, other.ringWarming),
      ringWarmingGlow: blend(ringWarmingGlow, other.ringWarmingGlow),
      ringPatrolling: blend(ringPatrolling, other.ringPatrolling),
      ringPatrollingGlow: blend(ringPatrollingGlow, other.ringPatrollingGlow),
      stopActionBg: blend(stopActionBg, other.stopActionBg),
      stopActionFg: blend(stopActionFg, other.stopActionFg),
      chargeRingStart: blend(chargeRingStart, other.chargeRingStart),
      chargeRingEnd: blend(chargeRingEnd, other.chargeRingEnd),
      sweepLight: blend(sweepLight, other.sweepLight),
      skeletonBase: blend(skeletonBase, other.skeletonBase),
    );
  }
}
