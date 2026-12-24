import { randomUUID } from "node:crypto";
import type { CodexReplayImportProgress } from "./codex-session-import.js";
import type { RemoteSession } from "./session.js";

export type SessionImportJobStatus =
  | "queued"
  | "reading"
  | "persisting"
  | "completed"
  | "failed";

export interface PublicSessionImportJob {
  id: string;
  threadId: string;
  provider: "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | "antigravity";
  title?: string;
  status: SessionImportJobStatus;
  archivePath?: string;
  bytesRead: number;
  totalBytes: number;
  progress: number;
  parsedLineCount: number;
  persistedEventCount: number;
  createdAt: string;
  updatedAt: string;
  session?: RemoteSession;
  error?: string;
}

export interface CreateSessionImportJobInput {
  threadId: string;
  provider: "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | "antigravity";
  title?: string;
}

export interface SessionImportJobExecutorInput
  extends CreateSessionImportJobInput {
  onProgress: (progress: CodexReplayImportProgress) => Promise<void>;
}

export type SessionImportJobExecutor = (
  input: SessionImportJobExecutorInput,
) => Promise<RemoteSession | undefined>;

export interface SessionImportJobServiceOptions {
  maxConcurrent?: number;
  maxJobs?: number;
  terminalTtlMs?: number;
  now?: () => number;
}

interface StoredSessionImportJob extends PublicSessionImportJob {
  key: string;
  terminalAtMs?: number;
}

const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_MAX_JOBS = 100;
const DEFAULT_TERMINAL_TTL_MS = 30 * 60 * 1000;
const MAX_PUBLIC_ERROR_LENGTH = 500;

export class SessionImportJobCapacityError extends Error {
  constructor() {
    super("当前导入任务较多，请稍后重试");
    this.name = "SessionImportJobCapacityError";
  }
}

export class SessionImportJobService {
  private readonly jobs = new Map<string, StoredSessionImportJob>();
  private readonly jobIdByKey = new Map<string, string>();
  private readonly queue: string[] = [];
  private readonly idleWaiters = new Set<() => void>();
  private readonly maxConcurrent: number;
  private readonly maxJobs: number;
  private readonly terminalTtlMs: number;
  private readonly now: () => number;
  private activeCount = 0;
  private drainScheduled = false;

  constructor(
    private readonly executeImport: SessionImportJobExecutor,
    options: SessionImportJobServiceOptions = {},
  ) {
    this.maxConcurrent = Math.max(
      1,
      Math.floor(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT),
    );
    this.maxJobs = Math.max(1, Math.floor(options.maxJobs ?? DEFAULT_MAX_JOBS));
    this.terminalTtlMs = Math.max(
      1,
      Math.floor(options.terminalTtlMs ?? DEFAULT_TERMINAL_TTL_MS),
    );
    this.now = options.now ?? Date.now;
  }

  create(input: CreateSessionImportJobInput): PublicSessionImportJob {
    this.cleanupExpiredJobs();
    const key = this.jobKey(input.provider, input.threadId);
    const existingId = this.jobIdByKey.get(key);
    const existing = existingId ? this.jobs.get(existingId) : undefined;
    if (existing && existing.status !== "failed") {
      return this.toPublicJob(existing);
    }
    if (this.jobs.size >= this.maxJobs) {
      throw new SessionImportJobCapacityError();
    }

    const nowMs = this.now();
    const job: StoredSessionImportJob = {
      id: randomUUID(),
      key,
      threadId: input.threadId,
      provider: input.provider,
      title: input.title,
      status: "queued",
      bytesRead: 0,
      totalBytes: 0,
      progress: 0,
      parsedLineCount: 0,
      persistedEventCount: 0,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    };
    this.jobs.set(job.id, job);
    this.jobIdByKey.set(key, job.id);
    this.queue.push(job.id);
    this.scheduleDrain();
    return this.toPublicJob(job);
  }

  get(jobId: string): PublicSessionImportJob | undefined {
    this.cleanupExpiredJobs();
    const job = this.jobs.get(jobId);
    return job ? this.toPublicJob(job) : undefined;
  }

