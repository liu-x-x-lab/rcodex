import { execFileSync } from "node:child_process";

export function findDetachedWorkerGroups(table: string, workerPid: number): number[] {
  const children = new Map<number, { pid: number; group: number }[]>();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    const [, pidText, parentText, groupText] = match;
    const parent = Number(parentText);
    const peers = children.get(parent) ?? [];
    peers.push({ pid: Number(pidText), group: Number(groupText) });
    children.set(parent, peers);
  }

  const pending = [workerPid];
  const seen = new Set(pending);
  const groups: number[] = [];
  for (let index = 0; index < pending.length; index++) {
    for (const child of children.get(pending[index]!) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      pending.push(child.pid);
      if (child.pid > 1 && child.pid === child.group) groups.push(child.pid);
    }
  }
  return groups;
}

export function terminateDetachedWorkerGroups(workerPid: number): void {
  try {
    // ACP 等可建立独立进程组。仅在强制回收时，对仍属于本次 Worker 的活体树做有界快照。
    const table = execFileSync("/bin/ps", ["-ax", "-o", "pid=,ppid=,pgid="], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      timeout: 150,
      killSignal: "SIGKILL",
    });
    for (const group of findDetachedWorkerGroups(table, workerPid)) {
      try {
        process.kill(-group, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
  } catch {
    // 快照不可用时仍继续回收主管道和主进程组，不使用历史 PID 作猜测。
  }
}
