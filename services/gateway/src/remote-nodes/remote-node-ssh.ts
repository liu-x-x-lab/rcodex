import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { RemoteNodeError, type RemoteNodeConfig, type RemoteNodeProbeResult } from "./types.js";

const PROBE_TIMEOUT_MS = 14_000;
const MAX_SSH_OUTPUT_BYTES = 8 * 1024;
const MAX_HEALTH_BYTES = 32 * 1024;
const SSH_OPTIONS = [
  "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "StrictHostKeyChecking=yes",
  "-o", "UpdateHostKeys=no", "-o", "ForwardAgent=no", "-o", "ForwardX11=no", "-o", "PermitLocalCommand=no",
  "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ForkAfterAuthentication=no",
];

const PREPARE_GATEWAY = `
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin"
for node_bin in "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/share/fnm/node-versions/*/installation/bin "$HOME"/.fnm/node-versions/*/installation/bin; do
  if [ -x "$node_bin/node" ]; then PATH="$PATH:$node_bin"; fi
done
export PATH
IFS= read -r remote_port || exit 1
IFS= read -r gateway_bin || exit 1
if [ -z "$gateway_bin" ]; then gateway_bin=$(command -v rcodex-gateway 2>/dev/null); fi
if [ ! -x "$gateway_bin" ]; then gateway_bin=; fi
`;

const PROBE_SCRIPT = `${PREPARE_GATEWAY}
node_version=$(node -v 2>/dev/null)
http_status=$(curl -q --noproxy '*' -s --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$remote_port/healthz" 2>/dev/null)
printf '%s\\n' "$node_version" "$gateway_bin" "$http_status"
`;

const START_SCRIPT = `${PREPARE_GATEWAY}
IFS= read -r gateway_token || exit 1
[ -n "$gateway_bin" ] && [ -n "$gateway_token" ] || exit 1
cd "$HOME" || exit 1
GATEWAY_HOST=127.0.0.1 GATEWAY_PORT="$remote_port" GATEWAY_AUTH_TOKEN="$gateway_token" \
  nohup "$gateway_bin" start </dev/null >/dev/null 2>&1 &
`;

export interface RemoteSshForward {
  port: number;
  exited: Promise<void>;
  stop(): Promise<void>;
}

export interface RemoteHealth {
  latencyMs: number;
  version: string;
}

export interface RemoteNodeTransport {
  probe(config: RemoteNodeConfig, signal: AbortSignal): Promise<RemoteNodeProbeResult>;
  start(config: RemoteNodeConfig, signal: AbortSignal): Promise<void>;
  forward(config: RemoteNodeConfig, signal: AbortSignal): Promise<RemoteSshForward>;
  health(port: number, signal: AbortSignal): Promise<RemoteHealth>;
  verifyAuth(port: number, token: string, signal: AbortSignal): Promise<void>;
}

export function sshTargetArgs(config: RemoteNodeConfig): string[] {
  return [
    ...(config.hostname ? ["-o", `HostName=${config.hostname}`] : []),
    ...(config.user ? ["-l", config.user] : []),
    ...(config.port ? ["-p", String(config.port)] : []),
    ...(config.identityFile ? ["-i", config.identityFile] : []),
    "--", config.sshHost,
  ];
}

function exitCode(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
}

function stopProcess(child: ChildProcess, done: Promise<unknown>): () => Promise<void> {
  let stopping: Promise<void> | undefined;
  return () => stopping ??= (async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 1500);
    timer.unref();
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  })();
}

async function runSsh(config: RemoteNodeConfig, script: string, input: string[], signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  // OpenSSH 会在远端通过 shell 执行命令。命令只含固定脚本，端口、路径和令牌只走 stdin。
  const command = `sh -c '${script.replaceAll("'", "'\\''")}'`;
  const child = spawn("ssh", [...SSH_OPTIONS, "-o", "ClearAllForwardings=yes", ...sshTargetArgs(config), command],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const done = exitCode(child);
  const stop = stopProcess(child, done);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]);
  const onAbort = () => { void stop(); };
  const chunks: Buffer[] = [];
  let bytes = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= MAX_SSH_OUTPUT_BYTES) chunks.push(chunk);
    else void stop();
  });
  child.stdin.on("error", () => {});
  deadline.addEventListener("abort", onAbort, { once: true });
  try {
    child.stdin.end(`${input.join("\n")}\n`);
    const code = await done;
    deadline.throwIfAborted();
    if (code !== 0 || bytes > MAX_SSH_OUTPUT_BYTES) throw new RemoteNodeError("remote_node_ssh_failed", 502);
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    deadline.removeEventListener("abort", onAbort);
  }
}

