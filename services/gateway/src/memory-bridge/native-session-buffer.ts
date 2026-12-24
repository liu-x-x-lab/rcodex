import { randomUUID } from "node:crypto";

type Message = { role: "user" | "assistant"; content: string };
interface State {
  key: string;
  revision: string;
  turns: Message[][];
  chars: number;
  last: number;
  next: number;
  day: string;
  session: string;
  commits: number;
  closing: boolean;
  timer?: NodeJS.Timeout;
  running?: Promise<void>;
}
const interval = 300_000;
export class NativeSessionBuffer {
  private readonly entries = new Map<string, State>();
  constructor(
    private readonly send: (session: string, messages: Message[], revision: string) => Promise<void>,
    private readonly failed: () => void,
    private readonly now = Date.now,
  ) {}

  get status() {
    let bufferedTurns = 0, remaining = 0;
    for (const s of this.entries.values()) {
      bufferedTurns += s.turns.length;
      remaining = Math.max(remaining, s.next - this.now());
    }
    return { bufferedTurns, commitCooldownSec: Math.ceil(remaining / 1000) };
  }

  enqueue(id: string, key: string, revision: string, messages: Message[]) {
    const now = this.now();
    let s = this.entries.get(id);
    if (s && s.revision !== revision) {
      clearTimeout(s.timer);
      this.entries.delete(id);
      s = undefined;
    }
    if (!s) {
      if (this.entries.size >= 128) {
        const victim = [...this.entries].find(([, v]) => !v.running && !v.turns.length && v.next <= now);
        if (!victim) return this.failed();
        this.entries.delete(victim[0]);
      }
      s = { key, revision, turns: [], chars: 0, last: now, next: 0, day: "", session: "", commits: 0, closing: false };
      this.entries.set(id, s);
    }
    s.last = now;
    s.turns.push(messages);
    for (const m of messages) s.chars += m.content.length;
    // 冷却内只保留最新的有界上下文，避免高频群聊累积无界历史。
    while (s.turns.length > 8 || (s.chars > 12000 && s.turns.length > 1)) {
      for (const m of s.turns.shift()!) s.chars -= m.content.length;
    }
    this.schedule(id, s);
  }

  private schedule(id: string, s: State) {
    clearTimeout(s.timer);
    if (s.running || !s.turns.length || this.entries.get(id) !== s) return;
    const now = this.now();
    const due = s.closing || s.turns.length >= 8 || s.chars >= 6000 ? now : s.last + interval;
    const delay = Math.max(due, s.next) - now;
    if (delay > 0) {
      s.timer = setTimeout(() => this.schedule(id, s), delay);
      s.timer.unref();
      return;
    }
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== s.day || s.commits >= 20) {
      s.session = randomUUID().replaceAll("-", "");
      s.day = day;
      s.commits = 0;
    }
    let budget = 12000;
    const messages = s.turns.flat().slice(-16).map(m => {
      const content = m.content.slice(0, budget);
      budget -= content.length;
      return { role: m.role, content };
    }).filter(m => m.content);
    s.turns = [];
    s.chars = 0;
    s.closing = false;
    s.running = this.send(s.session, messages, s.revision).then(() => {
      s.commits++;
    }).catch(() => {
      // 追加已成功但提交结果未知时，下一批切换会话，避免重复提取。
      s.day = "";
      if (this.entries.get(id) === s) this.failed();
    }).finally(() => {
      s.running = undefined;
      s.next = this.now() + interval;
      this.schedule(id, s);
    });
  }

  async flush(key?: string) {
    const tasks = [];
    for (const [id, s] of this.entries) {
      if (key !== undefined && key !== s.key) continue;
      if (s.turns.length) s.closing = true;
      this.schedule(id, s);
      if (s.running) tasks.push(s.running);
    }
    await Promise.all(tasks);
  }

  clear() {
    for (const s of this.entries.values()) clearTimeout(s.timer);
    this.entries.clear();
  }
}
