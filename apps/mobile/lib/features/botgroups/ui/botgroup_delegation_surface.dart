part of 'botgroup_delegation_cards.dart';

_HandoffSurfaceTokens _resolveHandoffSurfaceTokens(
  AppThemeTokens tokens, {
  required bool isDark,
  required bool hasWallpaper,
  required bool isInlineDone,
  required bool hasWaitingApproval,
}) {
  if (isInlineDone) {
    return const _HandoffSurfaceTokens(
      background: Colors.transparent,
      borderColor: null,
      dividerColor: Colors.transparent,
    );
  }
  if (hasWaitingApproval) {
    final tintAlpha = isDark ? (hasWallpaper ? 0.16 : 0.15) : 0.10;
    final bgAlpha = isDark
        ? (hasWallpaper ? 0.76 : 0.84)
        : (hasWallpaper ? 0.88 : 0.94);
    final borderAlpha = isDark
        ? (hasWallpaper ? 0.50 : 0.45)
        : (hasWallpaper ? 0.42 : 0.36);
    return _HandoffSurfaceTokens(
      background: Color.alphaBlend(
        tokens.warning.withValues(alpha: tintAlpha),
        tokens.surface,
      ).withValues(alpha: bgAlpha),
      borderColor: tokens.warning.withValues(alpha: borderAlpha),
      dividerColor: tokens.warning.withValues(alpha: isDark ? 0.24 : 0.22),
    );
  }
  if (isDark && hasWallpaper) {
    return _HandoffSurfaceTokens(
      background: tokens.pageBackground.withValues(alpha: 0.34),
      borderColor: Colors.white.withValues(alpha: 0.11),
      dividerColor: Colors.white.withValues(alpha: 0.08),
    );
  }
  if (isDark && !hasWallpaper) {
    return _HandoffSurfaceTokens(
      background: Colors.white.withValues(alpha: 0.048),
      borderColor: Colors.white.withValues(alpha: 0.085),
      dividerColor: Colors.white.withValues(alpha: 0.07),
    );
  }
  if (!isDark && hasWallpaper) {
    return _HandoffSurfaceTokens(
      background: Colors.white.withValues(alpha: 0.56),
      borderColor: tokens.shadow.withValues(alpha: 0.09),
      dividerColor: tokens.shadow.withValues(alpha: 0.07),
    );
  }
  return _HandoffSurfaceTokens(
    background: tokens.textPrimary.withValues(alpha: 0.036),
    borderColor: tokens.border.withValues(alpha: 0.55),
    dividerColor: tokens.border.withValues(alpha: 0.45),
  );
}

class _HandoffSurfaceTokens {
  const _HandoffSurfaceTokens({
    required this.background,
    required this.borderColor,
    required this.dividerColor,
  });

  final Color background;
  final Color? borderColor;
  final Color dividerColor;
}
