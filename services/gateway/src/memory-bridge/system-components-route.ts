import type { StoredProviderConfig } from "../provider-config.js";
import type { MemoryBridgeService } from "./memory-bridge-service.js";
import type {
  TestOpenVikingConnectionInput,
  UpdateOpenVikingConfigInput,
} from "./memory-bridge-types.js";
import { SystemComponentValidationError, validateAndNormalizeOpenVikingBaseUrl } from "./system-components-store.js";

export interface SystemComponentsRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorizedAsUser: boolean;
  readBody: (maxBytes?: number) => Promise<unknown>;
}

export interface SystemComponentsRouteResponse {
  statusCode: number;
  body: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SystemComponentValidationError(
      "请求体必须为合法 JSON 对象。",
      "invalid_request",
      400,
    );
  }
  return value as Record<string, unknown>;
}

function parseOptionalNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === "") return undefined;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  throw new SystemComponentValidationError(
    "数值参数格式不正确。",
    "invalid_number",
    400,
  );
}

const modelsPath = "/console-api/system/components/openviking/models";
const restartPath = "/console-api/system/components/openviking/restart";
const installPresetsPath = "/console-api/system/components/openviking/install-presets";

function installPresets(providers: StoredProviderConfig[]) {
  return {
    ok: true,
    defaults: {
      port: 1933,
      image: "openviking/openviking:latest",
      llmModelPlaceholder: "gpt-4o-mini",
      embeddingModelPlaceholder: "text-embedding-3-small",
      apiKeyPlaceholder: "<替换为你的模型 API Key>",
    },
    providers: providers.flatMap(p => {
      if (!p.enabled || p.type !== "openai-compatible" || p.voucherMeta?.mode === "trial_encrypted") return [];
      if (!/^https?:\/\//i.test(p.baseUrl) || !URL.canParse(p.baseUrl)) return [];
      const url = new URL(p.baseUrl);
      // 只投影可公开字段，避免透传 URL 中的认证信息及查询参数。
      const preset = {
        providerId: p.id,
        name: p.displayName,
        type: p.type,
        baseUrl: url.origin + url.pathname,
        defaultModel: p.defaultModel.trim() || undefined,
        models: [...new Set(p.models.map(model => model.trim()).filter(Boolean))].slice(0, 50),
      };
      // 防止用户误把模型密钥粘贴到路径、显示名或模型名中。
      const key = p.apiKey?.trim();
      if (key && [preset.providerId, preset.name, preset.baseUrl, preset.defaultModel, ...preset.models]
        .some(value => value?.includes(key))) return [];
      return [preset];
    }),
  };
}

/**
 * Console「系统组件」配置与运行态接口：
 * - GET  /console-api/system/components
 * - GET  /console-api/system/components/openviking/install-presets
 * - PUT  /console-api/system/components/openviking
 * - POST /console-api/system/components/openviking/test
 */
export async function handleSystemComponentsRoute(
  request: SystemComponentsRouteRequest,
  memoryBridge?: MemoryBridgeService,
  readProviders: () => StoredProviderConfig[] = () => [],
): Promise<SystemComponentsRouteResponse | undefined> {
  const { pathname, method } = request;
  if (
    pathname !== modelsPath && pathname !== restartPath
    && pathname !== installPresetsPath
    && pathname !== "/console-api/system/components"
    && pathname !== "/console-api/system/components/openviking"
    && pathname !== "/console-api/system/components/openviking/test"
  ) {
    return undefined;
  }

  if (request.authorizedAsUser !== true) {
    return {
      statusCode: 401,
      body: { ok: false, error: "unauthorized", message: "缺少有效用户认证信息。" },
    };
  }

  if (pathname === installPresetsPath) {
    if (method !== "GET") {
      return { statusCode: 405, body: { ok: false, error: "method_not_allowed" } };
    }
    return { statusCode: 200, body: installPresets(readProviders()) };
  }

  if (!memoryBridge) {
    return {
      statusCode: 503,
      body: { ok: false, error: "memory_bridge_unavailable", message: "记忆桥接服务尚未就绪。" },
    };
  }

  try {
    if (pathname === modelsPath || pathname === restartPath) {
      if (pathname === modelsPath && method === "GET")
        return { statusCode: 200, body: await memoryBridge.getOpenVikingModelConfig() };
      if (pathname === modelsPath && method === "PATCH")
        return { statusCode: 200, body: await memoryBridge.updateOpenVikingModelConfig(asRecord(await request.readBody(32 * 1024))) };
      if (pathname === restartPath && method === "POST")
        return { statusCode: 202, body: await memoryBridge.restartOpenViking(asRecord(await request.readBody(32 * 1024))) };
      return { statusCode: 405, body: { ok: false, error: "method_not_allowed" } };
    }
    if (pathname === "/console-api/system/components") {
      if (method !== "GET") {
        return { statusCode: 405, body: { ok: false, error: "method_not_allowed" } };
      }
      const probe = request.searchParams.get("probe") !== "0";
      const openViking = await memoryBridge.getOpenVikingSnapshot({ probe });
      return {
        statusCode: 200,
        body: {
          ok: true,
          components: {
            openViking,
          },
        },
      };
    }

    if (pathname === "/console-api/system/components/openviking") {
      if (method === "GET") {
        const probe = request.searchParams.get("probe") !== "0";
        const openViking = await memoryBridge.getOpenVikingSnapshot({ probe });
        return {
          statusCode: 200,
          body: { ok: true, component: openViking },
        };
      }
      if (method !== "PUT" && method !== "PATCH") {
        return { statusCode: 405, body: { ok: false, error: "method_not_allowed" } };
      }
      const body = asRecord(await request.readBody(32 * 1024));
      if (typeof body.baseUrl === "string") validateAndNormalizeOpenVikingBaseUrl(body.baseUrl);
      if (body.rootApiKey !== undefined && body.rootApiKey !== null && typeof body.rootApiKey !== "string")
        throw new SystemComponentValidationError("管理密钥格式不正确。", "openviking_config_invalid");
      if ((await memoryBridge.getOpenVikingSnapshot({ probe: false })).config.source === "env")
        throw new SystemComponentValidationError("连接由环境变量托管，请在服务端修改。", "openviking_env_managed", 403);
      const input: UpdateOpenVikingConfigInput = {
        ...(body.rootApiKey === null || typeof body.rootApiKey === "string" ? { rootApiKey: body.rootApiKey } : {}),
        ...(body.clearRootApiKey === true ? { clearRootApiKey: true } : {}),
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
        ...(typeof body.baseUrl === "string" ? { baseUrl: body.baseUrl } : {}),
        ...(body.apiKey === null || typeof body.apiKey === "string"
          ? { apiKey: body.apiKey }
          : {}),
        ...(body.clearApiKey === true ? { clearApiKey: true } : {}),
        ...(body.requestTimeoutMs !== undefined
          ? { requestTimeoutMs: parseOptionalNumber(body.requestTimeoutMs) }
          : {}),
        ...(body.circuitFailureThreshold !== undefined
          ? { circuitFailureThreshold: parseOptionalNumber(body.circuitFailureThreshold) }
          : {}),
        ...(body.circuitCooldownMs !== undefined
          ? { circuitCooldownMs: parseOptionalNumber(body.circuitCooldownMs) }
          : {}),
      };
      const component = await memoryBridge.updateOpenVikingConfig(input);
      return {
        statusCode: 200,
        body: { ok: true, component },
      };
    }

    // /console-api/system/components/openviking/test
    if (method !== "POST") {
      return { statusCode: 405, body: { ok: false, error: "method_not_allowed" } };
    }
    const rawBody = await request.readBody(16 * 1024).catch(() => ({}));
    const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};
    const testInput: TestOpenVikingConnectionInput = {
      ...(typeof body.baseUrl === "string" ? { baseUrl: body.baseUrl } : {}),
      ...(body.apiKey === null || typeof body.apiKey === "string"
        ? { apiKey: body.apiKey }
        : {}),
      ...(body.clearApiKey === true ? { clearApiKey: true } : {}),
      ...(body.requestTimeoutMs !== undefined
        ? { requestTimeoutMs: parseOptionalNumber(body.requestTimeoutMs) }
        : {}),
    };
    const result = await memoryBridge.testOpenVikingConnection(testInput);
    return {
      statusCode: 200,
      body: result,
    };
  } catch (error) {
    if (error instanceof SystemComponentValidationError) {
      return {
        statusCode: error.statusCode,
        body: { ok: false, error: error.code, message: error.message },
      };
    }
    return {
      statusCode: 400,
      body: {
        ok: false,
        error: "system_component_error",
        message: "操作失败，请检查参数后重试。",
      },
    };
  }
}
