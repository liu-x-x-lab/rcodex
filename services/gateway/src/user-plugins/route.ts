import { relayPlugins } from "./relay-market-plugin-service.js";
import { GitPluginInstallError, type ScaffoldCapabilityName } from "./git-installer.js";
import {
  UserPluginActionError,
  type UserPluginAssetResult,
  type UserPluginManager,
} from "./manager.js";
import { MarketplaceError } from "./marketplace.js";
import { PluginNetworkGuardError } from "./network-guard.js";
import { RCODEX_PLUGIN_API_DTS } from "./plugin-sdk-dts.js";
import type { UserPluginRpcService } from "./rpc-service.js";
import type { BuiltViewerBundle } from "./sandbox-bundle.js";

export interface UserPluginRouteRequest {
  method: string;
  pathname: string;
  searchParams?: URLSearchParams;
  body?: unknown;
  ifNoneMatch?: string;
}

export interface UserPluginRouteRawBody {
  contentType: string;
  data: string | Buffer;
  headers?: Record<string, string>;
}

export interface UserPluginRouteResult {
  statusCode: number;
  body: Record<string, unknown>;
  rawBody?: UserPluginRouteRawBody;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new UserPluginActionError(400, "user_plugin_path_invalid", "请求路径编码无效");
  }
}

function parseDeleteFilesQuery(searchParams?: URLSearchParams): boolean | undefined {
  const raw = searchParams?.get("deleteFiles");
  if (raw === null || raw === undefined) return undefined;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new UserPluginActionError(400, "invalid_query_param", "deleteFiles 参数必须为 true 或 false");
}

function parseOptionalInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const num = Number.parseInt(raw, 10);
  return Number.isFinite(num) ? num : undefined;
}

