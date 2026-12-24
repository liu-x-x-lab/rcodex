import type http from "node:http";
import path from "node:path";
import { AiDraftGenerationError } from "./ai-draft-generator.js";
import { InputRequestError, parseResolveInputBody } from "./structured-input.js";
import {
  extractTaskBotToken,
  TaskBotRateLimiter,
  verifyTaskBotToken,
} from "./taskbot-auth.js";
import {
  saveTaskBotAvatarMedia,
  TASKBOT_AVATAR_UPLOAD_MAX_BODY_BYTES,
} from "./taskbot-avatar-media.js";
import { TASKBOT_PRESET_AVATARS } from "./taskbot-preset-avatars.js";
import type { TaskBotService } from "./taskbot-service.js";
import { handleTaskBotModelGroupRoute } from "./taskbot-model-group-route.js";
import type { TaskBotModelGroupService } from "./taskbot-model-group-service.js";
import type { TemplateApplyService } from "./templates/template-apply-service.js";
import { TemplateValidationError } from "./templates/template-types.js";
import {
  assertValidBotId,
  assertValidTaskId,
  assertValidThreadId,
  TASKBOT_TASK_STATUSES,
  TaskBotValidationError,
  type CreateTaskBotInput,
  type TaskBotTaskRecord,
  type TaskBotTaskSource,
  type TaskBotTaskStatus,
  type UpdateTaskBotInput,
} from "./taskbot-types.js";
import type { SessionAttachment, SessionProvider, SessionReasoningEffort } from "./session.js";

export interface TaskBotRouteResponse {
  status: number;
  body: unknown;
}

export interface TaskBotAdminRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
  signal?: AbortSignal;
}

