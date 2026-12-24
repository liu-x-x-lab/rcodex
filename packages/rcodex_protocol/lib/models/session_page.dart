import 'remote_session.dart';

enum SessionVisibility {
  active('active'),
  hidden('hidden');

  const SessionVisibility(this.wireValue);

  final String wireValue;
}

class SessionPageSummary {
  const SessionPageSummary({
    required this.totalCount,
    required this.waitingApprovalCount,
    required this.runningCount,
    required this.resumableCount,
    required this.historyOnlyCount,
  });

  final int totalCount;
  final int waitingApprovalCount;
  final int runningCount;
  final int resumableCount;
  final int historyOnlyCount;

  factory SessionPageSummary.fromJson(Map<String, dynamic> json) {
    return SessionPageSummary(
      totalCount: _nonNegativeInt(json['totalCount']),
      waitingApprovalCount: _nonNegativeInt(json['waitingApprovalCount']),
      runningCount: _nonNegativeInt(json['runningCount']),
      resumableCount: _nonNegativeInt(json['resumableCount']),
      historyOnlyCount: _nonNegativeInt(json['historyOnlyCount']),
    );
  }

  factory SessionPageSummary.fromSessions(
    Iterable<RemoteSessionModel> sessions,
  ) {
    var totalCount = 0;
    var waitingApprovalCount = 0;
    var runningCount = 0;
    var resumableCount = 0;
    var historyOnlyCount = 0;
    for (final session in sessions) {
      totalCount += 1;
      if (session.status == 'waiting-approval') {
        waitingApprovalCount += 1;
      } else if (session.status == 'running' || session.status == 'starting') {
        runningCount += 1;
      } else if (session.isResumable) {
        resumableCount += 1;
      } else {
        historyOnlyCount += 1;
      }
    }
    return SessionPageSummary(
      totalCount: totalCount,
      waitingApprovalCount: waitingApprovalCount,
      runningCount: runningCount,
      resumableCount: resumableCount,
      historyOnlyCount: historyOnlyCount,
    );
  }
}

class SessionPage {
  const SessionPage({
    required this.items,
    required this.nextCursor,
    required this.hasMore,
    required this.summary,
  });

  final List<RemoteSessionModel> items;
  final String? nextCursor;
  final bool hasMore;
  final SessionPageSummary summary;

  factory SessionPage.fromPayload(Object? payload) {
    if (payload is! Map) {
      throw const FormatException('invalid session page payload');
    }
    final json = payload.cast<String, dynamic>();
    final rawItems = json['items'];
    if (rawItems is! List || json['hasMore'] is! bool) {
      throw const FormatException('invalid session page payload');
    }
    final items = _parseSessions(rawItems);
    final rawCursor = json['nextCursor'];
    if (rawCursor != null && rawCursor is! String) {
      throw const FormatException('invalid session page cursor');
    }
    if (json['hasMore'] == true &&
        (rawCursor is! String || rawCursor.trim().isEmpty)) {
      throw const FormatException('missing session page cursor');
    }
    final rawSummary = json['summary'];
    final summary = rawSummary is Map
        ? SessionPageSummary.fromJson(rawSummary.cast<String, dynamic>())
        : SessionPageSummary.fromSessions(items);
    if (summary.waitingApprovalCount +
            summary.runningCount +
            summary.resumableCount +
            summary.historyOnlyCount !=
        summary.totalCount) {
      throw const FormatException('invalid session page summary total');
    }
    return SessionPage(
      items: items,
      nextCursor: rawCursor as String?,
      hasMore: json['hasMore'] as bool,
      summary: summary,
    );
  }
}

List<RemoteSessionModel> _parseSessions(List<dynamic> rawItems) {
  return rawItems
      .map((item) {
        if (item is! Map) {
          throw const FormatException('invalid session item');
        }
        return RemoteSessionModel.fromJson(item.cast<String, dynamic>());
      })
      .toList(growable: false);
}

int _nonNegativeInt(Object? value) {
  if (value is! int || value < 0) {
    throw const FormatException('invalid session page summary');
  }
  return value;
}
