import 'package:flutter/material.dart';

enum DesktopAccent { graphite, blue, emerald, violet, amber, custom }

enum DesktopTone { neutral, info, success, warning, danger }

/// 与 Console `--radius` 梯度对齐的基础圆角常量（--radius = 10px）。
abstract final class DesktopRadius {
  static const sm = 6.0;
  static const md = 8.0;
  static const lg = 10.0;
  static const xl = 14.0;
  static const xxl = 18.0;
  static const pill = 999.0;
}

typedef DesktopSemantic = ({
  Color base,
  Color foreground,
  Color soft,
  Color border,
});

typedef DesktopDomainPalette = ({
  Color bg,
  Color fg,
  Color border,
});

@immutable
final class RcodexDesktopTokens extends ThemeExtension<RcodexDesktopTokens> {
  const RcodexDesktopTokens({
    required this.brightness,
    this.accent = DesktopAccent.graphite,
    this.customColor,
  });

  final Brightness brightness;
  final DesktopAccent accent;
  final Color? customColor;

  static RcodexDesktopTokens of(BuildContext context) =>
      Theme.of(context).extension<RcodexDesktopTokens>() ??
      RcodexDesktopTokens(brightness: Theme.of(context).brightness);

  bool get dark => brightness == Brightness.dark;
  Color _color(int light, int darkValue) => Color(dark ? darkValue : light);

  Color get canvas => _color(0xFFFAFAF9, 0xFF0A0C0E);
  Color get listRail => _color(0xFFF6F6F4, 0xFF101215);
  Color get sidebar => _color(0xFFF3F2F1, 0xFF121417);
  Color get card => _color(0xFFFFFFFF, 0xFF1A1D21);
  Color get popover => _color(0xFFFFFFFF, 0xFF2A2D32);
  Color get muted => _color(0xFFF0F0EF, 0xFF24272B);
  Color get secondary => _color(0xFFF0F0EF, 0xFF2E3135);
  Color get hover => _color(0xFFECEBE9, 0xFF363A40);
  Color get sidebarActive => _color(0xFFE8E7E5, 0xFF2B2F33);
  Color get textPrimary => _color(0xFF121210, 0xFFF0F2F4);
  Color get textSecondary => _color(0xFF42413E, 0xFFC5CAD0);
  Color get textMuted => _color(0xFF646361, 0xFFA8ADB3);
  Color get border => _color(0x99E2E1DF, 0x2BEEF1F6);
  Color get borderSubtle =>
      border.withValues(alpha: border.a * (dark ? 0.60 : 0.65));
  Color get divider => borderSubtle;
  Color get borderStrong => _color(0xFFD5D4CE, 0x47EEF1F6);
  Color get sidebarBorder => _color(0xFFE4E3E1, 0x26EEF1F6);

  // 图表五色板（对齐 Console --chart-1..5）
  Color get chart1 => _color(0xFF3B82F6, 0xFF60A5FA);
  Color get chart2 => _color(0xFF10B981, 0xFF34D399);
  Color get chart3 => _color(0xFFD97706, 0xFFFBBF24);
  Color get chart4 => _color(0xFF8B5CF6, 0xFFA78BFA);
  Color get chart5 => _color(0xFFEF4444, 0xFFF87171);

  // 记忆 Diff 语义色
  Color get diffAddBg => _color(0xFFECFDF3, 0x2922C55E);
  Color get diffAddFg => _color(0xFF14532D, 0xFF86EFAC);
  Color get diffAddGutter => _color(0xFFDCFCE7, 0x3D22C55E);
  Color get diffDelBg => _color(0xFFFEF2F2, 0x2BEF4444);
  Color get diffDelFg => _color(0xFF991B1B, 0xFFFCA5A5);
  Color get diffDelGutter => _color(0xFFFEE2E2, 0x42EF4444);

  /// 四域记忆语义色（project / group / bot / user）。
  DesktopDomainPalette memoryDomain(String domain) => switch (domain) {
    'project' => (
      bg: semantic(DesktopTone.info).soft,
      fg: semantic(DesktopTone.info).foreground,
      border: semantic(DesktopTone.info).border,
    ),
    'group' => (
      bg: _color(0xFFF3F0FF, 0x2EA78BFA),
      fg: _color(0xFF5B21B6, 0xFFD0C4FF),
      border: _color(0xFFDDD6FE, 0x61A78BFA),
    ),
    'bot' => (
      bg: _color(0xFFECFDF5, 0x2B34D399),
      fg: _color(0xFF047857, 0xFF7AEFB5),
      border: _color(0xFFA7F3D0, 0x5C34D399),
    ),
    _ => (
      bg: _color(0xFFF4F4F5, 0x1FE8EDF5),
      fg: _color(0xFF3F3F46, 0xFFE2E6EC),
      border: _color(0xFFE4E4E7, 0x3DE8EDF5),
    ),
  };

