import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { USER_PLUGIN_ID_RE } from "./manifest.js";
import { redactSecrets } from "./secret-store.js";

export const PLUGIN_AUDIT_MAX_ENTRIES = 100;
export const PLUGIN_AUDIT_MAX_BYTES = 256 * 1024;
const AUDIT_DIRNAME = "audit";

export type PluginAuditAction =
  | "install"
  | "enable"
  | "disable"
  | "update"
  | "rollback"
  | "settings"
  | "migrate"
  | "hook_circuit_open"
  | "hook_reset"
  | "rpc_denied"
  | "write_file"
  | "delete";

export interface PluginAuditLogEntry {
  id: string;
  timestamp: string;
  pluginId: string;
  action: PluginAuditAction;
  actor: string;
  status: "ok" | "denied" | "failed";
  summary: string;
  details?: Record<string, unknown>;
}

async function writeFileAtomic0600(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, content, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 插件操作与调用审计日志（JSONL 环形截断，单插件最多 100 条且总字节 <= 256 KB）。
 */
export class UserPluginAuditStore {
  private readonly auditDir: string;
  private writeTails = new Map<string, Promise<void>>();

  constructor(
    private readonly stateDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.auditDir = path.join(stateDir, AUDIT_DIRNAME);
  }

  private filePathFor(pluginId: string): string {
    if (!USER_PLUGIN_ID_RE.test(pluginId)) {
      throw new Error(`非法插件 ID: ${pluginId}`);
    }
    return path.join(this.auditDir, `${pluginId}.jsonl`);
  }

  private withPluginLock<T>(pluginId: string, fn: () => Promise<T>): Promise<T> {
    const tail = this.writeTails.get(pluginId) ?? Promise.resolve();
    const run = tail.then(fn, fn);
    this.writeTails.set(
      pluginId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  async record(input: {
    pluginId: string;
    action: PluginAuditAction;
    actor?: string;
    status: "ok" | "denied" | "failed";
    summary: string;
    details?: Record<string, unknown>;
    secretValues?: Iterable<string>;
  }): Promise<PluginAuditLogEntry> {
    const filePath = this.filePathFor(input.pluginId);
    const redactedSummary = redactSecrets(
      input.summary.replace(/\s+/g, " ").trim().slice(0, 512),
      input.secretValues ?? [],
    );

    const entry: PluginAuditLogEntry = {
      id: randomUUID(),
      timestamp: new Date(this.now()).toISOString(),
      pluginId: input.pluginId,
      action: input.action,
      actor: (input.actor || "admin").slice(0, 64),
      status: input.status,
      summary: redactedSummary,
      ...(input.details ? { details: input.details } : {}),
    };

    await this.withPluginLock(input.pluginId, async () => {
      const existing = await this.readEntriesUnlocked(filePath);
      existing.push(entry);
      const bounded = this.trimToBounds(existing);
      const payload = bounded.map((item) => JSON.stringify(item)).join("\n") + (bounded.length > 0 ? "\n" : "");
      await writeFileAtomic0600(filePath, payload);
    });

    return entry;
  }

  async list(pluginId: string, limit = PLUGIN_AUDIT_MAX_ENTRIES): Promise<PluginAuditLogEntry[]> {
    const filePath = this.filePathFor(pluginId);
    const clamped = Math.max(1, Math.min(PLUGIN_AUDIT_MAX_ENTRIES, Math.trunc(limit)));
    return this.withPluginLock(pluginId, async () => {
      const entries = await this.readEntriesUnlocked(filePath);
      return entries.slice(-clamped).reverse();
    });
  }

  async deletePluginLogs(pluginId: string): Promise<void> {
    const filePath = this.filePathFor(pluginId);
    await this.withPluginLock(pluginId, async () => {
      await fs.rm(filePath, { force: true }).catch(() => undefined);
    });
  }

  private trimToBounds(entries: PluginAuditLogEntry[]): PluginAuditLogEntry[] {
    const sliced = entries.length > PLUGIN_AUDIT_MAX_ENTRIES
      ? entries.slice(-PLUGIN_AUDIT_MAX_ENTRIES)
      : [...entries];
    while (sliced.length > 1) {
      const totalBytes = Buffer.byteLength(
        sliced.map((item) => JSON.stringify(item)).join("\n") + "\n",
        "utf8",
      );
      if (totalBytes <= PLUGIN_AUDIT_MAX_BYTES) break;
      sliced.shift();
    }
    return sliced;
  }

  private async readEntriesUnlocked(filePath: string): Promise<PluginAuditLogEntry[]> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf8");
    } catch {
      return [];
    }
    const entries: PluginAuditLogEntry[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as PluginAuditLogEntry;
        if (parsed && typeof parsed === "object" && typeof parsed.id === "string" && typeof parsed.action === "string") {
          entries.push(parsed);
        }
      } catch {
        // 忽略损坏尾部行，确保读路径不崩
      }
    }
    return entries;
  }
}
