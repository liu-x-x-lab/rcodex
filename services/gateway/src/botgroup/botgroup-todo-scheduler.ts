import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { BotGroupTodoFile } from "./botgroup-types.js";
import { pickNextReadyTodo } from "./botgroup-todo-store.js";
export async function cleanTree(path?: string) {
  if (!path) return false;
  try {
    return !(
      await promisify(execFile)("git", ["status", "--porcelain"], {
        cwd: path,
        timeout: 5000,
        maxBuffer: 65536,
      })
    ).stdout.trim();
  } catch {
    return false;
  }
}
export interface TodoRuntime {
  enabled: boolean;
  lead?: { id: string; name: string; handle: string };
  pending: boolean;
  busy: boolean;
}
export function schedule(f: BotGroupTodoFile, r: TodoRuntime, elapsed: number) {
  const c = f.autoConfig,
    next = pickNextReadyTodo(f.items),
    running = f.items.find((i) => i.status === "in_progress");
  const left = Math.max(0, c.idleThresholdMinutes * 60000 - elapsed);
  const state =
    !r.enabled || !c.enabled
      ? "disabled"
      : !r.lead
        ? "no_lead"
        : running
          ? "running"
          : !next
            ? "empty_ready"
            : f.dailyQuota.usedCount >= c.dailyLimit
              ? "quota_reached"
              : r.pending
                ? "paused_pending_ask"
                : r.busy
                  ? "waiting_busy"
                  : "counting_down";
  return {
    state,
    nextTodoId: (running ?? next)?.id,
    nextTodoTitle: (running ?? next)?.title,
    idleElapsedMinutes: Math.floor(elapsed / 60000),
    remainingMinutes: Math.ceil(left / 60000),
  };
}
export class TodoScheduler {
  private active = new Map<string, { since: number; timer?: NodeJS.Timeout }>();
  private closed = false;
  constructor(
    private now: () => Date,
    private tick: (id: string) => Promise<void>,
  ) {}
  elapsed(id: string) {
    return Math.max(
      0,
      this.now().getTime() -
        (this.active.get(id)?.since ?? this.now().getTime()),
    );
  }
  stop(id: string) {
    clearTimeout(this.active.get(id)?.timer);
    this.active.delete(id);
  }
  dispose() {
    this.closed = true;
    for (const id of this.active.keys()) this.stop(id);
  }
  activity(id: string) {
    const a = this.active.get(id);
    if (a) {
      a.since = this.now().getTime();
      this.arm(id, 500);
    }
  }
  private arm(id: string, ms: number) {
    const a = this.active.get(id);
    if (!a) return;
    clearTimeout(a.timer);
    a.timer = setTimeout(() => {
      this.tick(id).catch(() => {
        console.warn("待办调度核对失败", id);
        this.arm(id, 60000);
      });
    }, ms);
    a.timer.unref();
  }
  refresh(f: BotGroupTodoFile, r: TodoRuntime) {
    const id = f.groupId;
    if (
      this.closed ||
      !r.enabled ||
      !f.autoConfig.enabled ||
      !pickNextReadyTodo(f.items)
    ) {
      this.stop(id);
      return;
    }
    if (!this.active.has(id))
      this.active.set(id, { since: this.now().getTime() });
    const a = this.active.get(id)!;
    clearTimeout(a.timer);
    const { state } = schedule(f, r, this.elapsed(id));
    if (state === "running") return;
    const now = this.now();
    if (state === "quota_reached") {
      const next = new Date(now);
      next.setHours(24, 1, 0, 0);
      this.arm(id, +next - +now);
    } else if (state === "counting_down")
      this.arm(
        id,
        Math.max(
          1000,
          f.autoConfig.idleThresholdMinutes * 60000 - this.elapsed(id),
        ),
      );
    else {
      a.since = +now;
      this.arm(id, 60000);
    }
  }
}
