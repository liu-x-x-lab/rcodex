import fs from "node:fs";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { DEFAULT_ACP_MAX_PROCESSES } from "./acp/acp-runtime-client.js";
import { DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS } from "./deploy-handoff.js";

const DEPLOY_VERIFICATION_MIN = 1;
const DEPLOY_VERIFICATION_MAX = 30;

export const ACP_MAX_PROCESSES_MIN = 4;
export const ACP_MAX_PROCESSES_MAX = 64;
export const ACP_MAX_PROCESSES_DEFAULT = DEFAULT_ACP_MAX_PROCESSES;

export type AcpRuntimeSettingsSource = "persisted" | "env" | "default";

export interface AcpRuntimeSettingsSnapshot {
  acpMaxProcesses: number;
  defaultAcpMaxProcesses: number;
  minAcpMaxProcesses: number;
  maxAcpMaxProcesses: number;
  deployVerificationMaxHops: number;
  minDeployVerificationMaxHops: number;
  maxDeployVerificationMaxHops: number;
  defaultDeployVerificationMaxHops: number;
  /** 仅描述 CLI 并发设置来源，兼容旧客户端。 */
  source: AcpRuntimeSettingsSource;
}

interface PersistedAcpRuntimeSettings {
  version: 1;
  acpMaxProcesses?: number;
  deployVerificationMaxHops?: number;
  updatedAt: string;
}

export class AcpRuntimeSettingsError extends Error {
  constructor(
    public readonly code: "acp_max_processes_invalid" | "deploy_verification_max_hops_invalid" | "acp_runtime_settings_storage_failed",
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "AcpRuntimeSettingsError";
  }
}

/**
 * 校验并提取合法的 ACP CLI 最大并发进程数（4~64 之间的整数）。
 */
export function validateAcpMaxProcesses(raw: unknown): number {
  if (
    typeof raw !== "number"
    || !Number.isFinite(raw)
    || !Number.isInteger(raw)
    || raw < ACP_MAX_PROCESSES_MIN
    || raw > ACP_MAX_PROCESSES_MAX
  ) {
    throw new AcpRuntimeSettingsError(
      "acp_max_processes_invalid",
      400,
      `CLI 并发上限须为 ${ACP_MAX_PROCESSES_MIN} 至 ${ACP_MAX_PROCESSES_MAX} 之间的整数。`,
    );
  }
  return raw;
}

function isValidDeployHops(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= DEPLOY_VERIFICATION_MIN && value <= DEPLOY_VERIFICATION_MAX;
}

/** 解析环境变量 RCODEX_ACP_MAX_PROCESSES；超出范围或非法时返回 undefined 回落默认值。 */
export function parseAcpMaxProcessesEnv(rawValue: string | undefined): number | undefined {
  const trimmed = rawValue?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  if (
    !Number.isInteger(parsed)
    || parsed < ACP_MAX_PROCESSES_MIN
    || parsed > ACP_MAX_PROCESSES_MAX
  ) {
    return undefined;
  }
  return parsed;
}

/**
 * ACP CLI 运行时配置存储：
 * - 持久化于 dataDir/acp-runtime-settings.json，未显式保存时兼容环境变量 RCODEX_ACP_MAX_PROCESSES 与默认 16；
 * - 保存时原子写盘并回调运行中实例热更新，无需重启 Gateway。
 */
export class AcpRuntimeSettingsStore {
  private persistedMaxProcesses?: number;
  private deployVerificationMaxHops = DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS;
  private readonly envFallback?: number;
  private onApply?: (maxProcesses: number) => void;

  constructor(
    private readonly filePath: string,
    envFallback?: number,
    onApply?: (maxProcesses: number) => void,
  ) {
    this.envFallback =
      typeof envFallback === "number"
      && Number.isInteger(envFallback)
      && envFallback >= ACP_MAX_PROCESSES_MIN
      && envFallback <= ACP_MAX_PROCESSES_MAX
        ? envFallback
        : undefined;
    this.onApply = onApply;
  }

