import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/last_active_main_target.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'last_active_main_target_fixture.dart';

// 与回环 HTTP 用例隔离，避免存储初始化提前绑定 Flutter 的模拟 HTTP 客户端。
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('按空间独立持久化三大主视图并在删除空间或精确匹配失效时清理', () async {
    SharedPreferences.setMockInitialValues({});
    var seq = 0;
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(
      localStorageService: storage,
      idFactory: () => 'space-${++seq}',
      clearNamespaceImageCache: (_) async {},
    );
    final spaceA = await repo.createInitial(
      const AuthConfig(
        baseUrl: 'https://a.example.com',
        username: 'u1',
        token: 't1',
      ),
      name: '空间A',
    );
    final spaceB = await repo.addAndActivate(
      name: '空间B',
      config: const AuthConfig(
        baseUrl: 'https://b.example.com',
        username: 'u2',
        token: 't2',
      ),
    );

    await storage.saveLastActiveMainTarget(
      spaceA.id,
      LastActiveMainTarget.taskbot(buildTargetBot('bot-a', '助手A')),
    );
    await storage.saveLastActiveMainTarget(
      spaceB.id,
      LastActiveMainTarget.botgroup(buildTargetGroup('group-b', '协作群B')),
    );

    final loadedA = await storage.loadLastActiveMainTarget(spaceA.id);
    final loadedB = await storage.loadLastActiveMainTarget(spaceB.id);
    expect(loadedA?.kind, LastActiveMainTargetKind.taskbot);
    expect(loadedA?.targetId, 'bot-a');
    expect(loadedA?.taskBot?.name, '助手A');
    expect(loadedB?.kind, LastActiveMainTargetKind.botgroup);
    expect(loadedB?.targetId, 'group-b');
    expect(loadedB?.botGroup?.name, '协作群B');

    // 不匹配时不应误删当前记忆
    await storage.clearLastActiveMainTargetIfMatching(
      spaceA.id,
      kind: LastActiveMainTargetKind.botgroup,
      targetId: 'bot-a',
    );
    expect(await storage.loadLastActiveMainTarget(spaceA.id), isNotNull);

    // 移除空间同步清除该空间记忆，不影响另一空间
    await repo.remove(spaceA.id);
    expect(await storage.loadLastActiveMainTarget(spaceA.id), isNull);
    expect(await storage.loadLastActiveMainTarget(spaceB.id), isNotNull);
  });
}
