import 'dart:async';
import 'dart:convert';
import 'dart:isolate';
import 'package:flutter/foundation.dart';

import '../di/service_registry.dart';
import '../models/agent_timeline_item.dart';
import '../models/auth_config.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/generated_chat_image.dart';
import '../models/remote_session.dart';
import 'agent_timeline_message_mapper.dart';
import 'gateway_api.dart';
import 'generated_image_cache_service.dart';
import 'session_event_message_mapper.dart';
import 'session_image_catalog.dart';
import 'session_image_prefetcher.dart';
import 'session_image_source_resolver.dart';

List<SessionImageItem> _projectImages(
  List<ChatMessageModel> messages,
  RemoteSessionModel session,
) => SessionImageCatalog().project(
  sessionKey: session.id,
  revision: 0,
  messages: messages,
  workspacePath: session.workspacePath,
  complete: true,
);

// 隔离线程闭包放在顶层，只传不可变消息，避免隐式捕获页面Controller/Timer。
Future<List<SessionImageItem>> _messageImages(
  List<ChatMessageModel> messages,
  RemoteSessionModel session,
) => Isolate.run(() => _projectImages(messages, session));

Future<List<SessionImageItem>> _eventImages(
  RemoteSessionModel session,
  List<GatewayEvent> events,
) => Isolate.run(
  () => _projectImages(
    const SessionEventMessageMapper().buildMessages(
      session: session,
      events: events,
    ),
    session,
  ),
);

Future<List<SessionImageItem>> _timelineImages(
  RemoteSessionModel session,
  List<AgentTimelineItem> items,
) => Isolate.run(
  () => _projectImages(
    const AgentTimelineMessageMapper().mapTimelineItems(items),
    session,
  ),
);

/// 图片历史与流水Store完全隔离，分页结果只保留图片索引，不改变正文阅读位置。
class SessionImageGalleryController extends ChangeNotifier {
  SessionImageGalleryController({
    required this.config,
    required this.namespaceId,
    required RemoteSessionModel session,
    this.api = const GatewayApi(),
    GeneratedImageCacheService? cache,
    SessionImagePrefetcher? prefetcher,
  }) : _session = session,
       cache = cache ?? ServiceRegistry.generatedImageCache {
    _prefetcher =
        prefetcher ??
        SessionImagePrefetcher.forSession(
          config: config,
          namespaceId: namespaceId,
          sessionId: session.id,
          api: api,
          cache: this.cache,
          // 开屏仅对可见/最新少量图片做有界预取，避免 512MB 级别后台全量拉图。
          maxPrefetchFiles: 4,
          maxPrefetchBytes: 8 * 1024 * 1024,
        );
    _restored = _restore();
  }

  final AuthConfig config;
  final String namespaceId;
  final GatewayApi api;
  final GeneratedImageCacheService cache;
  RemoteSessionModel _session;
  final _liveCatalog = SessionImageCatalog();
  final _entries = <String, SessionImageItem>{};
  final _hashKeys = <String, String>{};
  List<SessionImageItem> _images = const [];
  List<SessionImageItem> get images => _images;
  bool hasHistoryError = false;
  bool _disposed = false,
      _active = true,
      _started = false,
      _running = false,
      _historyScanRequested = false,
      _historyCompleted = false,
      _restoredCursors = false;
  String? _before, _cursor;
  int? _revision;
  Timer? _liveTimer, _saveTimer;
  bool _projectingLive = false;
  ({List<ChatMessageModel> messages, RemoteSessionModel session, int revision})?
  _pendingLive;
  late final Future<void> _restored;
  late final SessionImagePrefetcher _prefetcher;
  String get _diskKey => 'gallery-v2:${imageConnectionIdentity(config)}';

  void observe({
    required RemoteSessionModel session,
    required int revision,
    required List<ChatMessageModel> messages,
    required bool ready,
    String? before,
    String? timelineCursor,
  }) {
    if (_disposed) return;
    _session = session;
    if (_revision != revision) {
      _revision = revision;
      _merge(
        _liveCatalog.project(
          sessionKey: session.id,
          revision: revision,
          messages: messages,
          workspacePath: session.workspacePath,
        ),
        notify: false,
      );
      _liveTimer?.cancel();
      _pendingLive = (messages: messages, session: session, revision: revision);
      _liveTimer = Timer(const Duration(milliseconds: 200), _projectLive);
    }
    if (!_started && ready) {
      _started = true;
      if (!_restoredCursors && !_historyCompleted) {
        _before = before;
        _cursor = timelineCursor;
      }
      if (_historyScanRequested && !_historyCompleted) {
        scheduleMicrotask(_readHistory);
      }
    }
  }

