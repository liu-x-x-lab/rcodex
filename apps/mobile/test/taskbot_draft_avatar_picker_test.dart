import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_worklog.dart';
import 'package:remote_vibecoding_mobile/services/bot_avatar_cache_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_create_mode_views.dart';

const _config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'user',
  token: 'test',
);
const _avatar = TaskBotPresetAvatarModel(
  id: 'cat',
  name: 'Cat',
  role: '',
  mediaUrl: '',
);

class _Cache extends Fake implements BotAvatarCacheService {
  List<TaskBotPresetAvatarModel>? cached;
  final pending = Completer<List<TaskBotPresetAvatarModel>>();
  int loads = 0;

  @override
  List<TaskBotPresetAvatarModel>? peekPresetAvatars(AuthConfig config) {
    expect(config, same(_config));
    return cached;
  }

  @override
  Future<List<TaskBotPresetAvatarModel>> getPresetAvatars(
    AuthConfig config, {
    Future<List<TaskBotPresetAvatarModel>> Function()? loader,
    bool forceRefresh = false,
  }) {
    loads++;
    return pending.future;
  }
}

Future<void> _open(WidgetTester tester, _Cache cache) async {
  // 局部注入位于 Navigator 下方，弹层自身无法通过父节点获得该缓存。
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      home: AppScope(
        dependencies: AppDependencies(botAvatarCache: cache),
        child: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => showTaskBotDraftAvatarPickerSheet(
                context,
                config: _config,
                initialAvatar: const TaskBotAvatarConfig(palette: 'coral'),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('打开'));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
}

void main() {
  testWidgets('草稿头像弹层沿用调用方缓存，命中时不重新加载', (tester) async {
    final cache = _Cache()..cached = [_avatar];
    await _open(tester, cache);
    expect(
      find.byKey(const ValueKey('taskbot-draft-preset-cat')),
      findsOneWidget,
    );
    expect(cache.loads, 0);
  });

  testWidgets('头像弹层关闭后丢弃晚到的加载结果', (tester) async {
    final cache = _Cache();
    await _open(tester, cache);
    expect(cache.loads, 1);
    Navigator.of(tester.element(find.text('打开'))).pop();
    await tester.pumpAndSettle();
    cache.pending.complete([_avatar]);
    await tester.pump();
    expect(tester.takeException(), isNull);
  });
}
