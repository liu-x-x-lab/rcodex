import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readdir, readFile } from "node:fs/promises";

const exec = promisify(execFile);
interface Row { pid: number; parent: number; rss: number; cpu: number | null; mcp?: boolean }
export interface ProcessMetrics {
  selfRssBytes: number; totalRssBytes: number; mcpRssBytes: number; cpuPercent: number | null;
  childCount: number; mcpCount: number; mcpServers: { pid: number; name: string; rssBytes: number }[];
}

// 仅保留分类结果，禁止将命令行、路径或参数带出采样器。
export function isMcp(command: string, registered: readonly string[] = []) {
  return /(?:^|[^a-z0-9])mcp(?:[^a-z0-9]|$)/i.test(command)
    || registered.some(pattern => pattern && command.includes(pattern));
}

export function aggregateTrees(rows: Row[], roots: Set<number>) {
  const byPid = new Map(rows.map(r => [r.pid, r]));
  const children = new Map<number, Row[]>();
  for (const row of rows) {
    const list = children.get(row.parent) ?? [];
    list.push(row);
    children.set(row.parent, list);
  }
  const result = new Map<number, ProcessMetrics>();
  for (const pid of roots) {
    const root = byPid.get(pid);
    if (!root) continue;
    const m: ProcessMetrics = { selfRssBytes: root.rss, totalRssBytes: root.rss, mcpRssBytes: 0,
      cpuPercent: root.cpu, childCount: 0, mcpCount: 0, mcpServers: [] };
    const queue = [{ row: root, underMcp: false }];
    const seen = new Set([pid]);
    for (const { row, underMcp } of queue) {
      for (const child of children.get(row.pid) ?? []) {
        if (seen.has(child.pid) || roots.has(child.pid)) continue;
        seen.add(child.pid);
        m.childCount++;
        m.totalRssBytes += child.rss;
        if (m.cpuPercent !== null) m.cpuPercent += child.cpu ?? 0;
        if (child.mcp && !underMcp) {
          m.mcpCount++;
          m.mcpServers.push({ pid: child.pid, name: "MCP Server", rssBytes: child.rss });
        }
        if (underMcp || child.mcp) m.mcpRssBytes += child.rss;
        queue.push({ row: child, underMcp: underMcp || !!child.mcp });
      }
    }
    result.set(pid, m);
  }
  return result;
}

async function workers<T>(values: T[], signal: AbortSignal, fn: (value: T) => Promise<void>) {
  const iter = values.values();
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (const v of iter) {
      signal.throwIfAborted();
      try { await fn(v); } catch (e) {
        // 进程可能已退出或由其他用户持有。
        if (!["ENOENT", "EACCES", "ESRCH", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      }
    }
  }));
}

export class ProcessTreeSampler {
  private previous = new Map<number, { start: string; ticks: number }>();
  private at = 0;
  private units?: number[];
  async sample(roots: Set<number>, signal: AbortSignal, registered: readonly string[] = []) {
    const rows: Row[] = [];
    if (process.platform === "darwin") {
      const { stdout } = await exec("ps", ["-eo", "pid=,ppid=,rss=,%cpu=,command="], { signal, timeout: 2000, maxBuffer: 2097152 });
      for (const line of stdout.trim().split("\n")) {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/);
        if (match) rows.push({ pid: +match[1], parent: +match[2], rss: +match[3]*1024, cpu: +match[4], mcp: isMcp(match[5], registered) });
      }
    } else if (process.platform === "linux" && roots.size) {
      this.units ??= await Promise.all(["PAGESIZE", "CLK_TCK"].map(async (key, i) => {
        try { return Number((await exec("getconf", [key], { signal, timeout: 500 })).stdout) || [4096, 100][i]; }
        catch { return [4096, 100][i]; }
      }));
      const [page, hz] = this.units;
      const now = performance.now();
      const next = new Map<number, { start: string; ticks: number }>();
      const children = new Map<number, Row[]>();
      await workers((await readdir("/proc")).filter(s => /^\d+$/.test(s)), signal, async id => {
        const stat = await readFile("/proc/"+id+"/stat", { encoding: "utf8", signal });
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const ticks = +fields[11] + +fields[12], start = fields[19], pid = +id;
        const prev = this.previous.get(pid);
        const cpu = prev?.start === start && now > this.at ? Math.max(0, ticks - prev.ticks)*100000/hz/(now-this.at) : null;
        const row = { pid, parent: +fields[1], rss: +fields[21]*page, cpu };
        next.set(pid, { start, ticks });
        rows.push(row);
        const list = children.get(row.parent) ?? [];
        list.push(row);
        children.set(row.parent, list);
      });
      const descendants: Row[] = [];
      const seen = new Set(roots);
      for (const pid of seen) for (const child of children.get(pid) ?? []) {
        if (!seen.has(child.pid)) { seen.add(child.pid); descendants.push(child); }
      }
      await workers(descendants, signal, async row => {
        const cmd = await readFile("/proc/"+row.pid+"/cmdline", { encoding: "utf8", signal });
        row.mcp = isMcp(cmd.replaceAll("\0", " "), registered);
      });
      signal.throwIfAborted();
      this.previous = next;
      this.at = now;
    }
    return aggregateTrees(rows, roots);
  }
}
