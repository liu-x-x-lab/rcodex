import 'dart:async';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_image_catalog.dart';
import 'package:remote_vibecoding_mobile/services/session_image_gallery_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_image_prefetcher.dart';

const _config = AuthConfig(
  baseUrl: 'https://gateway.example',
  username: 'test',
  token: 'one',
);
final _session = RemoteSessionModel.fromJson({
  'id': 's',
  'provider': 'codex',
  'workspacePath': '/workspace',
  'prompt': '',
  'status': 'completed',
});
ChatMessageModel _message(String id, String text) => ChatMessageModel(
  id: id,
  type: 'assistant',
  text: text,
  timestamp: '2026-10-21T12:00:00Z',
  isComplete: true,
);
GatewayEvent _event(String id, String text) => GatewayEvent(
  type: 'session-output',
  sessionId: 's',
  timestamp: '2026-10-21T10:00:00Z',
  payload: {
    'eventType': 'item/completed',
    'jsonPayload': {
      'item': {'id': id, 'type': 'agentMessage', 'text': text},
    },
  },
);
Future<void> _until(bool Function() ready, {String? reason}) async {
  final deadline = DateTime.now().add(const Duration(seconds: 4));
  while (!ready() && DateTime.now().isBefore(deadline)) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  expect(ready(), isTrue, reason: reason);
}

class _Api extends GatewayApi {
  final events = <String?>[];
  final timelines = <String?>[];
  bool fail = false;
  bool stuck = false;
  String historyPrefix = '';
  Completer<void>? gate;
  @override
  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async {
    expect(limit, 200);
    expect(includeRaw, isFalse);
    events.add(before);
    await gate?.future;
    if (fail) throw StateError('offline');
    return SessionEventPage(
      events: [
        _event(
          before!,
          '$historyPrefix![旧图](old-$before.png) ![重复](shared.png)',
        ),
      ],
      hasMore: stuck || before == 'page-1',
      nextBefore: stuck
          ? before
          : before == 'page-1'
          ? 'page-2'
          : null,
    );
  }

  @override
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
    int? afterSequence,
  }) async {
    expect(limit, 200);
    timelines.add(cursor);
    return const AgentTimelinePage(
      items: [
        AgentTimelineItem(
          itemId: 't',
          sessionId: 's',
          kind: 'assistant-message',
          createdAt: '2026-10-21T09:00:00Z',
          text: '![图](timeline.png) ![重复](shared.png)',
        ),
      ],
    );
  }
}

