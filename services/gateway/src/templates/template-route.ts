import { BotGroupValidationError } from "../botgroup/botgroup-types.js";
import { TaskBotValidationError } from "../taskbot-types.js";
import type { TemplateApplyService } from "./template-apply-service.js";
import {
  parseOptionalCategoryFilter,
  parseTemplateSourceFilter,
  type TemplateStore,
} from "./template-store.js";
import {
  TEMPLATE_MAX_PAYLOAD_BYTES,
  TemplateValidationError,
} from "./template-types.js";

export interface TemplateRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface TemplateRouteResponse {
  status: number;
  body: unknown;
}

function normalizeTemplatePath(pathname: string): string | undefined {
  if (pathname === "/templates" || pathname.startsWith("/templates/")) {
    return pathname;
  }
  if (pathname === "/api/templates" || pathname.startsWith("/api/templates/")) {
    return pathname.slice(4);
  }
  return undefined;
}

function toErrorResponse(error: unknown): TemplateRouteResponse {
  if (error instanceof TemplateValidationError) {
    return { status: error.statusCode, body: error.toResponseBody() };
  }
  if (error instanceof BotGroupValidationError || error instanceof TaskBotValidationError) {
    return {
      status: error.statusCode,
      body: { ok: false, error: error.code, message: error.message },
    };
  }
  if (error instanceof URIError) {
    return {
      status: 400,
      body: { ok: false, error: "template_invalid_uri", message: "请求路径编码不正确" },
    };
  }
  const code = error instanceof Error ? error.message : "";
  if (code === "invalid_json_body") {
    return { status: 400, body: { ok: false, error: code, message: "请求体不是合法的 JSON" } };
  }
  if (code === "request_body_too_large") {
    return { status: 413, body: { ok: false, error: code, message: "请求内容超出大小上限" } };
  }
  if (code === "workspace_not_allowed") {
    return { status: 403, body: { ok: false, error: code, message: "所选工作目录不在 Gateway 允许范围内" } };
  }
  return {
    status: 500,
    body: {
      ok: false,
      error: "template_internal_error",
      message: code || "模板库服务处理失败",
    },
  };
}

function extractAcknowledgeFlag(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  return (body as Record<string, unknown>).acknowledgeWarnings === true;
}

/**
 * 组织与角色模板库 REST 路由处理器（同时兼容 /templates/* 与 /api/templates/*）。
 */
export async function handleTemplateLibraryRoute(
  request: TemplateRouteRequest,
  deps: {
    store: TemplateStore;
    applyService: TemplateApplyService;
    marketService?: import("./market-service.js").MarketService;
  },
): Promise<TemplateRouteResponse | undefined> {
  const normalizedPath = normalizeTemplatePath(request.pathname);
  if (!normalizedPath) return undefined;

  if (!request.authorized) {
    return {
      status: 401,
      body: { ok: false, error: "unauthorized", message: "缺少有效认证信息" },
    };
  }

  const { method, searchParams } = request;

  try {
    if (normalizedPath.startsWith("/templates/market/") && deps.marketService) {
      return await deps.marketService.handle(normalizedPath.slice("/templates/market/".length), request);
    }
    // 1. 角色模板集合
    if (normalizedPath === "/templates/roles") {
      if (method === "GET") {
        const result = await deps.store.listRoles({
          source: parseTemplateSourceFilter(searchParams.get("source")),
          category: parseOptionalCategoryFilter(searchParams.get("category")),
          q: searchParams.get("q") ?? undefined,
        });
        return { status: 200, body: { ok: true, ...result } };
      }
      if (method === "POST") {
        const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
        const created = await deps.store.createRole(body, {
          acknowledgeWarnings: extractAcknowledgeFlag(body),
        });
        return { status: 201, body: { ok: true, ...created } };
      }
    }

    // 2. 从现有智能体另存为角色模板
    if (normalizedPath === "/templates/roles/from-bot" && method === "POST") {
      const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
      const result = await deps.applyService.saveRoleFromBot(body);
      return { status: result.dryRun ? 200 : 201, body: result };
    }

    // 3. 单个角色模板 CRUD
    const roleMatch = normalizedPath.match(/^\/templates\/roles\/([^/]+)$/);
    if (roleMatch) {
      const id = decodeURIComponent(roleMatch[1]!);
      if (method === "GET") {
        const role = await deps.store.requireRole(id);
        return { status: 200, body: { ok: true, role } };
      }
      if (method === "PATCH") {
        const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
        const updated = await deps.store.updateRole(id, body, {
          acknowledgeWarnings: extractAcknowledgeFlag(body),
        });
        return { status: 200, body: { ok: true, ...updated } };
      }
      if (method === "DELETE") {
        const deleted = await deps.store.deleteRole(id);
        return { status: 200, body: { ok: true, ...deleted } };
      }
    }

    // 4. 组织蓝图集合
    if (normalizedPath === "/templates/blueprints") {
      if (method === "GET") {
        const result = await deps.store.listBlueprints({
          source: parseTemplateSourceFilter(searchParams.get("source")),
          category: parseOptionalCategoryFilter(searchParams.get("category")),
          q: searchParams.get("q") ?? undefined,
        });
        return { status: 200, body: { ok: true, ...result } };
      }
      if (method === "POST") {
        const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
        const created = await deps.store.createBlueprint(body, {
          acknowledgeWarnings: extractAcknowledgeFlag(body),
        });
        return { status: 201, body: { ok: true, ...created } };
      }
    }

    // 5. 从现有协作群另存为组织蓝图
    if (normalizedPath === "/templates/blueprints/from-group" && method === "POST") {
      const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
      const result = await deps.applyService.saveBlueprintFromGroup(body);
      return { status: result.dryRun ? 200 : 201, body: result };
    }

    // 6. 从组织蓝图一键原子建群
    const applyMatch = normalizedPath.match(/^\/templates\/blueprints\/([^/]+)\/apply$/);
    if (applyMatch && method === "POST") {
      const id = decodeURIComponent(applyMatch[1]!);
      const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
      const result = await deps.applyService.applyBlueprint(id, body);
      return { status: 201, body: result };
    }

    // 7. 单个组织蓝图 CRUD（含可复用智能体预匹配）
    const blueprintMatch = normalizedPath.match(/^\/templates\/blueprints\/([^/]+)$/);
    if (blueprintMatch) {
      const id = decodeURIComponent(blueprintMatch[1]!);
      if (method === "GET") {
        const detail = await deps.applyService.getBlueprintDetailWithReusableBots(id);
        return { status: 200, body: { ok: true, ...detail } };
      }
      if (method === "PATCH") {
        const body = await request.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
        const updated = await deps.store.updateBlueprint(id, body, {
          acknowledgeWarnings: extractAcknowledgeFlag(body),
        });
        return { status: 200, body: { ok: true, ...updated } };
      }
      if (method === "DELETE") {
        const deleted = await deps.store.deleteBlueprint(id);
        return { status: 200, body: { ok: true, ...deleted } };
      }
    }

    return {
      status: 404,
      body: { ok: false, error: "template_route_not_found", message: "找不到对应的模板库接口" },
    };
  } catch (error) {
    return toErrorResponse(error);
  }
}
