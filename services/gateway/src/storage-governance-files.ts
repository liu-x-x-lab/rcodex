import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { StorageError } from "./storage-governance-policy.js";

export async function missing(error: unknown): Promise<undefined> {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
export async function names(dir: string) {
  if ((await fs.realpath(dir).catch(missing)) !== dir) return [];
  return (await fs.readdir(dir).catch(missing)) ?? [];
}
export async function measure(root: string) {
  let bytes = 0,
    fileCount = 0;
  const dirs = [root];
  while (dirs.length) {
    const dir = dirs.pop()!;
    const entries = (await fs.readdir(dir, { withFileTypes: true }).catch(missing)) ?? [];
    for (let i = 0; i < entries.length; i += 4) {
      await Promise.all(
        entries.slice(i, i + 4).map(async (entry) => {
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) dirs.push(file);
          if (!entry.isFile()) return;
          const stat = await fs.lstat(file).catch(missing);
          if (stat?.isFile()) {
            bytes += stat.size;
            fileCount++;
          }
        }),
      );
      if (i % 256 === 252) await yieldTurn();
    }
  }
  return { bytes, fileCount };
}

// 不记录进程参数。遇到无法核实的同用户进程时保守跳过。
export async function busyPaths(paths: string[]) {
  const busy = new Set<string>();
  if (!paths.length) return busy;
  if (process.platform !== "linux") {
    const windows = process.platform === "win32";
    try {
      const { stdout } = await promisify(execFile)(
        windows ? "powershell.exe" : "/bin/ps",
        windows
          ? [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "Get-CimInstance Win32_Process | ForEach-Object { $_.ExecutablePath; $_.CommandLine }",
            ]
          : ["-axo", "command="],
        { timeout: 5000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
      if (!stdout.trim()) return new Set(paths);
      const commands = stdout.toLowerCase();
      return new Set(paths.filter((p) => commands.includes(p.toLowerCase())));
    } catch (error) {
      console.warn("[storage] 无法核实运行进程，保留相关目录", (error as NodeJS.ErrnoException).code);
      return new Set(paths);
    }
  }
  for (const pid of await fs.readdir("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const dir = "/proc/" + pid;
    if ((await fs.stat(dir).catch(missing))?.uid !== process.getuid?.()) continue;
    try {
      const command = await fs.readFile(dir + "/cmdline", "utf8");
      if (!command) continue;
      for (const target of paths) if (command.includes(target)) busy.add(target);
      // 桌面密钥环等进程禁止访问 exe/environ。仅对可能承载托管插件或槽位的进程进一步检查。
      const program = path.basename(command.split("\0", 1)[0]!).toLowerCase();
      if (!/^(?:node(?:js)?|codex|claude|agy|antigravity|npm|npx|bun)(?:$|[-. ])/u.test(program)) continue;
      const executable = await fs.readlink(dir + "/exe");
      const cwd = await fs.readlink(dir + "/cwd");
      // 仅隔离槽位需要检查 HOME，不持有或输出其他环境变量。
      const environment = paths.some((p) => p.includes("antigravity-profiles"))
        ? ((await fs.readFile(dir + "/environ", "utf8"))
            .split("\0")
            .find((line) => line.startsWith("HOME=")) ?? "")
        : "";
      for (const target of paths) {
        if ([executable, cwd, environment].some((s) => s.includes(target))) busy.add(target);
      }
    } catch (err) {
      if (!["ENOENT", "ESRCH"].includes((err as NodeJS.ErrnoException).code ?? "")) return new Set(paths);
    }
  }
  return busy;
}

export async function oldVersions(dir: string, keep: number) {
  const pointer = path.join(dir, "current.json");
  if ((await fs.realpath(pointer).catch(missing)) !== pointer) return [];
  const current: unknown = JSON.parse(await fs.readFile(pointer, "utf8")).version;
  const versions = path.join(dir, "versions");
  const entries = [];
  for (const version of await names(versions)) {
    if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) continue;
    const file = path.join(versions, version);
    const stat = await fs.lstat(file).catch(missing);
    if (stat?.isDirectory()) entries.push({ version, file, time: stat.mtimeMs });
  }
  if (!entries.some((v) => v.version === current)) return [];
  return entries
    .filter((v) => v.version !== current)
    .sort((a, b) => b.time - a.time || b.version.localeCompare(a.version, "en", { numeric: true }))
    .slice(keep - 1)
    .map((v) => v.file);
}

export async function safeRemove(root: string, file: string, directory: boolean) {
  // 只接受内部枚举产生的绝对路径。父目录中任意软链都会导致规范路径不同。
  if (
    file.split(path.sep).some((part) => [".codex", ".gemini"].includes(part.toLowerCase())) ||
    !file.startsWith(root + path.sep) ||
    (await fs.realpath(root)) !== root ||
    (await fs.realpath(file)) !== file
  )
    throw new StorageError("unsafe_storage_path");
  const stat = await fs.lstat(file);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new StorageError("unsafe_storage_path");
  await fs.rm(file, { recursive: directory });
}
