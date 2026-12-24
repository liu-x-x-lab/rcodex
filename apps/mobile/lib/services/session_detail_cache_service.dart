import '../models/approval_request.dart';
import '../models/input_request.dart';
import '../models/remote_session.dart';
import '../models/session_token_usage.dart';
import 'session_conversation_store.dart';

class SessionDetailCacheEntry {
  const SessionDetailCacheEntry({
    required this.session,
    required this.approvals,
    required this.inputRequests,
    required this.conversation,
    this.tokenUsage,
    required this.showRawEvents,
  });

  final RemoteSessionModel session;
  final List<ApprovalRequestModel> approvals;
  final List<InputRequestModel> inputRequests;
  final SessionConversationStoreSnapshot conversation;
  final SessionTokenUsageModel? tokenUsage;
  final bool showRawEvents;
}

class SessionDetailCacheService {
  SessionDetailCacheService({
    int sessionLimit = maxSessions,
    int cacheByteLimit = maxCacheBytes,
  }) : _sessionLimit = sessionLimit < 1 ? 1 : sessionLimit,
       _cacheByteLimit = cacheByteLimit < 1 ? 1 : cacheByteLimit;

  static const int maxSessions = 5;
  static const int maxCacheBytes = 48 * 1024 * 1024;

  final int _sessionLimit;
  final int _cacheByteLimit;
  final Map<String, SessionDetailCacheEntry> _entries = {};
  // 每条缓存写入时估算一次体积并累计，淘汰判断不再每次遍历全部消息和事件。
  final Map<String, int> _entryBytes = {};
  int _totalBytes = 0;

  SessionDetailCacheEntry? get(String namespaceId, String sessionId) {
    final key = _key(namespaceId, sessionId);
    final entry = _entries.remove(key);
    if (entry == null) {
      return null;
    }
    _entries[key] = entry;
    return entry;
  }

  void put(
    String namespaceId,
    String sessionId,
    SessionDetailCacheEntry entry,
  ) {
    final key = _key(namespaceId, sessionId);
    _removeEntry(key);
    final bytes = entry.conversation.estimatedBytes;
    _entryBytes[key] = bytes;
    _totalBytes += bytes;
    _entries[key] = SessionDetailCacheEntry(
      session: entry.session,
      approvals: List.unmodifiable(entry.approvals),
      inputRequests: List.unmodifiable(entry.inputRequests),
      conversation: entry.conversation,
      tokenUsage: entry.tokenUsage,
      showRawEvents: entry.showRawEvents,
    );

    // 超限时淘汰整个最旧会话，禁止把仍保留的会话静默裁成“最近一屏”。
    while (_entries.length > _sessionLimit ||
        (_entries.length > 1 && _totalBytes > _cacheByteLimit)) {
      _removeEntry(_entries.keys.first);
    }
  }

  void _removeEntry(String key) {
    _entries.remove(key);
    _totalBytes -= _entryBytes.remove(key) ?? 0;
  }

  String _key(String namespaceId, String sessionId) =>
      '$namespaceId\u0000$sessionId';
}