  bool get _graphite =>
      accent == DesktopAccent.graphite ||
      (accent == DesktopAccent.custom && customColor == null);

  Color get primary => switch (accent) {
    DesktopAccent.graphite => _color(0xFF1B1A18, 0xFFECEEF1),
    DesktopAccent.blue => _color(0xFF2563EB, 0xFF5398FF),
    DesktopAccent.emerald => _color(0xFF008754, 0xFF24BA82),
    DesktopAccent.violet => _color(0xFF6F4DDE, 0xFF9E8CFF),
    DesktopAccent.amber => _color(0xFFBD5B00, 0xFFEF9D32),
    DesktopAccent.custom => _customPrimary(),
  };

  Color get onPrimary {
    if (_graphite) return _color(0xFFFAFAFA, 0xFF0B0D0F);
    if (!dark || accent == DesktopAccent.custom) {
      return primary.computeLuminance() >= 0.179 ? Colors.black : Colors.white;
    }
    return switch (accent) {
      DesktopAccent.blue => const Color(0xFF0C1424),
      DesktopAccent.emerald => const Color(0xFF081C14),
      DesktopAccent.violet => const Color(0xFF150E26),
      DesktopAccent.amber => const Color(0xFF211408),
      _ => Colors.black,
    };
  }

  Color get brandDot => _graphite ? _color(0xFFD94E2A, 0xFFF06440) : primary;
  Color get focusRing => _graphite ? _color(0xFF908F8B, 0xFFBBC1CA) : primary;

  Color _customPrimary() {
    final seed = customColor?.withAlpha(255);
    if (seed == null) return _color(0xFF1B1A18, 0xFFECEEF1);
    bool withinRange(Color color) => dark
        ? color.computeLuminance() >= 0.23
        : color.computeLuminance() <= 0.30;
    if (withinRange(seed)) return seed;
    final target = dark ? Colors.white : Colors.black;
    var low = 0.0;
    var high = 1.0;
    for (var step = 0; step < 12; step++) {
      final blend = (low + high) / 2;
      if (withinRange(Color.lerp(seed, target, blend)!)) {
        high = blend;
      } else {
        low = blend;
      }
    }
    return Color.lerp(seed, target, high)!;
  }

  DesktopSemantic semantic(DesktopTone tone) => switch (tone) {
    DesktopTone.neutral => (
      base: textMuted,
      foreground: textSecondary,
      soft: muted,
      border: border,
    ),
    DesktopTone.info => (
      base: _color(0xFF1D4ED8, 0xFF60ADFF),
      foreground: _color(0xFF1D4ED8, 0xFFA8D4FF),
      soft: _color(0xFFEFF6FF, 0x3060ADFF),
      border: _color(0xFFBFDBFE, 0x7060ADFF),
    ),
    DesktopTone.success => (
      base: _color(0xFF1F7A4D, 0xFF40DD8E),
      foreground: _color(0xFF1F7A4D, 0xFF7AEFB5),
      soft: _color(0xFFECFDF3, 0x2E40DD8E),
      border: _color(0xFFBBF7D0, 0x6640DD8E),
    ),
    DesktopTone.warning => (
      base: _color(0xFFE1961B, 0xFFF4AF2D),
      foreground: _color(0xFFB45309, 0xFFFCD34D),
      soft: _color(0xFFFFFBEB, 0x33FBBF24),
      border: _color(0xFFFDE68A, 0x7AFBBF24),
    ),
    DesktopTone.danger => (
      base: _color(0xFFC23B32, 0xFFFB7474),
      foreground: _color(0xFFC23B32, 0xFFFFB3B3),
      soft: _color(0xFFFEF2F2, 0x33FB7474),
      border: _color(0xFFFECACA, 0x75FB7474),
    ),
  };

  @override
  RcodexDesktopTokens copyWith({
    Brightness? brightness,
    DesktopAccent? accent,
    Color? customColor,
  }) => RcodexDesktopTokens(
    brightness: brightness ?? this.brightness,
    accent: accent ?? this.accent,
    customColor: customColor ?? this.customColor,
  );

  @override
  RcodexDesktopTokens lerp(RcodexDesktopTokens? other, double t) =>
      other == null || t < 0.5 ? this : other;
}
