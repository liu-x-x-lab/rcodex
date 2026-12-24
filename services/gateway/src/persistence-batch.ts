import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setImmediate as yieldTurn } from "node:timers/promises";

type Snapshot = { value: unknown };
/** 待落盘值同时用于同进程读回。删除也进入同一队列，避免慢写把已删除的审批重新创建。 */
export class PersistenceBatch {
  private readonly pending = new Map<string, Snapshot>();
  private running?: Promise<void>;

  put(file: string, value: unknown) {
    if (!this.pending.has(file) && this.pending.size >= 4096) throw new Error("持久化队列已满");
    this.pending.set(file, { value: structuredClone(value) });
    if (!this.running)
      void this.flush().catch((error) => console.error("[gateway] 合批写入失败", error.code));
  }

  has(file: string) {
    return this.pending.has(file);
  }

  read<T>(file: string, fallback: T, disk: (file: string, fallback: T) => T): T {
    const entry = this.pending.get(file);
    if (!entry) return disk(file, fallback);
    return entry.value === undefined ? fallback : (structuredClone(entry.value) as T);
  }

  names(dir: string) {
    return [...this.pending.keys()]
      .filter((file) => path.dirname(file) === dir)
      .map((file) => path.basename(file));
  }

  flush(): Promise<void> {
    return (this.running ??= this.drain().finally(() => {
      this.running = undefined;
    }));
  }

  private async drain() {
    await yieldTurn();
    let failure: unknown;
    for (const [file, snapshot] of this.pending) {
      try {
        if (snapshot.value === undefined) await fs.rm(file, { force: true });
        else {
          const tmp = file + "." + randomUUID() + ".tmp";
          try {
            await fs.writeFile(tmp, JSON.stringify(snapshot.value), { flag: "wx", mode: 0o600 });
            await fs.rename(tmp, file);
          } finally {
            await fs.rm(tmp, { force: true });
          }
        }
        // 写入等待期间同一路径可能已更新，移到队尾继续提交最新值。
        const latest = this.pending.get(file)!;
        this.pending.delete(file);
        if (latest !== snapshot) this.pending.set(file, latest);
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
}

export function keepRecent<T extends { createdAt: string; status: string }>(values: T[], terminal: string[]) {
  if (values.length <= 500) return values;
  // 运行中、等待人工介入和仍可能重试的记录不计入历史配额。
  const history = values.filter((v) => terminal.includes(v.status));
  const retained = new Set(
    history.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 500),
  );
  return values.filter((v) => !terminal.includes(v.status) || retained.has(v));
}
