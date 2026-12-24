import type http from "node:http";
import { isStrictDirectLoopback } from "../gateway-loopback-origin.js";
import { isLoopbackHostAndOrigin } from "../local-app-open-settings-route.js";
import { writeGatewayEnvValue } from "../gateway-env.js";
import { resolveGatewayUserDirectories } from "../user-paths.js";
import type { LocalLive } from "./local-live.js";

export async function handleLocalTelemetrySettingsRoute(input: {
  req: http.IncomingMessage; res: http.ServerResponse; method: string; pathname: string;
  authorized: boolean; local?: Pick<LocalLive, "enabled" | "setEnabled">;
  readBody: () => Promise<unknown>; envPath?: string;
}) {
  if (input.pathname !== "/console-api/system/local-telemetry") return false;
  const { req, res, local, method } = input;
  const send = (status: number, body: unknown) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.statusCode = status;
    res.end(JSON.stringify(body));
    return true;
  };
  if (!input.authorized) return send(401, { error: "unauthorized" });
  if (!isStrictDirectLoopback(req) || !isLoopbackHostAndOrigin(req.headers)) return send(403, { error: "direct_loopback_required" });
  if (!local) return send(503, { error: "telemetry_unavailable" });
  if (method === "GET") return send(200, { enabled: local.enabled });
  if (method !== "PUT") return send(405, { error: "method_not_allowed" });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) return send(415, { error: "json_required" });
  const body = await input.readBody().catch(() => undefined);
  if (!body || typeof body !== "object" || !("enabled" in body) || typeof body.enabled !== "boolean" ||
      Object.keys(body).length !== 1) return send(400, { error: "invalid_setting" });
  try {
    const path = input.envPath || process.env.RCODEX_GATEWAY_ENV?.trim() || resolveGatewayUserDirectories(process.env).envPath;
    await writeGatewayEnvValue(path, "GATEWAY_LOCAL_CLI_TELEMETRY", String(body.enabled));
    local.setEnabled(body.enabled);
    return send(200, { enabled: local.enabled });
  } catch { return send(500, { error: "save_failed" }); }
}
