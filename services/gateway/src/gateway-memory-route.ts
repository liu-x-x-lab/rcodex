import path from "node:path";
import type { GatewayMemoryService } from "./gateway-memory-service.js";
import type { MemoryJobState, MemoryKind, MemoryScope } from "./gateway-memory-types.js";
import { MemoryValidationError, memoryInteger, memoryRecord, memoryString } from "./gateway-memory-validation.js";
import type { LegacyMemoryMode } from "./memory-bridge/memory-governance-types.js";

interface MemoryRouteInput {
  method: string; pathname: string; searchParams: URLSearchParams; authorized: boolean;
  readBody(): Promise<unknown>;
}
function queryNumber(params: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = params.get(name);
  return raw === null ? fallback : memoryInteger(Number(raw), min, max);
}
export async function handleGatewayMemoryRoute(request: MemoryRouteInput, service: GatewayMemoryService,
  deps: { sessionExists?(id: string): boolean; workspaceAllowed?(value: string): boolean; legacyMode?: LegacyMemoryMode } = {},
): Promise<{ status: number; body: unknown; headers?: Record<string, string> } | undefined> {
  const { pathname, method, searchParams } = request;
  if (pathname !== "/memory" && !pathname.startsWith("/memory/")) return undefined;
  if (pathname === "/memory/v2" || pathname.startsWith("/memory/v2/")) return undefined;
  if (!request.authorized) return { status: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  const legacyMode = deps.legacyMode ?? "legacy";
  if (legacyMode === "disabled") {
    return { status: 410, body: { error: "legacy_memory_retired", message: "旧版记忆接口已停用，请使用新版记忆共治接口 (/memory/v2/*)。" } };
  }
  if (legacyMode === "readonly" && method !== "GET") {
    return { status: 410, body: { error: "legacy_memory_retired", message: "旧版记忆写入已停用，请使用新版记忆共治接口 (/memory/v2/*)。" } };
  }
  try {
    if (pathname === "/memory/config") {
      if (method === "GET") return { status: 200, body: await service.configuration() };
      if (method === "PUT") return { status: 200, body: await service.configure(await request.readBody()) };
    }
    if (pathname === "/memory/options" && method === "GET") return { status: 200, body: await service.options() };
    if (pathname === "/memory/stats" && method === "GET") return { status: 200, body: await service.store.getStats() };
    if (pathname === "/memory/graph" && method === "GET") {
      const kind = searchParams.get("kind"), query = searchParams.get("query") ?? "";
      if (kind && !["preference", "resource", "decision", "experience", "temporary"].includes(kind)) throw new MemoryValidationError("记忆类型不正确");
      if (query.length > 1000) throw new MemoryValidationError("搜索内容过长");
      return { status: 200, body: await service.store.graph({ kind: kind as MemoryKind || undefined, query,
        limit: queryNumber(searchParams,"limit",200,1,200), offset: queryNumber(searchParams,"offset",0,0,50000) }) };
    }
    if (pathname === "/memory/entries") {
      if (method === "GET") {
        const kind = searchParams.get("kind"), scope = searchParams.get("scope");
        if (kind && !["preference", "resource", "decision", "experience", "temporary"].includes(kind)) throw new MemoryValidationError("记忆类型不正确");
        if (scope && !["personal", "project"].includes(scope)) throw new MemoryValidationError("适用范围不正确");
        const query = searchParams.get("query") ?? "";
        if (query.length > 1000) throw new MemoryValidationError("搜索内容过长");
        return { status: 200, body: await service.store.listEntries({ query,
          kind: kind as MemoryKind || undefined, scope: scope as MemoryScope || undefined,
          projectId: searchParams.get("projectId") || undefined,
          limit: queryNumber(searchParams, "limit", 20, 1, 100), offset: queryNumber(searchParams, "offset", 0, 0, 50000),
        }) };
      }
      if (method === "POST") return { status: 201, body: { entry: await service.save(await request.readBody()) } };
    }
    const entryRoute = pathname.match(/^\/memory\/entries\/([^/]+)$/);
    if (entryRoute) {
      const id = memoryString(decodeURIComponent(entryRoute[1]!), 128);
      if (method === "GET") {
        const entry = await service.store.getEntry(id);
        if (!entry) throw new MemoryValidationError("记忆不存在", "memory_not_found", 404);
        return { status: 200, body: { entry } };
      }
      if (method === "PUT") return { status: 200, body: { entry: await service.save(await request.readBody(), id) } };
      if (method === "DELETE") {
        const body = memoryRecord(await request.readBody());
        await service.remove(id, memoryInteger(body.version, 1, Number.MAX_SAFE_INTEGER));
        return { status: 200, body: { ok: true } };
      }
    }
    if (pathname === "/memory/jobs" && method === "GET") {
      const state = searchParams.get("state");
      if (state && !["pending", "running", "completed", "failed", "discarded", "paused"].includes(state)) throw new MemoryValidationError("任务状态不正确");
      const page = await service.store.listJobs({ state: state as MemoryJobState || undefined,
        limit: queryNumber(searchParams, "limit", 20, 1, 100), offset: queryNumber(searchParams, "offset", 0, 0, 1000000) });
      // 管理列表只传必要来源摘录，不重复返回整个整理输入。
      return { status: 200, body: { ...page, items: page.items.map(({ text: _text, captureTurns: _turns, captureKey: _captureKey, ...job }) => job) } };
    }
    if (pathname === "/memory/projects") {
      if (method === "GET") return { status: 200, body: { projects: await service.store.listProjects() } };
      if (method === "POST") {
        const body = memoryRecord(await request.readBody());
        if (!Array.isArray(body.workspacePaths) || body.workspacePaths.length > 20) throw new MemoryValidationError("项目目录应为列表，最多 20 个");
        const workspacePaths = body.workspacePaths.map(value => {
          const directory = memoryString(value, 2048);
          if (!path.isAbsolute(directory) || (deps.workspaceAllowed && !deps.workspaceAllowed(directory))) throw new MemoryValidationError("项目目录不在允许范围内");
          return path.normalize(directory);
        });
        const project = await service.store.saveProject({ id: body.id ? memoryString(body.id, 128) : undefined,
          name: memoryString(body.name, 100), workspacePaths });
        service.curator.cancelCurrent();
        return { status: 201, body: { project } };
      }
    }
    const binding = pathname.match(/^\/memory\/sessions\/([^/]+)\/project$/);
    if (binding) {
      const id = memoryString(decodeURIComponent(binding[1]!), 128);
      if (deps.sessionExists && !deps.sessionExists(id)) throw new MemoryValidationError("会话不存在", "memory_not_found", 404);
      if (method === "GET") return { status: 200, body: { project: await service.store.resolveProject(id) } };
      if (method === "PUT") {
        const body = memoryRecord(await request.readBody());
        const projectId = body.projectId == null ? null : memoryString(body.projectId, 128);
        await service.store.bindSession(id, projectId); service.curator.cancelCurrent();
        return { status: 200, body: { project: await service.store.resolveProject(id) } };
      }
    }
    if (pathname === "/memory/import" && method === "POST") return { status: 202, body: await service.importText(await request.readBody()) };
    if (pathname === "/memory/distill") {
      if (method === "GET") return { status: 200, body: { report: service.distiller.getLastReport() } };
      if (method === "POST") return { status: 200, body: await service.distiller.distill() };
    }
    return { status: 404, body: { error: "memory_route_not_found", message: "找不到此记忆操作" } };
  } catch (error) {
    if (error instanceof MemoryValidationError) return { status: error.status, body: { error: error.code, message: error.message } };
    if (error instanceof URIError) return { status: 400, body: { error: "memory_invalid", message: "记忆标识格式不正确" } };
    const code = error instanceof Error ? error.message : "";
    const known: Record<string, [number, string]> = {
      invalid_json_body: [400, "请求格式不正确"], request_body_too_large: [413, "请求内容过大，请分批操作"],
      memory_conflict: [409, "内容已更新，请重新载入后保存；当前草稿可保留"],
      memory_policy_changed: [409, "记忆设置或适用范围已变更，请重新确认后操作"],
      memory_not_found: [404, "记忆不存在"], memory_project_invalid: [400, "项目不存在或范围不正确"],
      memory_settings_invalid: [400, "记忆配置不正确"], memory_entry_invalid: [400, "记忆内容不正确"],
      memory_busy: [503, "记忆服务繁忙，请稍后重试"], memory_queue_full: [429, "待整理任务已满，请稍后重试"],
      memory_capacity_reached: [409, "记忆容量已达上限，请整理后重试"],
      memory_project_capacity_reached: [409, "项目数量已达上限"],
      memory_project_conflict: [409, "此目录已属于其他项目，请检查项目登记"],
    };
    const [status, message] = known[code] ?? [503, "记忆服务暂不可用，请检查运行状态后重试"];
    return { status, body: { error: known[code] ? code : "memory_unavailable", message } };
  }
}