void main() {
  late Directory root;
  late GeneratedImageCacheService cache;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('image-gallery-');
    cache = GeneratedImageCacheService(rootDirectoryProvider: () async => root);
  });
  tearDown(() async {
    // dispose 的目录落盘完成后再删除测试空间。
    await Future<void>.delayed(const Duration(milliseconds: 50));
    await root.delete(recursive: true);
  });
  SessionImageGalleryController create(
    _Api api, {
    AuthConfig config = _config,
    GeneratedImageCacheService? store,
  }) {
    final storage = store ?? cache;
    return SessionImageGalleryController(
      config: config,
      namespaceId: 'n',
      session: _session,
      api: api,
      cache: storage,
      prefetcher: SessionImagePrefetcher(
        cache: storage,
        load: (_) async => null,
      ),
    );
  }

  test('开屏不自动全历史扫页，显式打开画廊才逐页补齐并持久化完成态', () async {
    final api = _Api();
    final gallery = create(api);
    final messages = [_message('live', '![当前](live.png) ![共享](shared.png)')];
    gallery.observe(
      session: _session,
      revision: 1,
      messages: messages,
      ready: true,
      before: 'page-1',
      timelineCursor: 'timeline-1',
    );
    expect(gallery.images.length, 2);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(api.events, isEmpty);
    expect(api.timelines, isEmpty);

    gallery.requestHistoryScan();
    await _until(() => gallery.images.length == 5, reason: '全部历史图片应进入目录');
    expect(api.events, ['page-1', 'page-2']);
    expect(api.timelines, ['timeline-1']);
    expect(messages.length, 1);
    expect(
      gallery.images.map((i) => i.source),
      containsAll([
        'live.png',
        'shared.png',
        'old-page-1.png',
        'old-page-2.png',
        'timeline.png',
      ]),
    );
    gallery.dispose();
    // 立即重开，验证恢复图片目录与扫描完成态后不再重复扫历史。
    final reopenApi = _Api();
    final offline = create(reopenApi);
    await _until(() => offline.images.length == 5, reason: '离线应恢复完整本地目录');
    offline.observe(
      session: _session,
      revision: 1,
      messages: messages,
      ready: true,
      before: 'page-1',
      timelineCursor: 'timeline-1',
    );
    offline.requestHistoryScan();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(reopenApi.events, isEmpty);
    expect(reopenApi.timelines, isEmpty);
    offline.dispose();
    final other = create(_Api(), config: _config.copyWith(token: 'other'));
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(other.images, isEmpty);
    other.dispose();
  });

  test('坏历史链接不终止后台分页且同页正常图片仍可恢复', () async {
    final api = _Api()..historyPrefix = '[日志](logs/service-%Q0.log) ';
    final gallery = create(api);
    gallery.observe(
      session: _session,
      revision: 1,
      messages: const [],
      ready: true,
      before: 'page-1',
      timelineCursor: 'timeline-1',
    );
    gallery.requestHistoryScan();
    await _until(() => gallery.images.length == 4);
    expect(gallery.hasHistoryError, isFalse);
    expect(api.events, ['page-1', 'page-2']);
    expect(api.timelines, ['timeline-1']);
    gallery.dispose();
  });

  test('超过即时正文与千条消息预算的图片由后台完整投影补齐', () async {
    final gallery = create(_Api());
    final messages = [
      _message('old', '![最早](old.png)'),
      for (var i = 0; i < 1000; i++) _message('$i', ''),
      _message(
        'long',
        '${'正文' * SessionImageCatalog.maxTextCodeUnits}![后面](tail.png)',
      ),
    ];
    gallery.observe(
      session: _session,
      revision: 1,
      messages: messages,
      ready: true,
    );
    expect(gallery.images, isEmpty);
    await _until(() => gallery.images.length == 2);
    gallery.dispose();
  });

  test('历史失败可重试，分页游标不前进时停止，重试立即清除错误状态', () async {
    final api = _Api()..fail = true;
    final gallery = create(api);
    gallery.observe(
      session: _session,
      revision: 1,
      messages: [],
      ready: true,
      before: 'page-1',
    );
    gallery.requestHistoryScan();
    await _until(() => gallery.hasHistoryError);
    var notifications = 0;
    gallery.addListener(() => notifications++);
    api.fail = false;
    api.stuck = true;
    gallery.retryHistory();
    expect(notifications, 1);
    await _until(() => gallery.hasHistoryError);
    expect(api.events.length, 2);
    api.stuck = false;
    gallery.retryHistory();
    await _until(() => gallery.images.length == 3);
    expect(gallery.hasHistoryError, isFalse);
    gallery.dispose();
  });

  test('后台暂停不继续分页，退出后的迟到页不通知界面', () async {
    final api = _Api()..gate = Completer<void>();
    final gallery = create(api);
    gallery.observe(
      session: _session,
      revision: 1,
      messages: [],
      ready: true,
      before: 'page-1',
    );
    gallery.requestHistoryScan();
    await _until(() => api.events.isNotEmpty);
    gallery.setActive(false);
    api.gate!.complete();
    await _until(() => gallery.images.length == 2);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(api.events, ['page-1']);
    api.gate = Completer<void>();
    gallery.setActive(true);
    await _until(() => api.events.length == 2);
    var lateNotifications = 0;
    gallery.addListener(() => lateNotifications++);
    gallery.dispose();
    api.gate!.complete();
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(lateNotifications, 0);
  });

  test('目录磁盘不可用不阻断历史读取', () async {
    final api = _Api();
    final gallery = create(
      api,
      store: GeneratedImageCacheService(
        rootDirectoryProvider: () async =>
            throw const FileSystemException('unavailable'),
      ),
    );
    gallery.observe(
      session: _session,
      revision: 1,
      messages: [],
      ready: true,
      before: 'page-2',
    );
    gallery.requestHistoryScan();
    await _until(() => gallery.images.length == 2);
    expect(gallery.hasHistoryError, isFalse);
    gallery.dispose();
  });
}
