import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { validComputerId } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { ComputerUseHandle, ComputerUseService } from "../computer-use/computer-use-service.js";
import { RfbInputGate } from "./rfb-input-gate.js";
import {
  assertValidSshFiles,
  buildHardenedSshArgs,
  validSshEndpoint,
  type SshVmHostOptions,
} from "./ssh-vm-agent-transport.js";

const MAX_VNC_PER_SESSION = 2;
const MAX_VNC_GLOBAL = 8;
const DOWNLINK_HIGH_WATER_BYTES = 4 * 1024 * 1024;
const DOWNLINK_LOW_WATER_BYTES = 1 * 1024 * 1024;
const KILL_GRACE_MS = 1500;

export interface VncWebSocketPeer {
  send(chunk: Buffer): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  bufferedBytes(): number;
}

export interface VncProxyServiceOptions {
  getSshOptions: () => SshVmHostOptions | undefined;
  spawnBridge?: (sshOptions: SshVmHostOptions) => Promise<ChildProcessWithoutNullStreams>;
  onConnectionOpened?: (ownerId: string, taskId: string, vncConnectionId: string) => void;
}

interface VncConnection {
  id: string;
  ownerId: string;
  taskId: string;
  handle: ComputerUseHandle;
  peer: VncWebSocketPeer;
  gate: RfbInputGate;
  leaseId?: string;
  child?: ChildProcessWithoutNullStreams;
  unsubscribe: () => void;
  backpressureTimer?: NodeJS.Timeout;
  killTimer?: NodeJS.Timeout;
  pausedStdout: boolean;
  closed: boolean;
}

async function defaultSpawnVncBridge(sshOptions: SshVmHostOptions): Promise<ChildProcessWithoutNullStreams> {
  if (!validSshEndpoint(sshOptions.host, sshOptions.user, sshOptions.port)) {
    throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
  }
  await assertValidSshFiles(sshOptions.identityFile, sshOptions.knownHostsFile);
  return spawn(
    "/usr/bin/ssh",
    buildHardenedSshArgs(
      { ...sshOptions, connectTimeoutSeconds: 10, serverAliveCountMax: 2 },
      ["/usr/local/libexec/rcodex-vm-agent", "--vnc"],
    ),
    { stdio: ["pipe", "pipe", "pipe"] },
  );
}

/**
 * Gateway 鉴权 VNC 双向代理服务：
 * - 单会话上限 2、全局上限 8，杜绝无界 SSH 进程膨胀；
 * - 通过 RfbInputGate 对 RFB 3.8 字节流强制做控制权门控与剪贴板过滤；
 * - 下行 4MB/1MB 背压暂停/恢复 SSH stdout 读取；
 * - 任一端关闭或会话结束时严格回收 SSH --vnc 子进程。
 */
export class VncProxyService {
  private readonly connections = new Map<string, VncConnection>();
  private closed = false;

  constructor(
    private readonly service: ComputerUseService,
    private readonly options: VncProxyServiceOptions,
  ) {}

  canOpen(taskId: string): boolean {
    if (this.closed || this.connections.size >= MAX_VNC_GLOBAL) return false;
    return this.sessionConnectionsCount(taskId) < MAX_VNC_PER_SESSION;
  }

  hasActiveConnection(taskId: string): boolean {
    for (const c of this.connections.values()) {
      if (!c.closed && c.taskId === taskId) return true;
    }
    return false;
  }

  hasOwnerConnection(ownerId: string, taskId: string): boolean {
    for (const c of this.connections.values()) {
      if (!c.closed && c.ownerId === ownerId && c.taskId === taskId) return true;
    }
    return false;
  }

  private sessionConnectionsCount(taskId: string): number {
    let count = 0;
    for (const c of this.connections.values()) {
      if (!c.closed && c.taskId === taskId) count += 1;
    }
    return count;
  }

  open(ownerId: string, taskId: string, peer: VncWebSocketPeer, requestedId?: string) {
    if (this.closed || this.connections.size >= MAX_VNC_GLOBAL || this.sessionConnectionsCount(taskId) >= MAX_VNC_PER_SESSION) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }
    const handle = this.service.get(ownerId, taskId);
    // 仅当客户端显式携带合法且未冲突的 vncConnectionId 时采用，否则回退服务端随机 UUID。
    const id = requestedId && validComputerId(requestedId) && !this.connections.has(requestedId)
      ? requestedId
      : randomUUID();
    const conn: VncConnection = {
      id,
      ownerId,
      taskId,
      handle,
      peer,
      gate: undefined as unknown as RfbInputGate,
      unsubscribe: () => {},
      pausedStdout: false,
      closed: false,
    };
    conn.gate = new RfbInputGate({
      isControlAllowed: () =>
        !conn.closed
        && Boolean(conn.leaseId)
        && conn.handle.session.verifyControlLease(conn.ownerId, conn.leaseId!, false),
    });

    conn.unsubscribe = handle.session.subscribe((snapshot) => {
      if (snapshot.status !== "user_control") {
        conn.leaseId = undefined;
      }
      if (["completed", "failed", "expired", "stopped"].includes(snapshot.status)) {
        this.closeConnection(conn, 1000, "session_finished");
      }
    });

    this.connections.set(id, conn);
    void this.attachBridge(conn);
    this.options.onConnectionOpened?.(ownerId, taskId, id);

