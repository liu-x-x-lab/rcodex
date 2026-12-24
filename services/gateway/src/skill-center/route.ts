import {relaySkills} from "./relay-market-skill-service.js"
import { GitPluginInstallError } from "../user-plugins/git-installer.js";
import { PluginNetworkGuardError } from "../user-plugins/network-guard.js";
import { UserPluginActionError } from "../user-plugins/manager.js";
import {
  SKILL_CENTER_MAX_MCPS,
  SKILL_CENTER_MAX_SKILLS,
  SkillCenterActionError,
  type SkillBindings,
  type SkillCenterManager,
} from "./manager.js";
import type { SkillMarketplaceService } from "./marketplace-service.js";
import {
  parseMarketplaceCategory,
  parseMarketplaceRole,
} from "./marketplace-types.js";

export interface SkillCenterRouteRequest {
  method: string;
  pathname: string;
  searchParams?: URLSearchParams;
  body?: unknown;
}

export interface SkillCenterRouteResult {
  statusCode: number;
  body: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new SkillCenterActionError(400, "skill_center_path_invalid", "请求路径编码无效");
  }
}

function toErrorResult(error: unknown): SkillCenterRouteResult {
  if (error instanceof SkillCenterActionError || error instanceof UserPluginActionError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        error: error.code,
        message: error.message,
        ...(error.details ?? {}),
      },
    };
  }
  if (error instanceof GitPluginInstallError || error instanceof PluginNetworkGuardError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        error: error.code,
        message: error.message,
      },
    };
  }
  return {
    statusCode: 500,
    body: {
      ok: false,
      error: "skill_center_internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

export function isAuthenticatedSkillCenterRoute(pathname: string): boolean {
  return pathname.startsWith("/skills/market/relay/") || pathname === "/skill-center" || pathname.startsWith("/skill-center/");
}

/**
 * `/skill-center/*` REST API 处理器（Skills CRUD、本机存量扫描与默认 move 纳管、投影对账、MCP CRUD、V1 插件原子迁移）。
 */
export class SkillCenterRouteService {
  private readonly relay?:ReturnType<typeof relaySkills>
  constructor(
    private readonly manager: SkillCenterManager,
    private readonly marketplace?: SkillMarketplaceService,
    market?:import("../templates/market-service.js").MarketService,
  ) {if(market)this.relay=relaySkills(market,manager)}

  async handle(request: SkillCenterRouteRequest): Promise<SkillCenterRouteResult | undefined> {
    if (!isAuthenticatedSkillCenterRoute(request.pathname)) return undefined;
    try {
      return await this.handleInternal(request);
    } catch (error) {
      return toErrorResult(error);
    }
  }

  private async handleInternal(request: SkillCenterRouteRequest): Promise<SkillCenterRouteResult> {
    const { method, pathname } = request;
    const relayPath=/^\/(?:skill-center\/)?skills\/market\/relay\/(.+)$/.exec(pathname)
    if(relayPath&&this.relay)return this.relay.handle(method,relayPath[1],request.searchParams??new URLSearchParams(),isRecord(request.body)?request.body:{})

    if (pathname === "/skill-center/skills" && method === "GET") {
      const items = await this.manager.listSkills();
      return {
        statusCode: 200,
        body: {
          ok: true,
          skillsDir: this.manager.skillsDir,
          maxSkills: SKILL_CENTER_MAX_SKILLS,
          items,
        },
      };
    }

    if (pathname === "/skill-center/skills" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const item = await this.manager.createSkill({
        id: typeof body.id === "string" ? body.id : "",
        name: typeof body.name === "string" ? body.name : "",
        description: typeof body.description === "string" ? body.description : undefined,
        markdown: typeof body.markdown === "string" ? body.markdown : undefined,
        repoUrl: typeof body.repoUrl === "string" ? body.repoUrl : undefined,
        gitRef: typeof body.gitRef === "string" ? body.gitRef : undefined,
        ref: typeof body.ref === "string" ? body.ref : undefined,
        subdir: typeof body.subdir === "string" ? body.subdir : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
      });
      return { statusCode: 201, body: { ok: true, item } };
    }

    if (pathname === "/skill-center/local-candidates" && method === "GET") {
      const refreshParam =
        request.searchParams?.get("refresh") ?? request.searchParams?.get("forceRefresh");
      const forceRefresh = refreshParam === "1" || refreshParam === "true";
      const items = await this.manager.listLocalCandidates({ forceRefresh });
      return {
        statusCode: 200,
        body: {
          ok: true,
          items,
        },
      };
    }

    if (pathname === "/skill-center/adopt" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const mode =
        body.mode === undefined
          ? undefined
          : (body.mode as "move" | "copy");
      const result = await this.manager.adoptLocalSkill({
        sourcePath: typeof body.sourcePath === "string" ? body.sourcePath : "",
        id: typeof body.id === "string" ? body.id : undefined,
        mode,
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
      });
      return { statusCode: 201, body: result };
    }

    if (pathname === "/skill-center/projections/sync" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const runtime = typeof body.runtime === "string" ? body.runtime : undefined;
      const result = await this.manager.syncProjections({ runtime });
      return { statusCode: 200, body: result };
    }

    const skillMatch = pathname.match(/^\/skill-center\/skills\/([^/]+)$/);
    if (skillMatch) {
      const id = decodeSegment(skillMatch[1]!);
      if (method === "PUT" || method === "PATCH") {
        const body = isRecord(request.body) ? request.body : {};
        const item = await this.manager.updateSkill(id, {
          name: typeof body.name === "string" ? body.name : undefined,
          description: typeof body.description === "string" ? body.description : undefined,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          markdown: typeof body.markdown === "string" ? body.markdown : undefined,
          gitRef: typeof body.gitRef === "string" ? body.gitRef : undefined,
          ref: typeof body.ref === "string" ? body.ref : undefined,
          bindings: isRecord(body.bindings) ? (body.bindings as unknown as SkillBindings) : undefined,
        });
        return { statusCode: 200, body: { ok: true, item } };
      }
      if (method === "DELETE") {
        const res = await this.manager.deleteSkill(id);
        return { statusCode: 200, body: res };
      }
    }

    if (pathname === "/skill-center/mcp-servers" && method === "GET") {
      const items = await this.manager.listMcpServers();
      return {
        statusCode: 200,
        body: {
          ok: true,
          maxServers: SKILL_CENTER_MAX_MCPS,
          items,
        },
      };
    }

    if (pathname === "/skill-center/mcp-servers" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const item = await this.manager.createMcpServer({
        id: typeof body.id === "string" ? body.id : "",
        name: typeof body.name === "string" ? body.name : "",
        transport: body.transport,
        command: body.command,
        args: body.args,
        cwd: body.cwd,
        env: body.env,
        url: body.url,
        headers: body.headers,
        secrets: isRecord(body.secrets) ? body.secrets : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        runtimes: body.runtimes,
      });
      return { statusCode: 201, body: { ok: true, item } };
    }

    const mcpTestMatch = pathname.match(/^\/skill-center\/mcp-servers\/([^/]+)\/test$/);
    if (mcpTestMatch && method === "POST") {
      const id = decodeSegment(mcpTestMatch[1]!);
      const result = await this.manager.testMcpServer(id);
      return { statusCode: 200, body: { ...result } };
    }

    const mcpMatch = pathname.match(/^\/skill-center\/mcp-servers\/([^/]+)$/);
    if (mcpMatch) {
      const id = decodeSegment(mcpMatch[1]!);
      if (method === "PUT" || method === "PATCH") {
        const body = isRecord(request.body) ? request.body : {};
        const clearSecrets = Array.isArray(body.clearSecrets)
          ? body.clearSecrets.filter((v): v is string => typeof v === "string")
          : undefined;
        const item = await this.manager.updateMcpServer(id, {
          name: typeof body.name === "string" ? body.name : undefined,
          transport: body.transport,
          command: body.command,
          args: body.args,
          cwd: body.cwd,
          env: body.env,
          url: body.url,
          headers: body.headers,
          secrets: isRecord(body.secrets) ? body.secrets : undefined,
          clearSecrets,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          runtimes: body.runtimes,
        });
        return { statusCode: 200, body: { ok: true, item } };
      }
      if (method === "DELETE") {
        const res = await this.manager.deleteMcpServer(id);
        return { statusCode: 200, body: res };
      }
    }

    const migrateMatch = pathname.match(/^\/skill-center\/migrate-from-plugin\/([^/]+)$/);
    if (migrateMatch && method === "POST") {
      const pluginId = decodeSegment(migrateMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const result = await this.manager.migrateFromPlugin(pluginId, {
        skills: typeof body.skills === "boolean" ? body.skills : undefined,
        mcpServers: typeof body.mcpServers === "boolean" ? body.mcpServers : undefined,
      });
      return { statusCode: 200, body: result };
    }

    if (pathname.startsWith("/skill-center/marketplace/") || pathname === "/skill-center/marketplace") {
      if (!this.marketplace) {
        throw new SkillCenterActionError(503, "skill_marketplace_unavailable", "技能市场服务未启用");
      }
      return this.handleMarketplaceRoute(request, this.marketplace);
    }

    return {
      statusCode: 404,
      body: { ok: false, error: "skill_center_route_not_found", message: "未匹配的技能中心接口路径" },
    };
  }

  private async handleMarketplaceRoute(
    request: SkillCenterRouteRequest,
    marketplace: SkillMarketplaceService,
  ): Promise<SkillCenterRouteResult> {
    const { method, pathname, searchParams } = request;
    const parseIntParam = (key: string): number | undefined => {
      const raw = searchParams?.get(key);
      if (!raw || !raw.trim()) return undefined;
      const num = Number(raw);
      return Number.isFinite(num) ? Math.floor(num) : undefined;
    };
    const parseCsvParam = (key: string): string[] | undefined => {
      const raw = searchParams?.get(key);
      if (!raw || !raw.trim()) return undefined;
      const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
      return list.length > 0 ? list : undefined;
    };

    const sourcesPath = "/skill-center/marketplace/sources";
    if (pathname === sourcesPath) {
      if (method === "GET") return { statusCode: 200, body: await marketplace.listSources() };
      if (method === "POST") return { statusCode: 201, body: await marketplace.addSource(isRecord(request.body) ? request.body : {}) };
    }
    if (pathname === sourcesPath + "/refresh" && method === "POST") {
      return { statusCode: 200, body: await marketplace.refreshSources() };
    }
    const sourceMatch = pathname.match(/^\/skill-center\/marketplace\/sources\/([^/]+)(\/refresh)?$/);
    if (sourceMatch) {
      const id = decodeSegment(sourceMatch[1]);
      if (sourceMatch[2] && method === "POST") {
        return { statusCode: 200, body: await marketplace.refreshSources(id, searchParams?.get("strict") === "1") };
      }
      if (!sourceMatch[2] && method === "DELETE") return { statusCode: 200, body: await marketplace.changeSource(id) };
      if (!sourceMatch[2] && method === "PATCH") {
        if (!isRecord(request.body)) throw new SkillCenterActionError(400, "marketplace_source_invalid", "请提供来源配置");
        return { statusCode: 200, body: await marketplace.changeSource(id, request.body) };
      }
    }

    if (pathname === "/skill-center/marketplace/skills" && method === "GET") {
      const trustRaw = searchParams?.get("trustLevel")?.trim().toLowerCase();
      const sortRaw = searchParams?.get("sort")?.trim().toLowerCase();
      const refreshRaw = searchParams?.get("refresh");
      const result = await marketplace.listSkills({
        sourceId: searchParams?.get("sourceId")?.trim() || undefined,
        q: searchParams?.get("q") ?? undefined,
        category: parseMarketplaceCategory(searchParams?.get("category")),
        role: parseMarketplaceRole(searchParams?.get("role")),
        trustLevel:
          trustRaw === "verified" || trustRaw === "community" || trustRaw === "custom" ? trustRaw : "all",
        sort:
          sortRaw === "popular" || sortRaw === "latest" ? sortRaw : "recommended",
        page: parseIntParam("page"),
        pageSize: parseIntParam("pageSize"),
        botId: searchParams?.get("botId")?.trim() || undefined,
        refresh: refreshRaw === "1" || refreshRaw === "true",
      });
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/recommend" && method === "GET") {
      const result = await marketplace.recommendSkills({
        botId: searchParams?.get("botId")?.trim() || undefined,
        name: searchParams?.get("name") ?? undefined,
        description: searchParams?.get("description") ?? undefined,
        tags: parseCsvParam("tags"),
        roleTemplateId: searchParams?.get("roleTemplateId")?.trim() || undefined,
        recommendedSkills: parseCsvParam("recommendedSkills"),
        limit: parseIntParam("limit"),
      });
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/packs" && method === "GET") {
      const result = await marketplace.listPacks(searchParams?.get("botId")?.trim() || undefined);
      return { statusCode: 200, body: { ...result } };
    }

    const packInstallMatch = pathname.match(/^\/skill-center\/marketplace\/packs\/([^/]+)\/install$/);
    if (packInstallMatch && method === "POST") {
      const packId = decodeSegment(packInstallMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const result = await marketplace.startPackInstall(packId, {
        bindBotIds: Array.isArray(body.bindBotIds) ? body.bindBotIds.map(String) : undefined,
        skillIds: Array.isArray(body.skillIds) ? body.skillIds.map(String) : undefined,
      });
      return { statusCode: 202, body: { ...result } };
    }

    const jobMatch = pathname.match(/^\/skill-center\/marketplace\/jobs\/([^/]+)$/);
    if (jobMatch && method === "GET") {
      const jobId = decodeSegment(jobMatch[1]!);
      const result = await marketplace.getJob(jobId);
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/updates" && method === "GET") {
      const refreshRaw = searchParams?.get("refresh");
      const result = await marketplace.checkUpdates(refreshRaw === "1" || refreshRaw === "true");
      return { statusCode: 200, body: { ...result } };
    }

    if (pathname === "/skill-center/marketplace/resolve" && method === "GET") {
      const ids = parseCsvParam("ids") ?? [];
      const result = await marketplace.resolveSkills(
        ids,
        searchParams?.get("botId")?.trim() || undefined,
      );
      return { statusCode: 200, body: { ...result } };
    }

    const previewMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/preview$/);
    if (previewMatch && method === "GET") {
      const id = decodeSegment(previewMatch[1]!);
      const result = await marketplace.previewSkill(id);
      return { statusCode: 200, body: { ...result } };
    }

    const installMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/install$/);
    if (installMatch && method === "POST") {
      const id = decodeSegment(installMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const strategy = body.conflictStrategy;
      if (strategy !== undefined && strategy !== "reject" && strategy !== "rename" && strategy !== "overwrite") {
        throw new SkillCenterActionError(400, "conflict_strategy_invalid", "冲突策略无效");
      }
      if (body.targetSkillId !== undefined && (strategy !== "rename" || typeof body.targetSkillId !== "string")) {
        throw new SkillCenterActionError(400, "skill_id_invalid", "仅并存安装允许指定技能 ID");
      }
      const result = await marketplace.installSkill(id, {
        conflictStrategy: strategy,
        targetSkillId: typeof body.targetSkillId === "string" ? body.targetSkillId : undefined,
        bindBotIds: Array.isArray(body.bindBotIds) ? body.bindBotIds.map(String) : undefined,
        bindings: isRecord(body.bindings) ? (body.bindings as unknown as Partial<SkillBindings>) : undefined,
      });
      return { statusCode: result.alreadyInstalled ? 200 : 201, body: { ...result } };
    }

    const updateMatch = pathname.match(/^\/skill-center\/marketplace\/skills\/([^/]+)\/update$/);
    if (updateMatch && method === "POST") {
      const id = decodeSegment(updateMatch[1]!);
      const result = await marketplace.updateSkill(id);
      return { statusCode: 200, body: { ...result } };
    }

    return {
      statusCode: 404,
      body: { ok: false, error: "skill_center_route_not_found", message: "未匹配的技能中心市场接口路径" },
    };
  }
}
