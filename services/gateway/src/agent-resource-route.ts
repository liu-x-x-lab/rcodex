import { readJsonBody, JsonBodyReadError } from "./http-json-body.js";
import { writeJson, isRecord, NO_STORE_HEADERS } from "./routes/gateway-http-utils.js";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import type { AgentResourceMonitor } from "./agent-resource-monitor.js";

export async function handleAgentResources(ctx: GatewayHttpRequestContext, monitor: AgentResourceMonitor) {
  const { req, res, pathname, method, requestUrl } = ctx;
  const path = "/console-api/system/agent-resources";
  if (pathname !== path && pathname !== path + "/release") return false;
  const send = (status: number, body: unknown) => { writeJson(res, status, body, NO_STORE_HEADERS); return true; };
  if (!ctx.authorizedAsUser) return send(403, { ok: false, error: "forbidden" });
  if (pathname === path && method === "GET") return send(200, await monitor.list(requestUrl.searchParams.get("refresh") === "1"));
  if (pathname === path || method !== "POST") return send(405, { ok: false, error: "method_not_allowed" });
  try {
    const body = await readJsonBody(req, 32768);
    if (isRecord(body)) {
      const { mode, scope, minIdleMs, instanceIds } = body;
      if ((mode === "dry_run" || mode === "execute") && (scope === "instance" || scope === "all_idle")
        && (minIdleMs === undefined || (typeof minIdleMs === "number" && Number.isSafeInteger(minIdleMs) && minIdleMs >= 0))
        && (scope === "all_idle" ? instanceIds === undefined || (Array.isArray(instanceIds) && !instanceIds.length)
          : Array.isArray(instanceIds) && instanceIds.length > 0 && instanceIds.length <= 128 &&
            instanceIds.every(id => typeof id === "string" && /^[\w.:-]{1,256}$/.test(id)))) {
        const result = await monitor.release({ mode, scope, minIdleMs, instanceIds: Array.isArray(instanceIds) ? instanceIds : undefined });
        return result ? send(200, result) : send(409, { ok: false, error: "agent_resource_release_busy", message: "正在释放空闲实例" });
      }
    }
  } catch (error) { if (!(error instanceof JsonBodyReadError)) throw error; }
  return send(400, { ok: false, error: "invalid_release_request" });
}
