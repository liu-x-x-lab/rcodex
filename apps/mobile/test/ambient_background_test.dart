import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_ambient_background.dart';

class _Settings extends ChatBackgroundSettingsService {
  bool get subscribed => hasListeners;
}

void main() {
  testWidgets('背景跟随作用域切换，预览和卸载时解除原订阅', (tester) async {
    final a = _Settings(), b = _Settings();
    addTearDown(a.dispose);
    addTearDown(b.dispose);
    Future<void> mount(_Settings settings, {bool preview = false}) =>
        tester.pumpWidget(
          MaterialApp(
            theme: AppThemeFactory.warmPaper(),
            home: AppScope(
              dependencies: AppDependencies(chatBackgroundSettings: settings),
              child: AppAmbientBackground(
                configOverride: preview ? const ChatBackgroundConfig() : null,
              ),
            ),
          ),
        );
    await mount(a);
    expect(a.subscribed, isTrue);
    await mount(b);
    expect(a.subscribed, isFalse);
    expect(b.subscribed, isTrue);
    await mount(b, preview: true);
    expect(b.subscribed, isFalse);
    await mount(a);
    expect(a.subscribed, isTrue);
    await tester.pumpWidget(const SizedBox.shrink());
    expect(a.subscribed, isFalse);
    expect(tester.takeException(), isNull);
  });
}
