import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_memory_settings.dart';
import 'package:remote_vibecoding_mobile/screens/codex_memory_settings_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

void main() {
  testWidgets('空间记忆默认关闭并可保存推荐策略', (tester) async {
    final api = _FakeMemoryGatewayApi();
    await _pump(tester, api);

    final enabledSwitch = tester.widget<SettingsSwitchRow>(
      find.byKey(const ValueKey('memory-enabled-switch')),
    );
    expect(enabledSwitch.value, false);
    expect(find.text('记忆仅用于此 Provider，不会同步到其他配置。'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('memory-enabled-switch')));
    await tester.pumpAndSettle();

    expect(api.saved?.enabled, true);
    expect(api.saved?.useMemories, true);
    expect(api.saved?.generateMemories, true);
    await tester.scrollUntilVisible(
      find.text('记忆设置已保存。'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('记忆设置已保存。'), findsOneWidget);
  });

  testWidgets('清空空间记忆需要二次确认', (tester) async {
    final api = _FakeMemoryGatewayApi();
    await _pump(tester, api);

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('memory-reset-button')),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('memory-reset-button')));
    await tester.pumpAndSettle();
    expect(find.text('不会删除会话记录。', findRichText: true), findsNothing);
    expect(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.textContaining('不会删除会话记录'),
      ),
      findsOneWidget,
    );

    await tester.tap(find.widgetWithText(FilledButton, '清空'));
    await tester.pumpAndSettle();

    expect(api.resetCalls, 1);
    expect(find.text('会话记忆已清空。'), findsOneWidget);
  });
}

Future<void> _pump(WidgetTester tester, _FakeMemoryGatewayApi api) async {
  await tester.pumpWidget(
    MaterialApp(
      home: CodexMemorySettingsScreen(config: _config, gatewayApi: api),
    ),
  );
  await tester.pumpAndSettle();
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeMemoryGatewayApi extends GatewayApi {
  CodexMemorySettingsModel? saved;
  int resetCalls = 0;

  @override
  Future<CodexMemorySettingsModel> fetchCodexMemorySettings(
    AuthConfig config,
  ) async {
    return const CodexMemorySettingsModel(
      supported: true,
      enabled: false,
      useMemories: true,
      generateMemories: true,
      disableOnExternalContext: false,
    );
  }

  @override
  Future<CodexMemorySettingsModel> saveCodexMemorySettings(
    AuthConfig config,
    CodexMemorySettingsModel settings,
  ) async {
    saved = settings;
    return settings;
  }

  @override
  Future<void> resetCodexMemory(AuthConfig config) async {
    resetCalls += 1;
  }
}