  /** 注册运行时实例热更新回调（在 bootstrap 构造客户端后绑定）。 */
  bindApplier(applier: (maxProcesses: number) => void): void {
    this.onApply = applier;
  }

  loadSync(): AcpRuntimeSettingsSnapshot {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf8").trim();
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedAcpRuntimeSettings>;
          if (parsed?.version === 1 && isValidDeployHops(parsed.deployVerificationMaxHops)) {
            this.deployVerificationMaxHops = parsed.deployVerificationMaxHops;
          }
          if (parsed && parsed.version === 1 && typeof parsed.acpMaxProcesses === "number") {
            const val = parsed.acpMaxProcesses;
            if (
              Number.isInteger(val)
              && val >= ACP_MAX_PROCESSES_MIN
              && val <= ACP_MAX_PROCESSES_MAX
            ) {
              this.persistedMaxProcesses = val;
            }
          }
        }
      }
    } catch (error) {
      console.warn("[runtime-settings] 读取运行设置失败，沿用已有值或默认值", error instanceof Error ? error.name : "unknown");
    }
    return this.snapshot();
  }

  getMaxProcesses(): number {
    return this.snapshot().acpMaxProcesses;
  }

  snapshot(): AcpRuntimeSettingsSnapshot {
    return {
      acpMaxProcesses: this.persistedMaxProcesses ?? this.envFallback ?? ACP_MAX_PROCESSES_DEFAULT,
      defaultAcpMaxProcesses: ACP_MAX_PROCESSES_DEFAULT,
      minAcpMaxProcesses: ACP_MAX_PROCESSES_MIN,
      maxAcpMaxProcesses: ACP_MAX_PROCESSES_MAX,
      source: this.persistedMaxProcesses !== undefined ? "persisted" : this.envFallback !== undefined ? "env" : "default",
      deployVerificationMaxHops: this.deployVerificationMaxHops,
      defaultDeployVerificationMaxHops: DEFAULT_DEPLOY_VERIFICATION_MAX_HOPS,
      minDeployVerificationMaxHops: DEPLOY_VERIFICATION_MIN,
      maxDeployVerificationMaxHops: DEPLOY_VERIFICATION_MAX,
    };
  }

  updateMaxProcesses(raw: unknown): AcpRuntimeSettingsSnapshot {
    return this.update({ acpMaxProcesses: raw });
  }

  update(patch: Record<string, unknown>): AcpRuntimeSettingsSnapshot {
    const changeHops = Object.hasOwn(patch, "deployVerificationMaxHops");
    // 空请求沿用原 CLI 校验错误。只改验收上限时不把环境变量兜底值固化到磁盘。
    const changeCli = Object.hasOwn(patch, "acpMaxProcesses") || !changeHops;
    const processes = changeCli ? validateAcpMaxProcesses(patch.acpMaxProcesses) : this.persistedMaxProcesses;
    const hops = changeHops ? patch.deployVerificationMaxHops : this.deployVerificationMaxHops;
    if (!isValidDeployHops(hops)) {
      throw new AcpRuntimeSettingsError(
        "deploy_verification_max_hops_invalid", 400,
        `部署验收接力上限须为 ${DEPLOY_VERIFICATION_MIN} 至 ${DEPLOY_VERIFICATION_MAX} 之间的整数。`,
      );
    }
    const document: PersistedAcpRuntimeSettings = {
      version: 1,
      ...(processes !== undefined ? { acpMaxProcesses: processes } : {}),
      deployVerificationMaxHops: hops,
      updatedAt: new Date().toISOString(),
    };
    try {
      writeJsonFileAtomic(this.filePath, document, {
        writeFileSync: (file, content, encoding) =>
          fs.writeFileSync(file, content, { encoding, mode: 0o600, flag: "wx" }),
      });
    } catch {
      throw new AcpRuntimeSettingsError(
        "acp_runtime_settings_storage_failed",
        500,
        "保存运行设置失败，请检查磁盘权限后重试。",
      );
    }
    this.deployVerificationMaxHops = hops;
    this.persistedMaxProcesses = processes;
    if (changeCli && processes !== undefined) this.onApply?.(processes);
    return this.snapshot();
  }
}
