import { setMaxListeners } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { sshRemoteNodeTransport, type RemoteHealth, type RemoteNodeTransport, type RemoteSshForward } from "./remote-node-ssh.js";
import {
  MAX_ACTIVE_REMOTE_TUNNELS, RemoteNodeError,
  type RemoteNodeConfig, type RemoteNodeLogEntry, type RemoteNodeProbeResult, type RemoteNodeRuntime,
} from "./types.js";

const MAX_LOGS = 100;
const HEARTBEAT_MS = 20_000;
const MAX_RECONNECT_MS = 60_000;

interface TunnelState {
  config: RemoteNodeConfig;
  runtime: RemoteNodeRuntime;
  logs: RemoteNodeLogEntry[];
  attempts: number;
  controller?: AbortController;
  forward?: RemoteSshForward;
  lifetime?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  flight?: Promise<void>;
  releasing?: Promise<void>;
  stopping?: Promise<void>;
}

export interface RemoteNodeEndpoint {
  port: number;
  token: string;
  signal: AbortSignal;
}

interface TunnelOptions {
  transport?: RemoteNodeTransport;
  heartbeatMs?: number;
  reconnectDelay?: (attempt: number) => number;
  readyTimeoutMs?: number;
}

export function reconnectDelayMs(attempt: number, jitter = Math.random()): number {
  const base = Math.min(MAX_RECONNECT_MS, 2_000 * 2 ** Math.min(attempt, 5));
  return Math.min(MAX_RECONNECT_MS, base + Math.floor(250 * jitter));
}

export class RemoteNodeManager {
  private readonly states = new Map<string, TunnelState>();
  private readonly probes = new Map<string, { controller: AbortController; flight: Promise<RemoteNodeProbeResult> }>();
  private readonly transport: RemoteNodeTransport;
  private closed = false;

  constructor(private readonly options: TunnelOptions = {}) {
    this.transport = options.transport ?? sshRemoteNodeTransport;
  }

  snapshot(id: string): RemoteNodeRuntime {
    return { ...(this.states.get(id)?.runtime ?? { status: "disconnected" }) };
  }

  logs(id: string): RemoteNodeLogEntry[] {
    return [...(this.states.get(id)?.logs ?? [])];
  }

  endpoint(id: string): RemoteNodeEndpoint | undefined {
    const state = this.states.get(id);
    if (state?.runtime.status !== "connected" || !state.forward || !state.lifetime) return undefined;
    return { port: state.forward.port, token: state.config.remoteToken, signal: state.lifetime.signal };
  }

  probe(config: RemoteNodeConfig): Promise<RemoteNodeProbeResult> {
    if (this.closed) throw new RemoteNodeError("remote_node_shutting_down", 503);
    const existing = this.probes.get(config.id);
    if (existing) return existing.flight;
    if (this.probes.size >= MAX_ACTIVE_REMOTE_TUNNELS) throw new RemoteNodeError("remote_node_probe_limit_reached", 409);
    const controller = new AbortController();
    const state = this.getState(config);
    const flight = this.transport.probe(config, controller.signal).then((result) => {
      this.log(state, result.sshReachable ? "remote_node_ssh_reachable" : "remote_node_ssh_failed");
      return result;
    }).finally(() => this.probes.delete(config.id));
    this.probes.set(config.id, { controller, flight });
    return flight;
  }

  connect(config: RemoteNodeConfig): Promise<void> {
    if (this.closed) throw new RemoteNodeError("remote_node_shutting_down", 503);
    const state = this.getState(config);
    if (state.stopping) throw new RemoteNodeError("remote_node_disconnecting", 409);
    if (state.flight) return state.flight;
    if (state.controller) return Promise.resolve();
    if ([...this.states.values()].filter((entry) => entry.controller).length >= MAX_ACTIVE_REMOTE_TUNNELS) {
      throw new RemoteNodeError("remote_node_tunnel_limit_reached", 409);
    }
    state.config = config;
    state.attempts = 0;
    state.controller = new AbortController();
    return this.open(state, state.controller, false);
  }

  async disconnect(id: string): Promise<void> {
    const state = this.states.get(id);
    if (!state) return;
    if (state.stopping) return state.stopping;
    const probe = this.probes.get(id);
    state.controller?.abort();
    probe?.controller.abort();
    this.clearTimer(state);
    state.runtime = { status: "disconnected" };
    state.stopping = Promise.allSettled([
      this.releaseForward(state), state.flight, probe?.flight,
    ]).then(() => {
      state.controller = undefined;
      state.stopping = undefined;
      this.log(state, "remote_node_disconnected");
    });
    return state.stopping;
  }