async function allocateLoopbackPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (!address || typeof address === "string") reject(Error("remote_node_port_allocation_failed"));
        else resolve(address.port);
      });
    });
  });
}

function supportsGateway(version: string | undefined): boolean {
  const match = version?.match(/^v(\d+)\.(\d+)\.\d+$/);
  if (!match) return false;
  const major = Number(match[1]);
  return major > 22 || (major === 22 && Number(match[2]) >= 13);
}

async function readHealth(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok || !response.body) throw Error("remote_node_unhealthy");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HEALTH_BYTES) throw Error("remote_node_unhealthy");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export const sshRemoteNodeTransport: RemoteNodeTransport = {
  async probe(config, signal) {
    let output: string;
    try {
      output = await runSsh(config, PROBE_SCRIPT, [String(config.remotePort), config.remoteGatewayBin ?? ""], signal);
    } catch {
      signal.throwIfAborted();
      return {
        sshReachable: false, gatewayRunning: false, remoteHealthOk: false,
        missingDependencies: [], diagnostics: ["remote_node_ssh_failed"],
      };
    }
    const [version, bin, status] = output.split(/\r?\n/);
    const nodeVersion = /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version) ? version : undefined;
    const gatewayBinPath = bin?.startsWith("/") && bin.length <= 512 && !/[\x00-\x1f\x7f]/.test(bin) ? bin : undefined;
    const missingDependencies = [
      ...(!supportsGateway(nodeVersion) ? ["node"] : []),
      ...(!gatewayBinPath ? ["rcodex-gateway"] : []),
    ];
    const gatewayRunning = /^[1-5]\d\d$/.test(status);
    const remoteHealthOk = status === "200";
    return {
      sshReachable: true, nodeVersion, gatewayBinPath, gatewayRunning, remoteHealthOk, missingDependencies,
      ...(missingDependencies.length > 0 ? { installHint: "npm install -g @rcodex-lab/gateway" } : {}),
      diagnostics: ["remote_node_ssh_reachable", remoteHealthOk ? "remote_node_gateway_ready" : "remote_node_gateway_not_ready"],
    };
  },
  async start(config, signal) {
    await runSsh(config, START_SCRIPT, [String(config.remotePort), config.remoteGatewayBin ?? "", config.remoteToken], signal);
  },
  async forward(config, signal) {
    const port = await allocateLoopbackPort();
    signal.throwIfAborted();
    const child = spawn("ssh", [
      ...SSH_OPTIONS, "-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
      "-L", `127.0.0.1:${port}:127.0.0.1:${config.remotePort}`, ...sshTargetArgs(config),
    ], { stdio: "ignore", windowsHide: true });
    const done = exitCode(child);
    return { port, exited: done.then(() => {}), stop: stopProcess(child, done) };
  },
  async health(port, signal) {
    const start = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(2200)]),
    });
    const info = await readHealth(response);
    if (info.ok !== true || typeof info.gatewayVersion !== "string" || !/^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i.test(info.gatewayVersion) || info.gatewayVersion.length > 64) {
      throw Error("remote_node_unhealthy");
    }
    return { latencyMs: Math.round(performance.now() - start), version: info.gatewayVersion };
  },
  async verifyAuth(port, token, signal) {
    // HEAD 不读取模型配置，但仍经过 Gateway 对 /providers 的统一用户鉴权。
    const response = await fetch(`http://127.0.0.1:${port}/providers`, {
      method: "HEAD", headers: { Authorization: `Bearer ${token}` }, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(2200)]),
    });
    if (response.status === 401 || response.status === 403) throw new RemoteNodeError("remote_node_remote_unauthorized", 422);
  },
};
