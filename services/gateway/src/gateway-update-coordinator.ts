import { UpdateCheckError } from "./update-network.js";
export type GatewayUpdatePhase = "idle" | "installing" | "ready" | "restarting" | "failed";
export type GatewayUpdateStage = GatewayUpdatePhase | "checking" | "verifying";

export interface GatewayUpdateStatus {
  phase: GatewayUpdatePhase;
  currentVersion: string;
  targetVersion: string;
  installedVersion: string;
  errorMessage: string;
  // 新字段保持可选，兼容仍使用原 phase 协议的客户端。
  stage?: GatewayUpdateStage;
  supported?: boolean;
  unsupportedReason?: string;
  errorCode?: string;
  sourceUrl?: string;
  hint?: string;
  startedAt?: string;
  updatedAt?: string;
}

interface GatewayUpdateCoordinatorOptions {
  currentVersion: string;
  supported?: boolean;
  getTargetVersion: () => Promise<string>;
  installVersion: (
    targetVersion: string,
    onStage: (stage: "installing" | "verifying") => void,
  ) => Promise<{ currentVersion: string }>;
  scheduleRestart: (targetVersion: string) => Promise<void>;
}

export class GatewayUpdateCoordinator {
  private status: GatewayUpdateStatus;
  private currentTask: Promise<void> | null = null;
  private restartTask: Promise<GatewayUpdateStatus> | null = null;

  constructor(private readonly options: GatewayUpdateCoordinatorOptions) {
    this.status = {
      phase: "idle", stage: "idle",
      currentVersion: options.currentVersion,
      targetVersion: "", installedVersion: "", errorMessage: "", errorCode: "",
      supported: options.supported !== false,
      unsupportedReason: options.supported === false
        ? "此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。" : "",
      startedAt: "", updatedAt: new Date().toISOString(),
    };
  }

  getStatus(): GatewayUpdateStatus { return { ...this.status }; }

  private patch(patch: Partial<GatewayUpdateStatus>): void {
    if (patch.stage === "checking") { delete this.status.sourceUrl; delete this.status.hint; }
    this.status = { ...this.status, ...patch, updatedAt: new Date().toISOString() };
  }

  startDownload(): GatewayUpdateStatus {
    if (!this.status.supported || this.currentTask || this.restartTask
      || this.status.phase === "ready" || this.status.phase === "restarting"
      || (this.status.installedVersion && this.status.installedVersion === this.status.targetVersion)) {
      return this.getStatus();
    }
    this.patch({
      phase: "installing", stage: "checking", targetVersion: "", installedVersion: "",
      errorMessage: "", errorCode: "", startedAt: new Date().toISOString(),
    });
    this.currentTask = this.runDownload().finally(() => { this.currentTask = null; });
    return this.getStatus();
  }

  async waitForCurrentTask(): Promise<void> { await this.currentTask; }

  async startRestart(): Promise<GatewayUpdateStatus> {
    // 必须在异步交接之前占用重启状态，合并 App/Console 同时点击的请求。
    if (this.restartTask) return this.restartTask;
    if (this.status.phase === "restarting") return this.getStatus();
    const canRestart = this.status.supported && this.status.targetVersion
      && this.status.installedVersion === this.status.targetVersion
      && (this.status.phase === "ready" || this.status.phase === "failed");
    if (!canRestart) throw new Error("Gateway update is not ready to restart");
    this.patch({ phase: "restarting", stage: "restarting", errorMessage: "", errorCode: "" });
    this.restartTask = this.runRestart().finally(() => { this.restartTask = null; });
    return this.restartTask;
  }

  private async runRestart(): Promise<GatewayUpdateStatus> {
    try {
      await this.options.scheduleRestart(this.status.targetVersion);
    } catch {
      this.patch({
        phase: "failed", stage: "failed", errorCode: "restart_failed",
        errorMessage: "无法重启 Gateway，请重试或在部署设备上重启服务。",
      });
      throw new Error("Gateway restart handoff failed");
    }
    return this.getStatus();
  }

  private async runDownload(): Promise<void> {
    try {
      const targetVersion = await this.options.getTargetVersion();
      this.patch({ targetVersion, stage: "installing" });
      const result = await this.options.installVersion(targetVersion, (stage) => this.patch({ stage }));
      this.patch({ stage: "verifying" });
      if (result.currentVersion !== targetVersion) throw new Error("installed_version_mismatch");
      this.patch({ phase: "ready", stage: "ready", installedVersion: result.currentVersion });
    } catch (error) {
      if (this.status.stage === "checking" && error instanceof UpdateCheckError) {
        this.patch({ phase: "failed", stage: "failed", installedVersion: "", errorCode: error.errorCode,
          errorMessage: error.message, sourceUrl: error.sourceUrl, hint: error.hint });
        return;
      }
      const detail = error instanceof Error ? error.message : "";
      const [errorCode, errorMessage] = this.status.stage === "checking"
        ? ["check_failed", "无法获取可用更新，请稍后重新检查。"]
        : this.status.stage === "verifying"
          ? ["verification_failed", "更新校验失败，请重新安装。"]
          : /EACCES|EPERM/i.test(detail)
            ? ["permission_denied", "没有 npm 安装权限，请在部署设备上检查安装目录权限。"]
            : ["install_failed", "安装失败，请检查网络和 npm 安装权限后重试。"];
      this.patch({ phase: "failed", stage: "failed", installedVersion: "", errorCode, errorMessage });
    }
  }
}
