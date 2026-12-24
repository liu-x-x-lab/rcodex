export class CodexProviderThreadIdle {
  readonly closingThreads = new Map<string, Promise<void>>();
  private readonly idleThreadTimers = new Map<string, NodeJS.Timeout>();
  private readonly threadEpochs = new Map<string, number>();
  private readonly requestCounts = new Map<string, number>();
  private nextEpoch = 0;

  beginRequest(threadId: string): void {
    this.cancel(threadId);
    this.requestCounts.set(threadId, (this.requestCounts.get(threadId) ?? 0) + 1);
  }

  endRequest(threadId: string): void {
    const remaining = (this.requestCounts.get(threadId) ?? 1) - 1;
    if (remaining > 0) this.requestCounts.set(threadId, remaining);
    else this.requestCounts.delete(threadId);
  }

  isInUse(threadId: string): boolean {
    return this.requestCounts.has(threadId) || this.closingThreads.has(threadId);
  }

  isCurrent(threadId: string, epoch: number): boolean {
    return this.threadEpochs.get(threadId) === epoch;
  }

  cancel(threadId: string): void {
    clearTimeout(this.idleThreadTimers.get(threadId));
    this.idleThreadTimers.delete(threadId);
    this.threadEpochs.delete(threadId);
  }

  schedule(threadId: string, idleMs: number, close: (epoch: number) => void): void {
    if (idleMs <= 0 || this.idleThreadTimers.has(threadId) || this.isInUse(threadId)) return;
    // 代际在实例内单调递增，线程关闭再加载也不会复用已失效的代际。
    const epoch = ++this.nextEpoch;
    this.threadEpochs.set(threadId, epoch);
    const timer = setTimeout(() => {
      if (!this.isCurrent(threadId, epoch)) return;
      this.idleThreadTimers.delete(threadId);
      close(epoch);
    }, idleMs);
    timer.unref();
    this.idleThreadTimers.set(threadId, timer);
  }

  reset(): void {
    for (const timer of this.idleThreadTimers.values()) clearTimeout(timer);
    this.idleThreadTimers.clear();
    this.threadEpochs.clear();
    this.closingThreads.clear();
  }
}
