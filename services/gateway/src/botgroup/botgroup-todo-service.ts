import type { SessionAttachment } from "../session.js";
import { appendGroupAttachmentsToPrompt } from "./botgroup-prompt.js";
import { randomUUID } from "node:crypto";
import type {
  BotGroupConfig,
  BotGroupTodoFile,
  BotGroupStreamEvent,
} from "./botgroup-types.js";
import {
  BotGroupTodoStore,
  counts,
  dispatchSchema,
  edit,
  invalid,
  parse,
  pickNextReadyTodo,
} from "./botgroup-todo-store.js";
import {
  cleanTree,
  schedule,
  TodoScheduler,
  type TodoRuntime,
} from "./botgroup-todo-scheduler.js";
import type { BotGroupStore } from "./botgroup-store.js";
import type { BotGroupDeliveryCoordinator } from "./botgroup-delivery.js";
import {
  deliveryScope,
  type BotGroupTaskLedger,
} from "./botgroup-task-ledger.js";
import { BOTGROUP_DEFAULT_AUTONOMOUS_HOPS } from "./botgroup-types.js";

interface Ports {
  store: () => BotGroupStore;
  now: () => Date;
  runtime: (group: BotGroupConfig) => Promise<TodoRuntime>;
  resolveAttachments: (
    groupId: string,
    refs: unknown,
    dispatch: boolean,
  ) => Promise<{
    live: SessionAttachment[];
    missing: string[];
  }>;
  busy: (id: string) => boolean;
  tree: (group: BotGroupConfig) => Promise<string | undefined>;
  broadcast: (id: string, event: BotGroupStreamEvent) => void;
  append: (
    id: string,
    input: Parameters<BotGroupStore["appendMessage"]>[1],
  ) => Promise<{ seq: number; id: string }>;
  start: (
    input: Parameters<BotGroupDeliveryCoordinator["startChain"]>[0],
  ) => void;
  manual: <T>(id: string, job: () => Promise<T>) => Promise<T>;
  auto: <T>(
    group: BotGroupConfig,
    job: (ledger?: BotGroupTaskLedger) => Promise<T>,
  ) => Promise<T | undefined>;
  admission: (group: BotGroupConfig) => Promise<BotGroupTaskLedger | undefined>;
  ledger: (id: string) => BotGroupTaskLedger;
}
export class BotGroupTodoService {
  private files: BotGroupTodoStore;
  readonly scheduler: TodoScheduler;
  constructor(private p: Ports) {
    this.files = new BotGroupTodoStore((id) => p.store().groupDir(id), p.now);
    this.scheduler = new TodoScheduler(p.now, (id) => this.tick(id));
  }
  private summary(f: BotGroupTodoFile, r: TodoRuntime, emit = false) {
    const groupId = f.groupId;
    if (emit) this.scheduler.refresh(f, r);
    const payload = {
      groupId,
      revision: f.revision,
      counts: counts(f.items),
      autoSchedule: schedule(f, r, this.scheduler.elapsed(groupId)),
    };
    if (emit)
      this.p.broadcast(groupId, {
        type: "todos_changed",
        payload,
        groupId,
        at: this.p.now().toISOString(),
      });
    return payload;
  }
  private async group(id: string) {
    const g = await this.p.store().getGroup(id);
    if (!g) invalid("botgroup_not_found", 404);
    return g;
  }
  async request(
    id: string,
    method: string,
    key: string,
    body: unknown,
    query: URLSearchParams,
    dispatch = false,
  ) {
    if (dispatch)
      return this.p.manual(id, async () => {
        const g = await this.group(id);
        return this.dispatch(g, key, parse(dispatchSchema, body));
      });
    const group = await this.group(id);
    if (
      ((method === "POST" && !key) ||
        (method === "PATCH" && key.startsWith("todo_"))) &&
      body &&
      typeof body === "object" &&
      "attachments" in body
    ) {
      // 始终丢弃客户端的路径、大小与文件名，仅保存群附件目录的权威记录。
      const { live } = await this.p.resolveAttachments(
        id,
        body.attachments,
        false,
      );
      body = { ...body, attachments: live };
    }
    return this.files.run(id, async (f, save) => {
      const r = await this.p.runtime(group);
      if (method === "GET") {
        const items = f.items.filter(
          (i) =>
            (!query.get("status") || i.status === query.get("status")) &&
            (!query.get("category") || i.category === query.get("category")),
        );
        return {
          ...this.summary(f, r),
          items,
          autoConfig: f.autoConfig,
          dailyQuota: f.dailyQuota,
          hasValidLead: !!r.lead,
          leadBotId: r.lead?.id,
          leadBotName: r.lead?.name,
        };
      }
      const result = edit(
        f,
        method,
        key,
        body,
        this.p.now().toISOString(),
        !!r.lead,
      );
      await save();
      return { ...this.summary(f, r, true), ...result };
    });
  }
  async refreshGroup(g: BotGroupConfig) {
    await this.files.run(g.id, async (f) =>
      this.scheduler.refresh(f, await this.p.runtime(g)),
    );
  }
  async restore(g: BotGroupConfig) {
    await this.files.run(g.id, async (f, save) => {
      if (!f.items.length) return;
      const running = f.items.filter((i) => i.status === "in_progress");
      const ledger = this.p.ledger(g.id);
      const tasks =
        running.length && (await ledger.exists())
          ? (await ledger.read()).tasks
          : undefined;
      const nowIso = this.p.now().toISOString();
      for (const i of running) {
        const task = i.linkedTaskId ? tasks?.[i.linkedTaskId] : undefined;
        const status = task?.status;
        const hasPendingAsk = Boolean(task?.pendingAskSeqs?.length);
        const isPlanOnly = i.lastRunSummary === "已输出方案，请查看群聊拍板";
        const isWaitingAskSummary = i.lastRunSummary === "本轮等待管理员拍板，确认后可继续或标记完成";
        // 旧模式没有台账，已持久化的成功/方案回执也能证明上一轮已正常结束（待拍板项绝不误结案）。
        const completed = status ? status === "completed" : Boolean(i.lastRunSummary);
        i.queuedForDispatch = false;
        if (completed && !hasPendingAsk && !isPlanOnly && !isWaitingAskSummary) {
          i.status = "done";
          i.completedAt = i.completedAt ?? nowIso;
          i.lastRunSummary = "本轮已结束，已自动标记完成";
        } else if (completed && (hasPendingAsk || isPlanOnly || isWaitingAskSummary)) {
          i.lastRunSummary = isPlanOnly
            ? "已输出方案，请查看群聊拍板"
            : "本轮等待管理员拍板，确认后可继续或标记完成";
        } else {
          i.status = "interrupted";
          i.lastRunSummary = "服务重启中断，可重置待推进或重试";
        }
        i.updatedAt = nowIso;
      }
      if (running.length) await save();
      this.scheduler.refresh(f, await this.p.runtime(g));
    });
  }
  private async hasPendingAskForTodo(groupId: string, linkedTaskId?: `${string}:${number}`): Promise<boolean> {
    if (linkedTaskId) {
      try {
        const ledger = this.p.ledger(groupId);
        if (await ledger.exists()) {
          const task = (await ledger.read()).tasks[linkedTaskId];
          if (task) {
            // enforced 模式下按本任务精准判定 pendingAskSeqs，避免被群内其他无关任务的待拍板误阻塞。
            return Boolean(task.pendingAskSeqs?.length);
          }
        }
      } catch {
        // 台账读取异常时回退查消息索引，避免单点异常吞掉完成回执。
      }
    }
    try {
      const index = await this.p.store().getMessageIndex(groupId);
      if (index.pendingAsk || index.pendingAsks?.length) return true;
    } catch {
      // 索引读取失败时不阻断完成态判定，交由台账与人工操作兜底。
    }
    return false;
  }
  private async tick(id: string) {
    const g = await this.p.store().getGroup(id);
    if (!g?.enabled) {
      this.scheduler.stop(id);
      return;
    }
    const due = await this.files.run(id, async (f) => {
      const r = await this.p.runtime(g);
      const s = schedule(f, r, this.scheduler.elapsed(id));
      // 到期后由接纳或让路分支重新预约，避免 Git 检查慢时重复唤醒。
      if (s.state === "counting_down" && !s.remainingMinutes)
        return { mode: f.autoConfig.mode, revision: f.revision };
      this.summary(f, r, true);
      return undefined;
    });
    if (!due) return;
    // git 检查不能占用人工消息短锁。期间发生的配置和活动变化在锁内复查。
    const dirty =
      due.mode === "standard_flow" &&
      !!g.workspacePath &&
      !(await cleanTree(await this.p.tree(g)));
    const admitted = await this.p.auto(g, (l) =>
      this.dispatch(g, "", {}, { ledger: l, dirty, revision: due.revision }),
    );
    if (!admitted) this.scheduler.activity(id);
  }
  private report(
    id: string,
    token: string,
    stage: "started" | "completed" | "failed",
    plan: boolean,
  ) {
    void this.files
      .run(id, async (f, save) => {
        const item = f.items.find(
          (i) => i.dispatchToken === token && i.status === "in_progress",
        );
        if (!item || (stage === "started" && !item.queuedForDispatch)) return;
        const nowIso = this.p.now().toISOString();
        item.queuedForDispatch = false;
        item.updatedAt = nowIso;
        if (stage === "failed") {
          item.status = "interrupted";
          item.lastRunSummary = "推进中断，可查看群聊后重试";
        }
        if (stage === "completed") {
          if (plan) {
            item.lastRunSummary = "已输出方案，请查看群聊拍板";
          } else {
            const waitingAsk = await this.hasPendingAskForTodo(id, item.linkedTaskId);
            if (waitingAsk) {
              item.lastRunSummary = "本轮等待管理员拍板，确认后可继续或标记完成";
            } else {
              // 正常闭环完成且无未决拍板时幂等置 done，避免待办池长期停滞推进中。
              item.status = "done";
              item.completedAt = nowIso;
              item.lastRunSummary = "本轮推进已完成";
            }
          }
        }
        await save();
        this.summary(f, await this.p.runtime(await this.group(id)), true);
      })
      .catch(() => console.warn("待办回执写入失败", id));
  }
  private dispatch(
    g: BotGroupConfig,
    key: string,
    opts: ReturnType<typeof dispatchSchema.parse>,
    auto?: { ledger?: BotGroupTaskLedger; dirty: boolean; revision: number },
  ) {
    const id = g.id;
    return this.files.run(id, async (f, save) => {
      const r = await this.p.runtime(g);
      const lead = r.lead;
      const item = auto
        ? pickNextReadyTodo(f.items)
        : f.items.find((i) => i.id === key);
      if (auto) {
        const s = schedule(f, r, this.scheduler.elapsed(id));
        if (
          s.state !== "counting_down" ||
          s.remainingMinutes ||
          f.revision !== auto.revision
        )
          return;
      }
      if (!g.enabled || !lead) invalid("botgroup_todo_no_lead");
      if (!item) invalid("botgroup_todo_not_found", 404);
      if (item.status === "done") invalid("botgroup_todo_already_done");
      if (item.status === "in_progress")
        invalid("botgroup_todo_already_in_progress", 409, {
          linkedMessageSeq: item.linkedMessageSeq,
        });
      const queued = r.busy || r.pending;
      if (queued && !opts.confirmQueueWhenBusy)
        invalid("botgroup_busy_confirm_required", 409, {
          busyReason: r.pending ? "pending_ask" : "busy",
          leadBotName: lead.name,
        });
      const { live, missing } = await this.p.resolveAttachments(
        id,
        item.attachments ?? [],
        true,
      );
      const ledger = auto ? auto.ledger : await this.p.admission(g);
      const requested = opts.mode ?? f.autoConfig.mode;
      const dirty =
        auto?.dirty ??
        (requested === "standard_flow" &&
          !!g.workspacePath &&
          !(await cleanTree(await this.p.tree(g))));
      const mode = dirty ? "plan_only" : requested;
      const plan = mode === "plan_only";
      const token = randomUUID(),
        source = auto ? "auto" : "manual",
        now = this.p.now().toISOString();
      const before = { ...item };
      Object.assign(item, {
        status: "in_progress",
        dispatchSource: source,
        dispatchToken: token,
        queuedForDispatch: queued,
        dispatchedAt: now,
        updatedAt: now,
      });
      delete item.lastRunSummary;
      delete item.linkedTaskId;
      delete item.linkedMessageSeq;
      if (auto) f.dailyQuota.usedCount++;
      await save();
      const rollback = async () => {
        f.items[f.items.indexOf(item)] = before;
        if (auto) f.dailyQuota.usedCount--;
        await save();
        this.summary(f, r, true);
      };
      if (
        auto &&
        (this.p.busy(id) ||
          this.scheduler.elapsed(id) <
            f.autoConfig.idleThresholdMinutes * 60000)
      ) {
        await rollback();
        return;
      }
      const senderName = auto ? "待办自动推进" : "待办交办";
      const guard = plan
        ? "[TODO_AUTO_PLAN_ONLY] 只读调研，输出方案并以 botgroup_ask_user 请管理员拍板。严禁修改文件、派发研发、推送、发布或重启。"
        : "按群标准流程推进，禁止未经管理员批准推送、发布或重启。";
      const content = [
        "@" + lead.handle.replace(/^@/, ""),
        dirty ? "工作树有未提交改动或无法确认干净，本次仅出方案。" : "",
        guard,
        item.title,
        item.description,
        missing.length
          ? `[注：以下待办附件已失效或不可读：${missing.join("、")}]`
          : undefined,
      ]
        .filter(Boolean)
        .join("\n");
      let message: { seq: number; id: string };
      try {
        message = await this.p.append(id, {
          onAppended: (seq) => {
            item.linkedMessageSeq = seq;
            item.linkedTaskId = `${id}:${seq}`;
          },
          senderType: "user",
          senderName,
          kind: "chat",
          mentions: [lead.handle],
          content,
          ...(live.length ? { attachments: live } : {}),
          meta: {
            todoId: item.id,
            todoDispatchSource: source,
            todoMode: mode,
            steerDeliveryMode: "queue",
            routeReason: "mention",
          },
        });
      } catch (e) {
        if (item.linkedMessageSeq) {
          item.status = "interrupted";
          item.queuedForDispatch = false;
          item.lastRunSummary = "消息已写入，交办中断，请核对群聊";
          await save();
          this.summary(f, r, true);
        } else await rollback();
        throw e;
      }
      item.linkedMessageSeq = message.seq;
      const taskId = (item.linkedTaskId = `${id}:${message.seq}` as const);
      try {
        await save();
        const task = await ledger?.createTask(
          { groupId: id, rootSeq: message.seq, taskId, origin: "human" },
          [lead.id],
          message.id,
          lead.id,
        );
        // 直接定向入队，不经过普通消息的打断、回答待拍板或 steer 推断。
        this.p.start({
          groupId: id,
          scope: task && deliveryScope(task),
          senderName,
          content: appendGroupAttachmentsToPrompt(content, live),
          targetBotIds: [lead.id],
          sourceMessageSeq: message.seq,
          maxHops: plan
            ? 1
            : (g.orchestration.maxAutonomousHops ??
              BOTGROUP_DEFAULT_AUTONOMOUS_HOPS),
          maxPingPongRounds: g.orchestration.maxPingPongRounds,
          defaultSynthesizerBotId: lead.id,
          fanInEnabled: !plan && g.orchestration.autonomousEnabled !== false,
          handoffInstruction: guard,
          todo: {
            planOnly: plan,
            started: () => {
              if (queued) this.report(id, token, "started", plan);
            },
            finished: (ok) =>
              this.report(id, token, ok ? "completed" : "failed", plan),
          },
        });
      } catch (e) {
        item.status = "interrupted";
        item.queuedForDispatch = false;
        item.lastRunSummary = "消息已发送，交办中断，请核对群聊";
        await save();
        this.summary(f, r, true);
        throw e;
      }
      return {
        ...this.summary(f, r, true),
        item,
        messageSeq: message.seq,
        taskId,
        queued,
      };
    });
  }
}