export interface TaskBotHookRouteRequest {
  rawReq?: http.IncomingMessage;
  method: string;
  pathname: string;
  headers: http.IncomingHttpHeaders;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface TaskBotRouteDeps {
  service: TaskBotService;
  modelGroupService?: TaskBotModelGroupService;
  templateApplyService?: TemplateApplyService;
  validateWorkspacePath?: (workspacePath: string) => void;
  rateLimiter?: TaskBotRateLimiter;
}

const VALID_STATUS_SET = new Set<string>(TASKBOT_TASK_STATUSES);

function asRecord(value: unknown, errorMessage = "请求体必须为 JSON 对象"): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TaskBotValidationError(errorMessage, "taskbot_invalid_json", 400);
  }
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, maxLen = 4_000): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function parseSource(value: unknown): TaskBotTaskSource | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = asRecord(value, "source 字段必须为对象");
  const metadata = raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
    ? (raw.metadata as Record<string, unknown>)
    : undefined;
  return {
    ...(optionalString(raw.channel, 120) ? { channel: optionalString(raw.channel, 120) } : {}),
    ...(optionalString(raw.platform, 80) ? { platform: optionalString(raw.platform, 80) } : {}),
    ...(optionalString(raw.conversationId, 200) ? { conversationId: optionalString(raw.conversationId, 200) } : {}),
    ...(optionalString(raw.conversationTitle, 200) ? { conversationTitle: optionalString(raw.conversationTitle, 200) } : {}),
    ...(optionalString(raw.senderId, 200) ? { senderId: optionalString(raw.senderId, 200) } : {}),
    ...(optionalString(raw.senderName, 160) ? { senderName: optionalString(raw.senderName, 160) } : {}),
    ...(optionalString(raw.messageId, 200) ? { messageId: optionalString(raw.messageId, 200) } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

function toErrorResponse(error: unknown): TaskBotRouteResponse {
  if (error instanceof TemplateValidationError) {
    return { status: error.statusCode, body: error.toResponseBody() };
  }
  if (error instanceof AiDraftGenerationError) {
    return { status: error.statusCode, body: { ok: false, error: error.code, message: error.message } };
  }
  if (error instanceof InputRequestError) {
    return { status: error.statusCode, body: { ok: false, error: error.code, message: error.message } };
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
  if (code === "workspace_not_allowed") {
    return { status: 403, body: { ok: false, error: code, message: "所选工作目录不在 Gateway 允许范围内" } };
  }
  return {
    status: 500,
    body: { ok: false, error: "taskbot_internal_error", message: code || "智能体服务处理失败" },
  };
}

// 外部调用只返回展示字段，避免任务详情和操作回执泄露宿主机路径。
function hookImage({ id, originalName, mimeType, size }: SessionAttachment) {
  return { id, name: originalName, originalName, mimeType, size, sizeBytes: size };
}

function hookTask(task: TaskBotTaskRecord) {
  return task.attachments ? { ...task, attachments: task.attachments.map(hookImage) } : task;
}

/**
 * 开放 Hook 路由（/hooks/taskbots/:botId/...）：
 * 独立使用小助手专属 Scoped Bot Token 认证，不依赖 Gateway 主 authToken，供 Fulcrum 等外部系统接入。
 */
export async function handleTaskBotHookRoute(
  request: TaskBotHookRouteRequest,
  deps: TaskBotRouteDeps,
): Promise<TaskBotRouteResponse | undefined> {
  const { method, pathname } = request;
  if (!pathname.startsWith("/hooks/taskbots/")) return undefined;

  const rest = pathname.slice("/hooks/taskbots/".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0) {
    return { status: 404, body: { ok: false, error: "taskbot_hook_not_found", message: "找不到此智能体 Hook 端点" } };
  }

  try {
    const botId = assertValidBotId(decodeURIComponent(rest.slice(0, slashIdx)));
    const subPath = rest.slice(slashIdx);
    const bot = await deps.service.store.getBot(botId);
    const secrets = bot ? await deps.service.store.getSecrets(botId) : undefined;
    const rawToken = extractTaskBotToken(request.headers);
    if (!bot || !verifyTaskBotToken(rawToken, secrets?.hookTokenHash)) {
      return { status: 401, body: { ok: false, error: "taskbot_unauthorized", message: "智能体 Hook 令牌无效或未授权" } };
    }

    if (method !== "GET" && deps.rateLimiter && !deps.rateLimiter.allow(botId)) {
      return { status: 429, body: { ok: false, error: "taskbot_rate_limited", message: "外部调用频率过高，请稍后重试" } };
    }

    if (subPath === "/attachments" && method === "POST") {
      if (!request.rawReq) throw new TaskBotValidationError("缺少上传流", "taskbot_invalid_multipart", 400);
      const images = await deps.service.uploadHookAttachments(botId, request.rawReq);
      return { status: 200, body: { ok: true, attachments: images.map(hookImage) } };
    }

    if (subPath === "/tasks" && method === "POST") {
      const body = asRecord(await request.readBody(320 * 1024));
      const headerIdempotency = typeof request.headers["idempotency-key"] === "string"
        ? request.headers["idempotency-key"].trim()
        : undefined;
      const result = await deps.service.submitTask(botId, {
        prompt: String(body.prompt ?? ""),
        context: typeof body.context === "string" ? body.context : undefined,
        title: optionalString(body.title, 120),
        mode: body.mode as CreateTaskBotInput["executionMode"],
        trigger: "hook",
        attachmentIds: body.attachmentIds as string[] | undefined,
        idempotencyKey: optionalString(body.idempotencyKey, 128) ?? headerIdempotency,
        source: parseSource(body.source),
        callbackUrl: optionalString(body.callbackUrl, 2048),
      });
      return {
        status: result.idempotent ? 200 : 202,
        body: { ok: true, idempotent: result.idempotent, task: hookTask(result.task) },
      };
    }

    const taskDetailMatch = subPath.match(/^\/tasks\/([^/]+)$/);
    if (taskDetailMatch && method === "GET") {
      const taskId = assertValidTaskId(decodeURIComponent(taskDetailMatch[1]!));
      const task = await deps.service.store.getTaskDetail(botId, taskId);
      if (!task) {
        return { status: 404, body: { ok: false, error: "taskbot_task_not_found", message: "找不到指定的任务单" } };
      }
      return { status: 200, body: { ok: true, task: hookTask(task) } };
    }

    const actionMatch = subPath.match(/^\/tasks\/([^/]+)\/(confirm|revise|cancel)$/);
    if (actionMatch && method === "POST") {
      const taskId = assertValidTaskId(decodeURIComponent(actionMatch[1]!));
      const action = actionMatch[2]!;
      const body = asRecord(await request.readBody(64 * 1024).catch(() => ({})));
      const note = optionalString(body.note, 4_000);
      const operator = optionalString(body.operator, 120);
      if (action === "confirm") {
        const task = await deps.service.confirmTask(botId, taskId, { note, operator });
        return { status: 202, body: { ok: true, task: hookTask(task) } };
      }
      if (action === "revise") {
        const task = await deps.service.reviseTask(botId, taskId, { note: note ?? "", operator });
        return { status: 202, body: { ok: true, task: hookTask(task) } };
      }
      const task = await deps.service.cancelTask(botId, taskId, { note, operator });
      return { status: 200, body: { ok: true, task: hookTask(task) } };
    }

    const approvalMatch = subPath.match(/^\/tasks\/([^/]+)\/approvals\/([^/]+)$/);
    if (approvalMatch && method === "POST") {
      const taskId = assertValidTaskId(decodeURIComponent(approvalMatch[1]!));
      const approvalId = decodeURIComponent(approvalMatch[2]!);
      const body = asRecord(await request.readBody(16 * 1024));
      const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : undefined;
      if (!decision) {
        throw new TaskBotValidationError("decision 仅支持 approved 或 rejected", "taskbot_invalid_decision", 400);
      }
      const result = await deps.service.resolveTaskApproval(
        botId,
        taskId,
        approvalId,
        decision,
        optionalString(body.note, 500),
      );
      return { status: 200, body: { ok: true, ...result, task: hookTask(result.task) } };
    }

    const taskInputResolveMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)\/inputs\/([^/]+)\/resolve$/);
    if (taskInputResolveMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(taskInputResolveMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(taskInputResolveMatch[2]!));
      const requestId = decodeURIComponent(taskInputResolveMatch[3]!);
      const body = asRecord(await request.readBody(128 * 1024));
      const { answers, options } = parseResolveInputBody(body);
      const result = await deps.service.resolveTaskInput(botId, taskId, requestId, answers, options);
      return { status: 200, body: { ok: true, ...result, task: hookTask(result.task) } };
    }

    return { status: 404, body: { ok: false, error: "taskbot_hook_not_found", message: "找不到此智能体 Hook 端点" } };
  } catch (error) {
    const response = toErrorResponse(error);
    return response.status >= 500
      ? { status: 500, body: { ok: false, error: "taskbot_internal_error", message: "智能体服务处理失败" } }
      : response;
  }
}

/** 管理端路由（/taskbots 与 /taskbots/*），需 Gateway 管理员认证，支撑 Console 独立使用与管理。 */
export async function handleTaskBotAdminRoute(
  request: TaskBotAdminRouteRequest,
  deps: TaskBotRouteDeps,
): Promise<TaskBotRouteResponse | undefined> {
  const { method, pathname, searchParams } = request;
  if (pathname !== "/taskbots" && !pathname.startsWith("/taskbots/")) return undefined;
  if (!request.authorized) {
    return { status: 401, body: { ok: false, error: "unauthorized", message: "缺少有效认证信息" } };
  }

  try {
    if (deps.modelGroupService) {
      const modelGroupRoute = await handleTaskBotModelGroupRoute(request, deps.modelGroupService);
      if (modelGroupRoute) return modelGroupRoute;
    }

    if (pathname === "/taskbots") {
      if (method === "GET") {
        const bots = await deps.service.listBotsWithRuntime();
        const decorated = deps.modelGroupService
          ? await deps.modelGroupService.decorateBotViews(bots)
          : bots;
        return { status: 200, body: { ok: true, bots: decorated } };
      }
      if (method === "POST") {
        const body = asRecord(await request.readBody(128 * 1024));
        let createInput = body as unknown as CreateTaskBotInput;
        let missingSkills: string[] | undefined;
        if (
          typeof body.roleTemplateId === "string"
          && body.roleTemplateId.trim()
          && deps.templateApplyService
        ) {
          const prepared = await deps.templateApplyService.prepareTaskBotInputFromRoleTemplate(createInput);
          createInput = prepared.input;
          if (prepared.missingSkills.length > 0) {
            missingSkills = prepared.missingSkills;
          }
        }
        const requestedModelGroupId = typeof body.modelGroupId === "string" ? body.modelGroupId.trim() : undefined;
        if (requestedModelGroupId) delete (createInput as unknown as Record<string, unknown>).modelGroupId;
        const created = await deps.service.store.createBot(createInput, {
          validateWorkspacePath: deps.validateWorkspacePath,
        });
        if (requestedModelGroupId && deps.modelGroupService) {
          try {
            await deps.modelGroupService.updateMembers(requestedModelGroupId, { addBotIds: [created.bot.id] });
          } catch (error) {
            await deps.service.store.deleteBot(created.bot.id).catch(() => undefined);
            throw error;
          }
        }
        await deps.service.refreshBotHeartbeat(created.bot.id);
        const rawBot = (await deps.service.getBotPublicViewWithRuntime(created.bot.id)) ?? created.bot;
        const bot = deps.modelGroupService ? await deps.modelGroupService.decorateBotView(rawBot) : rawBot;
        return {
          status: 201,
          body: {
            ok: true,
            bot,
            hookToken: created.hookToken,
            ...(missingSkills ? { missingSkills } : {}),
          },
        };
      }
    }

    if (pathname === "/taskbots/skills" && method === "GET") {
      const forceRefresh = searchParams.get("refresh") === "1" || searchParams.get("refresh") === "true";
      const skills = await deps.service.listAvailableSkills(forceRefresh);
      return { status: 200, body: { ok: true, skills } };
    }

    if (pathname === "/taskbots/preset-avatars" && method === "GET") {
      return { status: 200, body: { ok: true, avatars: TASKBOT_PRESET_AVATARS } };
    }

    if (pathname === "/taskbots/avatar-media" && method === "POST") {
      const body = asRecord(await request.readBody(TASKBOT_AVATAR_UPLOAD_MAX_BODY_BYTES));
      const saved = await saveTaskBotAvatarMedia(deps.service.store.avatarsDir, {
        dataBase64: body.dataBase64,
        posterBase64: body.posterBase64,
      });
      return { status: 201, body: { ok: true, ...saved } };
    }

    if (pathname === "/taskbots/ai-draft" && method === "POST") {
      const body = asRecord(await request.readBody(64 * 1024));
      const workspacePath = optionalString(body.workspacePath, 1024);
      if (workspacePath) {
        deps.validateWorkspacePath?.(path.normalize(workspacePath));
      }
      const result = await deps.service.generateAiDraft({
        prompt: typeof body.prompt === "string" ? body.prompt : "",
        workspacePath,
        selection: {
          provider: optionalString(body.provider, 80),
          providerConfigId: optionalString(body.providerConfigId, 160),
          model: optionalString(body.model, 160),
          reasoningEffort: optionalString(body.reasoningEffort, 80),
        },
        signal: request.signal,
      });
      return { status: 200, body: result };
    }

    const pinMatch = pathname.match(/^\/taskbots\/([^/]+)\/(pin|unpin)$/);
    if (pinMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(pinMatch[1]!));
      const bot = await deps.service.setBotPinned(botId, pinMatch[2] === "pin");
      return { status: 200, body: { ok: true, bot } };
    }

    const botRootMatch = pathname.match(/^\/taskbots\/([^/]+)$/);
    if (botRootMatch) {
      const botId = assertValidBotId(decodeURIComponent(botRootMatch[1]!));
      if (method === "GET") {
        const rawBot = await deps.service.getBotPublicViewWithRuntime(botId);
        if (!rawBot) return { status: 404, body: { ok: false, error: "taskbot_not_found", message: "找不到指定的智能体" } };
        const bot = deps.modelGroupService ? await deps.modelGroupService.decorateBotView(rawBot) : rawBot;
        return { status: 200, body: { ok: true, bot } };
      }
      if (method === "PUT" || method === "PATCH") {
        const body = asRecord(await request.readBody(128 * 1024));
        const patch = { ...body } as Record<string, unknown>;
        const requestedGroup = patch.modelGroupId;
        const hasModelFields = ["provider", "providerConfigId", "model", "reasoningEffort"].some((key) => patch[key] !== undefined);
        const detachRequested = requestedGroup === null
          || (typeof requestedGroup === "string" && !requestedGroup.trim())
          || (requestedGroup === undefined && patch.detachFromModelGroup === true);
        const expectedGroupId = typeof patch.expectedModelGroupId === "string" && patch.expectedModelGroupId.trim()
          ? patch.expectedModelGroupId.trim()
          : undefined;
        const expectedRevision = patch.expectedModelGroupRevision !== undefined
          ? Number(patch.expectedModelGroupRevision)
          : undefined;
        const expectedSourceRevisions = patch.expectedSourceRevisions;
        delete patch.detachFromModelGroup;
        delete patch.expectedModelGroupId;
        delete patch.expectedModelGroupRevision;
        delete patch.expectedSourceRevisions;

        // 纯局部字段（如 tags）更新不触及模型或巡检配置时，跳过主对话线程同步与巡检调度刷新以降低延迟。
        const touchesModelConfig =
          body.provider !== undefined
          || body.providerConfigId !== undefined
          || body.model !== undefined
          || body.reasoningEffort !== undefined
          || body.modelGroupId !== undefined
          || body.detachFromModelGroup === true;
        const touchesHeartbeat = body.heartbeat !== undefined || body.enabled !== undefined;

        if (deps.modelGroupService && detachRequested) {
          // 脱离分组统一走 modelGroupService.detachBot()，严格遵循「分组锁 → 成员锁」并递增原分组版本。
          await deps.modelGroupService.detachBot(botId, {
            patch: patch as unknown as UpdateTaskBotInput,
            validateWorkspacePath: deps.validateWorkspacePath,
            expectedGroupId,
            expectedRevision,
            syncRuntime: touchesModelConfig,
          });
        } else if (deps.modelGroupService && typeof requestedGroup === "string" && requestedGroup.trim()) {
          await deps.modelGroupService.updateMembers(requestedGroup.trim(), {
            addBotIds: [botId],
            transferFromOtherGroups: true,
            ...(expectedSourceRevisions !== undefined ? { expectedSourceRevisions: expectedSourceRevisions as Record<string, number> } : {}),
          });
          delete patch.modelGroupId;
          for (const key of ["provider", "providerConfigId", "model", "reasoningEffort"]) delete patch[key];
          await deps.service.store.updateBot(botId, patch as unknown as UpdateTaskBotInput, {
            validateWorkspacePath: deps.validateWorkspacePath,
          });
          if (touchesModelConfig) {
            await deps.service.syncPrimaryChatModelConfig(botId);
          }
        } else if (deps.modelGroupService && hasModelFields) {
          await deps.modelGroupService.updateBotWithPolicy(botId, patch as unknown as UpdateTaskBotInput, {
            validateWorkspacePath: deps.validateWorkspacePath,
          });
          if (touchesModelConfig) {
            await deps.service.syncPrimaryChatModelConfig(botId);
          }
        } else {
          if (detachRequested) patch.modelGroupId = null;
          await deps.service.store.updateBot(botId, patch as unknown as UpdateTaskBotInput, {
            validateWorkspacePath: deps.validateWorkspacePath,
          });
          if (touchesModelConfig) {
            await deps.service.syncPrimaryChatModelConfig(botId);
          }
        }
        if (touchesHeartbeat) {
          await deps.service.refreshBotHeartbeat(botId);
        }
        const rawBot = await deps.service.getBotPublicViewWithRuntime(botId);
        const bot = rawBot && deps.modelGroupService ? await deps.modelGroupService.decorateBotView(rawBot) : rawBot;
        return { status: 200, body: { ok: true, bot } };
      }
      if (method === "DELETE") {
        await deps.service.store.deleteBot(botId);
        await deps.service.refreshBotHeartbeat(botId);
        return { status: 200, body: { ok: true } };
      }
    }

    const heartbeatRunMatch = pathname.match(/^\/taskbots\/([^/]+)\/heartbeat\/run-once$/);
    if (heartbeatRunMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(heartbeatRunMatch[1]!));
      const run = await deps.service.runHeartbeatNow(botId);
      const view = await deps.service.getHeartbeatView(botId);
      return { status: 200, body: { ok: true, run, ...view } };
    }

    const heartbeatMatch = pathname.match(/^\/taskbots\/([^/]+)\/heartbeat$/);
    if (heartbeatMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(heartbeatMatch[1]!));
      const view = await deps.service.getHeartbeatView(botId);
      return { status: 200, body: { ok: true, ...view } };
    }

    const worklogsMatch = pathname.match(/^\/taskbots\/([^/]+)\/worklogs$/);
    if (worklogsMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(worklogsMatch[1]!));
      const date = searchParams.get("date") ?? undefined;
      const source = searchParams.get("source") ?? undefined;
      const rawLimit = searchParams.get("limit");
      const limit = rawLimit ? Number(rawLimit) : undefined;
      const result = await deps.service.worklog.queryWorklogs(botId, {
        ...(date ? { date } : {}),
        ...(source ? { source } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      });
      return { status: 200, body: { ok: true, ...result } };
    }

    const filesMatch = pathname.match(/^\/taskbots\/([^/]+)\/files$/);
    if (filesMatch) {
      const botId = assertValidBotId(decodeURIComponent(filesMatch[1]!));
      if (method === "GET") {
        const files = await deps.service.store.readCoreFiles(botId);
        return { status: 200, body: { ok: true, files } };
      }
      if (method === "PUT") {
        const body = asRecord(await request.readBody(128 * 1024));
        const files = await deps.service.store.writeCoreFiles(botId, {
          ...(typeof body.identity === "string" ? { identity: body.identity } : {}),
          ...(typeof body.soul === "string" ? { soul: body.soul } : {}),
          ...(typeof body.memory === "string" ? { memory: body.memory } : {}),
          ...(typeof body.heartbeat === "string" ? { heartbeat: body.heartbeat } : {}),
        });
        return { status: 200, body: { ok: true, files } };
      }
    }

    const dailyMemoryMatch = pathname.match(/^\/taskbots\/([^/]+)\/memory\/daily$/);
    if (dailyMemoryMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(dailyMemoryMatch[1]!));
      const date = searchParams.get("date") ?? "";
      const log = await deps.service.store.readDailyMemoryLog(botId, date);
      return { status: 200, body: { ok: true, log } };
    }

    const extractMemoryMatch = pathname.match(/^\/taskbots\/([^/]+)\/memory\/extract$/);
    if (extractMemoryMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(extractMemoryMatch[1]!));
      const result = await deps.service.extractBotMemory(botId);
      return {
        status: 200,
        body: {
          ok: true,
          addedMemories: result.addedMemories.length,
          appliedPersonaUpdates: result.appliedPersonaUpdates.length,
          usedLlm: result.usedLlm,
          files: result.coreFiles,
        },
      };
    }

    const extractPersonaMatch = pathname.match(/^\/taskbots\/([^/]+)\/persona\/extract$/);
    if (extractPersonaMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(extractPersonaMatch[1]!));
      const result = await deps.service.extractBotPersona(botId);
      return {
        status: 200,
        body: {
          ok: true,
          appliedCount: result.appliedCount,
          usedLlm: result.usedLlm,
          personaState: result.personaState,
          files: result.coreFiles,
        },
      };
    }

    const personaBootstrapMatch = pathname.match(/^\/taskbots\/([^/]+)\/persona\/bootstrap$/);
    if (personaBootstrapMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(personaBootstrapMatch[1]!));
      const body = asRecord(await request.readBody(16 * 1024).catch(() => ({})));
      const action = typeof body.action === "string" ? body.action : "start";
      if (action === "dismiss") {
        const personaState = await deps.service.updatePersonaBootstrapStatus(botId, "dismissed");
        return { status: 200, body: { ok: true, personaState } };
      }
      if (action === "reset") {
        const personaState = await deps.service.updatePersonaBootstrapStatus(botId, "pending");
        return { status: 200, body: { ok: true, personaState } };
      }
      const thread = await deps.service.startPersonaBootstrapChat(botId);
      const personaState = await deps.service.store.readPersonaState(botId);
      return { status: 200, body: { ok: true, thread, personaState } };
    }

    const knowledgeListMatch = pathname.match(/^\/taskbots\/([^/]+)\/knowledge$/);
    if (knowledgeListMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(knowledgeListMatch[1]!));
      await deps.service.store.requireBot(botId);
      const files = await deps.service.store.listKnowledgeFiles(botId);
      return { status: 200, body: { ok: true, files } };
    }

    const knowledgeFileMatch = pathname.match(/^\/taskbots\/([^/]+)\/knowledge\/file$/);
    if (knowledgeFileMatch) {
      const botId = assertValidBotId(decodeURIComponent(knowledgeFileMatch[1]!));
      if (method === "GET") {
        const relPath = searchParams.get("path") ?? "";
        const file = await deps.service.store.readKnowledgeFile(botId, relPath);
        return { status: 200, body: { ok: true, file } };
      }
      if (method === "PUT") {
        const body = asRecord(await request.readBody(640 * 1024));
        const relPath = typeof body.path === "string" ? body.path : "";
        const content = typeof body.content === "string" ? body.content : "";
        const file = await deps.service.store.writeKnowledgeFile(botId, relPath, content);
        return { status: 200, body: { ok: true, file } };
      }
      if (method === "DELETE") {
        const relPath = searchParams.get("path") ?? "";
        await deps.service.store.deleteKnowledgeFile(botId, relPath);
        return { status: 200, body: { ok: true } };
      }
    }

    const rotateMatch = pathname.match(/^\/taskbots\/([^/]+)\/hook-token\/rotate$/);
    if (rotateMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(rotateMatch[1]!));
      const result = await deps.service.store.rotateHookToken(botId);
      return { status: 200, body: { ok: true, bot: result.bot, hookToken: result.token.token } };
    }

    const webhookTestMatch = pathname.match(/^\/taskbots\/([^/]+)\/webhook\/test$/);
    if (webhookTestMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(webhookTestMatch[1]!));
      const body = asRecord(await request.readBody(16 * 1024).catch(() => ({})));
      const delivery = await deps.service.testWebhook(botId, optionalString(body.url, 2048));
      return { status: 200, body: { ok: delivery.ok, delivery } };
    }

    const tasksMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks$/);
    if (tasksMatch) {
      const botId = assertValidBotId(decodeURIComponent(tasksMatch[1]!));
      if (method === "GET") {
        const rawStatus = searchParams.get("status") ?? "";
        if (rawStatus && !VALID_STATUS_SET.has(rawStatus)) {
          throw new TaskBotValidationError("任务状态筛选值不正确", "taskbot_invalid_status", 400);
        }
        const limit = Number(searchParams.get("limit") ?? 20);
        const offset = Number(searchParams.get("offset") ?? 0);
        const page = await deps.service.store.listTasks(botId, {
          status: rawStatus ? (rawStatus as TaskBotTaskStatus) : undefined,
          limit,
          offset,
        });
        return { status: 200, body: { ok: true, ...page } };
      }
      if (method === "POST") {
        const body = asRecord(await request.readBody(320 * 1024));
        const result = await deps.service.submitTask(botId, {
          prompt: String(body.prompt ?? ""),
          context: typeof body.context === "string" ? body.context : undefined,
          title: optionalString(body.title, 120),
          mode: body.mode as CreateTaskBotInput["executionMode"],
          trigger: "console",
          idempotencyKey: optionalString(body.idempotencyKey, 128),
          source: parseSource(body.source),
          callbackUrl: optionalString(body.callbackUrl, 2048),
        });
        return {
          status: result.idempotent ? 200 : 202,
          body: { ok: true, idempotent: result.idempotent, task: result.task },
        };
      }
    }

    const taskDetailMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)$/);
    if (taskDetailMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(taskDetailMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(taskDetailMatch[2]!));
      const task = await deps.service.store.getTaskDetail(botId, taskId);
      if (!task) {
        return { status: 404, body: { ok: false, error: "taskbot_task_not_found", message: "找不到指定的任务单" } };
      }
      return { status: 200, body: { ok: true, task } };
    }

    const taskActionMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)\/(confirm|revise|cancel)$/);
    if (taskActionMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(taskActionMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(taskActionMatch[2]!));
      const action = taskActionMatch[3]!;
      const body = asRecord(await request.readBody(64 * 1024).catch(() => ({})));
      const note = optionalString(body.note, 4_000);
      const operator = optionalString(body.operator, 120) ?? "Console 管理员";
      if (action === "confirm") {
        const task = await deps.service.confirmTask(botId, taskId, { note, operator });
        return { status: 202, body: { ok: true, task } };
      }
      if (action === "revise") {
        const task = await deps.service.reviseTask(botId, taskId, { note: note ?? "", operator });
        return { status: 202, body: { ok: true, task } };
      }
      const task = await deps.service.cancelTask(botId, taskId, { note, operator });
      return { status: 200, body: { ok: true, task } };
    }

    const taskApprovalMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)\/approvals\/([^/]+)$/);
    if (taskApprovalMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(taskApprovalMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(taskApprovalMatch[2]!));
      const approvalId = decodeURIComponent(taskApprovalMatch[3]!);
      const body = asRecord(await request.readBody(16 * 1024));
      const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : undefined;
      if (!decision) {
        throw new TaskBotValidationError("decision 仅支持 approved 或 rejected", "taskbot_invalid_decision", 400);
      }
      const result = await deps.service.resolveTaskApproval(
        botId,
        taskId,
        approvalId,
        decision,
        optionalString(body.note, 500),
      );
      return { status: 200, body: { ok: true, ...result } };
    }

    const taskInputResolveMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)\/inputs\/([^/]+)\/resolve$/);
    if (taskInputResolveMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(taskInputResolveMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(taskInputResolveMatch[2]!));
      const requestId = decodeURIComponent(taskInputResolveMatch[3]!);
      const body = asRecord(await request.readBody(128 * 1024));
      const { answers, options } = parseResolveInputBody(body);
      const result = await deps.service.resolveTaskInput(botId, taskId, requestId, answers, options);
      return { status: 200, body: { ok: true, ...result } };
    }

    const replayMatch = pathname.match(/^\/taskbots\/([^/]+)\/tasks\/([^/]+)\/webhook\/replay$/);
    if (replayMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(replayMatch[1]!));
      const taskId = assertValidTaskId(decodeURIComponent(replayMatch[2]!));
      const delivery = await deps.service.replayTaskWebhook(botId, taskId);
      return { status: 200, body: { ok: delivery.ok, delivery } };
    }

    // 单小助手唯一会话主路由（1 Bot = 1 Session，统一融合普通对话与群任务流转）
    const primaryChatMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat$/);
    if (primaryChatMatch) {
      const botId = assertValidBotId(decodeURIComponent(primaryChatMatch[1]!));
      if (method === "GET") {
        const rawLimit = searchParams.get("limit");
        const parsedLimit = rawLimit ? Number(rawLimit) : undefined;
        const beforeMessageId = searchParams.get("beforeMessageId") ?? undefined;
        const afterMessageId = searchParams.get("afterMessageId") ?? undefined;
        const view = await deps.service.getPrimaryChatView(botId, {
          ...(parsedLimit && Number.isFinite(parsedLimit) ? { limit: parsedLimit } : {}),
          ...(beforeMessageId ? { beforeMessageId } : {}),
          ...(afterMessageId ? { afterMessageId } : {}),
        });
        return {
          status: 200,
          body: {
            ok: true,
            thread: view.thread,
            activeTasks: view.activeTasks,
            ...(view.messagePage ? { messagePage: view.messagePage } : {}),
            ...(view.liveActivity ? { liveActivity: view.liveActivity } : {}),
            ...(view.personaState ? { personaState: view.personaState } : {}),
            ...(view.memoryState ? { memoryState: view.memoryState } : {}),
            ...(view.heartbeatState ? { heartbeatState: view.heartbeatState } : {}),
            ...(view.scheduleSummary ? { scheduleSummary: view.scheduleSummary } : {}),
            ...(view.canSteer !== undefined ? { canSteer: view.canSteer } : {}),
            ...(view.queuedCount !== undefined ? { queuedCount: view.queuedCount } : {}),
            ...(view.queuedMessages ? { queuedMessages: view.queuedMessages } : {}),
          },
        };
      }
      if (method === "DELETE") {
        const thread = await deps.service.clearPrimaryChat(botId);
        return { status: 200, body: { ok: true, thread, activeTasks: [] } };
      }
    }

    const processMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/process$/);
    if (processMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(processMatch[1]!));
      const page = await deps.service.getChatProcess(botId, searchParams.get("turnId") ?? "",
        Number(searchParams.get("after") ?? 0), Number(searchParams.get("limit") ?? 100));
      return { status: 200, body: { ok: true, ...page } };
    }

    const primaryChatProjectsMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/projects$/);
    if (primaryChatProjectsMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatProjectsMatch[1]!));
      const items = await deps.service.listAuthorizedChatProjects(botId);
      return { status: 200, body: { ok: true, items } };
    }

    const primaryChatProjectBindingMatch = pathname.match(
      /^\/taskbots\/([^/]+)\/(?:chat|chats\/([^/]+))\/project-binding$/,
    );
    if (primaryChatProjectBindingMatch && method === "PATCH") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatProjectBindingMatch[1]!));
      const threadId = primaryChatProjectBindingMatch[2]
        ? assertValidThreadId(decodeURIComponent(primaryChatProjectBindingMatch[2]!))
        : undefined;
      const body = asRecord(await request.readBody(32 * 1024));
      const rawMode = body.mode;
      const mode = rawMode === "bind" || rawMode === "clear" || rawMode === "inherit_bot_workspace"
        ? rawMode
        : rawMode === undefined
          ? undefined
          : (() => {
              throw new TaskBotValidationError(
                "mode 仅支持 bind | clear | inherit_bot_workspace",
                "taskbot_invalid_project_binding",
                400,
              );
            })();
      const projectId =
        typeof body.projectId === "string"
          ? body.projectId
          : body.projectId === null
            ? null
            : undefined;
      const result = await deps.service.updateChatProjectBinding(botId, {
        ...(mode !== undefined ? { mode } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        interruptRunning: body.interruptRunning === true,
        ...(threadId ? { threadId } : {}),
      });
      return { status: 200, body: { ok: true, ...result } };
    }

    const dispatchGroupsMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/dispatch-groups$/);
    if (dispatchGroupsMatch && method === "GET") {
      const botId = assertValidBotId(decodeURIComponent(dispatchGroupsMatch[1]!));
      const items = await deps.service.listDispatchGroups(botId);
      return { status: 200, body: { ok: true, items } };
    }

    const dispatchToGroupMatch = pathname.match(
      /^\/taskbots\/([^/]+)\/(?:chat|chats\/([^/]+))\/dispatch-to-group$/,
    );
    if (dispatchToGroupMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(dispatchToGroupMatch[1]!));
      const threadId = dispatchToGroupMatch[2]
        ? assertValidThreadId(decodeURIComponent(dispatchToGroupMatch[2]!))
        : undefined;
      const body = asRecord(await request.readBody(320 * 1024));
      if (body.deliveryMode !== undefined && body.deliveryMode !== "auto" && body.deliveryMode !== "queue") {
        throw new TaskBotValidationError(
          "deliveryMode 仅支持 auto 或 queue",
          "taskbot_group_dispatch_invalid",
          400,
        );
      }
      for (const flag of [body.autoCallback, body.wakeSourceBot]) {
        if (flag !== undefined && typeof flag !== "boolean") {
          throw new TaskBotValidationError("回传开关必须为布尔值", "taskbot_group_dispatch_invalid", 400);
        }
      }
      const result = await deps.service.dispatchChatToGroup(botId, {
        autoCallback: body.autoCallback as boolean | undefined,
        wakeSourceBot: body.wakeSourceBot as boolean | undefined,
        ...(threadId ? { threadId } : {}),
        ...(body.proposalId !== undefined ? { proposalId: String(body.proposalId) } : {}),
        ...(body.groupId !== undefined ? { groupId: String(body.groupId) } : {}),
        ...(body.content !== undefined ? { content: String(body.content) } : {}),
        ...(body.mentions !== undefined ? { mentions: body.mentions } : {}),
        ...(body.attachments !== undefined ? { attachments: body.attachments } : {}),
        ...(body.deliveryMode !== undefined ? { deliveryMode: body.deliveryMode } : {}),
        ...(body.sourceMessageId !== undefined ? { sourceMessageId: String(body.sourceMessageId) } : {}),
        ...(body.idempotencyKey !== undefined ? { idempotencyKey: String(body.idempotencyKey) } : {}),
      });
      return {
        status: result.idempotent ? 200 : 202,
        body: {
          ok: true,
          idempotent: result.idempotent,
          dispatch: result.dispatch,
          ...(result.proposal ? { proposal: result.proposal } : {}),
        },
      };
    }

    const cancelDispatchMatch = pathname.match(
      /^\/taskbots\/([^/]+)\/chat\/group-dispatches\/([^/]+)\/cancel$/,
    );
    if (cancelDispatchMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(cancelDispatchMatch[1]!));
      const proposalId = decodeURIComponent(cancelDispatchMatch[2]!);
      const thread = searchParams.get("threadId");
      const result = await deps.service.cancelGroupDispatchProposal(botId, proposalId,
        thread === null ? undefined : assertValidThreadId(thread));
      return {
        status: 200,
        body: {
          ok: true,
          idempotent: result.idempotent,
          proposal: result.proposal,
        },
      };
    }

    const primaryChatMessagesMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/messages$/);
    if (primaryChatMessagesMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatMessagesMatch[1]!));
      const body = asRecord(await request.readBody(320 * 1024));
      const deliveryMode = body.deliveryMode === "auto" || body.deliveryMode === "steer" || body.deliveryMode === "queue"
        ? body.deliveryMode
        : undefined;
      const result = await deps.service.sendChatMessage(botId, {
        content: String(body.content ?? ""),
        ...(body.attachments !== undefined ? { attachments: body.attachments } : {}),
        ...(deliveryMode ? { deliveryMode } : {}),
        ...(typeof body.provider === "string" && body.provider.trim()
          ? { provider: body.provider.trim() as SessionProvider }
          : {}),
        ...(body.providerConfigId !== undefined
          ? { providerConfigId: typeof body.providerConfigId === "string" ? body.providerConfigId : null }
          : {}),
        ...(body.model !== undefined
          ? { model: typeof body.model === "string" ? body.model : null }
          : {}),
        ...(body.reasoningEffort !== undefined
          ? { reasoningEffort: body.reasoningEffort as SessionReasoningEffort | null }
          : {}),
      });
      return {
        status: 202,
        body: {
          ok: true,
          thread: result.thread,
          deliveredMode: result.deliveredMode,
          steered: result.deliveredMode === "steered",
          queuedCount: result.queuedCount,
        },
      };
    }

    const primaryChatInterruptMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/interrupt$/);
    if (primaryChatInterruptMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatInterruptMatch[1]!));
      const interrupted = await deps.service.interruptChatThread(botId);
      return {
        status: 200,
        body: {
          ok: true,
          thread: interrupted.thread,
          interruptedCount: interrupted.interruptedCount,
          clearedQueueCount: interrupted.clearedQueueCount,
        },
      };
    }

    const primaryChatApprovalMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/approvals\/([^/]+)$/);
    if (primaryChatApprovalMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatApprovalMatch[1]!));
      const approvalId = decodeURIComponent(primaryChatApprovalMatch[2]!);
      const body = asRecord(await request.readBody(16 * 1024));
      const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : undefined;
      if (!decision) {
        throw new TaskBotValidationError("decision 仅支持 approved 或 rejected", "taskbot_invalid_decision", 400);
      }
      const thread = await deps.service.resolveChatApproval(
        botId,
        undefined,
        approvalId,
        decision,
        optionalString(body.note, 500),
      );
      return { status: 200, body: { ok: true, thread } };
    }

    const primaryChatInputResolveMatch = pathname.match(/^\/taskbots\/([^/]+)\/chat\/inputs\/([^/]+)\/resolve$/);
    if (primaryChatInputResolveMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(primaryChatInputResolveMatch[1]!));
      const requestId = decodeURIComponent(primaryChatInputResolveMatch[2]!);
      const body = asRecord(await request.readBody(128 * 1024));
      const { answers, options } = parseResolveInputBody(body);
      const result = await deps.service.resolveChatInput(botId, undefined, requestId, answers, options);
      return { status: 200, body: { ok: true, ...result } };
    }

    const chatsMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats$/);
    if (chatsMatch) {
      const botId = assertValidBotId(decodeURIComponent(chatsMatch[1]!));
      if (method === "GET") {
        const threads = await deps.service.listChatThreads(botId);
        return { status: 200, body: { ok: true, threads } };
      }
      if (method === "POST") {
        const thread = await deps.service.getPrimaryChat(botId);
        return { status: 200, body: { ok: true, thread } };
      }
    }

    const chatThreadMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats\/([^/]+)$/);
    if (chatThreadMatch) {
      const botId = assertValidBotId(decodeURIComponent(chatThreadMatch[1]!));
      assertValidThreadId(decodeURIComponent(chatThreadMatch[2]!));
      if (method === "GET") {
        const thread = await deps.service.getPrimaryChat(botId);
        return { status: 200, body: { ok: true, thread } };
      }
      if (method === "DELETE") {
        const thread = await deps.service.clearPrimaryChat(botId);
        return { status: 200, body: { ok: true, thread } };
      }
    }

    const chatMessagesMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats\/([^/]+)\/messages$/);
    if (chatMessagesMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(chatMessagesMatch[1]!));
      const threadId = assertValidThreadId(decodeURIComponent(chatMessagesMatch[2]!));
      const body = asRecord(await request.readBody(320 * 1024));
      const deliveryMode = body.deliveryMode === "auto" || body.deliveryMode === "steer" || body.deliveryMode === "queue"
        ? body.deliveryMode
        : undefined;
      const result = await deps.service.sendChatMessage(botId, {
        threadId,
        content: String(body.content ?? ""),
        ...(body.attachments !== undefined ? { attachments: body.attachments } : {}),
        ...(deliveryMode ? { deliveryMode } : {}),
        ...(typeof body.provider === "string" && body.provider.trim()
          ? { provider: body.provider.trim() as SessionProvider }
          : {}),
        ...(body.providerConfigId !== undefined
          ? { providerConfigId: typeof body.providerConfigId === "string" ? body.providerConfigId : null }
          : {}),
        ...(body.model !== undefined
          ? { model: typeof body.model === "string" ? body.model : null }
          : {}),
        ...(body.reasoningEffort !== undefined
          ? { reasoningEffort: body.reasoningEffort as SessionReasoningEffort | null }
          : {}),
      });
      return {
        status: 202,
        body: {
          ok: true,
          thread: result.thread,
          deliveredMode: result.deliveredMode,
          steered: result.deliveredMode === "steered",
          queuedCount: result.queuedCount,
        },
      };
    }

    const chatInterruptMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats\/([^/]+)\/interrupt$/);
    if (chatInterruptMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(chatInterruptMatch[1]!));
      const threadId = assertValidThreadId(decodeURIComponent(chatInterruptMatch[2]!));
      const interrupted = await deps.service.interruptChatThread(botId, threadId);
      return {
        status: 200,
        body: {
          ok: true,
          thread: interrupted.thread,
          interruptedCount: interrupted.interruptedCount,
          clearedQueueCount: interrupted.clearedQueueCount,
        },
      };
    }

    const chatApprovalMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats\/([^/]+)\/approvals\/([^/]+)$/);
    if (chatApprovalMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(chatApprovalMatch[1]!));
      const threadId = assertValidThreadId(decodeURIComponent(chatApprovalMatch[2]!));
      const approvalId = decodeURIComponent(chatApprovalMatch[3]!);
      const body = asRecord(await request.readBody(16 * 1024));
      const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : undefined;
      if (!decision) {
        throw new TaskBotValidationError("decision 仅支持 approved 或 rejected", "taskbot_invalid_decision", 400);
      }
      const thread = await deps.service.resolveChatApproval(
        botId,
        threadId,
        approvalId,
        decision,
        optionalString(body.note, 500),
      );
      return { status: 200, body: { ok: true, thread } };
    }

    const chatInputResolveMatch = pathname.match(/^\/taskbots\/([^/]+)\/chats\/([^/]+)\/inputs\/([^/]+)\/resolve$/);
    if (chatInputResolveMatch && method === "POST") {
      const botId = assertValidBotId(decodeURIComponent(chatInputResolveMatch[1]!));
      const threadId = assertValidThreadId(decodeURIComponent(chatInputResolveMatch[2]!));
      const requestId = decodeURIComponent(chatInputResolveMatch[3]!);
      const body = asRecord(await request.readBody(128 * 1024));
      const { answers, options } = parseResolveInputBody(body);
      const result = await deps.service.resolveChatInput(botId, threadId, requestId, answers, options);
      return { status: 200, body: { ok: true, ...result } };
    }

    return { status: 404, body: { ok: false, error: "taskbot_route_not_found", message: "找不到此智能体操作" } };
  } catch (error) {
    return toErrorResponse(error);
  }
}
