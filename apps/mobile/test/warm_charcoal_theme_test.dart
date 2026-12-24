import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/warm_charcoal_theme.dart';

void main() {
  test('暖炭深色建立明确的三阶炭灰层级并对齐四态语义色', () {
    const tokens = AppThemeTokens.warmCharcoal;
    final theme = AppThemeFactory.warmCharcoal();

    expect(tokens.pageBackground, const Color(0xFF141413));
    expect(tokens.surface, const Color(0xFF1F1F1D));
    expect(tokens.surfaceRaised, const Color(0xFF262624));
    expect(tokens.surface, isNot(tokens.surfaceRaised));
    expect(theme.scaffoldBackgroundColor, tokens.pageBackground);
    expect(theme.colorScheme.onPrimary, tokens.onDarkAction);

    // 验证正文与次级文本对比度均达到 WCAG AA (>= 4.5:1)
    double contrast(Color fg, Color bg) {
      final a = fg.computeLuminance();
      final b = bg.computeLuminance();
      return a > b ? (a + 0.05) / (b + 0.05) : (b + 0.05) / (a + 0.05);
    }

    expect(
      contrast(tokens.textPrimary, tokens.pageBackground),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.textSecondary, tokens.surface),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.textMuted, tokens.surfaceSoft),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.info, tokens.surface),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.success, tokens.surface),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.warning, tokens.surface),
      greaterThanOrEqualTo(4.5),
    );
    expect(
      contrast(tokens.danger, tokens.surface),
      greaterThanOrEqualTo(4.5),
    );
    expect(identical(WarmCharcoalTheme.tokens, AppThemeTokens.warmCharcoal), isTrue);
  });
}
