import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  for (final width in [320.0, 390.0]) {
    for (final english in [false, true]) {
      for (final scale in [1.0, 1.35]) {
        testWidgets('设置行 $width / en=$english / $scale', (tester) async {
          tester.view.physicalSize = Size(width, 1000);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          final key = GlobalKey();
          const path =
              'https://gateway.example.org/workspaces/project-a/diagnostics';
          const multi = 'first\nsecond';
          final space = english ? 'Home relay' : '家里-中继';
          final channel = english ? 'LAN Direct Connection' : '局域网直连';
          const service = 'remote-vibecoding-gateway';
          await tester.pumpWidget(
            RepaintBoundary(
              key: key,
              child: MaterialApp(
                debugShowCheckedModeBanner: false,
                theme: english
                    ? AppThemeFactory.warmPaper()
                    : AppThemeFactory.warmCharcoal(),
                home: MediaQuery(
                  data: MediaQueryData(
                    size: Size(width, 1000),
                    textScaler: TextScaler.linear(scale),
                  ),
                  child: Scaffold(
                    body: Padding(
                      padding: const EdgeInsets.all(16),
                      child: SettingsPanel(
                        children: [
                          SettingsInfoRow(
                            icon: Icons.workspaces_outline,
                            title: english ? 'Current space' : '当前空间',
                            value: space,
                          ),
                          SettingsInfoRow(
                            icon: Icons.link,
                            title: english ? 'Connection channel' : '连接通道',
                            value: channel,
                          ),
                          SettingsInfoRow(
                            icon: Icons.dns_outlined,
                            title: english ? 'Server version' : '服务端版本',
                            subtitle: service,
                            subtitleMaxLines: 1,
                            value: 'v2.2.0',
                          ),
                          SettingsInfoRow(
                            icon: Icons.play_circle_outline,
                            title: english ? 'Active sessions' : '活跃会话',
                            value: '0',
                          ),
                          SettingsActionRow(
                            icon: Icons.storage,
                            title: english ? 'Cache' : '缓存',
                            value: '18.4 MB',
                            onTap: () {},
                          ),
                          SettingsSwitchRow(
                            icon: Icons.notifications,
                            title: english ? 'Notifications' : '通知',
                            value: true,
                            onChanged: (_) {},
                          ),
                          SettingsInfoRow(
                            icon: Icons.link,
                            title: english ? 'Server URL' : '服务端地址',
                            value: path,
                          ),
                          SettingsInfoRow(
                            icon: Icons.info,
                            title: english ? 'Details' : '详情',
                            value: multi,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          final panel = tester.getRect(find.byType(SettingsPanel));
          Rect rect(String text) => tester.getRect(find.text(text));
          expect(rect(service).left, panel.left + 48);
          final arrow = tester.getRect(
            find.byIcon(Icons.chevron_right_rounded),
          );
          expect(arrow.right, panel.right - 12);
          expect(tester.getRect(find.byType(Switch)).right, panel.right - 12);
          for (final value in [
            space,
            channel,
            'v2.2.0',
            '0',
            '18.4 MB',
            path,
            multi,
          ]) {
            final text = tester.widget<Text>(find.text(value));
            if (width == 320 ||
                scale > 1.25 ||
                value == path ||
                value == multi) {
              expect(rect(value).left, panel.left + 48, reason: value);
              expect(text.maxLines, isNull);
              expect(text.textAlign, TextAlign.start);
            } else {
              expect(
                rect(value).right,
                closeTo(
                  value == '18.4 MB' ? arrow.left - 6 : panel.right - 12,
                  0.01,
                ),
                reason: value,
              );
              expect(text.textAlign, TextAlign.end);
              expect(text.maxLines, 2);
            }
          }
          expect(tester.takeException(), isNull);
          await captureSettingsReview(
            tester,
            key,
            'rows-$width-$english-$scale',
          );
        });
      }
    }
  }
}