  /// 用户显式展开/打开图片画廊时才按需分页扫历史，避免进会话即自动扫空全历史。
  void requestHistoryScan() {
    if (_disposed || _historyCompleted) return;
    _historyScanRequested = true;
    if (_started && _active && (_before != null || _cursor != null)) {
      unawaited(_readHistory());
    }
  }

  void setActive(bool active) {
    _active = active;
    _prefetcher.setActive(active);
    if (active && _started && _historyScanRequested && !_historyCompleted) {
      unawaited(_readHistory());
    }
    if (active) unawaited(_projectLive());
  }

  Future<void> _projectLive() async {
    if (_projectingLive || !_active || _disposed) return;
    _projectingLive = true;
    try {
      // 流式修订只保留最新一份待处理快照，最多一个完整正文解析在运行。
      while (_active && !_disposed && _pendingLive != null) {
        final snapshot = _pendingLive!;
        _pendingLive = null;
        try {
          final all = await _messageImages(snapshot.messages, snapshot.session);
          if (!_disposed && _revision == snapshot.revision) _merge(all);
        } catch (_) {
          /* 下一次消息修订会重新投影，首屏结果仍保留。 */
        }
      }
    } finally {
      _projectingLive = false;
    }
  }

  void retryHistory() {
    if (_disposed) return;
    hasHistoryError = false;
    _historyScanRequested = true;
    notifyListeners();
    unawaited(_readHistory());
  }

  Future<void> _readHistory() async {
    if (_running ||
        !_active ||
        _disposed ||
        hasHistoryError ||
        !_historyScanRequested ||
        _historyCompleted) {
      return;
    }
    _running = true;
    try {
      await _restored;
      while (_active && !_disposed && (_before != null || _cursor != null)) {
        final before = _before;
        if (before != null) {
          final page = await api.fetchSessionEventPage(
            config,
            _session.id,
            includeRaw: false,
            limit: 200,
            before: before,
          );
          if (_disposed) return;
          final images = await _eventImages(_session, page.events);
          if (_disposed) return;
          _merge(images, prefetch: false);
          if (page.hasMore &&
              (page.nextBefore == null || page.nextBefore == before)) {
            throw const FormatException('图片历史分页没有推进');
          }
          _before = page.hasMore ? page.nextBefore : null;
        } else {
          final cursor = _cursor!;
          final page = await api.fetchSessionTimeline(
            config,
            _session.id,
            limit: 200,
            cursor: cursor,
          );
          if (_disposed) return;
          final images = await _timelineImages(_session, page.items);
          if (_disposed) return;
          _merge(images, prefetch: false);
          if (page.hasMore &&
              (page.nextCursor == null || page.nextCursor == cursor)) {
            throw const FormatException('图片历史分页没有推进');
          }
          _cursor = page.hasMore ? page.nextCursor : null;
        }
        _restoredCursors = true;
        if (_before == null && _cursor == null) {
          _historyCompleted = true;
        }
        _scheduleSave();
        await Future<void>.delayed(const Duration(milliseconds: 16));
      }
      if (_before == null && _cursor == null) {
        _historyCompleted = true;
        _scheduleSave();
      }
    } catch (_) {
      if (!_disposed) {
        hasHistoryError = true;
        notifyListeners();
      }
    } finally {
      _running = false;
    }
  }

