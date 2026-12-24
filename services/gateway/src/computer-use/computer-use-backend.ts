import { VmAgentLauncher } from "../vm/vm-agent-launcher.js";
import path from "node:path";
import { ComputerUseSession, type ComputerUseSessionOptions } from "./computer-use-session.js";
import { computerUseSessionBridge } from "./computer-use-session-bridge.js";
import type { ComputerUseConfig } from "./computer-use-config.js";
import { ComputerUseError } from "./computer-use-errors.js";
import type { ApprovalStore } from "../approval-store.js";
import type { SessionStore } from "../session-store.js";
import type { SessionEventPublisher } from "../session/session-event-publisher.js";
import { QemuKvmVmRuntime, type QemuVmHost } from "../vm/qemu-kvm-vm-runtime.js";
import { FixedRemoteVmLeaseProvider, RemoteVmRuntime, UnavailableRemoteVmLeaseProvider } from "../vm/remote-vm-runtime.js";
import {
  clearRemoteVmProfile,
  probeRemoteVmHostCapabilities,
  type SshVmHostOptions,
} from "../vm/ssh-vm-agent-transport.js";
import type { VmRuntime } from "../vm/vm-runtime.js";
import { VmAgentClient } from "../vm/vm-agent-client.js";
import { QemuHost } from "../vm/qemu-host.js";
// Task 6 从此装配 HTTP/Stream；当前仅注册生命周期，关闭开关时不探测宿主或创建目录。
export class ComputerUseBackend {
  readonly runtime: VmRuntime & { shutdown(): Promise<void> };
  private readonly remoteRuntime?: RemoteVmRuntime;
  private readonly remoteHostOptions?: SshVmHostOptions;
  private readonly sessions = new Map<string, ComputerUseSession>();
  private closed = false;
  private readonly launcher: VmAgentLauncher;
  private shutdownHook?: () => Promise<void>;
  get limits() { return this.config.limits; }
  registerShutdown(hook: () => Promise<void>): void { this.shutdownHook = hook; }
  getRemoteSshOptions(): SshVmHostOptions | undefined {
    if (!this.config.enabled || this.closed) return undefined;
    return this.remoteHostOptions;
  }
  async clearPersistentProfile(spaceId: string): Promise<void> {
    if (!this.config.enabled || this.closed || !this.remoteHostOptions) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    await clearRemoteVmProfile(this.remoteHostOptions, spaceId);
  }
  async executor(
    vmId: string,
    sessionId: string,
    options?: { initialUrl?: string; persistentBrowserSpaceId?: string; incognito?: boolean },
  ): Promise<import("../vm/vm-agent-client.js").VmExecutor> {
    if (this.remoteRuntime) {
      return new VmAgentClient(
        this.remoteRuntime.agent(vmId, sessionId, options?.initialUrl, {
          persistentBrowserSpaceId: options?.persistentBrowserSpaceId,
          incognito: options?.incognito,
        }),
        { width: 1280, height: 900 },
        sessionId,
      );
    }
    return this.launcher.client(vmId, sessionId);
  }
  constructor(private readonly config: ComputerUseConfig, dataDir: string, host?: QemuVmHost) {
    this.launcher = new VmAgentLauncher(path.join(dataDir, "computer-use", "tasks"));
    if (config.enabled && config.remote?.enabled) {
      const remote = config.remote;
      const complete = Boolean(remote.vmId && remote.host && remote.identityFile && remote.knownHostsFile);
      if (complete) {
        this.remoteHostOptions = {
          host: remote.host,
          user: remote.user,
          port: remote.port,
          identityFile: remote.identityFile,
          knownHostsFile: remote.knownHostsFile,
        };
      }
      this.remoteRuntime = new RemoteVmRuntime({ limits: config.limits,
        provider: complete
          ? new FixedRemoteVmLeaseProvider(remote.vmId, () => probeRemoteVmHostCapabilities({
              host: remote.host, user: remote.user, port: remote.port,
              identityFile: remote.identityFile, knownHostsFile: remote.knownHostsFile,
            }))
          : new UnavailableRemoteVmLeaseProvider(), agent: {
          host: remote.host, user: remote.user, port: remote.port,
          identityFile: remote.identityFile || "/invalid", knownHostsFile: remote.knownHostsFile || "/invalid", initialUrl: remote.initialUrl,
        } });
      this.runtime = this.remoteRuntime;
      return;
    }
    this.runtime = new QemuKvmVmRuntime(host ?? new QemuHost({
      root: path.join(dataDir, "computer-use", "tasks"), image: config.imagePath ?? "",
      imageSha256: config.imageSha256 ?? "",
      agentReady: () => config.agentManifestPath ? this.launcher.manifestReady(config.agentManifestPath, config.imageSha256 ?? "") : Promise.resolve(false),
      agentHealth: (socket, signal) => this.launcher.health(socket, signal),
      closeAgent: id => this.launcher.close(id),
    }), config.enabled, config.limits);
  }
  attachSession(options: Omit<ComputerUseSessionOptions, "runtime" | "onState" | "onHumanInput">,
    store: SessionStore, approvals: ApprovalStore,
    publisher: Pick<SessionEventPublisher, "emitApprovalRequested" | "emitApprovalResolved">): ComputerUseSession {
    if (!this.config.enabled || this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    if (!store.getSessionById(options.gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (this.sessions.size >= this.config.limits.maxConcurrent || this.sessions.has(options.sessionId))
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    const session = new ComputerUseSession({ ...options, runtime: this.runtime, limits: this.config.limits,
      ...computerUseSessionBridge(options.gatewaySessionId, options.sessionId, store, approvals, publisher) });
    this.sessions.set(options.sessionId, session); return session;
  }
  async removeSession(id: string): Promise<void> {
    const session = this.sessions.get(id); if (!session) return;
    await session.finish(); this.sessions.delete(id);
  }
  async shutdown(): Promise<void> {
    this.closed = true;
    const hook = await Promise.allSettled([this.shutdownHook?.()]);
    const results = await Promise.allSettled([...this.sessions.values()].map(session => session.finish()));
    await this.runtime.shutdown(); await this.launcher.shutdown(); this.sessions.clear();
    if ([...results, ...hook].some(result => result.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
}
