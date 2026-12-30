import { webCapabilities } from "../provider-web-search-probe.js";
import { handleModelSpeedTest } from "../model-speed-test-service.js";
import { createHash } from "node:crypto";
import { AcpError } from "../acp/acp-profile.js";
import { handleAntigravityAccountRoute } from "../antigravity-account-route.js";
import { handleClaudeAccountRoute } from "../claude-account-route.js";
import { ClaudeRuntimeNotInstalledError } from "../claude-runtime-installer.js";
import { handleDevecoAccountRoute } from "../deveco-account-route.js";
import { handleDshUpstreamProvidersRoute } from "../deepseek-harness-upstream-providers-route.js";
import { handleCodexMemoryRead } from "../codex-memory-read-route.js";
import { CodexMemoryUnsupportedError } from "../codex-memory-service.js";
import { handleOfficialCodexAccountRoute } from "../codex-official-account-route.js";
import { buildCodexProviderConfigSummary } from "../codex-provider-config.js";
import { testCodexProviderConfig } from "../codex-provider-config-service.js";
import { IMPORT_BYTES, readCodexImport } from "../codex-provider-import.js";
import { resolveCurrentCodexRuntime } from "../codex-runtime-route.js";
import { readJsonBody } from "../http-json-body.js";
import { handlePiModelCatalogRoute } from "../pi-agent-model-catalog-route.js";
import { handleProviderQuotaSummaryRoute } from "../provider-quota-summary-route.js";
import { applySavedProviderRuntimeConfig } from "../provider-runtime-apply.js";
import { resolveProviderUsageRequest } from "../provider-usage-route.js";
import { handleRuntimeManagerRoute, retireIdleCodexRuntimes } from "../runtime-manager-route.js";
import { collectProviderSessionReferences } from "../session-provider-resolver.js";
import { VoucherError } from "../voucher-service.js";
import {
  isRecord,
  ProviderRuntimeConfigApplyError,
  writeConditionalJson,
  writeJson,
  writeProviderRuntimeStateFailure,
} from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

function legacyCodexSummary(deps: GatewayRouteDeps) {
  const provider = deps.unifiedProviderService.findFirstByType("openai-compatible");
  return provider ? buildCodexProviderConfigSummary(provider) : null;
}

function mapAntigravityModelRefreshFailure(
  error: unknown,
): { statusCode: number; body: Record<string, unknown> } | undefined {
  if (error instanceof AcpError) {
    if (error.code === "missing") {
      return {
        statusCode: 503,
        body: { error: "antigravity_not_installed", message: "未检测到 Antigravity CLI（agy），请先安装后再刷新模型。" },
      };
    }
    if (error.code === "auth") {
      return {
        statusCode: 401,
        body: { error: "antigravity_not_logged_in", message: "Antigravity CLI 尚未登录，请先完成账号登录后再刷新模型。" },
      };
    }
    if (error.code === "busy") {
      return {
        statusCode: 409,
        body: { error: "antigravity_runtime_busy", message: "Antigravity CLI 当前正忙，请稍后重试。" },
      };
    }
    return {
      statusCode: 502,
      body: { error: "antigravity_models_unavailable", message: error.message },
    };
  }
  const msg = error instanceof Error ? error.message : String(error ?? "");
  if (msg.includes("antigravity_provider_disabled")) {
    return {
      statusCode: 409,
      body: { error: "antigravity_provider_disabled", message: "Antigravity CLI 未启用，请先启用并保存配置后再试。" },
    };
  }
  if (msg.includes("antigravity_not_installed")) {
    return {
      statusCode: 503,
      body: { error: "antigravity_not_installed", message: "未检测到 Antigravity CLI（agy），请先安装后再刷新模型。" },
    };
  }
  if (msg.includes("antigravity_not_logged_in")) {
    return {
      statusCode: 401,
      body: { error: "antigravity_not_logged_in", message: "Antigravity CLI 尚未登录，请先完成账号登录后再刷新模型。" },
    };
  }
  if (msg.includes("antigravity_runtime_busy")) {
    return {
      statusCode: 409,
      body: { error: "antigravity_runtime_busy", message: "Antigravity CLI 当前正忙，请稍后重试。" },
    };
  }
  if (msg.includes("antigravity_models_discovery_empty")) {
    return {
      statusCode: 502,
      body: {
        error: "antigravity_models_unavailable",
        message: "未能从 Antigravity CLI 获取模型列表，请检查登录状态后重试。",
      },
    };
  }
  return undefined;
}

