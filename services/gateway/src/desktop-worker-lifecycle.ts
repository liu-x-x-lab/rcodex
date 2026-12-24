import type http from "node:http";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { safeCredentialEqual } from "./auth.js";

export const DESKTOP_WORKER_ABORT_GRACE_MS = 1_400;
export const DESKTOP_WORKER_READY_EVENT = "rcodex.gateway.ready";
export const DESKTOP_WORKER_SHUTDOWN_PATH = "/internal/worker-shutdown";

export function allowsDesktopWorkerShutdown(
  remoteAddress: string | undefined,
  authorization: string | undefined,
  token: string,
): boolean {
  return (remoteAddress === "127.0.0.1" || remoteAddress === "::1" || remoteAddress === "::ffff:127.0.0.1") &&
    safeCredentialEqual(authorization, `Bearer ${token}`) && token.length > 0;
}

export interface DesktopWorkerLifecycleOptions {
  env?: NodeJS.ProcessEnv;
  stdin?: NodeJS.ReadableStream;
  onExit?: (code: number) => void;
}

export function createDesktopWorkerLifecycle(
  config: { host: string; authToken: string },
  options?: DesktopWorkerLifecycleOptions,
) {
  const env = options?.env ?? process.env;
  if (env.RCODEX_WORKER_MANAGED !== "1" || env.RCODEX_WORKER_WATCH_STDIN !== "1") {
    return null;
  }
  const allowLan = env.RCODEX_WORKER_ALLOW_LAN === "1";
  const hostAllowed = config.host === "127.0.0.1" || (allowLan && config.host === "0.0.0.0");
  const authToken = env.GATEWAY_AUTH_TOKEN?.trim() ?? "";
  const controlToken = env.RCODEX_WORKER_CONTROL_TOKEN?.trim() ?? "";
  if (
    !hostAllowed
    || !authToken
    || !controlToken
    || safeCredentialEqual(controlToken, config.authToken.trim())
    || safeCredentialEqual(controlToken, authToken)
  ) {
    throw new Error("Managed Gateway requires valid listen host, explicit token, and distinct control token.");
  }

  let flush: (() => Promise<void>) | undefined;
  let stopping = false;
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  const exit = options?.onExit ?? ((code: number) => process.exit(code));

  function requestShutdown(abnormal = false): void {
    if (abnormal && !abortTimer) {
      // 父进程失联时尽力落盘，但不能因某个存储或插件阻塞而无限驻留。
      abortTimer = setTimeout(() => exit(1), DESKTOP_WORKER_ABORT_GRACE_MS);
    }
    if (stopping) return;
    stopping = true;
    void Promise.resolve().then(() => flush?.()).then(
      () => exit(abortTimer ? 1 : 0),
      () => {
        console.error("[gateway] 桌面 Worker 退出前持久化失败。");
        exit(1);
      },
    );
  }

  const input = createInterface({ input: options?.stdin ?? process.stdin, crlfDelay: Infinity });
  input.on("line", (command) => {
    if (command === "stop") requestShutdown();
  });
  input.once("close", () => requestShutdown(true));

  return {
    requestShutdown,
    setShutdownTask(task: () => Promise<void>): void {
      flush = task;
    },
    announceReady(address: AddressInfo | string | null): void {
      if (address && typeof address !== "string") {
        console.log(JSON.stringify({ event: DESKTOP_WORKER_READY_EVENT, port: address.port, pid: process.pid }));
      }
    },
    handleShutdownRoute(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): boolean {
      if (pathname !== DESKTOP_WORKER_SHUTDOWN_PATH || req.method !== "POST") return false;
      // 只接受直连回环且持有独立控制密钥的管理请求；拒绝业务访问令牌及反向代理来源。
      if (!allowsDesktopWorkerShutdown(req.socket.remoteAddress, req.headers.authorization, controlToken)) {
        res.statusCode = 403;
        res.end();
        return true;
      }
      res.statusCode = 202;
      res.end();
      requestShutdown();
      return true;
    },
  };
}
