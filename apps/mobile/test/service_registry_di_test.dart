import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/services/app_update_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_http_etag_cache.dart';
import 'package:remote_vibecoding_mobile/services/sound_cue_settings_service.dart';

void main() {
  test('无平台绑定时可以构造默认服务图并复用共享依赖', () {
    final live = AppDependencies.live();
    expect(live.soundCue.apnsPush, same(live.apnsPush));
    expect(live.apnsPush.settings, same(live.soundCueSettings));
    expect(live.soundCue, same(AppDependencies.live().soundCue));
    expect(live.relayE2ee, same(ServiceRegistry.relayE2eeSession));
    expect(
      live.chatBackgroundSettings,
      same(ServiceRegistry.chatBackgroundSettings),
    );
    expect(live.appCacheManagement, same(ServiceRegistry.appCacheManagement));
    expect(
      live.connectionPathTracker,
      same(ServiceRegistry.connectionPathTracker),
    );
  });

  test('局部设置覆盖不替换其他作用域的默认设置', () {
    final local = SoundCueSettingsService();
    final scope = AppDependencies(soundCueSettings: local);
    expect(scope.soundCueSettings, same(local));
    expect(AppDependencies.live().soundCueSettings, isNot(same(local)));
    expect(scope.appUpdate, same(ServiceRegistry.appUpdate));
  });

  test('切换提供商保留注入缓存且不影响默认环境', () {
    final cache = GatewayHttpEtagCache();
    final env = MobileGatewayApiEnvironment(etagCache: cache);
    final api = GatewayApi(environment: env).forProvider('custom');
    expect(api.environment.etagCache, same(cache));
    expect(
      const MobileGatewayApiEnvironment().etagCache,
      same(ServiceRegistry.gatewayHttpEtagCache),
    );
    expect(env.qualitySink, same(ServiceRegistry.connectionQuality));
  });

  test('前台判断可脱离平台独立注入', () {
    expect(AppUpdateService(isAppResumed: () => false).isAppResumed(), isFalse);
  });
}