async function saveGatewayProvider(
  deps: GatewayRouteDeps,
  providerId: string,
  input: Record<string, unknown>,
) {
  const previous = deps.unifiedProviderService.getStoredSnapshot(providerId);
  const save = () => {
    const summary = deps.unifiedProviderService.save(providerId, input);
    deps.consoleDashboard.clearConsoleUsageCaches();
    return summary;
  };
  if (previous?.type !== "codex" && previous?.type !== "openai-compatible") {
    return save();
  }
  return deps.appServerClient.withProviderMutation(providerId, async () => {
    const summary = save();
    const saved = deps.unifiedProviderService.getStoredSnapshot(providerId);
    if (saved?.type === "codex" || saved?.type === "openai-compatible") {
      const applied = await applySavedProviderRuntimeConfig(
        () => deps.codexRuntimeConfig.prepare(saved),
      );
      if (!applied.applied) throw new ProviderRuntimeConfigApplyError(summary);
    }
    return summary;
  });
}

async function handleVoucherRoute(ctx: GatewayHttpRequestContext, deps: GatewayRouteDeps): Promise<boolean> {
  const { req, res, pathname, method, authorizedAsUser } = ctx;
  const status = method === "GET" && pathname === "/providers/voucher/status";
  const upgrade = method === "POST" && pathname === "/providers/voucher/upgrade-key";
  if (!status && !upgrade) return false;
  res.setHeader("Cache-Control", "no-store");
  if (!authorizedAsUser) {
    writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
    return true;
  }

  try {
    if (status) {
      writeJson(res, 200, deps.voucherService.status());
      return true;
    }
    let body: unknown;
    try {
      body = await readJsonBody(req, 8192);
    } catch {
      throw new VoucherError("UPGRADE_KEY_INVALID");
    }
    if (!isRecord(body)) throw new VoucherError("UPGRADE_KEY_INVALID");
    const result = await deps.voucherService.upgradeKey(body.apiKey, body.refreshModels);
    writeJson(res, 200, result);
  } catch (error) {
    const failure = error instanceof VoucherError ? error : new VoucherError("provider_config_save_failed");
    writeJson(res, failure.status, {
      error: failure.code,
      message: failure.message,
      ...(failure.saved ? { saved: true, runtimeApplied: false } : {}),
    });
  }
  return true;
}

/**
 * 处理 Provider CRUD、Runtime 管理、账号额度与历史 Codex/Claude 兼容配置路由。
 */
