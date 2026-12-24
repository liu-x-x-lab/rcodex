import { readJsonBody, JsonBodyReadError } from "./http-json-body.js";
import { StorageError } from "./storage-governance-policy.js";
import type { StorageGovernanceService } from "./storage-governance-service.js";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { writeJson, NO_STORE_HEADERS } from "./routes/gateway-http-utils.js";

export async function handleStorageRoute(ctx: GatewayHttpRequestContext, service: StorageGovernanceService) {
  const { req, res, method, pathname, requestUrl } = ctx;
  const prefix = "/console-api/system/storage/";
  if (!pathname.startsWith(prefix)) return false;
  const reply = (status: number, data: unknown) => writeJson(res, status, data, NO_STORE_HEADERS);
  try {
    if (!ctx.authorizedAsUser) throw new StorageError("unauthorized", 401, "缺少有效认证信息");
    const action = pathname.slice(prefix.length);
    if (method === "GET" && action === "disk") {
      reply(200, { ok: true, disk: await service.diskStatus() });
    } else if (method === "GET" && action === "summary") {
      const refresh = requestUrl.searchParams.get("refresh") ?? "0";
      if (!["0", "1"].includes(refresh)) throw new StorageError();
      reply(200, await service.summary(refresh === "1"));
    } else if (method === "POST" && action === "cleanup") {
      reply(200, await service.cleanup(await readJsonBody(req, 65536)));
    } else if (method === "PATCH" && action === "policy") {
      reply(200, await service.patch(await readJsonBody(req, 1024)));
    } else throw new StorageError("not_found", 404, "接口不存在");
  } catch (error) {
    if (error instanceof StorageError)
      reply(error.status, { ok: false, error: error.code, message: error.message });
    else if (error instanceof JsonBodyReadError)
      reply(error.code === "request_body_too_large" ? 413 : 400, { ok: false, error: error.code });
    else {
      console.warn("[storage] 操作失败", (error as NodeJS.ErrnoException).code);
      reply(500, { ok: false, error: "storage_failed", message: "存储操作失败" });
    }
  }
  return true;
}
