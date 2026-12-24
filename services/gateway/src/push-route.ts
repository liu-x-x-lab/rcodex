import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { writeJson } from "./routes/gateway-http-utils.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { PushInputError, type PushDeviceStore, type TargetType } from "./push-device-store.js";

export async function pushRoute(
  ctx: GatewayHttpRequestContext,
  service?: { store: PushDeviceStore; configured: boolean; bound?: (type: TargetType, id: string) => void },
) {
  const { req, res, method, pathname, authorizedAsUser, requestUrl } = ctx;
  const match = /^\/app\/push\/(devices|live-activities)(?:\/([^/]+))?$/.exec(pathname);
  if (!match) return false;
  const reply = (code: number, body: object) => {
    writeJson(res, code, body, { "cache-control": "no-store" });
    return true;
  };
  if (!authorizedAsUser) return reply(401, { error: "unauthorized" });
  if (!service) return reply(503, { error: "push_unavailable" });
  const { store } = service;
  try {
    if (method === "POST" && !match[2]) {
      const body = await readJsonBody(req, 2048);
      if (match[1] === "devices") {
        store.register(body);
        return reply(200, { ok: true, registered: true, pushRelayConfigured: service.configured });
      }
      const activity = store.bind(body);
      if (activity?.tokenKind === "update") service.bound?.(activity.targetType, activity.targetId);
    } else if (method === "DELETE" && match[2]) {
      const id = decodeURIComponent(match[2]);
      if (match[1] === "devices")
        return reply(200, {
          ok: true,
          removed: store.remove(id, requestUrl.searchParams.get("deviceToken")),
        });
      store.unbind(id, requestUrl.searchParams.get("deviceId") ?? undefined);
    } else return reply(405, { error: "method_not_allowed" });
    return reply(200, { ok: true });
  } catch (error) {
    if (error instanceof PushInputError || error instanceof URIError || error instanceof JsonBodyReadError)
      return reply(
        error instanceof JsonBodyReadError && error.code === "request_body_too_large" ? 413 : 400,
        { error: "invalid_request" },
      );
    return reply(503, { error: "push_store_unavailable" });
  }
}
