part of 'token_usage_share_poster_view.dart';

enum TokenUsagePosterTheme { editorialDark, warmPaper }

class _PosterMiniCard extends StatelessWidget {
  const _PosterMiniCard({
    required this.label,
    required this.value,
    required this.valueColor,
    required this.palette,
  });

  final String label;
  final String value;
  final Color valueColor;
  final _PosterPalette palette;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 58,
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: BorderRadius.circular(13),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w500,
              color: palette.muted,
            ),
          ),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w700,
              color: valueColor,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _PosterPill extends StatelessWidget {
  const _PosterPill({
    required this.text,
    required this.background,
    required this.foreground,
  });

  final String text;
  final Color background;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w700,
          color: foreground,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}

class _PosterPalette {
  const _PosterPalette({
    required this.isDark,
    required this.canvas,
    required this.surface,
    required this.surfaceSoft,
    required this.stubBg,
    required this.notch,
    required this.dash,
    required this.ink,
    required this.secondary,
    required this.muted,
    required this.accent,
    required this.accentSoft,
    required this.success,
    required this.successSoft,
    required this.amber,
    required this.watermarkInk,
    required this.watermarkAccent,
    required this.brightness,
  });

  final bool isDark;
  final Color canvas;
  final Color surface;
  final Color surfaceSoft;
  final Color stubBg;
  final Color notch;
  final Color dash;
  final Color ink;
  final Color secondary;
  final Color muted;
  final Color accent;
  final Color accentSoft;
  final Color success;
  final Color successSoft;
  final Color amber;
  final Color watermarkInk;
  final Color watermarkAccent;
  final Brightness brightness;
}

_PosterPalette _paletteFor(TokenUsagePosterTheme posterTheme) {
  final isDark = posterTheme == TokenUsagePosterTheme.editorialDark;
  return isDark
      ? const _PosterPalette(
          isDark: true,
          canvas: Color(0xFF141413),
          surface: Color(0xFF1F1F1D),
          surfaceSoft: Color(0xFF282825),
          stubBg: Color(0xFF1A1A18),
          notch: Color(0xFF0C0C0B),
          dash: Color(0xFF40403B),
          ink: Color(0xFFF5F3EE),
          secondary: Color(0xFFB4B3AE),
          muted: Color(0xFF93928D),
          accent: Color(0xFFF06440),
          accentSoft: Color(0x29F06440),
          success: Color(0xFF4ADE80),
          successSoft: Color(0x264ADE80),
          amber: Color(0xFFEAB308),
          watermarkInk: Color(0x0EF5F3EE),
          watermarkAccent: Color(0x18F06440),
          brightness: Brightness.dark,
        )
      : const _PosterPalette(
          isDark: false,
          canvas: Color(0xFFF6F4EE),
          surface: Color(0xFFFFFFFF),
          surfaceSoft: Color(0xFFEBE8E0),
          stubBg: Color(0xFFEEEBE3),
          notch: Color(0xFFDEDBD3),
          dash: Color(0xFFD0CCC2),
          ink: Color(0xFF181816),
          secondary: Color(0xFF5B5954),
          muted: Color(0xFF78766E),
          accent: Color(0xFFD94E2A),
          accentSoft: Color(0x1FD94E2A),
          success: Color(0xFF1F7A4D),
          successSoft: Color(0x1F1F7A4D),
          amber: Color(0xFFB45309),
          watermarkInk: Color(0x0B181816),
          watermarkAccent: Color(0x14D94E2A),
          brightness: Brightness.light,
        );
}