  forget(id: string): void {
    this.states.delete(id);
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.states.keys()].map((id) => this.disconnect(id)));
  }

  private getState(config: RemoteNodeConfig): TunnelState {
    let state = this.states.get(config.id);
    if (!state) {
      state = { config, runtime: { status: "disconnected" }, attempts: 0, logs: [] };
      this.states.set(config.id, state);
    }
    return state;
  }

  private log(state: TunnelState, code: string): void {
    // 只记录固定动作和错误码，不保留 SSH 输出、认证头或节点口令。
    if (state.logs.length >= MAX_LOGS) state.logs.shift();
    state.logs.push({ timestamp: new Date().toISOString(), code: code.slice(0, 500) });
  }

  private clearTimer(state: TunnelState): void {
    clearTimeout(state.timer);
    state.timer = undefined;
  }

  private releaseForward(state: TunnelState): Promise<void> | undefined {
    if (state.releasing) return state.releasing;
    const forward = state.forward;
    state.forward = undefined;
    state.lifetime?.abort();
    state.lifetime = undefined;
    if (forward) {
      // 停机可能与心跳检测到的断线同时发生，两条路径等待同一次回收。
      state.releasing = forward.stop().finally(() => { state.releasing = undefined; });
    }
    return state.releasing;
  }

  private open(state: TunnelState, controller: AbortController, reconnecting: boolean): Promise<void> {
    const { signal } = controller;
    this.log(state, reconnecting ? "remote_node_reconnecting" : "remote_node_connecting");
    state.runtime = { status: reconnecting ? "reconnecting" : "connecting" };
    const flight = this.establish(state, signal).catch(async (error: unknown) => {
      await this.releaseForward(state);
      if (signal.aborted) throw new RemoteNodeError("remote_node_disconnected", 409);
      const failure = error instanceof RemoteNodeError ? error : new RemoteNodeError("remote_node_gateway_unavailable", 502);
      this.log(state, failure.code);
      if (reconnecting && failure.statusCode >= 500 && !failure.probe?.missingDependencies.length) {
        this.scheduleReconnect(state, controller, failure.code);
      } else {
        state.controller = undefined;
        state.runtime = { status: "error", lastError: failure.code };
      }
      throw failure;
    }).finally(() => { state.flight = undefined; });
    state.flight = flight;
    return flight;
  }

  private async establish(state: TunnelState, signal: AbortSignal): Promise<void> {
    const { config } = state;
    const probe = await this.transport.probe(config, signal);
    signal.throwIfAborted();
    if (!probe.sshReachable) throw new RemoteNodeError("remote_node_ssh_failed", 502, probe);
    if (!probe.remoteHealthOk) {
      if (probe.gatewayRunning || !config.autoStartRemoteGateway) {
        throw new RemoteNodeError("remote_node_gateway_not_ready", 422, probe);
      }
      if (probe.missingDependencies.length) throw new RemoteNodeError("remote_node_missing_dependencies", 422, probe);
      await this.transport.start(config, signal);
    }
    const forward = await this.transport.forward(config, signal);
    state.forward = forward;
    signal.throwIfAborted();
    const lost = new AbortController();
    void forward.exited.then(() => lost.abort());
    const readiness = AbortSignal.any([signal, lost.signal, AbortSignal.timeout(this.options.readyTimeoutMs ?? 12_000)]);
    let health: RemoteHealth;
    for (;;) {
      readiness.throwIfAborted();
      try {
        health = await this.transport.health(forward.port, readiness);
        break;
      } catch {
        await delay(250, undefined, { signal: readiness });
      }
    }
    await this.transport.verifyAuth(forward.port, config.remoteToken, readiness);
    readiness.throwIfAborted();
    const controller = state.controller!;
    const lifetime = new AbortController();
    setMaxListeners(0, lifetime.signal);
    state.lifetime = lifetime;
    state.runtime = { status: "connected", localForwardPort: forward.port, latencyMs: health.latencyMs, remoteVersion: health.version };
    state.attempts = 0;
    this.log(state, "remote_node_connected");
    void forward.exited.then(() => this.connectionLost(state, controller, forward));
    this.scheduleHeartbeat(state, controller, forward, 0);
  }

  private scheduleHeartbeat(state: TunnelState, controller: AbortController, forward: RemoteSshForward, failures: number): void {
    state.timer = setTimeout(async () => {
      if (state.forward !== forward || controller.signal.aborted) return;
      let nextFailures = 0;
      try {
        const health = await this.transport.health(forward.port, AbortSignal.any([controller.signal, state.lifetime!.signal]));
        if (state.forward === forward) {
          state.runtime = { ...state.runtime, latencyMs: health.latencyMs, remoteVersion: health.version };
        }
      } catch {
        nextFailures = failures + 1;
      }
      if (state.forward !== forward || controller.signal.aborted) return;
      if (nextFailures >= 3) await this.connectionLost(state, controller, forward);
      else this.scheduleHeartbeat(state, controller, forward, nextFailures);
    }, this.options.heartbeatMs ?? HEARTBEAT_MS);
    state.timer.unref();
  }

  private async connectionLost(state: TunnelState, controller: AbortController, forward: RemoteSshForward): Promise<void> {
    if (controller.signal.aborted || state.forward !== forward) return;
    this.clearTimer(state);
    state.runtime = { status: "reconnecting", lastError: "remote_node_tunnel_lost" };
    this.log(state, "remote_node_tunnel_lost");
    await this.releaseForward(state);
    if (!controller.signal.aborted) this.scheduleReconnect(state, controller, "remote_node_tunnel_lost");
  }

  private scheduleReconnect(state: TunnelState, controller: AbortController, code: string): void {
    state.runtime = { status: "reconnecting", lastError: code };
    state.timer = setTimeout(() => {
      if (!controller.signal.aborted) void this.open(state, controller, true).catch(() => {});
    }, (this.options.reconnectDelay ?? reconnectDelayMs)(state.attempts++));
    state.timer.unref();
  }
}
