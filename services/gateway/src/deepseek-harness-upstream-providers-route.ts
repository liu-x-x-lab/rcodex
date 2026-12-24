import type http from "node:http";
import {
  DeepSeekHarnessUpstreamProvidersService,
  DshUpstreamProviderError,
} from "./deepseek-harness-upstream-providers.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { writeJson } from "./routes/gateway-http-utils.js";

const DSH_UPSTREAM_BODY_MAX_BYTES = 64 * 1024;

const serviceCache = new WeakMap<
  object,
  WeakMap<object, DeepSeekHarnessUpstreamProvidersService>
>();

function resolveUpstreamProvidersService(
  deps: Pick<
    GatewayRouteDeps,
    "unifiedProviderService" | "deepseekHarnessClient" | "modelDiscovery"
  >,
): DeepSeekHarnessUpstreamProvidersService {
  let byProviderService = serviceCache.get(deps.deepseekHarnessClient);
  if (!byProviderService) {
    byProviderService = new WeakMap();
    serviceCache.set(deps.deepseekHarnessClient, byProviderService);
  }
  let service = byProviderService.get(deps.unifiedProviderService);
  if (!service) {
    service = new DeepSeekHarnessUpstreamProvidersService({
      getStoredSnapshot: (id) => deps.unifiedProviderService.getStoredSnapshot(id),
      getProviderSummary: (id) => deps.unifiedProviderService.get(id),
      refreshModels: (id) => deps.unifiedProviderService.refreshModels(id),
      discoverModels: (provider, forceRefresh) =>
        deps.modelDiscovery.getModels(provider, forceRefresh),
      getAuth: () => deps.deepseekHarnessClient.getAuth(),
      invalidateModelCatalogCache: (provider) =>
        deps.deepseekHarnessClient.invalidateModelCatalogCache(provider),
    });
    byProviderService.set(deps.unifiedProviderService, service);
  }
  return service;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "路径参数编码无效。");
  }
}

async function readBoundedBody(req: http.IncomingMessage): Promise<unknown> {
  try {
    return await readJsonBody(req, DSH_UPSTREAM_BODY_MAX_BYTES);
  } catch (error) {
    if (error instanceof JsonBodyReadError && error.code === "request_body_too_large") {
      throw new DshUpstreamProviderError(413, "invalid_dsh_provider_input", "请求体超过 64KB 上限。");
    }
    throw new DshUpstreamProviderError(400, "invalid_dsh_provider_input", "请求体不是合法 JSON。");
  }
}

function writeUpstreamError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof DshUpstreamProviderError) {
    writeJson(res, error.status, {
      error: error.code,
      message: error.message,
    });
    return;
  }
  writeJson(res, 500, {
    error: "dsh_unreachable",
    message: "处理 DSH 上游提供商请求失败。",
  });
}

/** 处理 `/providers/:id/dsh-providers` 及其子路径 CRUD 与一键同步路由。 */
export async function handleDshUpstreamProvidersRoute(
  ctx: {
    req: http.IncomingMessage;
    res: http.ServerResponse;
    pathname: string;
    method: string;
    searchParams: URLSearchParams;
  },
  deps: Pick<
    GatewayRouteDeps,
    "unifiedProviderService" | "deepseekHarnessClient" | "modelDiscovery"
  >,
): Promise<boolean> {
  const { req, res, pathname, method, searchParams } = ctx;

  const baseMatch = pathname.match(/^\/providers\/([^/]+)\/dsh-providers$/);
  if (baseMatch && (method === "GET" || method === "POST")) {
    try {
      const providerId = decodeSegment(baseMatch[1]!);
      const service = resolveUpstreamProvidersService(deps);
      if (method === "GET") {
        const includeParam = searchParams.get("includeUnconfigured");
        const includeUnconfigured = includeParam === "1" || includeParam === "true";
        writeJson(
          res,
          200,
          await service.listUpstreamProviders(providerId, { includeUnconfigured }),
        );
        return true;
      }
      const body = await readBoundedBody(req);
      writeJson(res, 201, await service.createUpstreamProvider(providerId, body));
      return true;
    } catch (error) {
      writeUpstreamError(res, error);
      return true;
    }
  }

  const syncMatch = pathname.match(/^\/providers\/([^/]+)\/dsh-providers\/sync$/);
  if (syncMatch && method === "POST") {
    try {
      const providerId = decodeSegment(syncMatch[1]!);
      const body = await readBoundedBody(req);
      const service = resolveUpstreamProvidersService(deps);
      writeJson(res, 200, await service.syncFromGatewayProvider(providerId, body));
      return true;
    } catch (error) {
      writeUpstreamError(res, error);
      return true;
    }
  }

  const itemMatch = pathname.match(/^\/providers\/([^/]+)\/dsh-providers\/([^/]+)$/);
  if (itemMatch && (method === "PUT" || method === "DELETE")) {
    try {
      const providerId = decodeSegment(itemMatch[1]!);
      const routeId = decodeSegment(itemMatch[2]!);
      const service = resolveUpstreamProvidersService(deps);
      if (method === "PUT") {
        const body = await readBoundedBody(req);
        writeJson(res, 200, await service.updateUpstreamProvider(providerId, routeId, body));
        return true;
      }
      writeJson(res, 200, await service.deleteUpstreamProvider(providerId, routeId));
      return true;
    } catch (error) {
      writeUpstreamError(res, error);
      return true;
    }
  }

  return false;
}
