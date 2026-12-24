import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFileLocationSuffix, parseSessionFileLinkHref } from "./session-file-access.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotValidationError } from "./taskbot-types.js";
import { normalizeWorkspaceRelativePath } from "./workspace-file.js";

export const ARTIFACT_PREFIX = "__session_artifacts__";
export const ARTIFACT_REGISTRY = "session-artifact-roots.json";
export type ResolveArtifactHome = (accountId?: string) => string | undefined;
export function artifactHomeResolver(config: { dataDir: string; antigravityHomePath?: string }): ResolveArtifactHome {
  return account => {
    if (!account || account === "default") return config.antigravityHomePath;
    if (!slotPattern.test(account)) return;
    return path.resolve(config.dataDir, "antigravity-profiles", account, ".gemini", "antigravity-cli");
  };
}

interface Context {
  service: TaskBotService;
  botId: string;
  resolveAntigravityHomeDir?: ResolveArtifactHome;
}
interface Entry {
  slotKey: string;
  conversationId: string;
  sessionId?: string;
  registeredAt: string;
}
const slotPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const conversationPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const key = (row: Entry) => row.slotKey + "/" + row.conversationId;
const registry = (ctx: Context) => path.join(ctx.service.store.botDir(ctx.botId), ARTIFACT_REGISTRY);
const mostRecent = new WeakSet<Entry>();
const writes = new Map<string, Entry[]>();
type Roots = Map<string, Entry>;
interface Snapshot { time: number; pending: Promise<Roots> }
const caches = new WeakMap<TaskBotService, Map<string, Snapshot>>();

function denied(): never {
  throw new TaskBotValidationError("该文件不在该智能体的工作区或专属目录内", "taskbot_file_path_escape", 403);
}

// 只有 Gateway 持有的会话记录可以生成授权项，消息里的路径仅用于查找。
function entriesFor(service: TaskBotService, sessionId: string): Entry[] {
  const session = service.getSessionById(sessionId);
  if (session?.provider !== "antigravity") return [];
  const account = session.antigravityAccountId ?? "";
  if (typeof account !== "string") return [];
  const slotKey = account || "default";
  if (!slotPattern.test(slotKey)) return [];
  const ids = [session.providerSessionId, ...(session.pastProviderSessionIds ?? []).slice(-63)];
  return [...new Set(ids)].filter((id): id is string => typeof id === "string" && conversationPattern.test(id))
    .map(conversationId => ({ slotKey, conversationId, sessionId, registeredAt: new Date().toISOString() }));
}

async function readRegistry(file: string): Promise<Entry[]> {
  try {
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 256 * 1024) throw new Error("invalid registry size");
      const data = JSON.parse(await handle.readFile("utf8"));
      if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.length > 200 ||
        !data.entries.every((e: Entry) => e && typeof e.slotKey === "string" && slotPattern.test(e.slotKey)
          && typeof e.conversationId === "string" && conversationPattern.test(e.conversationId)
          && (e.sessionId === undefined || typeof e.sessionId === "string")
          && typeof e.registeredAt === "string" && Number.isFinite(Date.parse(e.registeredAt)))) {
        throw new Error("invalid registry");
      }
      return data.entries;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[taskbot] 无法读取会话产物登记本", (error as NodeJS.ErrnoException).code ?? "invalid");
    return [];
  }
}

