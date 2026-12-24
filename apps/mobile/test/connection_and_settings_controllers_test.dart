import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/gateway_connection_controller.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/gateway_namespace_add_controller.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/board_pairing_controller.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/cache_management_controller.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/gateway_update_page_controller.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/version_upgrade_controller.dart';
import 'package:remote_vibecoding_mobile/models/app_cache_usage.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';

const config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'u',
  token: 't',
);
const space = GatewayNamespace(id: 'one', name: '空间', config: config);

class _Spaces extends GatewayNamespaceRepository {
  int loads = 0;
  int writes = 0;
  final pending = Completer<GatewayNamespaceState>();
  @override
  Future<GatewayNamespaceState> load() {
    loads++;
    return pending.future;
  }

  @override
  Future<String> validateName(
    String name, {
    String? excludeNamespaceId,
  }) async => name;
  @override
  Future<GatewayNamespace> addAndActivate({
    required String name,
    required AuthConfig config,
  }) async {
    writes++;
    return space;
  }
}

class _Discovery extends BoardDiscoveryService {
  final pending = Completer<List<BoardDiscoveryResult>>();
  int calls = 0;
  @override
  Future<List<BoardDiscoveryResult>> discover(AuthConfig config) {
    calls++;
    return pending.future;
  }
}

class _Cache implements AppCacheManagement {
  final reads = <Completer<AppCacheUsage>>[];
  @override
  Future<AppCacheUsage> loadUsage({required String namespaceId}) {
    final request = Completer<AppCacheUsage>();
    reads.add(request);
    return request.future;
  }

  @override
  Future<void> clearNamespace(String namespaceId) async {}
  @override
  Future<void> clearAll() async {}
}

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  void unexpected(Object? value) => fail('意外回调：$value');
  GatewayConnectionController connection(_Spaces repo) =>
      GatewayConnectionController(
        namespace: space,
        namespaceRepository: repo,
        onNamespaceChanged: unexpected,
        success: unexpected,
        failure: unexpected,
      );
  BoardPairingController board(_Discovery discovery) => BoardPairingController(
    config: config,
    gatewayApi: const GatewayApi(),
    resolver: const GatewayConnectionResolver(),
    discoveryService: discovery,
    choose: (_) => fail('不应展示选择器'),
  );
  VersionUpgradeController upgrade(AppUpdateService service) =>
      VersionUpgradeController(
        namespace: space,
        gatewayApi: const GatewayApi(),
        updateManifestApi: null,
        updateService: service,
        success: unexpected,
        failure: unexpected,
      );
  test('六个控制器未初始化重复释放无副作用', () {
    final repo = _Spaces();
    final service = AppUpdateService();
    addTearDown(service.dispose);
    for (final c in [
      connection(repo),
      GatewayNamespaceAddController(
        namespaceRepository: repo,
        authService: const AuthService(),
      ),
      board(_Discovery()),
      upgrade(service),
      GatewayUpdatePageController(
        namespace: space,
        api: const GatewayApi(),
        binding: binding,
      ),
      CacheManagementController(namespaceId: 'one', cache: _Cache()),
    ]) {
      c.dispose();
      c.dispose();
      c.initialize();
      expect(c.active, isFalse);
    }
    expect(repo.loads, 0);
  });
  test('重复加载空间只读一次，关闭后忽略迟到回包', () async {
    final repo = _Spaces();
    final c = connection(repo)
      ..initialize()
      ..initialize();
    await c.reloadNamespaces();
    expect(repo.loads, 1);
    c.dispose();
    repo.pending.complete(
      const GatewayNamespaceState(namespaces: [space], activeId: 'one'),
    );
    await Future<void>.delayed(Duration.zero);
    expect(c.namespaces, isEmpty);
  });
  test('手动登录防重入，切换目标后不写旧空间', () async {
    final repo = _Spaces();
    final c = GatewayNamespaceAddController(
      namespaceRepository: repo,
      authService: const AuthService(),
    )..initialize();
    final gate = Completer<AuthConfig?>();
    final first = c.add(name: '空间', login: () => gate.future);
    await Future<void>.delayed(Duration.zero);
    expect(await c.add(name: '空间', login: () => fail('重复登录')), isNull);
    c.dispose();
    gate.complete(config);
    expect(await first, isNull);
    expect(repo.writes, 0);
  });
  test('局域网发现与扫码互斥，退出后不再更新错误', () async {
    final discovery = _Discovery();
    final c = board(discovery)..initialize();
    final pending = c.discoverBoards();
    await c.discoverBoards();
    await c.handleRawCode('invalid');
    expect(discovery.calls, 1);
    expect(c.error, isNull);
    c.dispose();
    discovery.pending.complete([]);
    await pending;
    expect(c.error, isNull);
  });
  test('升级说明与网关操作互斥，关闭后忽略迟到错误', () async {
    final service = AppUpdateService();
    addTearDown(service.dispose);
    final c = upgrade(service);
    final gate = Completer<void>();
    final first = c.openDetail(() => gate.future, documentUrl: 'doc');
    await c.openDetail(() => fail('重复打开'));
    expect(c.openingDocumentUrl, 'doc');
    c.dispose();
    gate.completeError(Exception('旧请求'));
    await first;
  });
  test('缓存统计只接收最新请求，旧错误不能覆盖成功结果', () async {
    final cache = _Cache();
    final c = CacheManagementController(namespaceId: 'one', cache: cache)
      ..initialize()
      ..initialize();
    addTearDown(c.dispose);
    final second = c.loadUsage();
    expect(cache.reads, hasLength(2));
    cache.reads.last.complete(
      const AppCacheUsage(
        imageBytes: 10,
        imageFileCount: 1,
        currentNamespaceImageBytes: 10,
        currentNamespaceImageFileCount: 1,
        lastClearedAt: null,
      ),
    );
    await second;
    cache.reads.first.completeError(Exception('过期'));
    await Future<void>.delayed(Duration.zero);
    expect(c.usage?.imageBytes, 10);
    expect(c.loadFailed, isFalse);
    expect(c.loading, isFalse);
  });
}
