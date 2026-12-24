import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/widgets/session_permission_selector.dart';

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('权限模式标签和未知值按请求批准归一化', () {
    expect(normalizeSessionPermissionMode(null), 'ask');
    expect(normalizeSessionPermissionMode('auto'), 'auto');
    expect(normalizeSessionPermissionMode('invalid'), 'ask');
    expect(sessionPermissionModeLabel('ask'), '请求批准');
    expect(sessionPermissionModeLabel('auto'), '帮我批准');
    expect(sessionPermissionModeLabel('full'), '完全访问');
  });

  testWidgets('权限锚定浮层展示三档并返回选择结果', (tester) async {
    String? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              onPressed: () async {
                selected = await showSessionPermissionModeSheet(
                  context: context,
                  permissionMode: 'ask',
                  appliesNextTurn: true,
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    expect(find.text('请求批准'), findsOneWidget);
    expect(find.text('帮我批准'), findsOneWidget);
    expect(find.text('完全访问'), findsOneWidget);
    expect(find.text('将在下一轮生效'), findsOneWidget);

    await tester.tap(find.text('帮我批准'));
    await tester.pumpAndSettle();

    expect(selected, 'auto');
  });

  testWidgets('Provider 不支持会话权限时入口禁用且不打开弹层', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionPermissionQuickSelector(
            permissionMode: 'ask',
            enabled: true,
            supported: false,
            appliesNextTurn: false,
            onSelected: (_) async {},
          ),
        ),
      ),
    );

    expect(find.byTooltip('当前 Provider 的权限由其自身配置管理'), findsOneWidget);
    final button = tester.widget<IconButton>(
      find.byKey(const ValueKey('session-permission-selector')),
    );
    expect(button.onPressed, isNull);
    expect(find.text('请求批准'), findsNothing);
  });

  testWidgets('DeepSeek Harness 权限弹层只展示请求批准和完全访问', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionPermissionQuickSelector(
            permissionMode: 'auto',
            enabled: true,
            supported: true,
            appliesNextTurn: true,
            allowedModes: const ['ask', 'full'],
            onSelected: (_) async {},
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('session-permission-shield-ask')),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const ValueKey('session-permission-selector')));
    await tester.pumpAndSettle();

    expect(find.text('请求批准'), findsOneWidget);
    expect(find.text('完全访问'), findsOneWidget);
    expect(find.text('帮我批准'), findsNothing);
  });

  testWidgets('权限入口始终只显示对应的三档盾牌图标', (tester) async {
    Future<void> pumpMode(String mode) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionPermissionQuickSelector(
              permissionMode: mode,
              enabled: true,
              supported: true,
              appliesNextTurn: false,
              onSelected: (_) async {},
            ),
          ),
        ),
      );
    }

    await pumpMode('ask');
    final askShield = find.byKey(
      const ValueKey('session-permission-shield-ask'),
    );
    expect(askShield, findsOneWidget);
    expect(
      find.descendant(
        of: askShield,
        matching: find.byIcon(Icons.shield_outlined),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: askShield,
        matching: find.byIcon(Icons.check_rounded),
      ),
      findsNothing,
    );
    expect(find.text('请求批准'), findsNothing);

    await pumpMode('auto');
    final autoShield = find.byKey(
      const ValueKey('session-permission-shield-auto'),
    );
    expect(autoShield, findsOneWidget);
    expect(
      find.descendant(
        of: autoShield,
        matching: find.byIcon(Icons.shield_outlined),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: autoShield,
        matching: find.byIcon(Icons.check_rounded),
      ),
      findsOneWidget,
    );
    expect(find.text('帮我批准'), findsNothing);

    await pumpMode('full');
    final fullShield = find.byKey(
      const ValueKey('session-permission-shield-full'),
    );
    expect(fullShield, findsOneWidget);
    expect(
      find.descendant(
        of: fullShield,
        matching: find.byIcon(Icons.shield_outlined),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: fullShield,
        matching: find.byIcon(Icons.priority_high_rounded),
      ),
      findsOneWidget,
    );
    expect(find.text('完全访问'), findsNothing);

    final button = tester.widget<IconButton>(
      find.byKey(const ValueKey('session-permission-selector')),
    );
    expect(
      button.constraints,
      const BoxConstraints.tightFor(width: 44, height: 44),
    );
    expect(
      tester.getSize(find.byKey(const ValueKey('session-permission-selector'))),
      const Size.square(44),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('权限锚定浮层使用与入口一致的三档盾牌', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              onPressed: () => showSessionPermissionModeSheet(
                context: context,
                permissionMode: 'ask',
                appliesNextTurn: false,
              ),
              child: const Text('打开权限'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开权限'));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('session-permission-shield-ask')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-permission-shield-auto')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-permission-shield-full')),
      findsOneWidget,
    );
  });
}
