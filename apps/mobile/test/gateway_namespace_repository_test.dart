import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('旧单 Gateway 配置迁移为默认空间并保持登录态', () async {
    SharedPreferences.setMockInitialValues({
      'gateway_base_url': 'https://one.example.com/',
      'gateway_lan_base_url': 'http://192.168.1.20:8787/',
      'gateway_connection_mode': 'autoLan',
      'gateway_username': 'alice',
      'gateway_token': 'token-a',
    });
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-default',
    );

    final state = await repository.load();

    expect(state.active, isNotNull);
    expect(state.active!.id, 'space-default');
    expect(state.active!.name, '默认空间');
    expect(state.active!.config.baseUrl, 'https://one.example.com');
    expect(state.active!.config.lanBaseUrl, 'http://192.168.1.20:8787');
    expect(state.active!.config.username, 'alice');
    expect(state.active!.config.token, 'token-a');
    expect(state.namespaces, hasLength(1));

    final preferences = await SharedPreferences.getInstance();
    expect(
      (jsonDecode(preferences.getString('gateway_namespaces_v1')!)
          as Map<String, dynamic>)['version'],
      1,
    );
    expect(
      preferences.getString('active_gateway_namespace_id_v1'),
      'space-default',
    );
  });

  test('空间名称忽略首尾空白且不可重复', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '家庭电脑',
    );

    await expectLater(
      repository.addAndActivate(
        name: '  家庭电脑  ',
        config: _config('https://two.example.com', 'token-b'),
      ),
      throwsA(isA<GatewayNamespaceValidationException>()),
    );

    final state = await repository.load();
    expect(state.namespaces, hasLength(1));
    expect(state.active!.name, '家庭电脑');
  });

  test('按 ID 编辑非当前空间保留激活项、登录信息和小组件镜像', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final storage = _RecordingStorage();
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      localStorageService: storage,
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);
    storage.writes = 0;

    final updated = await repository.update(
      second.id,
      name: '  工作  电脑  ',
      config: second.config.copyWith(
        baseUrl: 'https://new.example.com',
        lanBaseUrl: 'http://192.168.1.2:8787',
        connectionMode: GatewayConnectionMode.lanOnly,
      ),
    );

    expect(updated.id, second.id);
    expect(updated.name, '工作 电脑');
    final state = await repository.load();
    expect(state.activeId, first.id);
    expect(state.active!.config.token, 'token-a');
    expect(state.namespaces.last.config.token, 'token-b');
    expect(state.namespaces.last.config.baseUrl, 'https://new.example.com');
    expect(
      state.namespaces.last.config.connectionMode,
      GatewayConnectionMode.lanOnly,
    );
    expect(storage.writes, 0);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('gateway_base_url'), first.config.baseUrl);
    expect(preferences.getString('gateway_widget_token'), 'token-a');
  });

  test('按 ID 编辑当前空间同步登录镜像且保留其他空间', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.update(
      second.id,
      name: '工作电脑',
      config: second.config.copyWith(baseUrl: 'https://new.example.com'),
    );

    final state = await repository.load();
    expect(state.activeId, second.id);
    expect(state.active!.name, '工作电脑');
    expect(state.namespaces.first.toJson(), first.toJson());
    final preferences = await SharedPreferences.getInstance();
    expect(
      preferences.getString('gateway_base_url'),
      'https://new.example.com',
    );
    expect(
      preferences.getString('gateway_widget_base_url'),
      'https://new.example.com',
    );
    expect(preferences.getString('gateway_widget_token'), 'token-b');
  });

  test('编辑拒绝重复名称、空名称和不存在的 ID 且不改写数据', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    final before = (await repository.load()).namespaces
        .map((item) => item.toJson())
        .toList();
    for (final input in [
      (second.id, ' 设备 A '),
      (second.id, '  '),
      ('missing', '设备 C'),
    ]) {
      await expectLater(
        repository.update(input.$1, name: input.$2, config: second.config),
        throwsA(isA<GatewayNamespaceValidationException>()),
      );
    }
    final state = await repository.load();
    expect(state.namespaces.map((item) => item.toJson()).toList(), before);
    expect(state.activeId, second.id);
  });

  test('空间最多保存 20 个', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    await repository.createInitial(
      _config('https://0.example.com', 'token-0'),
      name: '空间 0',
    );
    for (
      var index = 1;
      index < GatewayNamespaceRepository.maxNamespaces;
      index++
    ) {
      await repository.addAndActivate(
        name: '空间 $index',
        config: _config('https://$index.example.com', 'token-$index'),
      );
    }

    await expectLater(
      repository.addAndActivate(
        name: '空间 20',
        config: _config('https://20.example.com', 'token-20'),
      ),
      throwsA(isA<GatewayNamespaceValidationException>()),
    );

    expect((await repository.load()).namespaces, hasLength(20));
  });

  test('激活空间同步旧配置和小组件镜像', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );

    final active = await repository.activate(first.id);

    expect(active.id, first.id);
    final preferences = await SharedPreferences.getInstance();
    expect(
      preferences.getString('gateway_base_url'),
      'https://one.example.com',
    );
    expect(
      preferences.getString('gateway_widget_base_url'),
      'https://one.example.com',
    );
    expect(preferences.getString('gateway_widget_token'), 'token-a');
  });

  test('删除当前空间后激活下一项，删除最后一项后为空', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );

    final fallback = await repository.removeActive();

    expect(fallback?.id, first.id);
    expect((await repository.load()).namespaces, hasLength(1));

    final empty = await repository.removeActive();

    expect(empty, isNull);
    expect((await repository.load()).namespaces, isEmpty);
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('gateway_base_url'), isNull);
    expect(preferences.getString('gateway_widget_token'), isNull);
  });

  test('按 ID 删除非当前空间时保持当前空间和登录镜像', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final clearedNamespaceIds = <String>[];
    final clearedAttachments = <String>[];
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceAttachmentCache: (id) async => clearedAttachments.add(id),
      clearNamespaceImageCache: (namespaceId) async {
        clearedNamespaceIds.add(namespaceId);
      },
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );

    final active = await repository.remove(first.id);

    expect(active?.id, second.id);
    final state = await repository.load();
    expect(state.namespaces.map((item) => item.id), [second.id]);
    expect(state.active?.id, second.id);
    final preferences = await SharedPreferences.getInstance();
    expect(
      preferences.getString('gateway_base_url'),
      'https://two.example.com',
    );
    expect(preferences.getString('gateway_widget_token'), 'token-b');
    expect(clearedNamespaceIds, [first.id]);
    expect(clearedAttachments, [first.id]);
  });

  test('按 ID 删除未知空间时保留原状态并返回明确错误', () async {
    SharedPreferences.setMockInitialValues({});
    final repository = GatewayNamespaceRepository(idFactory: () => 'space-a');
    final namespace = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );

    await expectLater(
      repository.remove('missing-space'),
      throwsA(
        isA<GatewayNamespaceValidationException>().having(
          (error) => error.message,
          'message',
          '找不到要删除的空间。',
        ),
      ),
    );

    final state = await repository.load();
    expect(state.namespaces.single.id, namespace.id);
    expect(state.active?.id, namespace.id);
  });

  test('删除空间会清理对应图片缓存且切换空间不会清理', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final clearedNamespaceIds = <String>[];
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (namespaceId) async {
        clearedNamespaceIds.add(namespaceId);
      },
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );

    await repository.activate(first.id);
    expect(clearedNamespaceIds, isEmpty);

    await repository.activate(second.id);
    await repository.removeActive();
    expect(clearedNamespaceIds, [second.id]);
  });

  test('删除空间不等待图片缓存清理完成', () async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final cacheCleanup = Completer<void>();
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (_) => cacheCleanup.future,
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );

    final fallback = await repository.removeActive().timeout(
      const Duration(seconds: 1),
    );

    expect(fallback?.id, first.id);
    expect(cacheCleanup.isCompleted, isFalse);
    cacheCleanup.complete();
    await Future<void>.delayed(Duration.zero);
  });

  test('损坏空间记录被跳过且无效激活 ID 回退第一项', () async {
    SharedPreferences.setMockInitialValues({
      'gateway_namespaces_v1': jsonEncode({
        'version': 1,
        'items': [
          {
            'id': 'space-a',
            'name': '设备 A',
            'baseUrl': 'https://one.example.com',
            'connectionMode': 'primaryOnly',
            'username': 'alice',
            'token': 'token-a',
          },
          {'id': '', 'name': '损坏记录'},
        ],
      }),
      'active_gateway_namespace_id_v1': 'missing',
    });

    final state = await GatewayNamespaceRepository().load();

    expect(state.namespaces, hasLength(1));
    expect(state.active!.id, 'space-a');
  });
}

AuthConfig _config(String baseUrl, String token) {
  return AuthConfig(
    baseUrl: baseUrl,
    username: 'alice',
    token: token,
    connectionMode: GatewayConnectionMode.primaryOnly,
  );
}

class _RecordingStorage extends LocalStorageService {
  int writes = 0;

  @override
  Future<void> saveAuthConfig(AuthConfig config) async {
    writes++;
    await super.saveAuthConfig(config);
  }
}
