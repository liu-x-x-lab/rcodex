import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_edge_switcher.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('loads old single address config as auto LAN mode', () async {
    SharedPreferences.setMockInitialValues({
      'gateway_base_url': 'https://code.example.com/',
      'gateway_username': 'admin',
      'gateway_token': 'token',
    });

    final config = await LocalStorageService().loadAuthConfig();

    expect(config, isNotNull);
    expect(config!.baseUrl, 'https://code.example.com');
    expect(config.lanBaseUrl, isNull);
    expect(config.connectionMode, GatewayConnectionMode.autoLan);
  });

  test('saves LAN address and widget mirror keys', () async {
    SharedPreferences.setMockInitialValues({});

    await LocalStorageService().saveAuthConfig(
      const AuthConfig(
        baseUrl: 'https://code.example.com/',
        lanBaseUrl: 'http://192.168.1.10:8787/',
        connectionMode: GatewayConnectionMode.autoLan,
        username: 'admin',
        token: 'token',
      ),
    );

    final preferences = await SharedPreferences.getInstance();
    expect(
      preferences.getString('gateway_base_url'),
      'https://code.example.com',
    );
    expect(
      preferences.getString('gateway_lan_base_url'),
      'http://192.168.1.10:8787',
    );
    expect(preferences.getString('gateway_connection_mode'), 'autoLan');
    expect(
      preferences.getString('gateway_widget_lan_base_url'),
      'http://192.168.1.10:8787',
    );
    expect(preferences.getString('gateway_widget_connection_mode'), 'autoLan');
  });

  test('keeps stable client instance id locally', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();

    final first = await service.loadClientInstanceId();
    final second = await service.loadClientInstanceId();

    expect(first, second);
    expect(first, startsWith('app-'));
  });

  test('drops invalid stored LAN address without clearing login', () async {
    SharedPreferences.setMockInitialValues({
      'gateway_base_url': 'https://code.example.com',
      'gateway_lan_base_url': 'not a url',
      'gateway_username': 'admin',
      'gateway_token': 'token',
    });

    final config = await LocalStorageService().loadAuthConfig();
    final preferences = await SharedPreferences.getInstance();

    expect(config, isNotNull);
    expect(config!.baseUrl, 'https://code.example.com');
    expect(config.lanBaseUrl, isNull);
    expect(preferences.getString('gateway_lan_base_url'), isNull);
  });

  test('saves drawer workspace expansion preferences compactly', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();

    await service.saveExpandedWorkspacePaths([
      '/data/project-a',
      ' ',
      '/data/project-b',
      '/data/project-a',
    ]);
    await service.saveCollapsedWorkspacePaths([
      '/data/archive',
      '',
      '/data/archive',
    ]);

    expect(await service.loadExpandedWorkspacePaths(), [
      '/data/project-a',
      '/data/project-b',
    ]);
    expect(await service.loadCollapsedWorkspacePaths(), ['/data/archive']);
  });

  test('保存并校正会话悬浮条位置', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();

    await service.saveSessionEdgePlacement(
      const SessionEdgePlacement(
        side: SessionEdgeSide.left,
        verticalFraction: 1.4,
      ),
    );

    final loaded = await service.loadSessionEdgePlacement();
    expect(loaded.side, SessionEdgeSide.left);
    expect(loaded.verticalFraction, 1);
  });

  test('损坏的会话悬浮条位置回退右侧默认值', () async {
    SharedPreferences.setMockInitialValues({
      'session_edge_placement_v1': '{broken-json',
    });
    final service = LocalStorageService();

    final loaded = await service.loadSessionEdgePlacement();

    expect(loaded.side, SessionEdgeSide.right);
    expect(loaded.verticalFraction, 0.42);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('session_edge_placement_v1'), isNull);
  });

  test('群会话及选中 ID 不落盘，旧版无来源列表不恢复', () async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    const config = AuthConfig(
      baseUrl: 'https://example.com',
      username: 'a',
      token: 't',
    );
    final normal = _session(id: 's', title: '[群聊] 个人记录');
    final group = RemoteSessionModel.fromJson({
      ...normal.toJson(),
      'id': 'private-id',
      'internalOrigin': 'botgroup',
    });
    await storage.saveCachedSessionList(
      config,
      sessions: [group, normal],
      selectedSessionId: group.id,
      lastInteractionAt: DateTime.now(),
    );
    final prefs = await SharedPreferences.getInstance();
    final key = prefs.getKeys().single;
    expect(prefs.getString(key), isNot(contains('private-id')));
    expect(
      (await storage.loadCachedSessionList(config))!.sessions.single.id,
      's',
    );
    await prefs.setString(key, '{"sessions":[{"id":"private-id"}]}');
    expect(await storage.loadCachedSessionList(config), isNull);
  });

  test('caches session list by gateway account', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();
    const config = AuthConfig(
      baseUrl: 'https://code.example.com/',
      username: 'admin',
      token: 'token',
    );
    const otherConfig = AuthConfig(
      baseUrl: 'https://other.example.com',
      username: 'admin',
      token: 'token',
    );
    final lastInteractionAt = DateTime.parse('2026-06-29T10:00:00Z');

    await service.saveCachedSessionList(
      config,
      sessions: [_session(id: 's1', title: '上次任务')],
      selectedSessionId: 's1',
      lastInteractionAt: lastInteractionAt,
    );

    final snapshot = await service.loadCachedSessionList(config);

    expect(snapshot, isNotNull);
    expect(snapshot!.selectedSessionId, 's1');
    expect(snapshot.lastInteractionAt, lastInteractionAt);
    expect(snapshot.sessions.single.id, 's1');
    expect(snapshot.sessions.single.title, '上次任务');
    expect(await service.loadCachedSessionList(otherConfig), isNull);
  });

  test('caches session list by stable gateway namespace id', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();
    const config = AuthConfig(
      baseUrl: 'https://code.example.com',
      username: 'admin',
      token: 'token',
    );

    await service.saveCachedSessionList(
      config,
      namespaceId: 'space-a',
      sessions: [_session(id: 's1', title: '空间 A 任务')],
      selectedSessionId: 's1',
      lastInteractionAt: DateTime.parse('2026-07-16T10:00:00Z'),
    );

    expect(
      await service.loadCachedSessionList(config, namespaceId: 'space-a'),
      isNotNull,
    );
    expect(
      await service.loadCachedSessionList(config, namespaceId: 'space-b'),
      isNull,
    );
  });

  test('loads default and custom session quick prompts', () async {
    SharedPreferences.setMockInitialValues({});
    final service = LocalStorageService();

    expect(await service.loadSessionQuickPrompts(), [
      '继续',
      '开干',
      '给我整理思路',
      '给我设计一下',
    ]);

    await service.saveCustomSessionQuickPrompts([
      '检查日志',
      '继续',
      '检查日志',
      '  写测试  ',
    ]);

    expect(await service.loadCustomSessionQuickPrompts(), [
      '检查日志',
      '继续',
      '写测试',
    ]);
    expect(await service.loadSessionQuickPrompts(), [
      '继续',
      '开干',
      '给我整理思路',
      '给我设计一下',
      '检查日志',
      '写测试',
    ]);

    await service.saveHiddenDefaultSessionQuickPrompts(['开干', '不存在']);

    expect(await service.loadHiddenDefaultSessionQuickPrompts(), ['开干']);
    expect(await service.loadSessionQuickPrompts(), [
      '继续',
      '给我整理思路',
      '给我设计一下',
      '检查日志',
      '写测试',
    ]);
  });

  test('normalizes session quick prompt count and length', () {
    final service = LocalStorageService();
    final longPrompt = 'a' * 140;
    final prompts = service.normalizeSessionQuickPrompts([
      '',
      '  ',
      longPrompt,
      ...List.generate(20, (index) => '指令 $index'),
    ]);

    expect(prompts.length, LocalStorageService.maxSessionQuickPrompts);
    expect(
      prompts.first.length,
      LocalStorageService.maxSessionQuickPromptLength,
    );
  });
}

RemoteSessionModel _session({required String id, required String title}) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: title,
    workspacePath: '/data/project',
    status: 'completed',
    command: 'codex',
    args: const [],
    prompt: title,
    createdAt: '2026-06-29T09:00:00Z',
    lastUpdatedAt: '2026-06-29T09:00:00Z',
  );
}
