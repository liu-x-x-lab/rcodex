import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_preset_catalog.dart';
import 'package:remote_vibecoding_mobile/widgets/session_agent_preset_selector.dart';

void main() {
  testWidgets('DSH Agent 模式默认选中可用默认项且损坏项不可选', (tester) async {
    String? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionAgentPresetSelector(
            provider: 'deepseek-harness',
            providerConfigId: 'provider-dsh',
            selectedPreset: null,
            enabled: true,
            loadPresets: () async => AgentPresetCatalogModel.fromJson({
              'presets': [
                {'id': 'standard', 'name': '标准模式'},
                {
                  'id': 'cordis',
                  'name': '创造模式',
                  'description': '创建自定义 Agent',
                  'isDefault': true,
                },
                {'id': 'broken', 'name': '损坏模式', 'broken': '缺少入口文件'},
              ],
            }),
            onChanged: (value) => selected = value,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(selected, 'cordis');
    expect(find.text('创造模式'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('session-agent-preset-selector')),
    );
    await tester.pumpAndSettle();
    expect(find.text('损坏模式'), findsOneWidget);
    expect(find.text('Harness 原生 Agent 模式'), findsNothing);
    expect(find.text('缺少入口文件'), findsOneWidget);
    await tester.tap(find.text('损坏模式'));
    await tester.pumpAndSettle();
    expect(selected, 'cordis');
    expect(find.byKey(const ValueKey('agent-preset-menu')), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('session-agent-preset-option-standard')),
    );
    await tester.pumpAndSettle();
    expect(selected, 'standard');
    expect(find.text('标准模式'), findsOneWidget);
  });

  testWidgets('Provider 快速切换时忽略旧 Preset 响应', (tester) async {
    final first = Completer<AgentPresetCatalogModel>();
    final second = Completer<AgentPresetCatalogModel>();
    final selected = <String?>[];

    Widget build(String providerId) {
      return MaterialApp(
        home: Scaffold(
          body: SessionAgentPresetSelector(
            provider: 'deepseek-harness',
            providerConfigId: providerId,
            selectedPreset: null,
            enabled: true,
            loadPresets: () =>
                providerId == 'provider-a' ? first.future : second.future,
            onChanged: selected.add,
          ),
        ),
      );
    }

    await tester.pumpWidget(build('provider-a'));
    await tester.pump();
    await tester.pumpWidget(build('provider-b'));
    await tester.pump();

    second.complete(
      AgentPresetCatalogModel.fromJson({
        'presets': [
          {'id': 'preset-b', 'name': '模式 B', 'isDefault': true},
        ],
      }),
    );
    await tester.pumpAndSettle();
    expect(selected.last, 'preset-b');
    expect(find.text('模式 B'), findsOneWidget);

    first.complete(
      AgentPresetCatalogModel.fromJson({
        'presets': [
          {'id': 'preset-a', 'name': '模式 A', 'isDefault': true},
        ],
      }),
    );
    await tester.pumpAndSettle();
    expect(selected.last, 'preset-b');
    expect(find.text('模式 A'), findsNothing);
  });
}
