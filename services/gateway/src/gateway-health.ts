export type GatewayHealthRelayE2eeInfo = {
  enabled: boolean;
  gatewayId: string;
  publicKey: string;
  safetyNumber: string;
};

export type GatewayHealthInput = {
  gatewayName: string;
  gatewayVersion: string;
  runningCommit?: string;
  startedAt?: string;
  relayE2ee?: GatewayHealthRelayE2eeInfo;
};

export function buildGatewayHealthResponse(
  input: GatewayHealthInput,
  now: () => Date = () => new Date(),
) {
  return {
    ok: true as const,
    gatewayName: input.gatewayName,
    gatewayVersion: input.gatewayVersion,
    timestamp: now().toISOString(),
    ...(input.runningCommit ? { runningCommit: input.runningCommit } : {}),
    ...(input.startedAt ? { startedAt: input.startedAt } : {}),
    ...(input.relayE2ee ? { relayE2ee: input.relayE2ee } : {}),
  };
}
