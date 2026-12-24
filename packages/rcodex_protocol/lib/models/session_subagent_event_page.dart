import 'gateway_event.dart';
import 'session_subagent_snapshot.dart';

class SessionSubagentEventPage {
  const SessionSubagentEventPage({
    required this.agent,
    required this.events,
    required this.hasMore,
    this.nextBefore,
    this.nextAfter,
  });

  final SessionSubagentModel agent;
  final List<GatewayEvent> events;
  final bool hasMore;
  final String? nextBefore;
  final String? nextAfter;
}
