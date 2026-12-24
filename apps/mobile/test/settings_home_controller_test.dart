import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/settings_home_controller.dart';
import 'package:remote_vibecoding_mobile/models/app_cache_usage.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';

class _Cache extends Fake implements AppCacheManagement {
  final requests = <Completer<AppCacheUsage>>[];
  @override
  Future<AppCacheUsage> loadUsage({required String namespaceId}) {
    final r = Completer<AppCacheUsage>();
    requests.add(r);
    return r.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('缓存统计以最新请求为准，较早失败不清空已显示值', () async {
    final cache = _Cache();
    final c = SettingsHomeController(
      deps: AppDependencies(appCacheManagement: cache),
      namespace: GatewayNamespace(
        id: 'space',
        name: 'test',
        config: const AuthConfig(baseUrl: '', username: '', token: ''),
      ),
      cacheManagement: cache,
      namespaceRepository: GatewayNamespaceRepository(),
      onNamespaceChanged: (_) {},
    );
    addTearDown(c.dispose);
    expect(c.deps.appCacheManagement, same(cache));
    final a = c.loadCacheUsage();
    final b = c.loadCacheUsage();
    cache.requests.last.complete(
      const AppCacheUsage(
        imageBytes: 123,
        imageFileCount: 1,
        currentNamespaceImageBytes: 123,
        currentNamespaceImageFileCount: 1,
        lastClearedAt: null,
      ),
    );
    await b;
    cache.requests.first.completeError(Exception('late'));
    await a;
    expect(c.cacheUsage?.totalBytes, 123);
  });
}
