import path from "node:path";

/** 物理目录写锁因 AbortSignal 中断等待时抛出的标记错误。 */
export class WorkspaceWriteLockAbortedError extends Error {
  constructor(workspaceKey: string) {
    super(`物理目录写锁等待已取消：${workspaceKey}`);
    this.name = "WorkspaceWriteLockAbortedError";
  }
}

interface WorkspaceLockWaiter {
  groupId: string;
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  cleanupAbort?: () => void;
  settled: boolean;
}

interface WorkspaceLockState {
  ownerGroupId: string;
  holders: number;
  queue: WorkspaceLockWaiter[];
}

/**
 * 按规范物理目录（`path.resolve(workspacePath)`）维度的群归属写互斥锁：
 * - 同一 `groupId` 下的并发研发成员共享放行（保持同群 `@claude` / `@backend` 在同一 worktree 内并行）；
 * - 不同 `groupId` 指向同一物理目录（如多个 `direct` 群绑定同一仓库）时按 FIFO 互斥排队；
 * - 支持 `AbortSignal` 即时取消排队，确保不泄漏持有计数或残留队列条目。
 */
export class GroupWorkspaceWriteLock {
  private readonly locks = new Map<string, WorkspaceLockState>();

  static normalizeKey(workspacePath: string): string {
    return path.resolve(workspacePath);
  }

  get activeDirectoryCount(): number {
    return this.locks.size;
  }

  inspect(workspacePath: string): { ownerGroupId: string; holders: number; queueLength: number } | undefined {
    const state = this.locks.get(GroupWorkspaceWriteLock.normalizeKey(workspacePath));
    if (!state) return undefined;
    return {
      ownerGroupId: state.ownerGroupId,
      holders: state.holders,
      queueLength: state.queue.length,
    };
  }

  acquire(input: {
    workspacePath: string;
    groupId: string;
    abortSignal?: AbortSignal;
  }): Promise<() => void> {
    const key = GroupWorkspaceWriteLock.normalizeKey(input.workspacePath);
    if (input.abortSignal?.aborted) {
      return Promise.reject(new WorkspaceWriteLockAbortedError(key));
    }

    const existing = this.locks.get(key);
    if (!existing) {
      const created: WorkspaceLockState = {
        ownerGroupId: input.groupId,
        holders: 1,
        queue: [],
      };
      this.locks.set(key, created);
      return Promise.resolve(this.createReleaseFn(key, created));
    }

    if (existing.ownerGroupId === input.groupId) {
      existing.holders += 1;
      return Promise.resolve(this.createReleaseFn(key, existing));
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: WorkspaceLockWaiter = {
        groupId: input.groupId,
        resolve,
        reject,
        settled: false,
      };
      existing.queue.push(waiter);

      if (input.abortSignal) {
        const onAbort = (): void => {
          if (waiter.settled) return;
          waiter.settled = true;
          waiter.cleanupAbort = undefined;
          const idx = existing.queue.indexOf(waiter);
          if (idx >= 0) {
            existing.queue.splice(idx, 1);
          }
          if (existing.holders === 0 && existing.queue.length === 0 && this.locks.get(key) === existing) {
            this.locks.delete(key);
          }
          reject(new WorkspaceWriteLockAbortedError(key));
        };
        input.abortSignal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanupAbort = () => {
          input.abortSignal?.removeEventListener("abort", onAbort);
        };
      }
    });
  }

  private createReleaseFn(key: string, state: WorkspaceLockState): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      state.holders = Math.max(0, state.holders - 1);
      if (state.holders > 0) {
        return;
      }

      // 当前持有群已全部释放：按 FIFO 唤醒队列首位群及队列中属于同一群的并发等待者。
      while (state.queue.length > 0) {
        const head = state.queue.shift()!;
        if (head.settled) continue;
        head.settled = true;
        head.cleanupAbort?.();
        head.cleanupAbort = undefined;

        const nextGroupId = head.groupId;
        state.ownerGroupId = nextGroupId;
        state.holders = 1;

        const sameGroupWaiters: WorkspaceLockWaiter[] = [];
        for (let i = state.queue.length - 1; i >= 0; i -= 1) {
          const item = state.queue[i]!;
          if (item.groupId === nextGroupId) {
            state.queue.splice(i, 1);
            if (!item.settled) {
              item.settled = true;
              item.cleanupAbort?.();
              item.cleanupAbort = undefined;
              state.holders += 1;
              sameGroupWaiters.unshift(item);
            }
          }
        }

        head.resolve(this.createReleaseFn(key, state));
        for (const peer of sameGroupWaiters) {
          peer.resolve(this.createReleaseFn(key, state));
        }
        return;
      }

      if (this.locks.get(key) === state) {
        this.locks.delete(key);
      }
    };
  }
}

interface SemaphoreWaiter {
  resolve: (acquired: boolean) => void;
  cleanupAbort?: () => void;
  settled: boolean;
}

interface BotGroupConcurrencyWaiter {
  botId: string;
  resolve: (acquired: boolean) => void;
  cleanupAbort?: () => void;
  settled: boolean;
}

/**
 * 群聊双维度并发闸门：同一 botId 与全局总量必须同时有空槽才放行。
 * 不拆成两把信号量，避免先占全局槽再等待 bot 槽时形成隐性占槽死锁。
 */
