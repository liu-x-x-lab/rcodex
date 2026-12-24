import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  TaskBotModelGroup,
  TaskBotModelGroupIdempotencyEntry,
  TaskBotModelGroupStoreFile,
} from "./taskbot-model-group-types.js";

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, content, "utf8");
  await fs.rename(tmp, filePath);
}

export interface TaskBotModelGroupStoreSnapshot {
  groups: TaskBotModelGroup[];
  idempotency: TaskBotModelGroupIdempotencyEntry[];
}

export class TaskBotModelGroupStore {
  readonly filePath: string;
  private readonly locks = new Map<string, Promise<unknown>>();
  private cachedGroups?: TaskBotModelGroup[];
  private cachedIdempotency?: TaskBotModelGroupIdempotencyEntry[];

  constructor(taskBotRoot: string) {
    this.filePath = path.join(taskBotRoot, "_model-groups.json");
  }

  private async ensureLoaded(): Promise<void> {
    if (this.cachedGroups && this.cachedIdempotency) return;
    try {
      const raw = JSON.parse(await fs.readFile(this.filePath, "utf8")) as Partial<TaskBotModelGroupStoreFile>;
      this.cachedGroups = Array.isArray(raw.groups) ? structuredClone(raw.groups) : [];
      this.cachedIdempotency = Array.isArray(raw.idempotency) ? structuredClone(raw.idempotency) : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        this.cachedGroups = [];
        this.cachedIdempotency = [];
        return;
      }
      throw error;
    }
  }

  async readSnapshot(): Promise<TaskBotModelGroupStoreSnapshot> {
    await this.ensureLoaded();
    return {
      groups: structuredClone(this.cachedGroups ?? []),
      idempotency: structuredClone(this.cachedIdempotency ?? []),
    };
  }

  async list(): Promise<TaskBotModelGroup[]> {
    await this.ensureLoaded();
    return structuredClone(this.cachedGroups ?? []);
  }

  async listIdempotency(): Promise<TaskBotModelGroupIdempotencyEntry[]> {
    await this.ensureLoaded();
    return structuredClone(this.cachedIdempotency ?? []);
  }

  async replace(groups: TaskBotModelGroup[], idempotency?: TaskBotModelGroupIdempotencyEntry[]): Promise<void> {
    let nextIdempotency: TaskBotModelGroupIdempotencyEntry[];
    if (idempotency !== undefined) {
      nextIdempotency = structuredClone(idempotency);
    } else {
      await this.ensureLoaded();
      nextIdempotency = structuredClone(this.cachedIdempotency ?? []);
    }
    const snapshot = structuredClone(groups);
    const payload: TaskBotModelGroupStoreFile = {
      version: 1,
      groups: snapshot,
      ...(nextIdempotency.length > 0 ? { idempotency: nextIdempotency } : {}),
    };
    await atomicWrite(this.filePath, `${JSON.stringify(payload, null, 2)}\n`);
    this.cachedGroups = snapshot;
    this.cachedIdempotency = nextIdempotency;
  }

  async serialized<T>(fn: () => Promise<T>): Promise<T> {
    const lockKey = "model-groups:global";
    const previous = this.locks.get(lockKey) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.locks.set(lockKey, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(lockKey) === next) this.locks.delete(lockKey);
    }
  }
}
