import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  OPENVIKING_CONFIG_DEFAULTS,
  type OpenVikingComponentPublicConfig,
  type OpenVikingConfig,
  type OpenVikingConfigSource,
  type UpdateOpenVikingConfigInput,
} from "./memory-bridge-types.js";

const SYSTEM_COMPONENTS_FILENAME = "system-components.json";

export interface PersistedOpenVikingComponentConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  rootApiKey?: string;
  requestTimeoutMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  updatedAt: string;
}

export interface SystemComponentsConfigFile {
  version: 1;
  updatedAt: string;
  components: {
    openViking?: PersistedOpenVikingComponentConfig;
    /** 预留后续系统级外部组件（如本地 Ollama）配置挂载点。 */
    [componentId: string]: unknown;
  };
}

export class SystemComponentValidationError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "SystemComponentValidationError";
  }
}

export interface ResolvedOpenVikingComponentState {
  config: OpenVikingConfig;
  source: OpenVikingConfigSource;
  updatedAt: string | null;
}

export function maskApiKey(apiKey?: string): { hasApiKey: boolean; apiKeyMasked: string | null } {
  const trimmed = apiKey?.trim();
  if (!trimmed) {
    return { hasApiKey: false, apiKeyMasked: null };
  }
  if (trimmed.length <= 8) {
    return { hasApiKey: true, apiKeyMasked: "****" };
  }
  return {
    hasApiKey: true,
    apiKeyMasked: `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`,
  };
}

