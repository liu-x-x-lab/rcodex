import { ModelGroupConflictError, type TaskBotModelGroupService } from "./taskbot-model-group-service.js";
import { TASKBOT_MODEL_GROUP_BATCH_MAX_BODY_BYTES } from "./taskbot-model-group-types.js";
import { TaskBotValidationError } from "./taskbot-types.js";

export interface TaskBotModelGroupRouteRequest {
  method: string;
  pathname: string;
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TaskBotValidationError("请求体必须为 JSON 对象", "taskbot_invalid_json", 400);
  }
  return value as Record<string, unknown>;
}

function membershipBody(value: unknown) {
  const body = record(value);
  for (const key of ["allowTransfer", "transferFromOtherGroups"]) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") {
      throw new TaskBotValidationError("跨组迁移授权必须为布尔值", "model_group_invalid_transfer", 400);
    }
  }
  return body;
}

function response(error: unknown): { status: number; body: unknown } {
  if (error instanceof ModelGroupConflictError) {
    return { status: error.statusCode, body: { ok: false, error: error.code, message: error.message, ...error.details } };
  }
  if (error instanceof TaskBotValidationError) {
    return { status: error.statusCode, body: { ok: false, error: error.code, message: error.message } };
  }
  if (error instanceof URIError) {
    return { status: 400, body: { ok: false, error: "taskbot_invalid_uri", message: "请求路径编码不正确" } };
  }
  const code = error instanceof Error ? error.message : "";
  if (code === "invalid_json_body") {
    return { status: 400, body: { ok: false, error: code, message: "请求体不是合法的 JSON" } };
  }
  if (code === "request_body_too_large") {
    return { status: 413, body: { ok: false, error: code, message: "请求内容超出大小上限" } };
  }
  return { status: 500, body: { ok: false, error: "model_group_internal_error", message: "模型分组处理失败" } };
}

export async function handleTaskBotModelGroupRoute(
  request: TaskBotModelGroupRouteRequest,
  service: TaskBotModelGroupService,
): Promise<{ status: number; body: unknown } | undefined> {
  const { method, pathname } = request;
  if (pathname !== "/taskbots/model-groups" && !pathname.startsWith("/taskbots/model-groups/")) return undefined;
  if (!request.authorized) return { status: 401, body: { ok: false, error: "unauthorized", message: "缺少有效认证信息" } };

  try {
    if (pathname === "/taskbots/model-groups") {
      if (method === "GET") return { status: 200, body: { ok: true, groups: await service.list() } };
      if (method === "POST") {
        const body = membershipBody(await request.readBody(32 * 1024));
        const result = await service.create(body as never);
        return { status: 201, body: { ok: true, ...result } };
      }
      return undefined;
    }

    // 批量换源必须在 /:id 动态路由之前匹配，避免 batch-switch 被当作分组 ID。
    if (pathname === "/taskbots/model-groups/batch-switch") {
      if (method === "POST") {
        const body = record(await request.readBody(TASKBOT_MODEL_GROUP_BATCH_MAX_BODY_BYTES));
        return { status: 200, body: await service.batchSwitch(body as never) };
      }
      return undefined;
    }

    const match = pathname.match(/^\/taskbots\/model-groups\/([^/]+)(?:\/(members|switch-preview|switch))?$/);
    if (!match) return undefined;
    const id = decodeURIComponent(match[1]!);
    const suffix = match[2];
    if (!suffix && method === "PATCH") {
      const body = membershipBody(await request.readBody(32 * 1024));
      return { status: 200, body: { ok: true, ...(await service.update(id, body)) } };
    }
    if (!suffix && method === "DELETE") {
      return { status: 200, body: { ok: true, ...(await service.delete(id)) } };
    }
    if (suffix === "members" && method === "PUT") {
      const body = membershipBody(await request.readBody(32 * 1024));
      return { status: 200, body: { ok: true, ...(await service.updateMembers(id, body)) } };
    }
    if (suffix === "switch-preview" && method === "POST") {
      const body = record(await request.readBody(16 * 1024));
      return { status: 200, body: { ok: true, ...(await service.switchPreview(id, body as never)) } };
    }
    if (suffix === "switch" && method === "POST") {
      const body = record(await request.readBody(16 * 1024));
      return { status: 200, body: { ok: true, ...(await service.switch(id, body as never)) } };
    }
    return undefined;
  } catch (error) {
    return response(error);
  }
}