    return {
      vncConnectionId: id,
      receive: (chunk: Buffer) => this.handleClientBytes(conn, chunk),
      close: () => this.closeConnection(conn, 1000, "ws_closed"),
    };
  }

  bindLease(
    ownerId: string,
    taskId: string,
    leaseId: string,
    vncConnectionId?: string,
  ): { vncConnectionId: string } {
    const handle = this.service.get(ownerId, taskId);
    if (!handle.session.verifyControlLease(ownerId, leaseId, false)) {
      throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
    }

    const candidates = [...this.connections.values()].filter(
      (c) => !c.closed && c.ownerId === ownerId && c.taskId === taskId,
    );
    const target = vncConnectionId
      ? candidates.find((c) => c.id === vncConnectionId)
      : candidates.at(-1);
    if (!target) {
      throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
    }

    for (const c of this.connections.values()) {
      if (c.taskId === taskId) {
        c.leaseId = undefined;
      }
    }
    target.leaseId = leaseId;
    return { vncConnectionId: target.id };
  }

  private async attachBridge(conn: VncConnection): Promise<void> {
    const sshOptions = this.options.getSshOptions();
    if (!sshOptions) {
      this.closeConnection(conn, 1011, "vnc_unavailable");
      return;
    }
    let child: ChildProcessWithoutNullStreams;
    try {
      const spawner = this.options.spawnBridge ?? defaultSpawnVncBridge;
      child = await spawner(sshOptions);
    } catch {
      this.closeConnection(conn, 1011, "vnc_bridge_failed");
      return;
    }

    if (conn.closed) {
      this.terminateChild(conn, child);
      return;
    }
    conn.child = child;
    child.stderr.resume();

    child.stdout.on("data", (chunk: Buffer) => {
      if (conn.closed) return;
      const result = conn.gate.feedServerBytes(chunk);
      for (const frame of result.forward) {
        if (conn.closed) return;
        try {
          conn.peer.send(frame);
        } catch {
          this.closeConnection(conn, 1011, "ws_send_failed");
          return;
        }
      }
      if (result.disconnectReason) {
        this.closeConnection(conn, 1002, result.disconnectReason);
        return;
      }
      this.applyDownlinkBackpressure(conn);
    });

    child.once("error", () => this.closeConnection(conn, 1011, "vnc_ssh_error"));
    child.stdout.once("end", () => this.closeConnection(conn, 1000, "vnc_eof"));
    child.once("close", () => this.closeConnection(conn, 1000, "vnc_closed"));
  }

  private applyDownlinkBackpressure(conn: VncConnection): void {
    const child = conn.child;
    if (!child || conn.closed || conn.pausedStdout) return;
    if (conn.peer.bufferedBytes() <= DOWNLINK_HIGH_WATER_BYTES) return;
    conn.pausedStdout = true;
    child.stdout.pause();
    conn.backpressureTimer = setInterval(() => {
      if (conn.closed || !conn.child) {
        clearInterval(conn.backpressureTimer);
        conn.backpressureTimer = undefined;
        return;
      }
      if (conn.peer.bufferedBytes() < DOWNLINK_LOW_WATER_BYTES) {
        clearInterval(conn.backpressureTimer);
        conn.backpressureTimer = undefined;
        conn.pausedStdout = false;
        conn.child.stdout.resume();
      }
    }, 50);
    conn.backpressureTimer.unref();
  }

  private handleClientBytes(conn: VncConnection, chunk: Buffer): void {
    if (conn.closed) return;
    const result = conn.gate.feedClientBytes(chunk);
    if (result.refreshLease && conn.leaseId) {
      conn.handle.session.verifyControlLease(conn.ownerId, conn.leaseId, true);
    }
    if (result.disconnectReason) {
      this.closeConnection(conn, 1008, result.disconnectReason);
      return;
    }
    if (conn.child && !conn.closed) {
      for (const frame of result.forward) {
        try {
          if (conn.child.stdin.writable) {
            conn.child.stdin.write(frame);
          }
        } catch {
          this.closeConnection(conn, 1011, "vnc_write_failed");
          return;
        }
      }
    }
  }

  private terminateChild(conn: VncConnection, child: ChildProcessWithoutNullStreams): void {
    try {
      child.stdin.end();
    } catch {
      // 忽略已关闭流
    }
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      child.kill("SIGTERM");
    } catch {
      // 忽略已退出错误
    }
    conn.killTimer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      } catch {
        // 忽略已退出错误
      }
    }, KILL_GRACE_MS);
    conn.killTimer.unref();
    child.once("exit", () => {
      if (conn.killTimer) {
        clearTimeout(conn.killTimer);
        conn.killTimer = undefined;
      }
    });
  }

  private closeConnection(conn: VncConnection, code: number, reason: string): void {
    if (conn.closed) return;
    conn.closed = true;
    conn.leaseId = undefined;
    conn.unsubscribe();
    if (conn.backpressureTimer) {
      clearInterval(conn.backpressureTimer);
      conn.backpressureTimer = undefined;
    }
    this.connections.delete(conn.id);
    if (conn.child) {
      const child = conn.child;
      conn.child = undefined;
      this.terminateChild(conn, child);
    }
    try {
      conn.peer.close(code, reason);
    } catch {
      try {
        conn.peer.terminate();
      } catch {
        // 忽略重复关闭
      }
    }
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    for (const conn of [...this.connections.values()]) {
      this.closeConnection(conn, 1001, "gateway_shutdown");
    }
  }
}
