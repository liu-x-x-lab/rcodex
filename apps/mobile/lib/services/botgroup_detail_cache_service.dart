import '../models/botgroup.dart';

/// 协作群详情内存 LRU 缓存条目：保留最近消息切片、分页游标与实时成员状态，
/// 避免非冷启动下切进/切出群聊时触发全屏 loading 闪烁。
class BotGroupDetailCacheEntry {
  BotGroupDetailCacheEntry({
    required this.group,
    required List<BotGroupMessageModel> messages,
    required this.latestSeq,
    required this.hasMore,
    required List<BotGroupLiveActivityModel> liveActivities,
    int? estimatedBytes,
  }) : messages = List.unmodifiable(messages),
       liveActivities = List.unmodifiable(liveActivities),
       estimatedBytes =
           estimatedBytes ??
           estimateEntryBytes(
             group: group,
             messages: messages,
             liveActivities: liveActivities,
           );

  final BotGroupModel group;
  final List<BotGroupMessageModel> messages;
  final int latestSeq;
  final bool hasMore;
  final List<BotGroupLiveActivityModel> liveActivities;
  final int estimatedBytes;

  static int estimateMessageBytes(BotGroupMessageModel message) {
    var bytes =
        256 +
        message.id.length * 2 +
        message.senderName.length * 2 +
        message.content.length * 2 +
        (message.askUserQuestion?.length ?? 0) * 2;
    for (final att in message.attachments) {
      bytes += 96 + att.originalName.length * 2 + att.relativePath.length * 2;
    }
    for (final handoff in message.handoffs) {
      bytes += 64 + handoff.task.length * 2;
    }
    for (final claim in message.claims) {
      bytes += 64 + claim.note.length * 2;
    }
    if (message.memoryTrace != null) {
      bytes +=
          128 +
          (message.memoryTrace!.recalledEntries.length +
                  message.memoryTrace!.toolCalls.length) *
              128;
    }
    return bytes;
  }

  static int estimateEntryBytes({
    required BotGroupModel group,
    required List<BotGroupMessageModel> messages,
    required List<BotGroupLiveActivityModel> liveActivities,
  }) {
    var bytes =
        512 +
        group.name.length * 2 +
        group.description.length * 2 +
        group.members.length * 192;
    for (final message in messages) {
      bytes += estimateMessageBytes(message);
    }
    for (final act in liveActivities) {
      bytes +=
          192 +
          act.label.length * 2 +
          (act.reasoning?.length ?? 0) * 2 +
          (act.preview?.length ?? 0) * 2 +
          act.steps.length * 96;
    }
    return bytes;
  }
}

/// 协作群详情内存热缓存（双上限 LRU：最多 8 个群、总容量上限 16MB，单群最多保留最新 120 条消息）。
class BotGroupDetailCacheService {
  BotGroupDetailCacheService({
    int groupLimit = maxGroups,
    int cacheByteLimit = maxCacheBytes,
    int maxMessagesPerGroupLimit = maxMessagesPerGroup,
  }) : _groupLimit = groupLimit < 1 ? 1 : groupLimit,
       _cacheByteLimit = cacheByteLimit < 1 ? 1 : cacheByteLimit,
       _maxMessagesPerGroup = maxMessagesPerGroupLimit < 1
           ? 1
           : maxMessagesPerGroupLimit;

  static const int maxGroups = 8;
  static const int maxCacheBytes = 16 * 1024 * 1024;
  static const int maxMessagesPerGroup = 120;

  final int _groupLimit;
  final int _cacheByteLimit;
  final int _maxMessagesPerGroup;
  final Map<String, BotGroupDetailCacheEntry> _entries = {};
  // 每条缓存写入时记录体积并累计，淘汰判断无需重复全量扫描。
  final Map<String, int> _entryBytes = {};
  int _totalBytes = 0;

  int get length => _entries.length;
  int get totalBytes => _totalBytes;

  static String buildKey(String baseUrl, String namespaceId, String groupId) {
    final normalizedBaseUrl = baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');
    final normalizedNs = namespaceId.trim().isEmpty
        ? 'default'
        : namespaceId.trim();
    final normalizedGroupId = groupId.trim();
    return '$normalizedBaseUrl\u0000$normalizedNs\u0000$normalizedGroupId';
  }

  BotGroupDetailCacheEntry? get(
    String baseUrl,
    String namespaceId,
    String groupId,
  ) {
    final key = buildKey(baseUrl, namespaceId, groupId);
    final entry = _entries.remove(key);
    if (entry == null) return null;
    _entries[key] = entry;
    return entry;
  }

  void put(
    String baseUrl,
    String namespaceId,
    String groupId,
    BotGroupDetailCacheEntry entry,
  ) {
    final trimmedGroupId = groupId.trim();
    if (trimmedGroupId.isEmpty) return;

    final key = buildKey(baseUrl, namespaceId, trimmedGroupId);
    _removeEntry(key);

    final sortedMessages = [...entry.messages]
      ..sort((a, b) => a.seq.compareTo(b.seq));
    final trimmed = sortedMessages.length > _maxMessagesPerGroup;
    final retainedMessages = trimmed
        ? sortedMessages.sublist(sortedMessages.length - _maxMessagesPerGroup)
        : sortedMessages;
    final effectiveHasMore = entry.hasMore || trimmed;

    final normalizedEntry = BotGroupDetailCacheEntry(
      group: entry.group,
      messages: retainedMessages,
      latestSeq: entry.latestSeq,
      hasMore: effectiveHasMore,
      liveActivities: entry.liveActivities,
    );

    _entryBytes[key] = normalizedEntry.estimatedBytes;
    _totalBytes += normalizedEntry.estimatedBytes;
    _entries[key] = normalizedEntry;

    while (_entries.length > _groupLimit ||
        (_entries.length > 1 && _totalBytes > _cacheByteLimit)) {
      _removeEntry(_entries.keys.first);
    }
  }

  void remove(String baseUrl, String namespaceId, String groupId) {
    _removeEntry(buildKey(baseUrl, namespaceId, groupId));
  }

  void clear() {
    _entries.clear();
    _entryBytes.clear();
    _totalBytes = 0;
  }

  void _removeEntry(String key) {
    _entries.remove(key);
    _totalBytes -= _entryBytes.remove(key) ?? 0;
  }
}
