import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/hidden_session_selection_controller.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_home_feed.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_creation_controller.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_preferences_controller.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/sessions_drawer_catalog_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/last_active_main_target.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_page.dart';
import 'package:remote_vibecoding_mobile/services/apns_push_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';

class _Live extends Fake implements ApnsPushService {
  @override
  bool get liveEnabled => false;
}

class _Creation extends Fake implements SessionCreationController {}

class _Catalog extends Fake implements SessionsDrawerCatalogController {}

class _Prefs extends Fake implements SessionPreferencesController {
  @override
  DateTime? lastSessionInteractionAt;
  @override
  Future<void> refreshSessionResultUnread() async {}
}

class _Api extends Fake implements GatewayApi {
  final page = Completer<SessionPage>();
  int calls = 0;
  @override
  Future<SessionPage> fetchSessionPage(
    AuthConfig config, {
    required SessionVisibility visibility,
    int limit = 50,
    String? cursor,
  }) {
    calls++;
    return page.future;
  }
}

void main() {
  const namespace = GatewayNamespace(
    id: 'n',
    name: '测试',
    config: AuthConfig(baseUrl: 'http://localhost', username: 'u', token: ''),
  );
  late _Api api;
  late SessionHomeFeed home;
  late RemoteSessionModel item;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    api = _Api();
    final hidden = HiddenSessionSelectionController();
    addTearDown(hidden.dispose);
    home = SessionHomeFeed(
      api: api,
      namespace: namespace,
      storage: LocalStorageService(),
      liveService: _Live(),
      prefs: _Prefs(),
      creation: _Creation(),
      catalog: _Catalog(),
      hidden: hidden,
      isCurrent: () => true,
      scheduleOpen: () {},
      hasExplicitRequest: () => false,
      refreshProfile: () {},
      refreshWidget: () {},
    );
    item = RemoteSessionModel.fromJson({'id': 'cached', 'title': '缓存'});
    home.initialize(
      LastActiveMainTarget.session(item.id),
      CachedSessionListSnapshot(sessions: [item]),
    );
  });
  test('缓存同步恢复，重复刷新只保留一次尾随请求', () async {
    addTearDown(home.dispose);
    expect(home.selectedSession?.id, item.id);
    final pending = Future.wait(List.generate(5, (_) => home.loadSessions()));
    api.page.complete(
      SessionPage(
        items: [item],
        nextCursor: null,
        hasMore: false,
        summary: SessionPageSummary.fromSessions([item]),
      ),
    );
    await pending;
    expect(api.calls, 2);
    expect(home.loading, isFalse);
    expect(home.selectedSessionId, item.id);
    expect(home.restoringMainTarget, isNull);
  });
  test('刷新失败保留缓存与错误信息', () async {
    addTearDown(home.dispose);
    final pending = home.loadSessions();
    await Future<void>.delayed(Duration.zero);
    api.page.completeError(Exception('离线'));
    await pending;
    expect(home.selectedSession?.id, item.id);
    expect(home.errorMessage, contains('离线'));
  });
  test('释放时取消尾随刷新并忽略在途结果', () async {
    final pending = Future.wait([home.loadSessions(), home.loadSessions()]);
    await Future<void>.delayed(Duration.zero);
    home.dispose();
    api.page.complete(
      SessionPage(
        items: [],
        nextCursor: null,
        hasMore: false,
        summary: SessionPageSummary.fromSessions([]),
      ),
    );
    await pending;
    expect(api.calls, 1);
    expect(home.sessions.single.id, item.id);
  });
}
