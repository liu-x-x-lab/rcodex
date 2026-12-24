import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_detail_coordinator.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/screens/session_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/demo/demo_mode_config.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_cache_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'session_detail_controller_fixture.dart';

class _View extends Fake implements SessionDetailPresentation {
  @override
  bool get routeVisible => true;
  @override
  void closePendingSheet() {}
}

class _Cache extends SessionDetailCacheService {
  late SessionDetailCoordinator owner;
  final activeAtWrite = <bool>[];
  @override
  void put(
    String namespaceId,
    String sessionId,
    SessionDetailCacheEntry entry,
  ) {
    activeAtWrite.add(owner.data.active);
    super.put(namespaceId, sessionId, entry);
  }
}

void main() {
  testWidgets('退出时先写最后快照再释放数据，共用连接只断开本会话', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.binding.defaultBinaryMessenger.setMockMessageHandler(
      'dev.flutter.pigeon.wakelock_plus_platform_interface.WakelockPlusApi.toggle',
      (_) async => const StandardMessageCodec().encodeMessage(<Object?>[null]),
    );
    final socket = DetailSocket();
    final cache = _Cache();
    final store = SessionConversationStore();
    final detail = SessionDetailCoordinator(
      AppDependencies(sessionDetailCache: cache),
      SessionDetailScreen(
        namespaceId: 'ns',
        config: DemoModeConfig.createDemoAuthConfig(),
        initialSession: detailSession(id: 'demo-sess-dev'),
        gatewaySocket: socket,
        conversationStore: store,
      ),
      _View(),
      tester.binding,
    );
    cache.owner = detail;
    detail.initialize();
    await tester.pump();
    store.appendOptimisticMessage(
      const ChatMessageModel(
        id: 'late',
        type: 'user',
        text: '退出前输入',
        timestamp: '2026-12-19T10:00:00Z',
        isComplete: true,
      ),
    );
    cache.activeAtWrite.clear();
    detail.dispose();
    detail.dispose();
    await tester.pump(const Duration(seconds: 2));
    expect(cache.activeAtWrite, [true]);
    expect(cache.get('ns', 'demo-sess-dev'), isNotNull);
    expect(detail.data.active, isFalse);
    expect(socket.disconnected, 'demo-sess-dev');
    expect(socket.events.hasListener, isFalse);
    expect(socket.connections.hasListener, isFalse);
    await socket.events.close();
    await socket.connections.close();
  });
}
