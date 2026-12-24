class SessionHistoryPageState {
  const SessionHistoryPageState._(this.cursor);

  factory SessionHistoryPageState.fromCursor(String? cursor) {
    final normalized = cursor?.trim() ?? '';
    return SessionHistoryPageState._(normalized.isEmpty ? null : normalized);
  }

  factory SessionHistoryPageState.fromResponse({
    required String? requestedBefore,
    required bool hasMore,
    required String? nextBefore,
  }) {
    final requested = requestedBefore?.trim() ?? '';
    final next = nextBefore?.trim() ?? '';
    final canContinue = hasMore && next.isNotEmpty && next != requested;
    return SessionHistoryPageState._(canContinue ? next : null);
  }

  final String? cursor;

  bool get canLoad => cursor != null;

  bool get reachedStart => cursor == null;
}
