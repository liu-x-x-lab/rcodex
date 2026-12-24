import 'gateway_event.dart';

class SessionTokenUsageModel {
  const SessionTokenUsageModel({
    required this.totalTokens,
    required this.totalInputTokens,
    required this.totalCachedInputTokens,
    required this.totalOutputTokens,
    required this.totalReasoningOutputTokens,
    required this.lastTokens,
    required this.lastInputTokens,
    required this.lastCachedInputTokens,
    required this.lastOutputTokens,
    required this.lastReasoningOutputTokens,
    required this.modelContextWindow,
    required this.updatedAt,
    this.turnId,
    this.lastEventTokens,
    this.isDeltaMode = false,
    this.isContextOnly = false,
    this.preserveLastEventTokens = false,
  });

  final String? turnId;
  final int totalTokens;
  final int totalInputTokens;
  final int totalCachedInputTokens;
  final int totalOutputTokens;
  final int totalReasoningOutputTokens;
  final int lastTokens;
  final int? lastEventTokens;
  final int lastInputTokens;
  final int lastCachedInputTokens;
  final int lastOutputTokens;
  final int lastReasoningOutputTokens;
  final int modelContextWindow;
  final String updatedAt;
  final bool isDeltaMode;
  final bool isContextOnly;
  final bool preserveLastEventTokens;

