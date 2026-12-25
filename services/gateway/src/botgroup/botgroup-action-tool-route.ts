import type { IncomingMessage } from "node:http";
import type { BotGroupActionToolPolicy } from "./botgroup-action-tool-policy.js";
import { isStrictDirectLoopback } from "../gateway-loopback-origin.js";

export function isBotGroupActionToolRoute(pathname: string): boolean {
  return pathname === "/internal/botgroup-action-tools";
}
export class BotGroupActionToolRouteService {
  constructor(private readonly policy: BotGroupActionToolPolicy) {}
  handle(request: IncomingMessage, body: unknown) {
    if (!isStrictDirectLoopback(request))
      return { statusCode: 403, body: { ok: false, error: "loopback_required" } };
    const token = request.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return { statusCode: 401, body: { ok: false, error: "unauthorized" } };
    const payload = body as Record<string, unknown>;
    const args = payload?.arguments;
    if (
      typeof payload?.sessionId !== "string" ||
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      "groupId" in payload ||
      "senderBotId" in payload ||
      "botId" in payload
    ) {
      return { statusCode: 400, body: { ok: false, error: "invalid_request" } };
    }
    const result = this.policy.submit(
      payload.sessionId,
      token,
      payload.operation,
      args as Record<string, unknown>,
    );
    if (result.error === "invalid_scope") return { statusCode: 400, body: result };
    if (result.error === "capability_denied") return { statusCode: 403, body: result };
    return { statusCode: result.error === "unauthorized" ? 401 : 200, body: result };
  }
}