  void _scheduleSave() {
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 500), _save);
  }

  void _merge(
    List<SessionImageItem> items, {
    bool notify = true,
    bool prefetch = true,
  }) {
    if (_disposed) return;
    var changed = false;
    for (final item in items) {
      final hash = item.generatedImage?.sha256 ?? '';
      final key = hash.isNotEmpty ? (_hashKeys[hash] ?? item.key) : item.key;
      final old = _entries[key];
      final older = old != null && old.timestamp.compareTo(item.timestamp) > 0;
      if (older &&
          (old.generatedImage != null || item.generatedImage == null)) {
        continue;
      }
      if (old != null &&
          old.source == item.source &&
          old.timestamp == item.timestamp &&
          old.generatedImage?.sha256 == item.generatedImage?.sha256 &&
          old.generatedImage?.base64 == item.generatedImage?.base64) {
        continue;
      }
      _entries[key] = SessionImageItem(
        key: key,
        source: older ? old.source : item.source,
        label: older ? old.label : item.label,
        timestamp: older ? old.timestamp : item.timestamp,
        generatedImage: item.generatedImage ?? old?.generatedImage,
      );
      if (hash.isNotEmpty) _hashKeys[hash] = key;
      changed = true;
    }
    if (!changed) return;
    _images = List.unmodifiable(
      _entries.values.toList()..sort((a, b) {
        final time = b.timestamp.compareTo(a.timestamp);
        return time != 0 ? time : b.key.compareTo(a.key);
      }),
    );
    // build阶段只更新引用，下载和通知在当前帧之外启动（磁盘恢复与历史扫页不主动批量预取原图）。
    if (prefetch) {
      scheduleMicrotask(() {
        if (!_disposed) {
          _prefetcher.update(_images.take(4).toList(growable: false));
        }
      });
    }
    _scheduleSave();
    if (notify) notifyListeners();
  }

  Future<void> _restore() async {
    final saved = await cache.readMetadata(
      namespaceId: namespaceId,
      sessionId: _session.id,
      key: _diskKey,
      maxBytes: 16 * 1024 * 1024,
    );
    if (_disposed || saved == null) return;
    if (saved['historyCompleted'] == true) {
      _historyCompleted = true;
      _restoredCursors = true;
      _before = null;
      _cursor = null;
    } else if (saved.containsKey('scannedBefore') ||
        saved.containsKey('scannedCursor')) {
      final restoredBefore = saved['scannedBefore']?.toString().trim();
      final restoredCursor = saved['scannedCursor']?.toString().trim();
      if ((restoredBefore?.isNotEmpty ?? false) ||
          (restoredCursor?.isNotEmpty ?? false)) {
        _restoredCursors = true;
        _before = restoredBefore?.isNotEmpty == true ? restoredBefore : null;
        _cursor = restoredCursor?.isNotEmpty == true ? restoredCursor : null;
      }
    }
    final values = saved['images'];
    if (values is! List) return;
    _merge(
      values
          .whereType<Map>()
          .map(
            (entry) => SessionImageItem(
              key: entry['key']?.toString() ?? '',
              source: entry['source']?.toString() ?? '',
              label: entry['label']?.toString() ?? '',
              timestamp: entry['timestamp']?.toString() ?? '',
              generatedImage: entry['generated'] is Map
                  ? GeneratedChatImageModel.fromPayload(
                      (entry['generated'] as Map).cast<String, dynamic>(),
                    )
                  : null,
            ),
          )
          .where((item) => item.key.isNotEmpty && item.source.isNotEmpty)
          .toList(),
      prefetch: false,
    );
  }

  Future<void> _save() async {
    if (_images.isEmpty && !_historyCompleted && !_restoredCursors) return;
    final values = _images.map((item) {
      final image = item.generatedImage;
      return {
        'key': item.key,
        'source': item.source,
        'label': item.label,
        'timestamp': item.timestamp,
        if (image != null)
          'generated': {
            'imageId': image.imageId,
            'sha256': image.sha256,
            'mimeType': image.mimeType,
            'byteSize': image.byteSize,
            'relativePath': image.relativePath,
            'historyAvailable': image.historyAvailable,
            'turnId': image.turnId,
          },
      };
    }).toList();
    // 目录仅存引用与已扫游标，不写Base64；超大目录保留内存结果，不扩大持久化预算。
    final value = <String, dynamic>{
      'images': values,
      if (_historyCompleted) 'historyCompleted': true,
      if (!_historyCompleted && _before != null) 'scannedBefore': _before,
      if (!_historyCompleted && _cursor != null) 'scannedCursor': _cursor,
    };
    if (utf8.encode(jsonEncode(value)).length > 16 * 1024 * 1024) return;
    try {
      await cache.writeMetadata(
        namespaceId: namespaceId,
        sessionId: _session.id,
        key: _diskKey,
        value: value,
      );
    } catch (_) {
      /* 缓存写入失败不影响已加载图片。 */
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _liveTimer?.cancel();
    _pendingLive = null;
    _saveTimer?.cancel();
    _prefetcher.dispose();
    unawaited(_save());
    super.dispose();
  }
}
