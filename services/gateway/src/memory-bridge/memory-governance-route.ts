import type { MemoryProposalKind, MemoryScope } from "./memory-bridge-types.js";
import type { MemoryBridgeService } from "./memory-bridge-service.js";
import type { MemoryGovernanceService } from "./memory-governance-service.js";
import {
  MemoryGovernanceError,
  type ConstitutionTargetType,
  type MemoryEntryCategoryFilter,
  type MemoryEntryStatusFilter,
  type MemoryGovernanceSearchMode,
  type MemoryGovernanceSortMode,
} from "./memory-governance-types.js";

export interface MemoryGovernanceRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface MemoryGovernanceRouteResponse {
  statusCode: number;
  body: unknown;
}

const VALID_SCOPES = new Set<string>(["project", "group", "bot_project", "bot_global", "user"]);
const VALID_KINDS = new Set<string>(["digest", "decision", "pitfall", "convention", "experience", "rule", "preference"]);
const VALID_CATEGORIES = new Set<string>(["all", "decisions_pitfalls", "digests", "conventions", "experiences", "rules", "preferences"]);
const VALID_STATUS_FILTERS = new Set<string>(["active", "pinned", "stale", "superseded", "forgotten", "trash"]);
const VALID_PROPOSAL_TYPES = new Set<string>(["bot_soul", "bot_skill", "bot_global_promotion", "pinned_override", "project_constitution"]);

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MemoryGovernanceError("请求体必须为合法 JSON 对象", "memory_invalid_params", 400);
  }
  return value as Record<string, unknown>;
}

function validateProjectFilter(body: Record<string,unknown>) {
  if (body.projectId !== undefined && (typeof body.projectId !== "string" || !body.projectId.trim())) {
    throw new MemoryGovernanceError("projectId 必须为非空字符串", "memory_invalid_params", 400);
  }
}

function optionalInt(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new MemoryGovernanceError("分页数量参数格式不正确", "memory_invalid_params", 400);
  }
  return Math.trunc(num);
}

function requiredVersion(val: unknown): number {
  if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1) {
    throw new MemoryGovernanceError("缺少合法的乐观锁 version 版本号", "memory_invalid_params", 400);
  }
  return val;
}

function stringList(val: unknown, max = 50): string[] {
  if (!Array.isArray(val)) {
    throw new MemoryGovernanceError("entryIds 必须为字符串数组", "memory_invalid_params", 400);
  }
  const items = val.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((s) => s.trim());
  if (items.length > max) {
    throw new MemoryGovernanceError(`单批操作条目不能超过 ${max} 条`, "batch_limit_exceeded", 400);
  }
  return items;
}

/**
 * 记忆共治中心 `/memory/v2/*` 全量 HTTP 路由处理器。
 */
