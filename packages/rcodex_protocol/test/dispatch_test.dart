import 'dart:convert';
import 'package:test/test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';

void main() {
  test('历史配置默认关闭，去重限幅，关闭回传禁止唤醒', () {
    expect(TaskBotModel.fromJson({}).groupDispatchPolicy, isNull);
    final bot = TaskBotModel.fromJson({
      'groupDispatchPolicy': {
        'enabled': true,
        'autoCallback': false,
        'allowedGroupIds': ['g', 'g', ...List.generate(30, (i) => 'g$i')],
      },
    });
    final policy = TaskBotModel.fromJson(
      bot.copyWith().toJson(),
    ).groupDispatchPolicy!;
    expect(policy.allowedGroupIds.toSet(), hasLength(20));
    expect(policy.wakeSourceBot, isFalse);
    expect(
      TaskBotChatMessage.fromJson({
        'groupCallback': {
          'artifacts': List.filled(13, {'label': 'test'}),
        },
      }).groupCallback!.artifacts,
      hasLength(10),
    );
  });
  test('五个端点与单群有界索引', () async {
    const config = AuthConfig(
      baseUrl: 'http://localhost:8787',
      username: '',
      token: 't',
    );
    final requests = <http.Request>[];
    final client = MockClient((req) async {
      requests.add(req);
      return http.Response(
        jsonEncode({
          'ok': true,
          'items': [
            {'groupId': 'g', 'name': 'test'},
          ],
          'dispatch': {'groupMessageSeq': 2},
          'proposal': {'id': 'p'},
          'tasks': [
            for (final g in ['g', 'other'])
              {
                'groupId': g,
                'rootSeq': 2,
                'dispatchedFrom': {'sourceBotId': 'b'},
                'steps': [
                  {'seq': 4},
                ],
              },
          ],
          'callback': {'finalMessageSeq': 4},
          'taskCallbackState': {'status': 'delivered'},
        }),
        200,
      );
    });
    addTearDown(client.close);
    final api = GatewayApi(environment: _TestEnvironment(client));
    expect(
      (await api.listTaskBotDispatchGroups(config, 'b')).single.name,
      'test',
    );
    await api.dispatchTaskBotChatToGroup(
      config,
      'b',
      threadId: 't',
      groupId: 'g',
      content: 'text',
      sourceMessageId: 'm',
      idempotencyKey: 'k',
      autoCallback: false,
    );
    expect(
      requests.last.url.path,
      endsWith('/taskbots/b/chats/t/dispatch-to-group'),
    );
    expect(jsonDecode(requests.last.body)['wakeSourceBot'], false);
    await api.cancelTaskBotGroupDispatchProposal(
      config,
      'b',
      'p',
      threadId: 't',
    );
    expect(requests.last.url.queryParameters['threadId'], 't');
    expect(requests.last.url.path, endsWith('/chat/group-dispatches/p/cancel'));
    final tasks = await api.fetchBotGroupCallbackTasks(config, 'g');
    expect(tasks.keys, unorderedEquals([2, 4]));
    expect(tasks[4]!.groupId, 'g');
    expect(tasks[2], same(tasks[4]));
    expect(requests.last.url.queryParameters, {
      'range': '7d',
      'includeIgnored': '1',
      'limitPerColumn': '100',
      'groupId': 'g',
    });
    final response = await api.triggerBotGroupTaskCallback(
      config,
      'g',
      messageSeq: 4,
      force: true,
    );
    expect(response.state.status, 'delivered');
    expect(requests, hasLength(5));
  });
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
