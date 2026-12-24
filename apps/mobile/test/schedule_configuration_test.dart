import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/models/schedule_configuration.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/schedule_configuration_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/schedule_draft_card.dart';

import 'support/schedule_configuration_fixture.dart';

void main() {
  testWidgets('模型能力变化后保存不继续携带失效推理参数', (tester) async {
    final options = optionsJson();
    final provider =
        (options['providers'] as List).first as Map<String, dynamic>;
    final model = (provider['models'] as List).first as Map<String, dynamic>;
    model['supportedReasoningEfforts'] = <String>[];
    Map<String, dynamic>? saved;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleConfigurationSheet(
            load: () async => ScheduleConfigurationData(
              options: ScheduleConfigurationOptionsModel.fromJson(options),
              input: data().input,
            ),
            save: (settings, _) async {
              saved = settings;
              return ScheduleDraftModel.fromJson(draftJson());
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(saved!['model'], 'a1');
    expect(saved!['reasoningEffort'], isNull);
  });

  test('完整配置更新事件可独立恢复确认卡，旧待确认列表不覆盖新修订', () {
    final session = RemoteSessionModel.fromJson({
      'id': 'source',
      'provider': 'codex',
      'title': '任务',
      'status': 'completed',
      'workspacePath': '',
      'prompt': '',
      'createdAt': '',
      'lastUpdatedAt': '',
      'command': '',
      'args': [],
    });
    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      events: [
        GatewayEvent(
          type: 'schedule-draft-updated',
          timestamp: '2026-10-20T00:00:00Z',
          sessionId: 'source',
          payload: {
            'draftId': 'draft',
            'status': 'pending',
            'draft': draftJson(revision: 2, provider: 'b'),
          },
        ),
      ],
      pendingScheduleDrafts: [ScheduleDraftModel.fromJson(draftJson())],
    );
    final updated = messages
        .singleWhere((message) => message.scheduleDraft != null)
        .scheduleDraft!;
    expect(updated.configurationRevision, 2);
    expect(updated.input!.model, 'b1');
    expect(updated.confirmationToken, 'token-2');
  });

  test('配置往返保留名称、模型和修订，新事件轮换令牌且拒绝迟到事件', () {
    final draft = ScheduleDraftModel.fromJson(draftJson());
    final roundtrip = ScheduleDraftInputModel.fromJson(draft.input!.toJson());
    expect(roundtrip.providerConfigId, 'a');
    expect(roundtrip.model, 'a1');
    expect(roundtrip.notificationChannelNames, {'wx': '我的微信'});
    final updated = draft.applyUpdate({
      'draft': draftJson(revision: 2, provider: 'b'),
      'status': 'pending',
    });
    expect(updated.confirmationToken, 'token-2');
    expect(updated.input!.model, 'b1');
    expect(
      updated.applyUpdate({'draft': draftJson(revision: 1)}).input!.model,
      'b1',
    );
    final confirmed = updated.applyUpdate({'status': 'confirmed'});
    expect(
      confirmed.applyUpdate({'draft': draftJson(revision: 3)}).status,
      'confirmed',
    );
    final cached = GatewayEvent(
      type: 'schedule-draft-updated',
      timestamp: '',
      payload: {'draft': draftJson(revision: 2)},
    ).toCacheJson();
    expect(jsonEncode(cached), isNot(contains('token-2')));
  });

  testWidgets('切换 Provider 联动新模型，通知多选且保存期间防连击', (tester) async {
    final completed = Completer<ScheduleDraftModel>();
    final saved = <Map<String, dynamic>>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleConfigurationSheet(
            load: () async => data(version: 7),
            save: (settings, version) {
              expect(version, 7);
              saved.add(settings);
              return completed.future;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('schedule-provider:a')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('服务 B').last);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('schedule-model:b1')), findsOneWidget);
    expect(find.text('a1'), findsNothing);
    await tester.tap(find.text('飞书日报'));
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pump();
    expect(saved, hasLength(1));
    expect(saved.single['providerConfigId'], 'b');
    expect(saved.single['model'], 'b1');
    expect(saved.single['reasoningEffort'], isNull);
    expect(saved.single['notificationChannelIds'], ['wx', 'fs']);
    completed.complete(
      ScheduleDraftModel.fromJson(draftJson(revision: 1, provider: 'b')),
    );
    await tester.pumpAndSettle();
  });

  testWidgets('加载失败可重试，保存失败保留输入', (tester) async {
    var loads = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleConfigurationSheet(
            load: () async {
              if (++loads == 1) throw Exception('连接失败');
              return data();
            },
            save: (_, _) async => throw Exception('任务已被修改'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接失败'), findsOneWidget);
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(find.text('任务已被修改'), findsOneWidget);
    expect(find.byKey(const ValueKey('schedule-provider:a')), findsOneWidget);
    expect(loads, 2);
  });

  testWidgets('已选失效渠道可取消，缺失 Provider 不能保存', (tester) async {
    final options = optionsJson();
    options['providers'] = [];
    options['channels'] = [];
    var saves = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleConfigurationSheet(
            load: () async => ScheduleConfigurationData(
              options: ScheduleConfigurationOptionsModel.fromJson(options),
              input: data().input,
            ),
            save: (_, _) async {
              saves++;
              return ScheduleDraftModel.fromJson(draftJson());
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('不可用'), findsNWidgets(2));
    final checkbox = tester.widget<CheckboxListTile>(
      find.byType(CheckboxListTile),
    );
    expect(checkbox.onChanged, isNotNull);
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(find.text('请选择可用的 Provider。'), findsOneWidget);
    expect(saves, 0);
  });

  testWidgets('App 待确认卡编辑后使用新令牌确认且展示渠道名称', (tester) async {
    ScheduleDraftModel? submitted;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: ScheduleDraftCard(
              draft: ScheduleDraftModel.fromJson(draftJson()),
              loadConfiguration: () async => data(),
              saveConfiguration: (settings, version) async {
                expect(settings['reasoningEffort'], 'high');
                return ScheduleDraftModel.fromJson(
                  draftJson(revision: 1, provider: 'b'),
                );
              },
              resolveDraft: (draft, action) async {
                submitted = draft;
                return draft.copyWith(
                  status: 'confirmed',
                  clearConfirmationToken: true,
                );
              },
            ),
          ),
        ),
      ),
    );
    expect(find.text('我的微信'), findsOneWidget);
    await tester.tap(find.text('修改'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(find.text('服务 B'), findsOneWidget);
    await tester.ensureVisible(find.text('确认'));
    await tester.tap(find.text('确认'));
    await tester.pumpAndSettle();
    expect(submitted!.confirmationToken, 'token-1');
  });

  testWidgets('已确认卡读取最新版本并创建单独修改草稿，窄屏大字可操作', (tester) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var saves = 0;
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: SingleChildScrollView(
            child: ScheduleDraftCard(
              draft: ScheduleDraftModel.fromJson(
                draftJson(status: 'confirmed'),
              ).copyWith(scheduleId: 'schedule'),
              loadConfiguration: () async => data(version: 9),
              saveConfiguration: (settings, version) async {
                expect(version, 9);
                saves++;
                return ScheduleDraftModel.fromJson({
                  ...draftJson(),
                  'id': 'update',
                  'operation': 'update',
                });
              },
            ),
          ),
        ),
      ),
    );
    await tester.ensureVisible(find.text('修改'));
    await tester.tap(find.text('修改'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.ensureVisible(find.text('保存配置'));
    await tester.tap(find.text('保存配置'));
    await tester.pumpAndSettle();
    expect(saves, 1);
    expect(find.text('已确认'), findsOneWidget);
    expect(find.text('修改草稿已生成，请在会话中确认。'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