export async function handleMemoryGovernanceRoute(
  request: MemoryGovernanceRouteRequest,
  service?: MemoryGovernanceService,
  bridge?: MemoryBridgeService,
): Promise<MemoryGovernanceRouteResponse | undefined> {
  const { pathname, method, searchParams } = request;
  if (pathname !== "/memory/status" && pathname !== "/memory/v2" && !pathname.startsWith("/memory/v2/")) {
    return undefined;
  }

  if (!request.authorized) {
    return {
      statusCode: 401,
      body: { error: "unauthorized", message: "缺少有效认证信息" },
    };
  }

  if (!service || !bridge) {
    return {
      statusCode: 503,
      body: { error: "memory_engine_degraded", message: "记忆共治服务尚未初始化" },
    };
  }

  try {
    if (method !== "GET" && /^\/memory\/v2\/(auto-govern|dream|conflicts|stale|proposals|trash|legacy-migration|legacy-templates|entries\/by-uri\/mark-stale)(?:\/|$)/.test(pathname)
        && bridge.getActiveEngineMode() === "openviking_native") {
      return { statusCode: 409, body: { error: "openviking_native_managed", message: "当前由 OpenViking 托管记忆，本地治理已停用" } };
    }
    if (pathname === "/memory/v2/local-to-ov/preview" && method === "GET") {
      return { statusCode: 200, body: await bridge.localToOv.preview() };
    }
    if (pathname === "/memory/v2/local-to-ov/start" && method === "POST") {
      const body = asRecord((await request.readBody(4096)) ?? {});
      if (body.retryFailedOnly !== undefined && typeof body.retryFailedOnly !== "boolean") {
        throw new MemoryGovernanceError("重试参数无效", "memory_invalid_params", 400);
      }
      return { statusCode: 200, body: { job: bridge.localToOv.start(body.retryFailedOnly === true) } };
    }
    if (pathname === "/memory/v2/local-to-ov/cancel" && method === "POST") {
      return { statusCode: 200, body: { job: bridge.localToOv.cancel() } };
    }

    if ((pathname === "/memory/status" || pathname === "/memory/v2/status") && method === "GET") {
      return { statusCode: 200, body: await service.getStatus() };
    }

    if (pathname === "/memory/v2/health/probe" && method === "POST") {
      return { statusCode: 200, body: await service.probeHealth() };
    }

    if (pathname === "/memory/v2/entries") {
      if (method === "GET") {
        const rawScope = searchParams.get("scope") || "all";
        if (rawScope !== "all" && !VALID_SCOPES.has(rawScope)) {
          throw new MemoryGovernanceError("记忆域 scope 参数不合法", "memory_invalid_params", 400);
        }
        const rawCategory = searchParams.get("category") || "all";
        if (!VALID_CATEGORIES.has(rawCategory)) {
          throw new MemoryGovernanceError("分类参数不合法", "memory_invalid_params", 400);
        }
        const rawStatus = searchParams.get("status") || "active";
        if (!VALID_STATUS_FILTERS.has(rawStatus)) {
          throw new MemoryGovernanceError("状态筛选参数不合法", "memory_invalid_params", 400);
        }
        const rawSubScope = searchParams.get("botSubScope");
        if (rawSubScope && rawSubScope !== "project" && rawSubScope !== "global") {
          throw new MemoryGovernanceError("botSubScope 仅支持 project 或 global", "memory_invalid_params", 400);
        }
        const rawSearchMode = searchParams.get("searchMode") || "auto";
        if (!["auto", "semantic", "keyword"].includes(rawSearchMode)) {
          throw new MemoryGovernanceError("searchMode 参数不合法", "memory_invalid_params", 400);
        }
        const rawSort = searchParams.get("sort");
        if (rawSort && !["updated_desc", "hits_desc", "reads_desc", "relevance"].includes(rawSort)) {
          throw new MemoryGovernanceError("sort 参数不合法", "memory_invalid_params", 400);
        }

        const result = await service.listEntries({
          scope: rawScope as MemoryScope | "all",
          projectId: searchParams.get("projectId") || undefined,
          groupId: searchParams.get("groupId") || undefined,
          botId: searchParams.get("botId") || undefined,
          botSubScope: (rawSubScope as "project" | "global" | null) || undefined,
          category: rawCategory as MemoryEntryCategoryFilter,
          status: rawStatus as MemoryEntryStatusFilter,
          query: searchParams.get("query") || undefined,
          searchMode: rawSearchMode as MemoryGovernanceSearchMode,
          sort: (rawSort as MemoryGovernanceSortMode | null) || undefined,
          cursor: searchParams.get("cursor") || undefined,
          limit: optionalInt(searchParams.get("limit")),
        });
        return { statusCode: 200, body: result };
      }

      if (method === "POST") {
        const body = asRecord(await request.readBody(64 * 1024));
        const scope = typeof body.scope === "string" ? body.scope : "";
        if (!VALID_SCOPES.has(scope)) {
          throw new MemoryGovernanceError("请提供合法的目标记忆域 scope", "memory_invalid_params", 400);
        }
        const kind = typeof body.kind === "string" ? body.kind : undefined;
        if (kind && !VALID_KINDS.has(kind)) {
          throw new MemoryGovernanceError("记忆类型 kind 不合法", "memory_invalid_params", 400);
        }
        const title = typeof body.title === "string" ? body.title : "";
        const content = typeof body.content === "string" ? body.content : "";
        if (!title.trim() || !content.trim()) {
          throw new MemoryGovernanceError("标题与正文不能为空", "memory_invalid_params", 400);
        }
        const res = await service.createEntry({
          title,
          content,
          scope: scope as MemoryScope,
          kind: kind as MemoryProposalKind | undefined,
          projectId: typeof body.projectId === "string" ? body.projectId : undefined,
          groupId: typeof body.groupId === "string" ? body.groupId : undefined,
          botId: typeof body.botId === "string" ? body.botId : undefined,
          pinned: body.pinned === true,
          relatedPaths: Array.isArray(body.relatedPaths)
            ? body.relatedPaths.filter((p): p is string => typeof p === "string").slice(0, 12)
            : undefined,
          sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : undefined,
          sourceCommit: typeof body.sourceCommit === "string" ? body.sourceCommit : undefined,
          forceCreate: body.forceCreate === true,
        });
        return {
          statusCode: 201,
          body: {
            ...(res.conflictId ? { status: "conflict_detected" } : { status: "created" }),
            ...res,
          },
        };
      }
    }

    if (pathname === "/memory/v2/entries/batch-forget" && method === "POST") {
      const body = asRecord(await request.readBody(32 * 1024));
      const entryIds = stringList(body.entryIds, 20);
      if (entryIds.length === 0) {
        throw new MemoryGovernanceError("entryIds 不能为空", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.batchForget({
          entryIds,
          reason: typeof body.reason === "string" ? body.reason : undefined,
          confirmPinned: body.confirmPinned === true,
        }),
      };
    }

    if (pathname === "/memory/v2/entries/batch-restore" && method === "POST") {
      const body = asRecord(await request.readBody(32 * 1024));
      const entryIds = stringList(body.entryIds, 20);
      if (entryIds.length === 0) {
        throw new MemoryGovernanceError("entryIds 不能为空", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.batchRestore({ entryIds }),
      };
    }

    if (pathname === "/memory/v2/entries/by-uri/mark-stale" && method === "POST") {
      const body = asRecord(await request.readBody(16 * 1024));
      const uri = typeof body.uri === "string" ? body.uri.trim() : "";
      if (!uri) {
        throw new MemoryGovernanceError("必须提供目标 uri", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.markStale({
          uri,
          reason: typeof body.reason === "string" ? body.reason : undefined,
          version: typeof body.version === "number" ? body.version : undefined,
        }),
      };
    }

    const contentMatch = pathname.match(/^\/memory\/v2\/entries\/([^/]+)\/content$/);
    if (contentMatch && method === "GET") {
      const id = decodeURIComponent(contentMatch[1]!);
      const levelRaw = searchParams.get("level") || "overview";
      if (levelRaw !== "abstract" && levelRaw !== "overview" && levelRaw !== "full") {
        throw new MemoryGovernanceError("level 仅支持 abstract | overview | full", "memory_invalid_params", 400);
      }
      return { statusCode: 200, body: await service.getEntryContent(id, levelRaw) };
    }

    const entryActionMatch = pathname.match(
      /^\/memory\/v2\/entries\/([^/]+)\/(pin|forget|restore|refresh-baseline|mark-stale|applicability)$/,
    );
    if (entryActionMatch && method === "POST") {
      const id = decodeURIComponent(entryActionMatch[1]!);
      const action = entryActionMatch[2]!;
      const body = asRecord(await request.readBody(32 * 1024).catch(() => ({})));
      if (action === "pin") {
        if (typeof body.pinned !== "boolean") {
          throw new MemoryGovernanceError("pinned 必须为布尔值", "memory_invalid_params", 400);
        }
        return {
          statusCode: 200,
          body: await service.pinEntry(id, { pinned: body.pinned, version: requiredVersion(body.version) }),
        };
      }
      if (action === "forget") {
        return {
          statusCode: 200,
          body: await service.forgetEntry(id, {
            version: requiredVersion(body.version),
            reason: typeof body.reason === "string" ? body.reason : undefined,
            confirmPinned: body.confirmPinned === true,
            recordFingerprint: body.recordFingerprint !== false,
          }),
        };
      }
      if (action === "restore") {
        return { statusCode: 200, body: await service.restoreEntry(id) };
      }
      if (action === "refresh-baseline") {
        return {
          statusCode: 200,
          body: await service.refreshBaseline(id, { version: requiredVersion(body.version) }),
        };
      }
      if (action === "applicability") {
        const rawApp = body.applicability;
        if (rawApp !== null && (!rawApp || typeof rawApp !== "object" || Array.isArray(rawApp))) {
          throw new MemoryGovernanceError("applicability 必须为对象或 null", "memory_invalid_params", 400);
        }
        const appObj = rawApp as Record<string, unknown> | null;
        if (appObj && appObj.mode !== "always" && appObj.mode !== "conditional") {
          throw new MemoryGovernanceError("applicability.mode 仅支持 always | conditional", "memory_invalid_params", 400);
        }
        return {
          statusCode: 200,
          body: await service.updateApplicability(id, {
            applicability: appObj as unknown as import("./memory-governance-types.js").MemoryRuleApplicability | null,
            version: requiredVersion(body.version),
          }),
        };
      }
      return {
        statusCode: 200,
        body: await service.markStale({
          id,
          reason: typeof body.reason === "string" ? body.reason : undefined,
          version: typeof body.version === "number" ? body.version : undefined,
        }),
      };
    }

    const entryRootMatch = pathname.match(/^\/memory\/v2\/entries\/([^/]+)$/);
    if (entryRootMatch) {
      const id = decodeURIComponent(entryRootMatch[1]!);
      if (method === "PATCH") {
        const body = asRecord(await request.readBody(64 * 1024));
        const targetScope = typeof body.targetScope === "string" ? body.targetScope : undefined;
        if (targetScope && !VALID_SCOPES.has(targetScope)) {
          throw new MemoryGovernanceError("目标域 targetScope 不合法", "memory_invalid_params", 400);
        }
        return {
          statusCode: 200,
          body: await service.patchEntry(id, {
            version: requiredVersion(body.version),
            ...(typeof body.title === "string" ? { title: body.title } : {}),
            ...(typeof body.content === "string" ? { content: body.content } : {}),
            ...(Array.isArray(body.relatedPaths)
              ? { relatedPaths: body.relatedPaths.filter((p): p is string => typeof p === "string") }
              : {}),
            ...(typeof body.refreshBaseline === "boolean" ? { refreshBaseline: body.refreshBaseline } : {}),
            ...(targetScope ? { targetScope: targetScope as MemoryScope } : {}),
            ...(typeof body.targetProjectId === "string" || body.targetProjectId === null
              ? { targetProjectId: body.targetProjectId ?? "" }
              : {}),
            ...(typeof body.targetGroupId === "string" || body.targetGroupId === null
              ? { targetGroupId: body.targetGroupId ?? "" }
              : {}),
            ...(typeof body.targetBotId === "string" || body.targetBotId === null
              ? { targetBotId: body.targetBotId ?? "" }
              : {}),
            confirmPinned: body.confirmPinned === true,
          }),
        };
      }
      if (method === "DELETE") {
        if (searchParams.get("permanent") !== "true") {
          throw new MemoryGovernanceError("永久删除必须显式传入 permanent=true", "memory_invalid_params", 400);
        }
        const body = asRecord(await request.readBody(16 * 1024));
        return {
          statusCode: 200,
          body: await service.permanentDeleteEntry(id, {
            confirmed: body.confirmed === true,
            clearFingerprint: body.clearFingerprint === true,
          }),
        };
      }
    }

    if (pathname === "/memory/v2/trash/purge" && method === "POST") {
      const body = asRecord(await request.readBody(16 * 1024).catch(() => ({})));
      const mode = body.mode === "all" ? "all" : "expired_only";
      return {
        statusCode: 200,
        body: await service.purgeTrash({ mode, confirmed: body.confirmed === true }),
      };
    }

    if (pathname === "/memory/v2/proposals") {
      if (method === "GET") {
        const status = (searchParams.get("status") || "pending_approval") as
          | "pending_approval"
          | "approved"
          | "rejected"
          | "reverted"
          | "all";
        const targetType = searchParams.get("targetType") || undefined;
        if (targetType && !VALID_PROPOSAL_TYPES.has(targetType)) {
          throw new MemoryGovernanceError("targetType 参数不合法", "memory_invalid_params", 400);
        }
        return {
          statusCode: 200,
          body: await service.listProposals({
            status,
            targetType: targetType as ConstitutionTargetType | undefined,
            botId: searchParams.get("botId") || undefined,
            projectId: searchParams.get("projectId") || undefined,
            cursor: searchParams.get("cursor") || undefined,
            limit: optionalInt(searchParams.get("limit")),
          }),
        };
      }
      if (method === "POST") {
        const body = asRecord(await request.readBody(64 * 1024));
        const targetType = typeof body.targetType === "string" ? body.targetType : "";
        if (!VALID_PROPOSAL_TYPES.has(targetType)) {
          throw new MemoryGovernanceError("targetType 参数不合法", "memory_invalid_params", 400);
        }
        const scopeCtxRaw = (body.scopeContext && typeof body.scopeContext === "object"
          ? body.scopeContext
          : body) as Record<string, unknown>;
        const proposal = await bridge.constitutionApplier.createProposal({
          targetType: targetType as ConstitutionTargetType,
          title: typeof body.title === "string" ? body.title : "",
          content: typeof body.content === "string" ? body.content : undefined,
          kind: (typeof body.kind === "string" && VALID_KINDS.has(body.kind)
            ? body.kind
            : undefined) as MemoryProposalKind | undefined,
          scopeContext: {
            ...(typeof scopeCtxRaw.projectId === "string" ? { projectId: scopeCtxRaw.projectId } : {}),
            ...(typeof scopeCtxRaw.botId === "string" ? { botId: scopeCtxRaw.botId } : {}),
            ...(typeof scopeCtxRaw.groupId === "string" ? { groupId: scopeCtxRaw.groupId } : {}),
          },
          targetUri: typeof body.targetUri === "string" ? body.targetUri : undefined,
          targetFilePath: typeof body.targetFilePath === "string" ? body.targetFilePath : undefined,
          sourceEntryId: typeof body.sourceEntryId === "string" ? body.sourceEntryId : undefined,
          rationale: typeof body.rationale === "string" ? body.rationale : undefined,
        });
        return { statusCode: 201, body: { proposal } };
      }
    }

    const proposalDecisionMatch = pathname.match(/^\/memory\/v2\/proposals\/([^/]+)\/decision$/);
    if (proposalDecisionMatch && method === "POST") {
      const id = decodeURIComponent(proposalDecisionMatch[1]!);
      const body = asRecord(await request.readBody(64 * 1024));
      if (body.decision !== "approve" && body.decision !== "edit_approve" && body.decision !== "reject") {
        throw new MemoryGovernanceError("decision 仅支持 approve | edit_approve | reject", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await bridge.constitutionApplier.decideProposal(id, {
          decision: body.decision,
          editedTitle: typeof body.editedTitle === "string" ? body.editedTitle : undefined,
          editedContent: typeof body.editedContent === "string" ? body.editedContent : undefined,
          expectedBeforeHash: typeof body.expectedBeforeHash === "string" ? body.expectedBeforeHash : undefined,
          blockSimilar: body.blockSimilar !== false,
          rejectReason: typeof body.rejectReason === "string" ? body.rejectReason : undefined,
        }),
      };
    }

    const proposalRevertMatch = pathname.match(/^\/memory\/v2\/proposals\/([^/]+)\/revert$/);
    if (proposalRevertMatch && method === "POST") {
      const id = decodeURIComponent(proposalRevertMatch[1]!);
      const body = asRecord(await request.readBody(16 * 1024));
      const rollbackToken = typeof body.rollbackToken === "string" ? body.rollbackToken.trim() : "";
      if (!rollbackToken) {
        throw new MemoryGovernanceError("必须提供 rollbackToken", "memory_invalid_params", 400);
      }
      return { statusCode: 200, body: await bridge.constitutionApplier.revertProposal(id, rollbackToken) };
    }

    if (pathname === "/memory/v2/auto-govern" && method === "POST") {
      const body = asRecord((await request.readBody(16 * 1024)) ?? {});
      if (body.cleanupOnly !== undefined && typeof body.cleanupOnly !== "boolean") {
        throw new MemoryGovernanceError("cleanupOnly 必须为布尔值", "memory_invalid_params", 400);
      }
      validateProjectFilter(body);
      const clampLimit = (v: unknown, max: number): number | undefined => {
        if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
        return Math.max(0, Math.min(max, Math.trunc(v)));
      };
      return {
        statusCode: 200,
        body: await bridge.autoGovernor.runAll({
          projectId: typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : undefined,
          cleanupOnly: body.cleanupOnly === true,
          maxConflictLlm: clampLimit(body.maxConflictLlm, 50),
          maxStaleLlm: clampLimit(body.maxStaleLlm, 50),
        }),
      };
    }

    if (pathname === "/memory/v2/stale" && method === "GET") {
      return {
        statusCode: 200,
        body: await service.listStale({
          projectId: searchParams.get("projectId") || undefined,
          cursor: searchParams.get("cursor") || undefined,
          limit: optionalInt(searchParams.get("limit")),
        }),
      };
    }

    if (pathname === "/memory/v2/stale/batch" && method === "POST") {
      const body = asRecord(await request.readBody(32 * 1024));
      if (body.action !== "refresh_baseline" && body.action !== "forget") {
        throw new MemoryGovernanceError("action 仅支持 refresh_baseline | forget", "memory_invalid_params", 400);
      }
      const entryIds = stringList(body.entryIds, 50);
      if (entryIds.length === 0) {
        throw new MemoryGovernanceError("entryIds 不能为空", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.batchStale({
          action: body.action,
          entryIds,
          confirmPinned: body.confirmPinned === true,
        }),
      };
    }

    if (pathname === "/memory/v2/conflicts" && method === "GET") {
      const rawStatus = searchParams.get("status") || "open";
      if (!["open", "resolved", "all"].includes(rawStatus)) {
        throw new MemoryGovernanceError("status 仅支持 open | resolved | all", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.listConflicts({
          status: rawStatus as "open" | "resolved" | "all",
          projectId: searchParams.get("projectId") || undefined,
          cursor: searchParams.get("cursor") || undefined,
          limit: optionalInt(searchParams.get("limit")),
        }),
      };
    }

    if (pathname === "/memory/v2/conflicts/batch" && method === "POST") {
      const body = asRecord(await request.readBody(32 * 1024));
      validateProjectFilter(body);
      const { action, conflictIds } = body;
      if (action !== "keep_old" && action !== "keep_new" && action !== "keep_both") {
        throw new MemoryGovernanceError("无效的冲突处理方式", "memory_invalid_params", 400);
      }
      for (const field of ["applyToAllOpen","blockIncomingSimilar","confirmOverridePinned"]) {
        if (body[field] !== undefined && typeof body[field] !== "boolean") {
          throw new MemoryGovernanceError(field + " 必须为布尔值", "memory_invalid_params", 400);
        }
      }
      if (conflictIds !== undefined && (!Array.isArray(conflictIds)
        || conflictIds.some(id => typeof id !== "string" || !id.trim()))) {
        throw new MemoryGovernanceError("conflictIds 必须为非空字符串数组", "memory_invalid_params", 400);
      }
      return { statusCode:200, body:await service.batchResolveConflicts({
        action, conflictIds:conflictIds?.map(id => id.trim()), applyToAllOpen:body.applyToAllOpen === true,
        projectId:typeof body.projectId === "string" ? body.projectId.trim() : undefined,
        blockIncomingSimilar:body.blockIncomingSimilar === true, confirmOverridePinned:body.confirmOverridePinned === true,
      }) };
    }

    const conflictResolveMatch = pathname.match(/^\/memory\/v2\/conflicts\/([^/]+)\/resolve$/);
    if (conflictResolveMatch && method === "POST") {
      const id = decodeURIComponent(conflictResolveMatch[1]!);
      const body = asRecord(await request.readBody(64 * 1024));
      if (body.strategy !== "keep_new" && body.strategy !== "keep_old" && body.strategy !== "keep_both" && body.strategy !== "merge") {
        throw new MemoryGovernanceError("strategy 仅支持 keep_new | keep_old | keep_both | merge", "memory_invalid_params", 400);
      }
      return {
        statusCode: 200,
        body: await service.resolveConflict(id, {
          strategy: body.strategy,
          expectedExistingVersion: requiredVersion(body.expectedExistingVersion),
          mergedTitle: typeof body.mergedTitle === "string" ? body.mergedTitle : undefined,
          mergedContent: typeof body.mergedContent === "string" ? body.mergedContent : undefined,
          blockIncomingSimilar: body.blockIncomingSimilar !== false,
          confirmOverridePinned: body.confirmOverridePinned === true,
        }),
      };
    }

    const repoMapSyncMatch = pathname.match(/^\/memory\/v2\/repo-map\/([^/]+)\/sync$/);
    if (repoMapSyncMatch && method === "POST") {
      const projectId = decodeURIComponent(repoMapSyncMatch[1]!);
      const rawBody = await request.readBody(16 * 1024).catch(() => ({}));
      const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      return await service.syncRepoMap(projectId, { forceFull: body.forceFull === true });
    }

    const repoMapGetMatch = pathname.match(/^\/memory\/v2\/repo-map\/([^/]+)$/);
    if (repoMapGetMatch && method === "GET") {
      const projectId = decodeURIComponent(repoMapGetMatch[1]!);
      const moduleSlug = searchParams.get("moduleSlug") || undefined;
      return { statusCode: 200, body: await service.getRepoMap(projectId, moduleSlug) };
    }

    if (pathname === "/memory/v2/chat/remember" && method === "POST") {
      const body = asRecord(await request.readBody(32 * 1024));
      const channel = body.channel === "botgroup" || body.channel === "session" ? body.channel : "session";
      const scope = typeof body.scope === "string" && VALID_SCOPES.has(body.scope)
        ? (body.scope as MemoryScope)
        : undefined;
      return {
        statusCode: 201,
        body: await service.chatRemember({
          channel,
          groupId: typeof body.groupId === "string" ? body.groupId : undefined,
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          messageId: typeof body.messageId === "string" ? body.messageId : undefined,
          botId: typeof body.botId === "string" ? body.botId : undefined,
          projectId: typeof body.projectId === "string" ? body.projectId : undefined,
          rawText: typeof body.rawText === "string" ? body.rawText : "",
          title: typeof body.title === "string" ? body.title : undefined,
          scope,
          pinned: body.pinned === true,
        }),
      };
    }

    if (pathname === "/memory/v2/chat/forget-candidates" && method === "POST") {
      const body = asRecord(await request.readBody(16 * 1024));
      const channel = body.channel === "botgroup" || body.channel === "session" ? body.channel : "session";
      return {
        statusCode: 200,
        body: await service.chatForgetCandidates({
          channel,
          groupId: typeof body.groupId === "string" ? body.groupId : undefined,
          sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
          botId: typeof body.botId === "string" ? body.botId : undefined,
          projectId: typeof body.projectId === "string" ? body.projectId : undefined,
          query: typeof body.query === "string" ? body.query : "",
          limit: typeof body.limit === "number" ? body.limit : undefined,
        }),
      };
    }

    if (pathname === "/memory/v2/legacy-migration/preview" && method === "GET") {
      return { statusCode: 200, body: await service.previewLegacyMigration() };
    }

    if (pathname === "/memory/v2/legacy-migration/run" && method === "POST") {
      return { statusCode: 200, body: await service.runLegacyMigration() };
    }

    if (pathname === "/memory/v2/legacy-templates/preview" && method === "GET") {
      return { statusCode: 200, body: await service.previewLegacyTemplatePollution() };
    }

    if (pathname === "/memory/v2/legacy-templates/cleanup" && method === "POST") {
      const body = asRecord(await request.readBody(8 * 1024));
      return {
        statusCode: 200,
        body: await service.cleanupLegacyTemplatePollution({
          confirmed: body.confirmed === true,
        }),
      };
    }

    if (pathname === "/memory/v2/dream/overview" && method === "GET") {
      const days = optionalInt(searchParams.get("days"));
      return { statusCode: 200, body: await service.getDreamOverview(days) };
    }

    if (pathname === "/memory/v2/dream/runs" && method === "GET") {
      const limit = optionalInt(searchParams.get("limit"));
      const offset = optionalInt(searchParams.get("offset"));
      return { statusCode: 200, body: await service.listDreamRuns(limit, offset) };
    }

    const dreamRunDetailMatch = pathname.match(/^\/memory\/v2\/dream\/runs\/([^/]+)$/);
    if (dreamRunDetailMatch && method === "GET") {
      const runId = decodeURIComponent(dreamRunDetailMatch[1]!);
      return { statusCode: 200, body: await service.getDreamRun(runId) };
    }

    if (pathname === "/memory/v2/dream/run" && method === "POST") {
      const rawBody = await request.readBody(16 * 1024).catch(() => ({}));
      const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      let scope: MemoryScope | undefined;
      if (body.scope !== undefined) {
        if (typeof body.scope !== "string" || !VALID_SCOPES.has(body.scope)) {
          throw new MemoryGovernanceError("记忆域 scope 参数不合法", "memory_invalid_params", 400);
        }
        scope = body.scope as MemoryScope;
      }
      return {
        statusCode: 200,
        body: await service.triggerDreamRun({
          ...(typeof body.dryRun === "boolean" ? { dryRun: body.dryRun } : {}),
          ...(typeof body.maxClusters === "number" ? { maxClusters: body.maxClusters } : {}),
          ...(scope ? { scope } : {}),
        }),
      };
    }

    if (pathname === "/memory/v2/dream/config" && method === "PATCH") {
      const body = asRecord(await request.readBody(16 * 1024));
      return {
        statusCode: 200,
        body: await service.updateDreamConfig(body),
      };
    }

    const dreamMergeRollbackMatch = pathname.match(/^\/memory\/v2\/dream\/merges\/([^/]+)\/rollback$/);
    if (dreamMergeRollbackMatch && method === "POST") {
      const mergeId = decodeURIComponent(dreamMergeRollbackMatch[1]!);
      return { statusCode: 200, body: await service.rollbackDreamMerge(mergeId) };
    }

    const dreamRunRollbackMatch = pathname.match(/^\/memory\/v2\/dream\/runs\/([^/]+)\/rollback$/);
    if (dreamRunRollbackMatch && method === "POST") {
      const runId = decodeURIComponent(dreamRunRollbackMatch[1]!);
      return { statusCode: 200, body: await service.rollbackDreamRun(runId) };
    }

    return {
      statusCode: 404,
      body: { error: "memory_route_not_found", message: "找不到对应的记忆共治接口" },
    };
  } catch (error) {
    if (error instanceof MemoryGovernanceError) {
      return {
        statusCode: error.statusCode,
        body: {
          error: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      };
    }
    if (error instanceof URIError) {
      return {
        statusCode: 400,
        body: { error: "memory_invalid_params", message: "请求路径编码不正确" },
      };
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (msg === "memory_uri_forbidden") {
      return { statusCode: 403, body: { error: "memory_uri_forbidden", message: "记忆 URI 越界访问" } };
    }
    if (msg === "memory_uri_invalid" || msg === "invalid_json_body" || msg === "request_body_too_large") {
      return { statusCode: 400, body: { error: "memory_invalid_params", message: "请求参数或 JSON 格式不正确" } };
    }
    return {
      statusCode: 500,
      body: { error: "memory_engine_degraded", message: msg || "记忆共治请求处理失败" },
    };
  }
}