function register(ctx: Context, rows: Entry[]): void {
  if (!rows.length) return;
  const file = registry(ctx);
  // 每个智能体只保留一个写入者和最近 200 项，图片并发命中时合并重复登记。
  const pending = writes.get(file);
  if (pending) {
    const added = new Set(rows.map(key));
    pending.splice(0, pending.length, ...[...rows, ...pending.filter(row => !added.has(key(row)))].slice(0, 200));
    return;
  }
  const queue = [...rows];
  writes.set(file, queue);
  void (async () => {
    try {
      while (queue.length) {
        await persist(queue.splice(0)).catch(error => console.warn("[taskbot] 会话产物登记失败", error));
      }
    } finally {
      writes.delete(file);
    }
  })();

  async function persist(rows: Entry[]): Promise<void> {
    const old = await readRegistry(file);
    const added = new Set(rows.map(key));
    if (rows.every((row, i) => old[i] && key(old[i]) === key(row))) return;
    const entries = [...rows, ...old.filter(row => !added.has(key(row)))].slice(0, 200);
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
      await fs.writeFile(tmp, JSON.stringify({ version: 1, entries }), { flag: "wx", mode: 0o600 });
      await fs.rename(tmp, file);
      caches.get(ctx.service)?.delete(ctx.botId);
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }
}

export function registerSessionArtifacts(service: TaskBotService, botId: string, sessionId?: string): void {
  if (!sessionId) return;
  try {
    register({ service, botId }, entriesFor(service, sessionId));
  } catch (error) {
    console.warn("[taskbot] 无法登记会话产物", error);
  }
}

async function collect(ctx: Context): Promise<Roots> {
  const { service, botId } = ctx;
  const { store } = service;
  const ids = new Set<string>();
  const add = (id?: string) => { if (id) ids.add(id); };
  for (const active of service.getActiveSessionAttributions()) if (active.botId === botId) add(active.sessionId);
  const [saved, threads, tasks, heartbeat] = await Promise.all([
    readRegistry(registry(ctx)), store.listChatThreads(botId).catch(() => []),
    store.listTasks(botId, { limit: 100 }).catch(() => undefined),
    store.readHeartbeatState(botId).catch(() => undefined),
  ]);
  for (const run of heartbeat?.recentRuns.slice(0, 50) ?? []) add(run.sessionId);
  for (const thread of threads.slice(0, 20)) {
    add(thread.sessionId);
    const detail = await store.getChatThread(botId, thread.id).catch(() => undefined);
    for (const message of detail?.messages.slice(-500) ?? []) add(message.sessionId);
  }
  // 任务索引仅含摘要，分批读记录，不加载任务正文或一次打开百个文件。
  const items = tasks?.items ?? [];
  for (let i = 0; i < items.length; i += 8) {
    await Promise.all(items.slice(i, i + 8).map(async item => {
      const task = await store.getTask(botId, item.id).catch(() => undefined);
      add(task?.activeSessionId);
      add(task?.analysisSessionId);
      add(task?.executionSessionId);
    }));
  }
  const roots: Roots = new Map();
  for (const id of ids) for (const row of entriesFor(service, id)) roots.set(key(row), row);
  if (saved[0]) mostRecent.add(saved[0]);
  for (const row of saved) roots.set(key(row), row);
  return roots;
}

async function lookup<T>(ctx: Context, match: (roots: Roots) => T | undefined): Promise<T | undefined> {
  let cache = caches.get(ctx.service);
  if (!cache) caches.set(ctx.service, cache = new Map());
  const prior = cache.get(ctx.botId);
  if (prior && Date.now() - prior.time < 10_000) {
    const found = match(await prior.pending);
    if (found || Date.now() - prior.time <= 500) return found;
    const newer = cache.get(ctx.botId);
    if (newer && newer !== prior) return match(await newer.pending);
  }
  if (!prior && cache.size >= 100) cache.delete(cache.keys().next().value!);
  const snapshot = { time: Date.now(), pending: collect(ctx) };
  cache.set(ctx.botId, snapshot);
  try {
    return match(await snapshot.pending);
  } catch (error) {
    if (cache.get(ctx.botId) === snapshot) cache.delete(ctx.botId);
    throw error;
  }
}