  factory SessionTokenUsageModel.fromEventPayload(
    Map<String, dynamic> payload,
    String updatedAt,
  ) {
    final tokenUsage =
        (payload['tokenUsage'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final total =
        (tokenUsage['total'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final eventLast =
        (tokenUsage['last'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final turnUsageMap = (tokenUsage['turnUsage'] as Map?)
        ?.cast<String, dynamic>();
    // Claude 的 last 是上下文快照，turnUsage 才是整轮消耗；其他 Provider 保持原口径。
    final last = turnUsageMap ?? eventLast;

    int readInt(Map<String, dynamic> source, String key) {
      final value = source[key];
      if (value is int) {
        return value;
      }

      if (value is num) {
        return value.toInt();
      }

      return int.tryParse(value?.toString() ?? '') ?? 0;
    }

    final sourceProvider = payload['sourceProvider']?.toString() ?? '';
    final isAcpProvider =
        sourceProvider == 'antigravity' || sourceProvider == 'deveco-code';
    final modelContextWindow = readInt(tokenUsage, 'modelContextWindow');
    final eventLastTotal = readInt(eventLast, 'totalTokens');
    final eventLastInput = readInt(eventLast, 'inputTokens');
    final eventLastCached = readInt(eventLast, 'cachedInputTokens');
    final eventLastOutput = readInt(eventLast, 'outputTokens');
    final eventLastReasoning = readInt(eventLast, 'reasoningOutputTokens');
    final turnLastTotal = readInt(last, 'totalTokens');
    final turnLastInput = readInt(last, 'inputTokens');
    // 旧版 ACP 事件把整轮累计直接复制到了 last，回放历史时不能覆盖先前的上下文占用。
    final legacyAcpLast =
        isAcpProvider &&
        turnUsageMap != null &&
        eventLastTotal == turnLastTotal &&
        eventLastInput == turnLastInput &&
        (eventLastOutput > 0 ||
            eventLastCached > 0 ||
            eventLastReasoning > 0 ||
            (modelContextWindow > 0 && eventLastTotal > modelContextWindow));

    return SessionTokenUsageModel(
      totalTokens: readInt(total, 'totalTokens'),
      totalInputTokens: readInt(total, 'inputTokens'),
      totalCachedInputTokens: readInt(total, 'cachedInputTokens'),
      totalOutputTokens: readInt(total, 'outputTokens'),
      totalReasoningOutputTokens: readInt(total, 'reasoningOutputTokens'),
      lastTokens: turnLastTotal,
      lastInputTokens: turnLastInput,
      lastCachedInputTokens: readInt(last, 'cachedInputTokens'),
      lastOutputTokens: readInt(last, 'outputTokens'),
      lastReasoningOutputTokens: readInt(last, 'reasoningOutputTokens'),
      modelContextWindow: modelContextWindow,
      updatedAt: updatedAt,
      turnId: payload['turnId']?.toString(),
      lastEventTokens: legacyAcpLast ? 0 : eventLastTotal,
      isDeltaMode: tokenUsage['mode']?.toString() == 'delta',
      isContextOnly: tokenUsage['contextOnly'] == true,
      preserveLastEventTokens: legacyAcpLast,
    );
  }

  factory SessionTokenUsageModel.fromJson(Map<String, dynamic> json) {
    int readInt(String key) {
      final value = json[key];
      if (value is int) {
        return value;
      }

      if (value is num) {
        return value.toInt();
      }

      return int.tryParse(value?.toString() ?? '') ?? 0;
    }

    return SessionTokenUsageModel(
      totalTokens: readInt('totalTokens'),
      totalInputTokens: readInt('totalInputTokens'),
      totalCachedInputTokens: readInt('totalCachedInputTokens'),
      totalOutputTokens: readInt('totalOutputTokens'),
      totalReasoningOutputTokens: readInt('totalReasoningOutputTokens'),
      lastTokens: readInt('lastTokens'),
      lastInputTokens: readInt('lastInputTokens'),
      lastCachedInputTokens: readInt('lastCachedInputTokens'),
      lastOutputTokens: readInt('lastOutputTokens'),
      lastReasoningOutputTokens: readInt('lastReasoningOutputTokens'),
      modelContextWindow: readInt('modelContextWindow'),
      updatedAt: json['updatedAt']?.toString() ?? '',
      turnId: json['turnId']?.toString(),
      lastEventTokens: readInt('lastEventTokens'),
      isDeltaMode: json['isDeltaMode'] == true,
    );
  }

  static SessionTokenUsageModel? fromJsonObject(Object? value) {
    if (value is! Map) {
      return null;
    }

    return SessionTokenUsageModel.fromJson(value.cast<String, dynamic>());
  }

  static SessionTokenUsageModel mergeEvent(
    SessionTokenUsageModel? previous,
    SessionTokenUsageModel eventUsage,
  ) {
    if (eventUsage.isContextOnly) {
      // 当前上下文下降不能扣减消耗；保留上次计账轮次及所有累计字段。
      return previous?.copyWith(
            lastEventTokens: eventUsage.lastEventTokens,
            modelContextWindow: eventUsage.modelContextWindow,
            updatedAt: eventUsage.updatedAt,
          ) ??
          eventUsage;
    }
    if (previous == null) {
      return eventUsage;
    }

    if (eventUsage.isDeltaMode) {
      final sameTurn =
          previous.isDeltaMode &&
          previous.turnId != null &&
          previous.turnId == eventUsage.turnId;
      return eventUsage.copyWith(
        totalTokens: previous.totalTokens + eventUsage.totalTokens,
        totalInputTokens:
            previous.totalInputTokens + eventUsage.totalInputTokens,
        totalCachedInputTokens:
            previous.totalCachedInputTokens + eventUsage.totalCachedInputTokens,
        totalOutputTokens:
            previous.totalOutputTokens + eventUsage.totalOutputTokens,
        totalReasoningOutputTokens:
            previous.totalReasoningOutputTokens +
            eventUsage.totalReasoningOutputTokens,
        lastTokens: sameTurn
            ? previous.lastTokens + eventUsage.lastTokens
            : null,
        lastInputTokens: sameTurn
            ? previous.lastInputTokens + eventUsage.lastInputTokens
            : null,
        lastCachedInputTokens: sameTurn
            ? previous.lastCachedInputTokens + eventUsage.lastCachedInputTokens
            : null,
        lastOutputTokens: sameTurn
            ? previous.lastOutputTokens + eventUsage.lastOutputTokens
            : null,
        lastReasoningOutputTokens: sameTurn
            ? previous.lastReasoningOutputTokens +
                  eventUsage.lastReasoningOutputTokens
            : null,
        lastEventTokens: eventUsage.preserveLastEventTokens
            ? previous.lastEventTokens
            : null,
        modelContextWindow:
            eventUsage.preserveLastEventTokens &&
                eventUsage.modelContextWindow <= 0
            ? previous.modelContextWindow
            : null,
      );
    }

    final eventTurnId = eventUsage.turnId?.trim();
    if (eventTurnId == null || eventTurnId.isEmpty) {
      return eventUsage;
    }

    if (previous.turnId == eventUsage.turnId) {
      final baselineTotal = previous.totalTokens - previous.lastTokens;
      final baselineInput =
          previous.totalInputTokens - previous.lastInputTokens;
      final baselineCached =
          previous.totalCachedInputTokens - previous.lastCachedInputTokens;
      final baselineOutput =
          previous.totalOutputTokens - previous.lastOutputTokens;
      final baselineReasoning =
          previous.totalReasoningOutputTokens -
          previous.lastReasoningOutputTokens;
      return eventUsage.copyWith(
        lastTokens: _positiveDiff(eventUsage.totalTokens, baselineTotal),
        lastInputTokens: _positiveDiff(
          eventUsage.totalInputTokens,
          baselineInput,
        ),
        lastCachedInputTokens: _positiveDiff(
          eventUsage.totalCachedInputTokens,
          baselineCached,
        ),
        lastOutputTokens: _positiveDiff(
          eventUsage.totalOutputTokens,
          baselineOutput,
        ),
        lastReasoningOutputTokens: _positiveDiff(
          eventUsage.totalReasoningOutputTokens,
          baselineReasoning,
        ),
      );
    }

    final lastTokens = _positiveDiff(
      eventUsage.totalTokens,
      previous.totalTokens,
    );
    final lastInputTokens = _positiveDiff(
      eventUsage.totalInputTokens,
      previous.totalInputTokens,
    );
    final lastCachedInputTokens = _positiveDiff(
      eventUsage.totalCachedInputTokens,
      previous.totalCachedInputTokens,
    );
    final lastOutputTokens = _positiveDiff(
      eventUsage.totalOutputTokens,
      previous.totalOutputTokens,
    );
    final lastReasoningOutputTokens = _positiveDiff(
      eventUsage.totalReasoningOutputTokens,
      previous.totalReasoningOutputTokens,
    );
    return eventUsage.copyWith(
      lastTokens: lastTokens > 0 ? lastTokens : null,
      lastInputTokens: lastInputTokens > 0 ? lastInputTokens : null,
      lastCachedInputTokens: lastCachedInputTokens > 0
          ? lastCachedInputTokens
          : null,
      lastOutputTokens: lastOutputTokens > 0 ? lastOutputTokens : null,
      lastReasoningOutputTokens: lastReasoningOutputTokens > 0
          ? lastReasoningOutputTokens
          : null,
    );
  }

  static SessionTokenUsageModel? fromEvent(GatewayEvent event) {
    if (event.type != 'session-output') {
      return null;
    }

    final payload = event.payload ?? const <String, dynamic>{};
    final contextOnly =
        payload['eventType']?.toString() == 'thread/contextUsage/updated';
    if (!contextOnly &&
        payload['eventType']?.toString() != 'thread/tokenUsage/updated') {
      return null;
    }

    final jsonPayload = (payload['jsonPayload'] as Map?)
        ?.cast<String, dynamic>();
    if (jsonPayload == null) {
      return null;
    }
    if (contextOnly) {
      final context = (jsonPayload['contextUsage'] as Map?)
          ?.cast<String, dynamic>();
      if (context == null) return null;
      return SessionTokenUsageModel.fromEventPayload({
        'tokenUsage': {
          'contextOnly': true,
          'last': {'totalTokens': context['usedTokens']},
          'modelContextWindow': context['modelContextWindow'],
        },
      }, event.timestamp);
    }

    return SessionTokenUsageModel.fromEventPayload(
      jsonPayload,
      event.timestamp,
    );
  }

  static SessionTokenUsageModel? fromEvents(List<GatewayEvent> events) {
    // app-server 的 last 是单次 usage 快照；详情页“本轮”需要按 turn 的累计总量差值计算。
    final usages =
        events
            .map(SessionTokenUsageModel.fromEvent)
            .whereType<SessionTokenUsageModel>()
            .toList()
          ..sort((left, right) => left.updatedAt.compareTo(right.updatedAt));
    if (usages.isEmpty) {
      return null;
    }

    return usages.fold<SessionTokenUsageModel?>(null, mergeEvent);
  }

  SessionTokenUsageModel copyWith({
    int? totalTokens,
    int? totalInputTokens,
    int? totalCachedInputTokens,
    int? totalOutputTokens,
    int? totalReasoningOutputTokens,
    int? lastTokens,
    int? lastInputTokens,
    int? lastCachedInputTokens,
    int? lastOutputTokens,
    int? lastReasoningOutputTokens,
    int? lastEventTokens,
    int? modelContextWindow,
    String? updatedAt,
  }) {
    return SessionTokenUsageModel(
      totalTokens: totalTokens ?? this.totalTokens,
      totalInputTokens: totalInputTokens ?? this.totalInputTokens,
      totalCachedInputTokens:
          totalCachedInputTokens ?? this.totalCachedInputTokens,
      totalOutputTokens: totalOutputTokens ?? this.totalOutputTokens,
      totalReasoningOutputTokens:
          totalReasoningOutputTokens ?? this.totalReasoningOutputTokens,
      lastTokens: lastTokens ?? this.lastTokens,
      lastInputTokens: lastInputTokens ?? this.lastInputTokens,
      lastCachedInputTokens:
          lastCachedInputTokens ?? this.lastCachedInputTokens,
      lastOutputTokens: lastOutputTokens ?? this.lastOutputTokens,
      lastReasoningOutputTokens:
          lastReasoningOutputTokens ?? this.lastReasoningOutputTokens,
      modelContextWindow: modelContextWindow ?? this.modelContextWindow,
      updatedAt: updatedAt ?? this.updatedAt,
      turnId: turnId,
      lastEventTokens: lastEventTokens ?? this.lastEventTokens,
      isDeltaMode: isDeltaMode,
      isContextOnly: isContextOnly,
    );
  }
}

int _positiveDiff(int left, int right) {
  final diff = left - right;
  return diff > 0 ? diff : 0;
}
