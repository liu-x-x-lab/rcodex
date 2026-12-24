import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { DESKTOP_WORKER_ABORT_GRACE_MS } from "./desktop-worker-lifecycle.js";
import { terminateDetachedWorkerGroups } from "./desktop-worker-process-groups.js";

if (process.env.RCODEX_WORKER_MANAGED !== "1" || process.env.RCODEX_WORKER_WATCH_STDIN !== "1") {
  throw new Error("This launcher requires a managed Desktop owner.");
}

let worker: ChildProcess | undefined;
let abortTimer: ReturnType<typeof setTimeout> | undefined;
const windows = process.platform === "win32";

function exitLauncher(status: number): never {
  if (abortTimer) clearTimeout(abortTimer);
  if (worker?.pid) {
    try {
      if (windows) {
        worker.kill("SIGKILL");
      } else {
        // 仅回收本次 spawn 创建的进程组，不读取历史 PID，也不接触外部 Gateway。
        process.kill(-worker.pid, "SIGKILL");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        console.error("[gateway] 回收桌面 Worker 进程组失败。");
        status = 1;
      }
    }
  }
  process.exit(status);
}

const owner = createInterface({ input: process.stdin, crlfDelay: Infinity });
owner.on("line", (command) => {
  if (command === "kill") {
    if (!windows && worker?.pid) terminateDetachedWorkerGroups(worker.pid);
    exitLauncher(1);
  }
  if (command === "stop") worker?.stdin?.write("stop\n");
  if (command !== "start" || worker) return;
  // Windows 先把等待命令的宿主纳入 Job，再允许派生 Worker，消除未归属窗口。
  worker = spawn(process.execPath, [fileURLToPath(new URL("./index.js", import.meta.url))], {
    detached: !windows,
    stdio: ["pipe", "inherit", "inherit"],
    windowsHide: true,
  });
  worker.stdin?.on("error", () => undefined);
  worker.once("error", () => exitLauncher(1));
  worker.once("exit", (code) => exitLauncher(code ?? 1));
});
owner.once("close", () => {
  if (!worker) exitLauncher(1);
  // 独立哨兵不受 Gateway 事件循环卡死影响；Windows 另由 Job 随桌面进程关闭回收。
  abortTimer ??= setTimeout(() => exitLauncher(1), DESKTOP_WORKER_ABORT_GRACE_MS);
  if (!windows && worker.pid) terminateDetachedWorkerGroups(worker.pid);
  worker.stdin?.end();
});
