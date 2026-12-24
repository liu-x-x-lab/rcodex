import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_creation.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test(
    'management endpoints preserve independent configuration fields',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      final config = AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        username: 'test',
        token: 'test',
      );
      const api = GatewayApi();
      final bot = <String, dynamic>{
        'id': 'bot',
        'name': 'Before',
        'permissionMode': 'future-mode',
        'model': 'existing',
        'workspacePath': '/approved',
        'avatar': {
          'mediaUrl': '/taskbots/avatars/main.png',
          'states': {
            'working': {'mediaUrl': '/taskbots/avatars/working.png'},
            'idle': {'mediaUrl': '/taskbots/avatars/idle.png'},
          },
        },
      };
      final patches = <Map<String, dynamic>>[];
      final routes = <String>[];
      server.listen((request) async {
        routes.add('${request.method} ${request.uri}');
        Map<String, dynamic> response = {'bot': bot};
        if (request.uri.path == '/taskbots/bot/pin') {
          response = {'ok': true, 'bot': {...bot, 'pinned': true, 'pinnedAt': '2026-12-17'}};
        } else if (request.method == 'POST' && request.uri.path == '/taskbots') {
          final fields =
              jsonDecode(await utf8.decoder.bind(request).join())
                  as Map<String, dynamic>;
          response = {
            'bot': {'id': 'created', ...fields},
            'hookToken': 'unused-test-token',
          };
        } else if (request.method == 'PUT') {
          final patch =
              jsonDecode(await utf8.decoder.bind(request).join())
                  as Map<String, dynamic>;
          patches.add(patch);
          if (patch.containsKey('avatar')) {
            final avatar = bot['avatar'] as Map<String, dynamic>;
            (avatar['states'] as Map<String, dynamic>).remove('working');
          } else {
            bot.addAll(patch);
          }
        } else if (request.uri.path.endsWith('/tasks')) {
          response = {
            'items': List.generate(10, (index) => {'id': '$index'}),
            'total': 10,
          };
        } else if (request.uri.path.endsWith('/tasks/t-1')) {
          response = {
            'task': {'id': 't-1', 'callbackUrl': 'https://cb.example/hook'},
          };
        } else if (request.uri.path.endsWith('/webhook/replay')) {
          response = {'ok': true};
        } else if (request.uri.path.endsWith('/rotate')) {
          response = {'bot': bot, 'hookToken': 'rotated-test-token'};
        }
        request.response.headers.contentType = ContentType.json;
        request.response.write(jsonEncode(response));
        await request.response.close();
      });

      expect((await api.fetchTaskBot(config, 'bot')).name, 'Before');
      expect((await api.pinTaskBot(config, 'bot')).isPinned, isTrue);
      expect((await api.unpinTaskBot(config, 'bot')).isPinned, isFalse);
      await api.updateTaskBotSettings(config, 'bot', {'name': 'After'});
      final reloaded = await api.fetchTaskBot(config, 'bot');
      expect(reloaded.name, 'After');
      expect(reloaded.model, 'existing');
      expect(reloaded.workspacePath, '/approved');
      expect(reloaded.permissionMode, 'future-mode');
      expect(reloaded.avatar.states.keys, unorderedEquals(['working', 'idle']));

      final avatarEdited = await api.updateTaskBotAvatarState(
        config,
        'bot',
        'working',
        null,
      );
      expect(avatarEdited.avatar.mediaUrl, '/taskbots/avatars/main.png');
      expect(avatarEdited.avatar.states.keys, ['idle']);
      expect(patches, [
        {'name': 'After'},
        {
          'avatar': {
            'states': {'working': null},
          },
        },
      ]);

      final created = await api.createTaskBot(
        config,
        const TaskBotCreatePayload(name: 'New', permissionMode: 'ask'),
      );
      expect(created.bot.name, 'New');
      expect(created.bot.permissionMode, 'ask');
      expect(created.bot.toJson(), isNot(contains('hookToken')));
      expect(
        await api.rotateTaskBotHookToken(config, 'bot'),
        'rotated-test-token',
      );
      expect(
        (await api.fetchRecentTaskBotWebhookTasks(
          config,
          'bot',
        )).map((task) => task['id']),
        List.generate(8, (index) => '$index'),
      );
      expect(
        (await api.fetchTaskBotWebhookTask(config, 'bot', 't-1'))['id'],
        't-1',
      );
      expect(
        await api.sendTaskBotWebhook(config, 'bot', taskId: 't-1'),
        isTrue,
      );
      expect(
        routes,
        containsAll([
          'POST /taskbots/bot/pin',
          'POST /taskbots/bot/unpin',
          'GET /taskbots/bot/tasks?limit=8',
          'GET /taskbots/bot/tasks/t-1',
          'POST /taskbots/bot/tasks/t-1/webhook/replay',
          'POST /taskbots/bot/hook-token/rotate',
        ]),
      );
    },
  );
}