export function expandArtifactHref(href: string): string {
  if (!/^(?:file:\/\/|\/|~\/|[a-z]:[\\/])/i.test(href)) return href;
  let decoded: string;
  try { decoded = decodeURIComponent(href.split(/[?#]/)[0]); } catch { return href; }
  if (decoded.split(/[\\/]/).includes("..") || decoded.includes("\0")) denied();
  return href.startsWith("~/") ? path.join(os.homedir(), href.slice(2)) : href;
}

export async function artifactCandidates(ctx: Context, href: string) {
  if (!ctx.resolveAntigravityHomeDir || !/^(?:file:\/\/|\/|[a-z]:[\\/])/i.test(href)) return;
  // 先按路径中的会话名缩小候选，再由既有解析器校验完整物理根与行列号。
  let decoded: string;
  try { decoded = decodeURIComponent(href.split(/[?#]/)[0]).replaceAll("\\", "/"); } catch { return; }
  const ids = new Set([...decoded.matchAll(/\/brain\/([^/]+)/g)].map(m => m[1]));
  if (!ids.size) return;
  const clean = href.replace(/\?[^#]*/, "");
  const location = parseFileLocationSuffix(clean);
  return lookup(ctx, roots => {
    for (const entry of roots.values()) {
      if (!ids.has(entry.conversationId)) continue;
      const home = ctx.resolveAntigravityHomeDir?.(entry.slotKey);
      if (!home) continue;
      const workspacePath = path.resolve(home, "brain", entry.conversationId);
      try {
        const parsed = parseSessionFileLinkHref({ workspacePath, href: location?.path ?? clean });

        if (parsed.length) return parsed.map(item => ({
          ...item, ...(location ? { line: location.line, column: location.column } : {}),
          relativePath: [ARTIFACT_PREFIX, key(entry), item.relativePath].join("/"),
        }));
      } catch { /* 同名会话可能属于其他槽位 */ }
    }
    return undefined;
  });
}

export async function resolveArtifact(ctx: Context & { relativePath: string }) {
  const { relativePath } = ctx;
  const [prefix, slot, conversation, ...parts] = relativePath.split("/");
  if (prefix !== ARTIFACT_PREFIX || !slotPattern.test(slot ?? "") || !conversationPattern.test(conversation ?? "")
    || !parts.length || parts.some(p => !p || p === ".." || /[\\:\0]/.test(p))) denied();
  const entry = await lookup(ctx, roots => roots.get(slot + "/" + conversation));
  if (!entry) denied();
  const home = ctx.resolveAntigravityHomeDir?.(slot);
  if (!home) denied();
  if (parts.some(p => p.startsWith("."))) {
    throw new TaskBotValidationError("禁止访问会话内部文件", "taskbot_file_forbidden", 403);
  }
  const sub = parts.join("/");
  try { if (normalizeWorkspaceRelativePath(sub, { allowRoot: false }) !== sub) denied(); } catch { denied(); }
  const root = path.resolve(home, "brain", conversation);
  const target = path.join(root, sub);
  // 非默认槽位从 dataDir 开始逐段检查，避免账号目录自身被软链重定向。
  const base = slot === "default" ? path.dirname(path.resolve(home)) : path.resolve(home, "../../../..");
  let current = base;
  for (const segment of [...path.relative(base, home).split(path.sep), "brain", conversation, ...parts]) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch(() => undefined);
    if (!stat) throw new TaskBotValidationError("找不到指定的文件", "taskbot_file_not_found", 404);
    if (stat.isSymbolicLink()) {
      throw new TaskBotValidationError("禁止访问符号链接", "taskbot_file_symlink_not_allowed", 403);
    }
    if (current === target && !stat.isFile()) denied();
  }
  const [realRoot, realParent, realHome] = await Promise.all([
    fs.realpath(root), fs.realpath(path.dirname(current)), fs.realpath(home),
  ]);
  if (realRoot !== path.join(realHome, "brain", conversation)
    || realParent !== path.join(realRoot, ...parts.slice(0, -1))) denied();
  if (!mostRecent.has(entry)) register(ctx, [{ ...entry, registeredAt: new Date().toISOString() }]);
  return { absolutePath: current, relativePath };
}