function toErrorResult(error: unknown): UserPluginRouteResult {
  if (error instanceof UserPluginActionError) {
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
  if (
    error instanceof GitPluginInstallError
    || error instanceof MarketplaceError
    || error instanceof PluginNetworkGuardError
  ) {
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
      error: "user_plugin_internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

export function isAuthenticatedUserPluginRoute(pathname: string): boolean {
  return pathname.startsWith("/plugins/market/relay/") || pathname === "/user-plugins" || pathname.startsWith("/user-plugins/");
}

function serveBundleResult(bundle: BuiltViewerBundle, ifNoneMatch?: string): UserPluginRouteResult {
  const commonHeaders: Record<string, string> = {
    "Content-Security-Policy": bundle.contentSecurityPolicy,
    "X-Content-Type-Options": "nosniff",
    "ETag": bundle.etag,
    "Cache-Control": "private, max-age=60",
  };
  if (ifNoneMatch && ifNoneMatch === bundle.etag) {
    return {
      statusCode: 304,
      body: {},
      rawBody: {
        contentType: "text/html; charset=utf-8",
        data: "",
        headers: commonHeaders,
      },
    };
  }
  return {
    statusCode: 200,
    body: {},
    rawBody: {
      contentType: "text/html; charset=utf-8",
      data: bundle.html,
      headers: commonHeaders,
    },
  };
}

function ifNoneMatchHits(raw: string | undefined, etag: string): boolean {
  if (!raw) return false;
  const normalizedEtag = etag.replace(/^W\//, "");
  return raw.split(",").some((value) => {
    const candidate = value.trim();
    if (candidate === "*") return true;
    return candidate.replace(/^W\//, "") === normalizedEtag;
  });
}

function servePluginAssetResult(
  asset: UserPluginAssetResult,
  ifNoneMatch?: string,
): UserPluginRouteResult {
  const headers: Record<string, string> = {
    "Cache-Control": "private, max-age=86400",
    "ETag": asset.etag,
    "X-Content-Type-Options": "nosniff",
  };
  if (asset.contentType === "image/svg+xml") {
    headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
  }
  if (ifNoneMatchHits(ifNoneMatch, asset.etag)) {
    return {
      statusCode: 304,
      body: {},
      rawBody: {
        contentType: asset.contentType,
        data: "",
        headers,
      },
    };
  }
  return {
    statusCode: 200,
    body: {},
    rawBody: {
      contentType: asset.contentType,
      data: asset.data,
      headers,
    },
  };
}

/**
 * `/user-plugins` REST API 处理器，含社区市场、升级回滚、审计日志与插槽包分发。
 */
export class UserPluginRouteService {
  private readonly relay?: ReturnType<typeof relayPlugins>;
  constructor(
    private readonly manager: UserPluginManager,
    private readonly rpcService?: UserPluginRpcService,
    market?: import("../templates/market-service.js").MarketService,
  ) {
    if (market) this.relay = relayPlugins(market, manager);
  }

  get localTelemetry() { return this.rpcService?.localTelemetry; }

  async handle(request: UserPluginRouteRequest): Promise<UserPluginRouteResult | undefined> {
    if (!isAuthenticatedUserPluginRoute(request.pathname)) return undefined;
    try {
      return await this.handleInternal(request);
    } catch (error) {
      return toErrorResult(error);
    }
  }

  private async handleInternal(request: UserPluginRouteRequest): Promise<UserPluginRouteResult> {
    const { method, pathname } = request;
    const relayPath = /^\/(?:user-)?plugins\/market\/relay\/(.+)$/.exec(pathname);
    if (relayPath && this.relay) {
      return this.relay.handle(method, relayPath[1], request.searchParams ?? new URLSearchParams(), isRecord(request.body) ? request.body : {});
    }

    if (pathname === "/user-plugins" && method === "GET") {
      return {
        statusCode: 200,
        body: {
          ok: true,
          pluginsDir: this.manager.pluginsDir,
          maxPlugins: this.manager.maxPlugins,
          plugins: this.manager.listPlugins(),
        },
      };
    }

    if (pathname === "/user-plugins/rescan" && method === "POST") {
      const plugins = await this.manager.rescan();
      return {
        statusCode: 200,
        body: {
          ok: true,
          pluginsDir: this.manager.pluginsDir,
          maxPlugins: this.manager.maxPlugins,
          plugins,
        },
      };
    }

    if (pathname === "/user-plugins/check-updates" && method === "POST") {
      const batchResult = await this.manager.checkAllPluginUpdates();
      return {
        statusCode: 200,
        body: {
          ok: true,
          ...batchResult,
        },
      };
    }

    // 市场静态路由与 SDK 类型定义必须在 /:id/* 动态路由前优先匹配
    if (pathname === "/user-plugins/sdk/api.d.ts" && method === "GET") {
      return {
        statusCode: 200,
        body: {},
        rawBody: {
          contentType: "text/plain; charset=utf-8",
          data: RCODEX_PLUGIN_API_DTS,
          headers: {
            "Cache-Control": "public, max-age=300",
          },
        },
      };
    }

    if (pathname === "/user-plugins/marketplaces" && method === "GET") {
      const marketplaces = await this.manager.listMarketplaces();
      return { statusCode: 200, body: { ok: true, marketplaces } };
    }

    if (pathname === "/user-plugins/marketplaces" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const url = typeof body.url === "string" ? body.url : "";
      const name = typeof body.name === "string" ? body.name : undefined;
      const ref = typeof body.ref === "string" ? body.ref : undefined;
      const marketplace = await this.manager.subscribeMarketplace({ name, url, ref });
      return { statusCode: 201, body: { ok: true, marketplace } };
    }

    if (pathname === "/user-plugins/marketplaces/catalog" && method === "GET") {
      const sp = request.searchParams;
      const catalog = await this.manager.searchMarketplaceCatalog({
        q: sp?.get("q") ?? undefined,
        category: sp?.get("category") ?? undefined,
        profile: sp?.get("profile") ?? undefined,
        marketId: sp?.get("marketId") ?? undefined,
        page: parseOptionalInt(sp?.get("page") ?? null),
        pageSize: parseOptionalInt(sp?.get("pageSize") ?? null),
      });
      return { statusCode: 200, body: { ok: true, ...catalog } };
    }

    const marketRefreshMatch = pathname.match(/^\/user-plugins\/marketplaces\/([^/]+)\/refresh$/);
    if (marketRefreshMatch && method === "POST") {
      const marketId = decodeSegment(marketRefreshMatch[1]!);
      const marketplace = await this.manager.refreshMarketplace(marketId);
      return { statusCode: 200, body: { ok: true, marketplace } };
    }

    const marketDeleteMatch = pathname.match(/^\/user-plugins\/marketplaces\/([^/]+)$/);
    if (marketDeleteMatch && method === "DELETE") {
      const marketId = decodeSegment(marketDeleteMatch[1]!);
      const result = await this.manager.unsubscribeMarketplace(marketId);
      return { statusCode: 200, body: result };
    }

    if (pathname === "/user-plugins/install-git" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const repoUrl = typeof body.repoUrl === "string" ? body.repoUrl : undefined;
      const ref = typeof body.ref === "string" ? body.ref : undefined;
      const marketplaceId = typeof body.marketplaceId === "string" ? body.marketplaceId : undefined;
      const pluginId = typeof body.pluginId === "string" ? body.pluginId : undefined;
      const plugin = await this.manager.installFromGit({ repoUrl, ref, marketplaceId, pluginId });
      return { statusCode: 201, body: { ok: true, plugin } };
    }

    if (pathname === "/user-plugins/scaffold" && method === "POST") {
      const body = isRecord(request.body) ? request.body : {};
      const id = typeof body.id === "string" ? body.id : "";
      const name = typeof body.name === "string" ? body.name : "";
      const description = typeof body.description === "string" ? body.description : undefined;
      const capabilities = body.capabilities as
        | ScaffoldCapabilityName[]
        | { skill?: boolean; hook?: boolean; mcp?: boolean; fileViewer?: boolean }
        | undefined;
      const plugin = await this.manager.scaffold({ id, name, description, capabilities });
      return { statusCode: 201, body: { ok: true, plugin } };
    }

    const pluginAssetMatch = pathname.match(/^\/user-plugins\/([^/]+)\/assets\/(.+)$/);
    if (pluginAssetMatch && method === "GET") {
      const id = decodeSegment(pluginAssetMatch[1]!);
      const relativePath = decodeSegment(pluginAssetMatch[2]!);
      const asset = await this.manager.getPluginAsset(id, relativePath);
      return servePluginAssetResult(asset, request.ifNoneMatch);
    }

    const viewerBundleMatch = pathname.match(
      /^\/user-plugins\/([^/]+)\/file-viewers\/([^/]+)\/bundle$/,
    );
    if (viewerBundleMatch && method === "GET") {
      const id = decodeSegment(viewerBundleMatch[1]!);
      const viewerId = decodeSegment(viewerBundleMatch[2]!);
      const bundle = await this.manager.getViewerBundle(id, viewerId);
      return serveBundleResult(bundle, request.ifNoneMatch);
    }

    const panelBundleMatch = pathname.match(
      /^\/user-plugins\/([^/]+)\/panels\/([^/]+)\/bundle$/,
    );
    if (panelBundleMatch && method === "GET") {
      const id = decodeSegment(panelBundleMatch[1]!);
      const panelId = decodeSegment(panelBundleMatch[2]!);
      const bundle = await this.manager.getPanelBundle(id, panelId);
      return serveBundleResult(bundle, request.ifNoneMatch);
    }

    const rpcMatch = pathname.match(/^\/user-plugins\/([^/]+)\/rpc$/);
    if (rpcMatch && method === "POST") {
      const id = decodeSegment(rpcMatch[1]!);
      if (!this.rpcService) {
        return {
          statusCode: 501,
          body: { ok: false, error: "INTERNAL_ERROR", message: "插件 RPC 服务未启用" },
        };
      }
      return this.rpcService.handleRpc(id, request.body);
    }

    const auditMatch = pathname.match(/^\/user-plugins\/([^/]+)\/audit$/);
    if (auditMatch && method === "GET") {
      const id = decodeSegment(auditMatch[1]!);
      const limit = parseOptionalInt(request.searchParams?.get("limit") ?? null);
      const entries = await this.manager.getAuditLogs(id, limit);
      return { statusCode: 200, body: { ok: true, pluginId: id, entries } };
    }

    const actionMatch = pathname.match(
      /^\/user-plugins\/([^/]+)\/(enable|disable|update|rollback|check-update)$/,
    );
    if (actionMatch && method === "POST") {
      const id = decodeSegment(actionMatch[1]!);
      const action = actionMatch[2]!;
      if (action === "enable") {
        const body = isRecord(request.body) ? request.body : {};
        const plugin = await this.manager.enablePlugin(id, {
          confirmPermissions: body.confirmPermissions === true,
        });
        return { statusCode: 200, body: { ok: true, plugin } };
      }
      if (action === "disable") {
        const plugin = await this.manager.disablePlugin(id);
        return { statusCode: 200, body: { ok: true, plugin } };
      }
      if (action === "rollback") {
        const plugin = await this.manager.rollbackPlugin(id);
        return { statusCode: 200, body: { ok: true, plugin } };
      }
      if (action === "check-update") {
        const checkResult = await this.manager.checkPluginUpdate(id);
        return { statusCode: 200, body: { ok: true, ...checkResult } };
      }
      const { plugin, changed } = await this.manager.updateGitPluginWithResult(id);
      return { statusCode: 200, body: { ok: true, plugin, changed } };
    }

    const settingsMatch = pathname.match(/^\/user-plugins\/([^/]+)\/settings$/);
    if (settingsMatch && method === "PUT") {
      const id = decodeSegment(settingsMatch[1]!);
      const body = isRecord(request.body) ? request.body : {};
      const values = isRecord(body.values) ? body.values : {};
      const clearSecrets = Array.isArray(body.clearSecrets)
        ? body.clearSecrets.filter((item): item is string => typeof item === "string")
        : undefined;
      const uiOverrides = isRecord(body.uiOverrides) ? body.uiOverrides : undefined;
      const plugin = await this.manager.updateSettings(id, {
        values,
        clearSecrets,
        confirmPermissions: body.confirmPermissions === true,
        uiOverrides,
      });
      return { statusCode: 200, body: { ok: true, plugin } };
    }

    const hooksMatch = pathname.match(/^\/user-plugins\/([^/]+)\/hooks\/(reset|clear-logs)$/);
    if (hooksMatch && method === "POST") {
      const id = decodeSegment(hooksMatch[1]!);
      const action = hooksMatch[2]!;
      const plugin = action === "reset"
        ? await this.manager.resetHooks(id)
        : await this.manager.clearHookLogs(id);
      return { statusCode: 200, body: { ok: true, plugin } };
    }

    const deleteMatch = pathname.match(/^\/user-plugins\/([^/]+)$/);
    if (deleteMatch && method === "DELETE") {
      const id = decodeSegment(deleteMatch[1]!);
      const deleteFiles = parseDeleteFilesQuery(request.searchParams);
      const result = await this.manager.deletePlugin(id, { deleteFiles });
      return { statusCode: 200, body: { ok: true, ...result } };
    }

    return {
      statusCode: 404,
      body: { ok: false, error: "user_plugin_route_not_found", message: "未匹配的插件接口路径" },
    };
  }
}
