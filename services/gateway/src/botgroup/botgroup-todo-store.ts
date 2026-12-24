import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  assertValidGroupId,
  MAX_TODO_ATTACHMENTS,
  BotGroupValidationError,
  type BotGroupTodoFile,
  type BotGroupTodoItem,
} from "./botgroup-types.js";

export const MAX_TODOS_PER_GROUP = 200;
const maxFileBytes = 2 * 1024 * 1024;
const todoAttachmentSchema = z.strictObject({
  id: z.string().regex(/^att_[a-f0-9]{16,64}$/),
  originalName: z.string(),
  mimeType: z.string(),
  size: z.int().nonnegative(),
  kind: z.enum(["image", "file"]),
  relativePath: z.string(),
  absolutePath: z.string(),
  extractedTextRelativePath: z.string().optional(),
  extractedTextAbsolutePath: z.string().optional(),
});
const fields = {
  attachments: z
    .array(todoAttachmentSchema)
    .max(MAX_TODO_ATTACHMENTS)
    .optional(),
  title: z
    .string()
    .trim()
    .min(1)
    .refine((v) => Array.from(v).length <= 120),
  description: z.string().max(1000).optional(),
  category: z.enum(["idea", "bug"]),
  priority: z.enum(["P0", "P1", "P2"]),
};
const config = z.strictObject({
  enabled: z.boolean(),
  idleThresholdMinutes: z.union([z.literal(5), z.literal(10), z.literal(30)]),
  dailyLimit: z.int().min(1).max(10),
  mode: z.enum(["plan_only", "standard_flow"]),
});
const stamp = z.iso.datetime();
const schema = z.strictObject({
  schemaVersion: z.literal(1),
  groupId: z.string(),
  revision: z.int().nonnegative(),
  updatedAt: stamp,
  dailyQuota: z.strictObject({
    dateKey: z.iso.date(),
    usedCount: z.int().min(0).max(10),
  }),
  autoConfig: config,
  items: z
    .array(
      z.strictObject({
        ...fields,
        id: z.string().regex(/^todo_[a-f0-9-]{12}$/),
        groupId: z.string(),
        status: z.enum(["note", "ready", "in_progress", "interrupted", "done"]),
        createdAt: stamp,
        updatedAt: stamp,
        dispatchedAt: stamp.optional(),
        completedAt: stamp.optional(),
        createdBy: z.string().max(128).optional(),
        linkedMessageSeq: z.int().positive().optional(),
        linkedTaskId: z.string().optional(),
        dispatchToken: z.uuid().optional(),
        queuedForDispatch: z.boolean().optional(),
        dispatchSource: z.enum(["manual", "auto"]).optional(),
        lastRunSummary: z.string().max(160).optional(),
      }),
    )
    .max(MAX_TODOS_PER_GROUP),
});
export function invalid(
  code = "botgroup_todo_invalid",
  status = 400,
  details?: Record<string, unknown>,
): never {
  throw new BotGroupValidationError(
    (
      {
        botgroup_todo_limit_reached: "待办已满，请清理已完成条目",
        botgroup_todo_no_lead: "请先设置可用的 Lead",
        botgroup_busy_confirm_required: "群忙，请确认是否排队",
        botgroup_todo_store_unavailable: "待办文件异常，已暂停写入",
        botgroup_todo_not_found: "待办不存在",
        botgroup_todo_already_in_progress: "该待办已在推进中",
        botgroup_todo_already_done: "该待办已完成",
        botgroup_todo_in_progress: "推进中仅可标记完成",
      } as Record<string, string>
    )[code] ?? "待办参数或状态无效",
    code,
    status,
    details,
  );
}
export function parse<T>(s: z.ZodType<T>, body: unknown): T {
  const r = s.safeParse(body);
  if (!r.success) invalid();
  return r.data;
}
export const dispatchSchema = z.strictObject({
  confirmQueueWhenBusy: z.boolean().optional(),
  mode: config.shape.mode.optional(),
});
export function day(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function validate(data: unknown, id: string) {
  const f = schema.parse(data);
  if (
    f.groupId !== id ||
    new Set(f.items.map((i) => i.id)).size !== f.items.length ||
    f.items.some(
      (i) =>
        i.groupId !== id ||
        i.linkedTaskId !==
          (i.linkedMessageSeq ? id + ":" + i.linkedMessageSeq : undefined) ||
        (i.status === "in_progress" &&
          (!i.dispatchToken || !i.dispatchedAt || !i.dispatchSource)),
    )
  )
    invalid("botgroup_todo_store_unavailable", 503);
}
export function pickNextReadyTodo(items: BotGroupTodoItem[]) {
  return items
    .filter((i) => i.status === "ready")
    .sort(
      (a, b) =>
        a.priority.localeCompare(b.priority) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )[0];
}
export function counts(items: BotGroupTodoItem[]) {
  const c = {
    total: items.length,
    note: 0,
    ready: 0,
    inProgress: 0,
    done: 0,
    interrupted: 0,
  };
  for (const i of items)
    c[i.status === "in_progress" ? "inProgress" : i.status]++;
  return c;
}
export function edit(
  f: BotGroupTodoFile,
  method: string,
  key: string,
  body: unknown,
  now: string,
  lead: boolean,
) {
  if (method === "POST" && key === "clear-done") {
    const clearedCount = counts(f.items).done;
    f.items = f.items.filter((i) => i.status !== "done");
    return { clearedCount };
  }
  if (method === "PATCH" && key === "auto-config") {
    const patch = parse(config.partial(), body);
    if (patch.enabled && !lead) invalid("botgroup_todo_no_lead");
    Object.assign(f.autoConfig, patch);
    return { autoConfig: f.autoConfig, dailyQuota: f.dailyQuota };
  }
  // 纯附件允许省略标题，按完整 Unicode 字符截取首个权威文件名。
  if (method === "POST" && !key) {
    const input = body as Partial<BotGroupTodoItem>;
    if (
      input?.attachments?.length &&
      (input.title === undefined ||
        (typeof input.title === "string" && !input.title.trim()))
    ) {
      const name = input.attachments[0].originalName.trim() || "未命名附件";
      body = { ...input, title: Array.from(name).slice(0, 120).join("") };
    }
  }
  const patch = parse(
    z
      .strictObject({ ...fields, status: z.enum(["note", "ready", "done"]) })
      .partial(),
    body,
  );
  if (method === "POST" && !key) {
    if (!patch.title || patch.status === "done") invalid();
    if (f.items.length >= MAX_TODOS_PER_GROUP)
      invalid("botgroup_todo_limit_reached", 409, {
        doneCount: counts(f.items).done,
      });
    const item: BotGroupTodoItem = {
      id: "todo_" + randomUUID().slice(0, 12),
      groupId: f.groupId,
      category: "idea",
      priority: "P1",
      status: "note",
      ...patch,
      title: patch.title,
      createdAt: now,
      updatedAt: now,
    };
    if (!item.attachments?.length) delete item.attachments;
    f.items.push(item);
    return { item };
  }
  const item = f.items.find((i) => i.id === key);
  if (!item) invalid("botgroup_todo_not_found", 404);
  if (
    item.status === "in_progress" &&
    (patch.status !== "done" || Object.keys(patch).length !== 1)
  )
    invalid("botgroup_todo_in_progress", 409);
  if (method === "DELETE") {
    f.items = f.items.filter((i) => i !== item);
    return { deletedId: key };
  }
  if (method !== "PATCH" || !Object.keys(patch).length) invalid();
  if (
    item.status === "done" &&
    (patch.status !== "note" || Object.keys(patch).length !== 1)
  )
    invalid("botgroup_todo_already_done", 409);
  if (patch.status && patch.status !== item.status) {
    if (patch.status === "done") item.completedAt = now;
    else {
      delete item.completedAt;
      delete item.linkedTaskId;
      delete item.linkedMessageSeq;
      delete item.dispatchToken;
      delete item.dispatchSource;
      delete item.dispatchedAt;
      delete item.queuedForDispatch;
      delete item.lastRunSummary;
    }
  }
  Object.assign(item, patch, { updatedAt: now });
  if (!item.attachments?.length) delete item.attachments;
  return { item };
}

export class BotGroupTodoStore {
  private chains = new Map<string, Promise<unknown>>();
  constructor(
    private dir: (id: string) => string,
    private now: () => Date,
  ) {}
  // 读也排在领取事务之后，避免向客户端暴露尚未绑定消息的中间态。
  run<T>(
    id: string,
    fn: (f: BotGroupTodoFile, save: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    assertValidGroupId(id);
    const job = async () => {
      const dir = this.dir(id),
        path = join(dir, "todos.json"),
        now = this.now();
      let f: BotGroupTodoFile;
      try {
        if (!(await lstat(dir)).isDirectory()) invalid();
        const stat = await lstat(path).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
        if (stat) {
          if (!stat.isFile() || stat.size > maxFileBytes) invalid();
          f = JSON.parse(await readFile(path, "utf8"));
          validate(f, id);
        } else
          f = {
            schemaVersion: 1,
            groupId: id,
            revision: 0,
            items: [],
            autoConfig: {
              enabled: false,
              idleThresholdMinutes: 10,
              dailyLimit: 3,
              mode: "plan_only",
            },
            dailyQuota: { dateKey: day(now), usedCount: 0 },
            updatedAt: now.toISOString(),
          };
      } catch {
        invalid("botgroup_todo_store_unavailable", 503);
      }
      if (f.dailyQuota.dateKey !== day(now))
        f.dailyQuota = { dateKey: day(now), usedCount: 0 };
      const save = async () => {
        const tmp = path + "." + randomUUID();
        try {
          f.updatedAt = this.now().toISOString();
          f.revision++;
          validate(f, id);
          // 附件路径长度不固定，写入前保证下一次读取不会越过文件硬上限。
          const json = JSON.stringify(f);
          if (Buffer.byteLength(json) > maxFileBytes) invalid();
          const h = await open(tmp, "wx", 0o600);
          try {
            await h.writeFile(json);
            await h.sync();
          } finally {
            await h.close();
          }
          await rename(tmp, path);
        } catch {
          await unlink(tmp).catch((e) => {
            if (e.code !== "ENOENT") console.warn("待办临时文件清理失败", id);
          });
          invalid("botgroup_todo_store_unavailable", 503);
        }
      };
      return fn(f, save);
    };
    const p = (this.chains.get(id) ?? Promise.resolve()).then(job, job);
    this.chains.set(id, p);
    return p.finally(() => {
      if (this.chains.get(id) === p) this.chains.delete(id);
    });
  }
}
