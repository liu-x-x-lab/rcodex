import '../../../services/gateway_connection_path_tracker.dart';

bool isEnteringRelay(
  GatewayConnectionPathSnapshot previous,
  GatewayConnectionPathSnapshot next,
) {
  return previous.kind != GatewayConnectionPathKind.relay &&
      next.kind == GatewayConnectionPathKind.relay;
}

const String relayConnectionNoticeId = 'gateway-relay-connection';
const Duration relayConnectionNoticeCooldown = Duration(seconds: 60);

bool shouldShowRelayConnectionNotice({
  required GatewayConnectionPathSnapshot previous,
  required GatewayConnectionPathSnapshot next,
  required DateTime? lastShownAt,
  required DateTime now,
}) {
  if (!isEnteringRelay(previous, next)) {
    return false;
  }
  if (lastShownAt == null) {
    return true;
  }
  final elapsed = now.difference(lastShownAt);
  return elapsed.isNegative || elapsed >= relayConnectionNoticeCooldown;
}