export async function handleProviderRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, requestUrl, pathname, method, authorizedAsUser } = ctx;
  const { unifiedProviderService, appServerClient, codexRuntimeConfig, modelDiscovery } = deps;

  if (await handleVoucherRoute(ctx, deps)) return true;
  if (await handleModelSpeedTest(ctx, deps)) return true;

  // -- Unified Provider CRUD ------------------------------------------------

  const piModelMetadataRoute = await handlePiModelCatalogRoute(
    {
      method,
      pathname,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 4096),
    },
    deps.piModelCatalogService,
  );
  if (piModelMetadataRoute) {
    writeJson(res, piModelMetadataRoute.status, piModelMetadataRoute.body);
    return true;
  }

  if (method === "GET" && pathname === "/providers") {
    writeConditionalJson(req, res, 200, {
      providers: unifiedProviderService.list(),
    });
    return true;
  }

  const providerUsageRoute = await resolveProviderUsageRequest({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    service: deps.providerUsageService,
  });
  if (providerUsageRoute) {
    writeJson(res, providerUsageRoute.status, providerUsageRoute.body);
    return true;
  }

  const providerAgentPresetsMatch = pathname.match(
    /^\/providers\/([^/]+)\/agent-presets$/,
  );
  if (method === "GET" && providerAgentPresetsMatch) {
    const providerId = decodeURIComponent(providerAgentPresetsMatch[1]!);
    const provider = unifiedProviderService.getStored(providerId);
    if (!provider) {
      writeJson(res, 404, { error: "provider_not_found" });
      return true;
    }
    if (provider.type !== "deepseek-harness") {
      writeJson(res, 400, { error: "agent_presets_provider_unsupported" });
      return true;
    }
    if (!provider.enabled) {
      writeJson(res, 409, { error: "deepseek_harness_disabled" });
      return true;
    }
    try {
      writeJson(res, 200, await deps.deepseekHarnessClient.listAgentPresets(provider));
    } catch (error) {
      writeJson(res, 502, {
        error: "agent_presets_unavailable",
        message: error instanceof Error ? error.message : "Agent 模式暂不可用",
      });
    }
    return true;
  }

  if (await handleDshUpstreamProvidersRoute(
    {
      req,
      res,
      pathname,
      method,
      searchParams: requestUrl.searchParams,
    },
    deps,
  )) {
    return true;
  }

  if (method === "POST" && pathname === "/providers/test") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }
      writeJson(res, 200, await unifiedProviderService.testDraft(body));
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message:
          error instanceof Error ? error.message : "Provider 配置无效",
      });
    }
    return true;
  }

  const providerActionMatch = pathname.match(
    /^\/providers\/([^/]+)\/(test|refresh-models)$/,
  );
  if (method === "POST" && providerActionMatch) {
    const providerId = providerActionMatch[1]!;
    const action = providerActionMatch[2]!;

    if (action === "test") {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法配置。",
          });
          return true;
        }
        writeJson(res, 200, await unifiedProviderService.test(providerId, body));
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_provider_config",
          message:
            error instanceof Error ? error.message : "Provider 配置无效",
        });
      }
      return true;
    }

    if (action === "refresh-models") {
      try {
        const current = unifiedProviderService.getStoredSnapshot(providerId);
        let draft: Record<string, unknown> | undefined;
        if (current?.type === "openai-compatible" && current.voucherMeta?.mode === "trial_encrypted") {
          const body = await readJsonBody(req, 8192);
          if (!isRecord(body)) {
            writeJson(res, 400, { error: "invalid_request" });
            return true;
          }
          draft = body;
        }
        const summary = current?.type === "openai-compatible"
          ? await appServerClient.withProviderMutation(
              providerId,
              () => unifiedProviderService.refreshModels(providerId, draft),
            )
          : await unifiedProviderService.refreshModels(providerId);
        const provider = unifiedProviderService.getStoredSnapshot(providerId);
        if (provider) await modelDiscovery.getModels(provider, true);
        writeJson(res, 200, { config: summary ?? null });
      } catch (error) {
        if (error instanceof Error && ["voucher_base_url_locked", "invalid_provider_base_url", "unsupported_provider_base_url", "provider_base_url_too_long"].includes(error.message)) {
          writeJson(res, 400, { error: "invalid_provider_config", message: "请保留原体验服务地址" });
          return true;
        }
        if (error instanceof ClaudeRuntimeNotInstalledError) {
          writeJson(res, 409, { error: error.code, message: error.message });
          return true;
        }
        const agyRefreshError = mapAntigravityModelRefreshFailure(error);
        if (agyRefreshError) {
          writeJson(res, agyRefreshError.statusCode, agyRefreshError.body);
          return true;
        }
        if (error instanceof Error && error.message === "provider_model_refresh_unsupported") {
          writeJson(res, 400, {
            error: "provider_model_refresh_unsupported",
            message: "该模型源不支持刷新模型列表。",
          });
          return true;
        }
        if (!writeProviderRuntimeStateFailure(res, error)) {
          writeJson(res, 502, {
            error: "provider_models_unavailable",
            message: "模型列表暂不可用，请稍后重试。",
          });
        }
      }
      return true;
    }
  }

  const officialAccountResult = await handleOfficialCodexAccountRoute(
    { method, pathname, readBody: () => readJsonBody(req) },
    {
      getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
      runtime: appServerClient,
      accountService: deps.codexOfficialAccountService,
    },
  );
  if (officialAccountResult) {
    writeJson(res, officialAccountResult.statusCode, officialAccountResult.body);
    return true;
  }

  const antigravityAccountResult = await handleAntigravityAccountRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      readBody: () => readJsonBody(req),
    },
    {
      getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
      accountService: deps.antigravityAccountService,
    },
  );
  if (antigravityAccountResult) {
    writeJson(res, antigravityAccountResult.statusCode, antigravityAccountResult.body);
    return true;
  }

  const devecoAccountResult = await handleDevecoAccountRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      readBody: () => readJsonBody(req),
    },
    {
      getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
      accountService: deps.devecoAccountService,
    },
  );
  if (devecoAccountResult) {
    writeJson(res, devecoAccountResult.statusCode, devecoAccountResult.body);
    return true;
  }

  const claudeAccountResult = await handleClaudeAccountRoute(
    {
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      readBody: () => readJsonBody(req),
    },
    {
      getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
      accountService: deps.claudeAccountService,
    },
  );
  if (claudeAccountResult) {
    writeJson(res, claudeAccountResult.statusCode, claudeAccountResult.body);
    return true;
  }

  if (await handleProviderQuotaSummaryRoute(res, method, pathname, requestUrl.searchParams, {
    getProviders: () => unifiedProviderService.getAllProviders(),
    // 外层已验证 Gateway 用户。凭据轮换后原批次不可跨授权读取。
    quotaScope: pathname === "/providers/usage-summary"
      ? createHash("sha256").update(deps.config.authToken).digest("hex") : undefined,
    claudeQuotaService: deps.claudeQuotaService,
    usageService: deps.providerUsageService,
    antigravityInstaller: deps.antigravityRuntimeInstaller,
    antigravityAccountService: deps.antigravityAccountService,
    getAntigravityAccountInfo: () => deps.antigravityAccountService.getCachedAccountInfo(),
    failoverCoordinator: deps.accountFailoverCoordinator,
    writeJson,
  })) {
    return true;
  }

  const providerIdMatch = pathname.match(/^\/providers\/([^/]+)$/);
  if (providerIdMatch) {
    const providerId = providerIdMatch[1]!;

    if (method === "GET") {
      const summary = unifiedProviderService.get(providerId);
      if (!summary) {
        writeJson(res, 404, { error: "provider_not_found" });
        return true;
      }
      writeJson(res, 200, { config: summary });
      return true;
    }

    if (method === "PUT") {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法配置。",
          });
          return true;
        }
        const summary = await saveGatewayProvider(deps, providerId, body);
        const savedProvider = unifiedProviderService.getStoredSnapshot(providerId);
        if (savedProvider?.type === "openai-compatible") webCapabilities(deps.config.dataDir).route(savedProvider);
        if (savedProvider && savedProvider.type !== "antigravity") {
          void modelDiscovery.getModels(savedProvider, true)
            .catch(() => console.warn("[model-discovery] Provider 模型能力刷新失败"));
        }

        // 运行配置只更新目标实例，不写全局 TOML/auth，也不打断其他 Provider。
        const stored = unifiedProviderService.getStored(providerId);
        if (stored?.type === "claude-code") {
          await deps.claudeCodeUnifiedConfig.syncLegacyMirror();
        }

        writeJson(res, 200, {
          config: unifiedProviderService.get(providerId) ?? summary,
        });
      } catch (error) {
        if (error instanceof ProviderRuntimeConfigApplyError) {
          writeJson(res, 503, {
            error: "provider_runtime_apply_failed",
            saved: true,
            runtimeApplied: false,
            config: error.savedConfig,
            message: error.message,
          });
          return true;
        }
        if (writeProviderRuntimeStateFailure(res, error)) return true;
        writeJson(res, 400, {
          error: "invalid_provider_config",
          message:
            error instanceof Error ? error.message : "保存 Provider 配置失败",
        });
      }
      return true;
    }

    if (method === "DELETE") {
      try {
        const deleted = unifiedProviderService.getStored(providerId);
        if (!deleted) {
          throw new Error(`Provider 不存在: ${providerId}`);
        }
        const references = collectProviderSessionReferences(
          deps.sessionManager.listSessions(),
          providerId,
        );
        // 默认先拦截被可继续会话引用的 Provider，由前端弹出二次确认后携带 force=1 执行删除。
        const forceDelete = requestUrl.searchParams.get("force") === "1"
          || requestUrl.searchParams.get("force") === "true";
        const modelGroupReferences = await deps.modelGroupService?.providerReferences(providerId) ?? [];
        if (!forceDelete && (references.count > 0 || modelGroupReferences.length > 0)) {
          writeJson(res, 409, {
            error: "provider_in_use",
            message: "Provider 仍被会话或模型分组使用，暂时不能删除。",
            referenceCount: references.count,
            sessionIds: references.sessionIds.filter(id => deps.sessionManager.getSessionById(id)?.internalOrigin !== "botgroup"),
            ...(modelGroupReferences.length > 0 ? { modelGroups: modelGroupReferences } : {}),
          });
          return true;
        }
        const deleteProvider = () => {
          unifiedProviderService.delete(providerId);
          deps.consoleDashboard.clearConsoleUsageCaches();
        };
        if (deleted.type === "codex" || deleted.type === "openai-compatible") {
          await appServerClient.withProviderMutation(
            providerId,
            deleteProvider,
          );
          codexRuntimeConfig.forget(providerId);
        } else {
          deleteProvider();
        }
        if (deleted.type === "claude-code") {
          await deps.claudeCodeUnifiedConfig.syncLegacyMirror();
        }
        writeJson(res, 200, {
          ok: true,
          ...(forceDelete && references.count > 0
            ? { forced: true, referenceCount: references.count }
            : {}),
        });
      } catch (error) {
        if (writeProviderRuntimeStateFailure(res, error)) return true;
        writeJson(res, 404, {
          error: "provider_not_found",
          message:
            error instanceof Error ? error.message : "Provider 不存在",
        });
      }
      return true;
    }
  }

  if (pathname === "/runtimes" || pathname.startsWith("/runtimes/")) {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
      return true;
    }
    if (await handleRuntimeManagerRoute(req, res, method, pathname, requestUrl.searchParams, {
      codexInstaller: deps.codexRuntimeInstaller,
      claudeInstaller: deps.claudeRuntimeInstaller,
      piInstaller: deps.piAgentSdkInstaller,
      piRuntimeDir: deps.config.piAgentRuntimeDir,
      antigravityInstaller: deps.antigravityRuntimeInstaller,
      devecoCodeInstaller: deps.devecoCodeRuntimeInstaller,
      resolveCodexCommand: () => resolveCurrentCodexRuntime(deps.codexRuntimeInstaller.runtimeDir),
      refreshCodexConfig: deps.refreshCodexRuntimeConfig,
      onClaudeRuntimeReady: deps.rediscoverClaudeModels,
      cliAutoProvisionService: deps.cliAutoProvisionService,
      unifiedProviderService: deps.unifiedProviderService,
      onProvidersChanged: () => deps.consoleDashboard.clearConsoleUsageCaches(),
      stopCodexRuntimes: action => action === "update" ? retireIdleCodexRuntimes(appServerClient) : appServerClient.stop(),
      readJsonBody,
      writeJson,
    })) {
      return true;
    }
  }

  const importPreview = pathname === "/providers/codex-import/preview";
  const importConfirm = pathname === "/providers/codex-import/confirm";
  if (method === "POST" && (pathname === "/providers" || importPreview || importConfirm)) {
    try {
      if ((importPreview || importConfirm) && !authorizedAsUser) {
        writeJson(res, 401, { error: "unauthorized" });
        return true;
      }
      let archiveName: string | undefined;
      let body = await readJsonBody(req, importPreview || importConfirm ? IMPORT_BYTES * 2 : undefined);
      if (importPreview || importConfirm) {
        const source = await readCodexImport(body, {
          configPath: deps.config.codexConfigPath,
          existing: () => unifiedProviderService.list().filter((p) => p.type === "openai-compatible"),
        });
        if (importPreview) {
          writeJson(res, 200, { candidates: source.candidates });
          return true;
        }
        archiveName = isRecord(body) && typeof body.key === "string" ? body.key : undefined;
        body = source.selected();
      }
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }
      const summary = unifiedProviderService.create(body, archiveName ? { archiveName } : undefined);
      deps.consoleDashboard.clearConsoleUsageCaches();
      const createdProvider = unifiedProviderService.getStoredSnapshot(summary.id);
      if (createdProvider?.type === "openai-compatible") webCapabilities(deps.config.dataDir).route(createdProvider);
      if (createdProvider && createdProvider.type !== "antigravity") {
        void modelDiscovery.getModels(createdProvider, true)
          .catch(() => console.warn("[model-discovery] Provider 模型能力刷新失败"));
      }
      if (summary.type === "codex" || summary.type === "openai-compatible") {
        try {
          if (createdProvider?.type === "codex" || createdProvider?.type === "openai-compatible") {
            await codexRuntimeConfig.prepare(createdProvider);
          }
        } catch {
          writeJson(res, 503, {
            error: "provider_runtime_apply_failed",
            saved: true,
            runtimeApplied: false,
            message: "Provider 已保存，但独立运行配置应用失败。",
            config: summary,
          });
          return true;
        }
      }
      if (summary.type === "claude-code") {
        await deps.claudeCodeUnifiedConfig.syncLegacyMirror();
      }
      writeJson(res, 201, { config: summary });
    } catch (error) {
      if (error instanceof Error && error.message === "provider_singleton_exists") {
        writeJson(res, 409, {
          error: "provider_singleton_exists",
          message: "该 CLI 运行时仅支持添加一个模型源，多账号请在现有卡片内切换。",
        });
        return true;
      }
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message:
          error instanceof Error ? error.message : "创建 Provider 失败",
      });
    }
    return true;
  }

  // -- Legacy Provider Endpoints --------------------------------------------
  const selectedCodexProviderId = requestUrl.searchParams.get("providerId")?.trim()
    || (typeof req.headers["x-rcodex-provider-id"] === "string"
      ? req.headers["x-rcodex-provider-id"].trim()
      : undefined);

  return handleLegacyProviderEndpoints(ctx, deps, selectedCodexProviderId);
}

