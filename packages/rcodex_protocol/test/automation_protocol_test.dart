import 'dart:convert';

import 'package:test/test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/automation.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';

void main() {
  const endpoint = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'tok',
  );

  group('Automation models & formatting', () {
    test('ScheduleItemModel derives modeLabel, displayModel & isRunning', () {
      final botSched = ScheduleItemModel.fromJson({
        'id': 'sch-1',
        'version': 3,
        'name': '每日架构巡检',
        'status': 'active',
        'executionMode': 'taskbot',
        'targetBotId': 'bot-1',
        'targetBotName': '研发架构师',
        'provider': 'anthropic',
        'model': 'claude-sonnet-4-5',
        'prompt': '检查仓库健康状态',
        'trigger': {'type': 'cron', 'expression': '0 9 * * *'},
        'activeRun': {'id': 'run-1', 'scheduleId': 'sch-1', 'status': 'running'},
      });
      expect(botSched.modeLabel, '智能体 · 研发架构师');
      expect(botSched.isRunning, isTrue);
      expect(botSched.displayModel, 'claude-sonnet-4-5');

      final grpSched = ScheduleItemModel.fromJson({
        'id': 'sch-2',
        'version': 1,
        'name': '周会播报',
        'status': 'paused',
        'executionMode': 'botgroup',
        'targetGroupName': 'Desktop战队',
        'model': 'gpt-5',
        'prompt': '同步进度',
      });
      expect(grpSched.modeLabel, '协作群 · Desktop战队');
      expect(grpSched.displayModel, '跟随群成员配置');
      expect(grpSched.isRunning, isFalse);
    });

    test('formatScheduleTrigger & ScheduleRunItemModel follow Console rules', () {
      expect(
        formatScheduleTrigger(
          const ScheduleTriggerModel(type: 'cron', expression: '30 8 * * 1-5'),
        ),
        '30 8 * * 1-5',
      );
      expect(
        formatScheduleTrigger(
          const ScheduleTriggerModel(type: 'interval', intervalSeconds: 7200),
        ),
        '每 2 小时',
      );
      expect(
        formatScheduleTrigger(
          const ScheduleTriggerModel(type: 'interval', intervalSeconds: 900),
        ),
        '每 15 分钟',
      );
      expect(
        formatScheduleTrigger(
          const ScheduleTriggerModel(
            type: 'once',
            runAt: '2026-12-20T01:30:00Z',
          ),
        ),
        startsWith('单次 · '),
      );

      final run = ScheduleRunItemModel.fromJson({
        'id': 'r1',
        'scheduleId': 's1',
        'status': 'failed',
        'error': '请求超时',
        'resultSummary': '旧摘要',
      });
      expect(run.statusLabelZh, '失败');
      expect(run.displaySummary, '请求超时');
    });

    test('ScheduleMutationInput filters mode-specific fields accurately', () {
      const botInput = ScheduleMutationInput(
        name: '智能体巡检',
        prompt: '开始',
        triggerType: 'cron',
        expression: '0 9 * * *',
        executionMode: 'taskbot',
        targetBotId: 'bot-1',
        deliveryMode: 'source_session',
        provider: 'openai',
        model: 'gpt-5',
        notificationChannelIds: ['ch-1'],
      );
      final botBody = botInput.toPayloadInput();
      expect(botBody['targetBotId'], 'bot-1');
      expect(botBody['deliveryMode'], 'source_session');
      expect(botBody.containsKey('model'), isFalse);
      expect(botBody['notificationMode'], 'channels');

      const devInput = ScheduleMutationInput(
        name: '研发重构',
        prompt: '跑测试',
        triggerType: 'interval',
        intervalSeconds: 1800,
        executionMode: 'development',
        workspacePath: '/data/repo',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
      );
      final devBody = devInput.toPayloadInput();
      expect(devBody['workspacePath'], '/data/repo');
      expect(devBody['model'], 'claude-sonnet-4-5');
      expect(devBody['trigger'], {
        'type': 'interval',
        'intervalSeconds': 1800,
        'timezone': 'Asia/Shanghai',
      });
      expect(devBody['notificationMode'], 'none');
    });
  });

  group('SchedulesGatewayApi endpoints', () {
    test('calls run-once, update PUT, runs, details, channels & plugins', () async {
      final calls = <String>[];
      String? deletedChannelBody;
      final client = MockClient((req) async {
        calls.add('${req.method} ${req.url.path}');
        if (req.url.path == '/schedules' && req.method == 'GET') {
          return http.Response(
            jsonEncode({
              'ok': true,
              'items': [
                {
                  'id': 's1',
                  'version': 2,
                  'name': '构建巡检',
                  'status': 'active',
                  'prompt': '检查构建',
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path == '/schedules/s1/run-once' && req.method == 'POST') {
          expect(jsonDecode(req.body)['expectedVersion'], 2);
          return http.Response('{"ok":true}', 200);
        }
        if (req.url.path == '/schedules/s1' && req.method == 'PUT') {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['expectedVersion'], 2);
          expect(body['input']['name'], '新名字');
          return http.Response(
            jsonEncode({
              'ok': true,
              'schedule': {
                'id': 's1',
                'version': 3,
                'name': '新名字',
                'status': 'active',
                'prompt': '检查',
              },
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path == '/schedule-runs' && req.method == 'GET') {
          return http.Response(
            jsonEncode({
              'ok': true,
              'items': [
                {'id': 'r1', 'scheduleId': 's1', 'status': 'succeeded'},
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path == '/schedule-runs/r1/details') {
          return http.Response(
            jsonEncode({
              'ok': true,
              'run': {
                'id': 'r1',
                'scheduleId': 's1',
                'status': 'failed',
                'resultSummary': '摘要内容',
                'errorMessage': '示例执行错误摘要',
              },
              'result': {
                'source': 'output',
                'truncated': false,
                'content': 'REAL_EXECUTION_OUTPUT_MARKDOWN',
              },
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path == '/notification-channels/ch1' &&
            req.method == 'DELETE') {
          deletedChannelBody = req.body;
          return http.Response('{"ok":true}', 200);
        }
        if (req.url.path == '/notification-channels') {
          return http.Response(
            jsonEncode({
              'ok': true,
              'channels': [
                {
                  'id': 'ch1',
                  'type': 'feishu',
                  'name': '飞书研发群',
                  'enabled': true,
                  'recipientConfigured': true,
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        if (req.url.path == '/channel-plugins') {
          return http.Response(
            jsonEncode({
              'ok': true,
              'plugins': [
                {
                  'id': 'feishu-plugin',
                  'name': '飞书渠道插件',
                  'packageName': '@rcodex/channel-feishu',
                  'installed': true,
                  'workerStatus': 'running',
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response('{"ok":true}', 200);
      });
      addTearDown(client.close);

      final api = GatewayApi(environment: _FakeEnv(client));
      final schedules = await api.fetchSchedules(endpoint);
      expect(schedules.single.id, 's1');

      await api.triggerScheduleAction(
        endpoint,
        scheduleId: 's1',
        action: 'run-once',
        expectedVersion: 2,
      );
      final updated = await api.updateSchedule(
        endpoint,
        scheduleId: 's1',
        expectedVersion: 2,
        input: const ScheduleMutationInput(name: '新名字', prompt: '检查'),
      );
      expect(updated?.version, 3);

      final runs = await api.fetchScheduleRuns(endpoint, scheduleId: 's1');
      expect(runs.single.id, 'r1');

      final details = await api.fetchScheduleRunDetails(endpoint, 'r1');
      expect(details.output, 'REAL_EXECUTION_OUTPUT_MARKDOWN');
      expect(details.error, '示例执行错误摘要');
      expect(details.run?.errorMessage, '示例执行错误摘要');
      expect(details.run?.displaySummary, '示例执行错误摘要');

      final channels = await api.fetchNotificationChannels(endpoint);
      expect(channels.single.selectableForSchedule, isTrue);
      await api.deleteNotificationChannel(endpoint, 'ch1');
      expect(deletedChannelBody, isEmpty);

      final plugins = await api.fetchChannelPlugins(endpoint);
      expect(plugins.single.isWorkerRunning, isTrue);
      await api.triggerChannelPluginAction(
        endpoint,
        pluginId: 'feishu-plugin',
        action: 'disable',
      );
      await api.triggerChannelPluginAction(
        endpoint,
        pluginId: 'feishu-plugin',
        action: 'enable',
      );
      expect(calls, contains('POST /schedules/s1/run-once'));
      expect(calls, contains('PUT /schedules/s1'));
      expect(calls, contains('POST /channel-plugins/feishu-plugin/disable'));
      expect(calls, contains('POST /channel-plugins/feishu-plugin/enable'));
    });
  });
}

final class _FakeEnv extends GatewayApiEnvironment {
  _FakeEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
