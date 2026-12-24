import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_ask_user_helpers.dart'
    show AskCardSurfaceTokens;
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_wallpaper_probe.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_parser.dart';

void main() {
  test('发布、重启和删除需长按，普通回复无需长按', () {
    for (final label in [
      '立即正式发布',
      '重启 Gateway',
      '删除工作区',
      'GIT PUSH origin main',
      'Npm Publish',
    ]) {
      expect(isHighRiskAskOption(label), isTrue, reason: label);
    }
    expect(isHighRiskAskOption('仅运行测试'), isFalse);
  });
  test('选项回复保留原文，多问模板按原顺序生成', () {
    const first = ParsedAskUserOption(
      key: 'B',
      label: '保留草稿？',
      isSubQuestion: true,
    );
    const next = ParsedAskUserOption(
      key: 'A',
      label: '继续？',
      isSubQuestion: true,
    );
    String template(List<ParsedAskUserOption> options) =>
        formatBotGroupAskTemplate(
          ParsedAskUserDecision(
            prompt: '',
            options: options,
            interactiveChoices: false,
          ),
        );
    expect(formatBotGroupAskOptionReply(first), '选择方案 B：保留草稿？');
    expect(template([first, next]), 'B. \nA. ');
    expect(template([first]), isEmpty);
    expect(template([]), isEmpty);
  });
  for (final brightness in Brightness.values) {
    for (final wallpaper in [false, true]) {
      testWidgets('$brightness 壁纸 $wallpaper 拍板卡背景透明度', (tester) async {
        addTearDown(resetAppWallpaperProbe);
        configureAppWallpaperProbe((b) => b == brightness && wallpaper);
        final dark = brightness == Brightness.dark;
        late AskCardSurfaceTokens surface;
        await tester.pumpWidget(
          Theme(
            data: ThemeData(brightness: brightness),
            child: Builder(
              builder: (context) {
                surface = AskCardSurfaceTokens.resolve(
                  context,
                  dark
                      ? AppThemeTokens.developerDark
                      : AppThemeTokens.professionalLight,
                );
                return const SizedBox();
              },
            ),
          ),
        );
        expect(surface.isDark, dark);
        expect(surface.hasWallpaper, wallpaper);
        expect(
          surface.pendingBg.a,
          closeTo(
            dark ? (wallpaper ? 0.40 : 0.62) : (wallpaper ? 0.68 : 0.94),
            0.001,
          ),
        );
      });
    }
  }
}