async function handleLegacyProviderEndpoints(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
  selectedCodexProviderId: string | undefined,
): Promise<boolean> {
  const { req, res, url, pathname, method } = ctx;
  const { unifiedProviderService, appServerClient, codexRuntimeConfig, modelDiscovery } = deps;

  if (method === "GET" && pathname === "/codex/provider-config") {
    writeJson(res, 200, {
      config: legacyCodexSummary(deps),
    });
    return true;
  }

  if (method === "GET" && pathname === "/codex/account-usage") {
    try {
      const forceRefresh = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`).searchParams.get("refresh") === "true";
      writeJson(res, 200, await deps.codexAccountService.getSnapshot(forceRefresh));
    } catch (error) {
      writeJson(res, 502, {
        error: "codex_account_usage_failed",
        message:
          error instanceof Error ? error.message : "读取 Codex 账号额度失败",
      });
    }
    return true;
  }

  if (method === "GET" && pathname === "/provider/usage") {
    const forceRefresh = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`).searchParams.get("refresh") === "true";
    writeJson(
      res,
      200,
      await deps.legacyProviderUsageService.getSnapshot(forceRefresh),
    );
    return true;
  }

  if (method === "GET" && pathname === "/codex/memory") {
    await handleCodexMemoryRead(res, () => (
      selectedCodexProviderId
        ? deps.codexProviderServices.get(selectedCodexProviderId).memory
        : deps.codexMemoryService
    ).getSettings());
    return true;
  }

  if (method === "PUT" && pathname === "/codex/memory") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法记忆配置。",
        });
        return true;
      }
      writeJson(res, 200, {
        config: await (
          selectedCodexProviderId
            ? deps.codexProviderServices.get(selectedCodexProviderId).memory
            : deps.codexMemoryService
        ).saveSettings(body),
      });
    } catch (error) {
      writeJson(
        res,
        error instanceof CodexMemoryUnsupportedError ? 501 : 400,
        {
          error: error instanceof CodexMemoryUnsupportedError
            ? "memory_unsupported"
            : "invalid_memory_config",
          message: error instanceof Error
            ? error.message
            : "保存记忆配置失败",
        },
      );
    }
    return true;
  }

  if (method === "POST" && pathname === "/codex/memory/reset") {
    try {
      await (
        selectedCodexProviderId
          ? deps.codexProviderServices.get(selectedCodexProviderId).memory
          : deps.codexMemoryService
      ).resetMemory();
      writeJson(res, 200, { ok: true });
    } catch (error) {
      writeJson(
        res,
        error instanceof CodexMemoryUnsupportedError ? 501 : 500,
        {
          error: error instanceof CodexMemoryUnsupportedError
            ? "memory_unsupported"
            : "memory_reset_failed",
          message: error instanceof Error ? error.message : "清空空间记忆失败",
        },
      );
    }
    return true;
  }

  if (method === "GET" && pathname === "/claude-code/config") {
    writeJson(res, 200, {
      config: deps.claudeCodeUnifiedConfig.getSummary() ?? null,
    });
    return true;
  }

  if (method === "POST" && pathname === "/claude-code/config/test") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }

      writeJson(res, 200, await deps.claudeCodeUnifiedConfig.testDraft(body));
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_claude_code_config",
        message:
          error instanceof Error ? error.message : "Claude Code 配置无效",
      });
    }
    return true;
  }

  if (method === "PUT" && pathname === "/claude-code/config") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }

      writeJson(res, 200, { config: await deps.claudeCodeUnifiedConfig.save(body) });
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_claude_code_config",
        message:
          error instanceof Error ? error.message : "保存 Claude Code 配置失败",
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/codex/provider-config/test") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }

      const provider = unifiedProviderService.findFirstByType("openai-compatible");
      writeJson(
        res,
        200,
        provider
          ? await unifiedProviderService.test(provider.id, body)
          : await testCodexProviderConfig(body),
      );
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message: error instanceof Error ? error.message : "Provider 配置无效",
      });
    }
    return true;
  }

  if (method === "PUT" && pathname === "/codex/provider-config") {
    let summary;
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return true;
      }

      // 老客户端单 Provider 入口只映射兼容服务，不再能修改官方认证。
      const current = unifiedProviderService.findFirstByType("openai-compatible");
      const saved = current
        ? await saveGatewayProvider(deps, current.id, body)
        : unifiedProviderService.create({ ...body, type: "openai-compatible" });
      if (!current) deps.consoleDashboard.clearConsoleUsageCaches();
      const stored = unifiedProviderService.getStoredSnapshot(saved.id);
      if (stored?.type === "openai-compatible") webCapabilities(deps.config.dataDir).route(stored);
      if (stored?.type === "openai-compatible") {
        if (!current) {
          const applied = await applySavedProviderRuntimeConfig(
            () => codexRuntimeConfig.prepare(stored),
          );
          if (!applied.applied) throw new ProviderRuntimeConfigApplyError(saved);
        }
        void modelDiscovery.getModels(stored, true).catch(() => undefined);
      }
      summary = legacyCodexSummary(deps);
    } catch (error) {
      if (writeProviderRuntimeStateFailure(res, error)) return true;
      if (error instanceof ProviderRuntimeConfigApplyError) {
        writeJson(res, 503, {
          error: "provider_runtime_apply_failed",
          saved: true,
          runtimeApplied: false,
          config: error.savedConfig,
          message: error.message,
        });
        return true;
      }
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message:
          error instanceof Error ? error.message : "保存 Provider 配置失败",
      });
      return true;
    }

    try {
      writeJson(res, 200, { config: summary });
    } catch (error) {
      writeJson(res, 500, {
        error: "app_server_restart_failed",
        message:
          error instanceof Error
            ? error.message
            : "Provider 配置已保存，但 Codex 服务刷新失败。",
        config: summary,
      });
    }
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/codex/provider-config/refresh-models"
  ) {
    const provider = unifiedProviderService.findFirstByType("openai-compatible");
    try {
      if (provider) {
        await appServerClient.withProviderMutation(provider.id, async () => {
          await unifiedProviderService.refreshModels(provider.id);
          const refreshed = unifiedProviderService.getStoredSnapshot(provider.id);
          if (refreshed?.type === "openai-compatible") {
            await codexRuntimeConfig.prepare(refreshed);
          }
        });
      }
      writeJson(res, 200, {
        config: legacyCodexSummary(deps),
      });
    } catch (error) {
      if (!writeProviderRuntimeStateFailure(res, error)) {
        writeJson(res, 502, {
          error: "provider_models_unavailable",
          message: "模型列表暂不可用，请稍后重试。",
        });
      }
    }
    return true;
  }

  return false;
}
