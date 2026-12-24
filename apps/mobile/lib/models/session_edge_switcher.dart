import 'remote_session.dart';

enum SessionEdgeSide { left, right }

class SessionEdgePlacement {
  const SessionEdgePlacement({
    this.side = SessionEdgeSide.right,
    this.verticalFraction = 0.42,
  });

  final SessionEdgeSide side;
  final double verticalFraction;

  factory SessionEdgePlacement.fromJson(Map<String, dynamic> json) {
    final rawFraction = json['verticalFraction'];
    final fraction = rawFraction is num ? rawFraction.toDouble() : 0.42;
    return SessionEdgePlacement(
      side: json['side'] == 'left'
          ? SessionEdgeSide.left
          : SessionEdgeSide.right,
      verticalFraction: fraction.clamp(0.0, 1.0),
    );
  }

  SessionEdgePlacement normalized() {
    return SessionEdgePlacement(
      side: side,
      verticalFraction: verticalFraction.clamp(0.0, 1.0),
    );
  }

  Map<String, dynamic> toJson() {
    final normalizedPlacement = normalized();
    return {
      'side': normalizedPlacement.side.name,
      'verticalFraction': normalizedPlacement.verticalFraction,
    };
  }
}

class SessionEdgeCandidate {
  const SessionEdgeCandidate({
    required this.session,
    required this.label,
    required this.isActive,
  });

  final RemoteSessionModel session;
  final String label;
  final bool isActive;
}

List<SessionEdgeCandidate> buildSessionEdgeCandidates(
  List<RemoteSessionModel> sessions, {
  DateTime? now,
  Duration recentWindow = const Duration(hours: 2),
  int maxCandidates = 12,
}) {
  if (maxCandidates <= 0) {
    return const [];
  }

  final referenceNow = (now ?? DateTime.now()).toUtc();
  final candidates = <SessionEdgeCandidate>[];
  for (final session in sessions) {
    if (session.isInternalManaged || session.isHidden) {
      continue;
    }

    final isActive = isSessionEdgeActive(session);
    final activityAt = DateTime.tryParse(session.effectiveActivityAt)?.toUtc();
    if (!isActive) {
      if (activityAt == null) {
        continue;
      }
      final elapsed = referenceNow.difference(activityAt);
      if (elapsed.isNegative || elapsed > recentWindow) {
        continue;
      }
    }

    candidates.add(
      SessionEdgeCandidate(
        session: session,
        label: sessionEdgeLabel(session),
        isActive: isActive,
      ),
    );
  }

  candidates.sort((left, right) {
    final activeCompare = (right.isActive ? 1 : 0).compareTo(
      left.isActive ? 1 : 0,
    );
    if (activeCompare != 0) {
      return activeCompare;
    }

    return _activityTime(right.session).compareTo(_activityTime(left.session));
  });
  return candidates.take(maxCandidates).toList(growable: false);
}

bool isSessionEdgeActive(RemoteSessionModel session) {
  return session.status == 'starting' ||
      session.status == 'running' ||
      session.status == 'waiting-approval';
}

String? sessionResultMarker(RemoteSessionModel session) {
  if (session.status != 'completed' && session.status != 'failed') {
    return null;
  }
  final timestamps = [
    session.lastTurnFinishedAt,
    session.finishedAt,
    session.lastUpdatedAt,
  ];
  for (final timestamp in timestamps) {
    final normalized = timestamp?.trim() ?? '';
    if (normalized.isNotEmpty) {
      return '${session.status}:$normalized';
    }
  }
  return null;
}

String sessionEdgeLabel(RemoteSessionModel session) {
  final title = session.displayTitle.trim();
  if (title.isEmpty) {
    return '';
  }

  final first = String.fromCharCode(title.runes.first);
  return RegExp(r'^[a-zA-Z]$').hasMatch(first) ? first.toUpperCase() : first;
}

DateTime _activityTime(RemoteSessionModel session) {
  return DateTime.tryParse(session.effectiveActivityAt)?.toUtc() ??
      DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
}