export class BotGroupConcurrencyGate {
  private activeGlobal = 0;
  private readonly activeByBot = new Map<string, number>();
  private readonly waiters: BotGroupConcurrencyWaiter[] = [];
  private maxPerBot: number;
  private maxGlobal: number;

  constructor(input: { maxPerBotConcurrency: number; maxGlobalConcurrency: number }) {
    this.maxPerBot = normalizeLimit(input.maxPerBotConcurrency);
    this.maxGlobal = normalizeLimit(input.maxGlobalConcurrency);
  }

  get activeGlobalCount(): number {
    return this.activeGlobal;
  }

  getLimits(): { maxPerBotConcurrency: number; maxGlobalConcurrency: number } {
    return {
      maxPerBotConcurrency: this.maxPerBot,
      maxGlobalConcurrency: this.maxGlobal,
    };
  }

  inspectBot(botId: string): { active: number; queued: number } {
    return {
      active: this.activeByBot.get(botId) ?? 0,
      queued: this.waiters.filter((waiter) => !waiter.settled && waiter.botId === botId).length,
    };
  }

  /** 调大限制会立即唤醒可放行队列，调小只影响后续获取，不打断在途回合。 */
  setLimits(input: { maxPerBotConcurrency?: number; maxGlobalConcurrency?: number }): void {
    if (input.maxPerBotConcurrency !== undefined) {
      this.maxPerBot = normalizeLimit(input.maxPerBotConcurrency);
    }
    if (input.maxGlobalConcurrency !== undefined) {
      this.maxGlobal = normalizeLimit(input.maxGlobalConcurrency);
    }
    this.drainWaiters();
  }

  async acquire(botId: string, abortSignal?: AbortSignal): Promise<boolean> {
    const normalizedBotId = botId.trim();
    if (!normalizedBotId || abortSignal?.aborted) return false;
    if (this.canAcquire(normalizedBotId)) {
      this.grant(normalizedBotId);
      return true;
    }

    return await new Promise<boolean>((resolve) => {
      const waiter: BotGroupConcurrencyWaiter = {
        botId: normalizedBotId,
        resolve,
        settled: false,
      };
      this.waiters.push(waiter);
      if (abortSignal) {
        const onAbort = (): void => {
          if (waiter.settled) return;
          waiter.settled = true;
          waiter.cleanupAbort = undefined;
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          resolve(false);
        };
        abortSignal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanupAbort = () => abortSignal.removeEventListener("abort", onAbort);
      }
      this.drainWaiters();
    });
  }

  release(botId: string): void {
    const normalizedBotId = botId.trim();
    if (!normalizedBotId) return;
    const current = this.activeByBot.get(normalizedBotId) ?? 0;
    if (current <= 0) return;
    this.activeGlobal = Math.max(0, this.activeGlobal - 1);
    if (current === 1) this.activeByBot.delete(normalizedBotId);
    else this.activeByBot.set(normalizedBotId, current - 1);
    this.drainWaiters();
  }

  private canAcquire(botId: string): boolean {
    return this.activeGlobal < this.maxGlobal
      && (this.activeByBot.get(botId) ?? 0) < this.maxPerBot;
  }

  private grant(botId: string): void {
    this.activeGlobal += 1;
    this.activeByBot.set(botId, (this.activeByBot.get(botId) ?? 0) + 1);
  }

  private drainWaiters(): void {
    for (let index = 0; index < this.waiters.length && this.activeGlobal < this.maxGlobal;) {
      const waiter = this.waiters[index]!;
      if (waiter.settled) {
        this.waiters.splice(index, 1);
        continue;
      }
      if (!this.canAcquire(waiter.botId)) {
        index += 1;
        continue;
      }
      this.waiters.splice(index, 1);
      waiter.settled = true;
      waiter.cleanupAbort?.();
      waiter.cleanupAbort = undefined;
      this.grant(waiter.botId);
      waiter.resolve(true);
    }
  }
}

function normalizeLimit(value: number): number {
  return Math.max(1, Math.floor(value) || 1);
}

/** 轻量异步信号量：保护多群多成员并行时本地 CLI 进程并发数不失控，支持 AbortSignal 立即退队。 */
export class AsyncSemaphore {
  private active = 0;
  private readonly waiters: SemaphoreWaiter[] = [];

  constructor(private readonly limit: number) {}

  get activeCount(): number {
    return this.active;
  }

  async acquire(abortSignal?: AbortSignal): Promise<boolean> {
    if (abortSignal?.aborted) {
      return false;
    }
    if (this.active < this.limit) {
      this.active += 1;
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      const waiter: SemaphoreWaiter = {
        resolve,
        settled: false,
      };
      this.waiters.push(waiter);
      if (abortSignal) {
        const onAbort = (): void => {
          if (waiter.settled) return;
          waiter.settled = true;
          waiter.cleanupAbort = undefined;
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) {
            this.waiters.splice(idx, 1);
          }
          resolve(false);
        };
        abortSignal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanupAbort = () => {
          abortSignal.removeEventListener("abort", onAbort);
        };
      }
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    while (this.waiters.length > 0 && this.active < this.limit) {
      const next = this.waiters.shift()!;
      if (next.settled) continue;
      next.settled = true;
      next.cleanupAbort?.();
      next.cleanupAbort = undefined;
      this.active += 1;
      next.resolve(true);
      return;
    }
  }
}