export function validateAndNormalizeOpenVikingBaseUrl(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SystemComponentValidationError(
      "服务地址格式不正确，请输入合法的 HTTP/HTTPS 地址（例如 http://127.0.0.1:1933）。",
      "openviking_invalid_url",
      400,
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SystemComponentValidationError(
      "服务地址仅支持 http:// 或 https:// 协议。",
      "openviking_invalid_url",
      400,
    );
  }
  if (parsed.username || parsed.password) {
    throw new SystemComponentValidationError(
      "服务地址中禁止内嵌账号或密码，请改用「访问密钥」字段填写。",
      "openviking_invalid_url",
      400,
    );
  }
  if (parsed.search || parsed.hash) {
    throw new SystemComponentValidationError(
      "服务地址不能包含查询参数或锚点。",
      "openviking_invalid_url",
      400,
    );
  }
  const normalizedPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function clampOpenVikingTuning(input: {
  requestTimeoutMs?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
}): {
  requestTimeoutMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
} {
  const timeoutRaw = input.requestTimeoutMs;
  const thresholdRaw = input.circuitFailureThreshold;
  const cooldownRaw = input.circuitCooldownMs;

  const requestTimeoutMs = typeof timeoutRaw === "number" && Number.isFinite(timeoutRaw)
    ? Math.max(200, Math.min(3_000, Math.round(timeoutRaw)))
    : OPENVIKING_CONFIG_DEFAULTS.requestTimeoutMs;

  const circuitFailureThreshold = typeof thresholdRaw === "number" && Number.isFinite(thresholdRaw)
    ? Math.max(1, Math.min(20, Math.round(thresholdRaw)))
    : OPENVIKING_CONFIG_DEFAULTS.circuitFailureThreshold;

  const circuitCooldownMs = typeof cooldownRaw === "number" && Number.isFinite(cooldownRaw)
    ? Math.max(1_000, Math.min(300_000, Math.round(cooldownRaw)))
    : OPENVIKING_CONFIG_DEFAULTS.circuitCooldownMs;

  return { requestTimeoutMs, circuitFailureThreshold, circuitCooldownMs };
}

export function toPublicOpenVikingConfig(
  state: ResolvedOpenVikingComponentState,
): OpenVikingComponentPublicConfig {
  const masked = maskApiKey(state.config.apiKey);
  const root = maskApiKey(state.config.rootApiKey);
  return {
    enabled: Boolean(state.config.enabled && state.config.baseUrl),
    baseUrl: state.config.baseUrl ?? "",
    hasApiKey: masked.hasApiKey,
    apiKeyMasked: masked.apiKeyMasked,
    hasRootApiKey: root.hasApiKey,
    rootApiKeyMasked: root.apiKeyMasked,
    requestTimeoutMs: state.config.requestTimeoutMs,
    circuitFailureThreshold: state.config.circuitFailureThreshold,
    circuitCooldownMs: state.config.circuitCooldownMs,
    source: state.source,
    updatedAt: state.updatedAt,
  };
}

/**
 * 系统组件配置持久化存储（`system-components.json`，权限强制 0600）。
 * 优先级：UI 持久化配置 > 环境变量 RCODEX_OPENVIKING_* > 默认未启用。
 */
export class SystemComponentsStore {
  readonly filePath: string;
  private cachedDoc?: SystemComponentsConfigFile;

  constructor(
    dataDir: string,
    private readonly envOpenViking: OpenVikingConfig,
  ) {
    this.filePath = path.join(dataDir, SYSTEM_COMPONENTS_FILENAME);
  }

  private resolveEnvSource(): "env" | "default" {
    return this.envOpenViking.enabled || Boolean(this.envOpenViking.baseUrl?.trim())
      ? "env"
      : "default";
  }

  private normalizeEnvConfig(): OpenVikingConfig {
    const tuning = clampOpenVikingTuning(this.envOpenViking);
    const baseUrl = this.envOpenViking.baseUrl?.trim().replace(/\/+$/, "") || undefined;
    const rootApiKey = this.envOpenViking.rootApiKey?.trim();
    const apiKey = this.envOpenViking.apiKey?.trim() || undefined;
    return {
      enabled: Boolean(this.envOpenViking.enabled && baseUrl),
      ...(baseUrl ? { baseUrl } : {}),
      ...(apiKey ? { apiKey } : {}),
      ...(rootApiKey ? { rootApiKey } : {}),
      ...tuning,
    };
  }

  async loadDocument(): Promise<SystemComponentsConfigFile | undefined> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as SystemComponentsConfigFile;
      if (!parsed || typeof parsed !== "object" || typeof parsed.components !== "object") {
        return undefined;
      }
      this.cachedDoc = parsed;
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  }

  async resolveOpenVikingState(): Promise<ResolvedOpenVikingComponentState> {
    const doc = await this.loadDocument().catch(() => undefined);
    const persisted = doc?.components?.openViking;
    if (persisted && typeof persisted === "object") {
      const tuning = clampOpenVikingTuning(persisted);
      const baseUrl = persisted.baseUrl?.trim().replace(/\/+$/, "") || undefined;
      const rootApiKey = persisted.rootApiKey?.trim();
      const apiKey = persisted.apiKey?.trim() || undefined;
      return {
        config: {
          enabled: Boolean(persisted.enabled && baseUrl),
          ...(baseUrl ? { baseUrl } : {}),
          ...(apiKey ? { apiKey } : {}),
          ...(rootApiKey ? { rootApiKey } : {}),
          ...tuning,
        },
        source: "ui",
        updatedAt: typeof persisted.updatedAt === "string" ? persisted.updatedAt : doc?.updatedAt ?? null,
      };
    }

    return {
      config: this.normalizeEnvConfig(),
      source: this.resolveEnvSource(),
      updatedAt: null,
    };
  }

  async saveOpenVikingConfig(
    input: UpdateOpenVikingConfigInput,
  ): Promise<ResolvedOpenVikingComponentState> {
    const current = await this.resolveOpenVikingState();
    const existingDoc = this.cachedDoc ?? (await this.loadDocument().catch(() => undefined));

    const nextEnabled = typeof input.enabled === "boolean" ? input.enabled : current.config.enabled;
    const nextBaseUrl = input.baseUrl !== undefined
      ? validateAndNormalizeOpenVikingBaseUrl(input.baseUrl)
      : current.config.baseUrl;

    if (nextEnabled && !nextBaseUrl) {
      throw new SystemComponentValidationError(
        "启用 OpenViking 时必须填写合法的服务地址。",
        "openviking_url_required",
        400,
      );
    }

    // 地址变更不得把已保存凭据带到另一台服务器。
    const sameTarget = nextBaseUrl === current.config.baseUrl;
    const root = input.rootApiKey?.trim();
    if (root && /[*•]/.test(root)) {
      throw new SystemComponentValidationError("请填写真实管理密钥。", "openviking_config_invalid");
    }
    const nextRoot = input.clearRootApiKey || input.rootApiKey === null
      ? undefined : root || (sameTarget ? current.config.rootApiKey : undefined);
    let nextApiKey: string | undefined;
    if (input.clearApiKey === true || input.apiKey === null || input.apiKey === "") {
      nextApiKey = undefined;
    } else if (typeof input.apiKey === "string") {
      const trimmed = input.apiKey.trim();
      nextApiKey = trimmed || undefined;
    } else {
      nextApiKey = sameTarget ? current.config.apiKey : undefined;
    }

    const tuning = clampOpenVikingTuning({
      requestTimeoutMs: input.requestTimeoutMs ?? current.config.requestTimeoutMs,
      circuitFailureThreshold: input.circuitFailureThreshold ?? current.config.circuitFailureThreshold,
      circuitCooldownMs: input.circuitCooldownMs ?? current.config.circuitCooldownMs,
    });

    const nowIso = new Date().toISOString();
    const persistedEntry: PersistedOpenVikingComponentConfig = {
      enabled: nextEnabled,
      ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
      ...(nextApiKey ? { apiKey: nextApiKey } : {}),
      ...(nextRoot ? { rootApiKey: nextRoot } : {}),
      ...tuning,
      updatedAt: nowIso,
    };

    const nextDoc: SystemComponentsConfigFile = {
      version: 1,
      updatedAt: nowIso,
      components: {
        ...(existingDoc?.components ?? {}),
        openViking: persistedEntry,
      },
    };

    await this.writeDocumentAtomic(nextDoc);
    this.cachedDoc = nextDoc;

    return {
      config: {
        enabled: Boolean(persistedEntry.enabled && persistedEntry.baseUrl),
        ...(persistedEntry.baseUrl ? { baseUrl: persistedEntry.baseUrl } : {}),
        ...(nextRoot ? { rootApiKey: nextRoot } : {}),
        ...(persistedEntry.apiKey ? { apiKey: persistedEntry.apiKey } : {}),
        ...tuning,
      },
      source: "ui",
      updatedAt: nowIso,
    };
  }

  private async writeDocumentAtomic(doc: SystemComponentsConfigFile): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    const serialized = `${JSON.stringify(doc, null, 2)}\n`;
    const handle = await fs.open(tmpPath, "wx", 0o600);
    try {
      try {
        await handle.writeFile(serialized);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.filePath);
    } catch (error) {
      await fs.rm(tmpPath, { force: true });
      throw error;
    }
  }
}