  waitForIdle(): Promise<void> {
    if (this.activeCount === 0 && this.queue.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.add(resolve);
    });
  }

  private scheduleDrain(): void {
    if (this.drainScheduled) {
      return;
    }
    this.drainScheduled = true;
    queueMicrotask(() => {
      this.drainScheduled = false;
      this.drain();
    });
  }

  private drain(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const jobId = this.queue.shift();
      const job = jobId ? this.jobs.get(jobId) : undefined;
      if (!job || job.status !== "queued") {
        continue;
      }
      this.activeCount += 1;
      void this.runJob(job).finally(() => {
        this.activeCount -= 1;
        this.drain();
        this.resolveIdleWaitersIfNeeded();
      });
    }
    this.resolveIdleWaitersIfNeeded();
  }

  private async runJob(job: StoredSessionImportJob): Promise<void> {
    this.updateJob(job, { status: "reading" });
    try {
      const session = await this.executeImport({
        threadId: job.threadId,
        provider: job.provider,
        title: job.title,
        onProgress: async (progress) => {
          this.applyProgress(job, progress);
        },
      });
      if (!session) {
        throw new Error("找不到对应的会话历史");
      }
      this.updateJob(job, {
        status: "completed",
        progress: 100,
        session,
        terminalAtMs: this.now(),
      });
    } catch (error) {
      this.jobIdByKey.delete(job.key);
      this.updateJob(job, {
        status: "failed",
        error: compactError(error),
        terminalAtMs: this.now(),
      });
    }
  }

  private applyProgress(
    job: StoredSessionImportJob,
    progress: CodexReplayImportProgress,
  ): void {
    const totalBytes = Math.max(job.totalBytes, progress.totalBytes, 0);
    const bytesRead = Math.max(
      job.bytesRead,
      Math.min(progress.bytesRead, totalBytes || progress.bytesRead),
    );
    const percent = totalBytes > 0
      ? Math.min(99, Math.floor((bytesRead / totalBytes) * 100))
      : job.progress;
    this.updateJob(job, {
      status: progress.stage,
      archivePath: progress.archivePath || job.archivePath,
      bytesRead,
      totalBytes,
      progress: Math.max(job.progress, percent),
      parsedLineCount: Math.max(
        job.parsedLineCount,
        progress.parsedLineCount,
      ),
      persistedEventCount: Math.max(
        job.persistedEventCount,
        progress.persistedEventCount,
      ),
    });
  }

  private updateJob(
    job: StoredSessionImportJob,
    patch: Partial<StoredSessionImportJob>,
  ): void {
    Object.assign(job, patch, {
      updatedAt: new Date(this.now()).toISOString(),
    });
  }

  private cleanupExpiredJobs(): void {
    const cutoff = this.now() - this.terminalTtlMs;
    for (const [jobId, job] of this.jobs) {
      if (job.terminalAtMs === undefined || job.terminalAtMs > cutoff) {
        continue;
      }
      this.jobs.delete(jobId);
      if (this.jobIdByKey.get(job.key) === jobId) {
        this.jobIdByKey.delete(job.key);
      }
    }
  }

  private resolveIdleWaitersIfNeeded(): void {
    if (this.activeCount > 0 || this.queue.length > 0) {
      return;
    }
    for (const resolve of this.idleWaiters) {
      resolve();
    }
    this.idleWaiters.clear();
  }

  private jobKey(
    provider: CreateSessionImportJobInput["provider"],
    threadId: string,
  ): string {
    return `${provider}\u0000${threadId}`;
  }

  private toPublicJob(job: StoredSessionImportJob): PublicSessionImportJob {
    const { key: _key, terminalAtMs: _terminalAtMs, ...publicJob } = job;
    return {
      ...publicJob,
      session: publicJob.session ? { ...publicJob.session } : undefined,
    };
  }
}

function compactError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_PUBLIC_ERROR_LENGTH);
}
