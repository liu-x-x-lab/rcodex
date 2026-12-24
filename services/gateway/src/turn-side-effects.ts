import { redactMemorySecrets } from "./gateway-memory-validation.js";
import type { SessionTimelineEntry } from "./session-history.js";

type Effects = {
  tier: "none" | "recoverable_local" | "irreversible_external";
  modifiedFiles: string[];
  executedCommands: string[];
  irreversibleReasons: string[];
};

const highRisk: [RegExp, string][] = [
  [/\bgit\s+(?:[^\n;&|]*?\s+)?push\b/i, "git push"],
  [/\b(?:npm|pnpm|yarn)\s+publish\b/i, "npm publish"],
  [/\bdocker\s+push\b/i, "docker push"],
  [/\bgateway_service\.sh\s+restart\b/i, "Gateway 重启"],
  [/\b(?:release_[\w.-]+\.sh|package_gateway_npm\.\w+\s+[^;&|]*?-publish)\b/i, "发布脚本"],
  [/\bkubectl\s+[^;&|]*?\b(?:apply|delete)\b/i, "集群变更"],
  [/\b(?:ssh|scp|rsync)\s/i, "远程操作"],
  [/\brm\s+(?=[^;&|\n]*(?:-\w*r|--recursive))(?=[^;&|\n]*(?:-\w*f|--force))/i, "rm -rf"],
  [/\bgit\s+(?:[^\n;&|]*?\s+)?(?:reset\s+[^;&|]*--hard|clean\s+[^;&|]*-\w*f)/i, "Git 破坏性清理"],
  [/\b(?:drop|truncate)\s+table\b/i, "数据库清理"],
];

function externalWrite(command: string) {
  if (!/\b(?:curl|wget)\b/i.test(command)
    || !/(?:-(?:X|x)\s*|--(?:request|method)[= ]+)(?:POST|PUT|PATCH|DELETE)\b|(?:^|\s)(?:-[dFT]|--(?:data|form|upload-file|post-|body-))/i.test(command)) return false;
  const urls = command.match(/https?:\/\/[^\s"';&|]+/gi) ?? [];
  return !urls.length || urls.some(raw => {
    try { return !["localhost", "127.0.0.1", "[::1]"].includes(new URL(raw).hostname); }
    catch { return true; }
  });
}

function readOnly(command: string) {
  if (/[><\x60$]|\btee\b|\s-(?:exec|delete|fprint|ok|i\b)/.test(command)) return false;
  return command.split(/[;&|\n]+/).every(part => !part.trim() ||
    /^(?:ls|rg|grep|cat|head|tail|find|wc|pwd|stat|file|which|sed\s+-n|git\s+(?:status|diff|log|show|branch\s+--show-current|rev-parse))(?:\s|$)/.test(part.trim()));
}

function clean(text: string) {
  return redactMemorySecrets(text)
    .replace(/(?:^|\s)[\w-]*(?:token|password|secret|api[_-]?key|cookie)\s*[:=].*/gi, " [已隐藏参数]")
    .replace(/https?:\/\/\S+/gi, "[链接]")
    .replace(/(?:--?(?:password|token|api-key|secret)|cookie:|authorization:|-H|-d|-F|-u)(?:=|\s+).*/gi, "[已隐藏参数]")
    .replace(/\s+/g, " ").trim();
}

function remember(list: string[], value: string, limit: number) {
  if (!value) return;
  const index = list.indexOf(value);
  if (index >= 0) list.splice(index, 1);
  list.push(value);
  if (list.length > limit) list.shift();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

const readTools = new Set(["read_file", "view_file", "list_dir", "find_by_name", "grep_search",
  "read", "glob", "grep", "ls", "memory_search", "memory_read", "repo_map"]);

export function classifyTurnSideEffects(entries: readonly SessionTimelineEntry[]): Effects {
  const modifiedFiles: string[] = [], executedCommands: string[] = [], irreversibleReasons: string[] = [];
  let local = false;
  for (const entry of entries) {
    const message = entry?.message;
    if (message?.type !== "session-output") continue;
    const { eventType, jsonPayload } = message.payload;
    if (eventType === "turn/diff/updated") {
      local = true;
      for (const match of String(jsonPayload?.diff ?? "").matchAll(/^\+\+\+ b\/(.+)$/gm)) {
        remember(modifiedFiles, clean(match[1]).slice(-200), 20);
      }
    }
    if (!/^item\/(?:started|updated|completed)$/.test(eventType ?? "")) continue;
    const item = record(jsonPayload?.item ?? jsonPayload);
    const type = String(item.type ?? jsonPayload?.itemType);
    if (type === "fileChange") {
      local = true;
      for (const change of Array.isArray(item.changes) ? item.changes : [item]) {
        remember(modifiedFiles, clean(String(record(change).path ?? "")).slice(-200), 20);
      }
      continue;
    }
    if (!["commandExecution", "dynamicToolCall", "mcpToolCall", "claudeTool", "acpToolCall"].includes(type)) continue;
    const name = String(item.toolName ?? item.tool ?? item.name ?? jsonPayload?.toolName ?? "").toLowerCase();
    const input = item.input ?? item.arguments ?? item.rawInput;
    let args = record(input);
    if (typeof input === "string" && input.trimStart().startsWith("{")) {
      try { args = record(JSON.parse(input)); }
      catch { args = { command: input }; }
    }
    const raw = item.command ?? args.command ?? args.cmd ?? jsonPayload?.command ?? (typeof input === "string" && !input.trimStart().startsWith("{") ? input : undefined);
    const command = (Array.isArray(raw) ? raw.join(" ") : String(raw ?? ""))
      .replace(/^(?:\S*\/)?(?:ba|z)?sh\s+-\w*c\s+/, "").replace(/^['"]|['"]$/g, "").trim();
    // 高危判定必须在脱敏、截断和只读工具判断之前执行。
    if (/publish|wechat_push_draft|send_message|send_email|create_post|upload_file|delete_file/.test(name)) {
      remember(irreversibleReasons, "外部发布或写入工具", 8);
    }
    if (command) {
      const normalized = command.replace(/['"\\]/g, "");
      for (const [pattern, reason] of highRisk) {
        if (pattern.test(normalized)) remember(irreversibleReasons, reason, 8);
      }
      if (externalWrite(normalized)) remember(irreversibleReasons, "外部 HTTP 写入", 8);
      if (!readOnly(command)) local = true;
      remember(executedCommands, clean(command).slice(0, 160), 12);
    } else if (type === "commandExecution" || (!readTools.has(name) && !["read", "search", "think", "fetch"].includes(String(item.kind)))) {
      local = true;
      remember(modifiedFiles, clean(String(args.file_path ?? args.path ?? "")).slice(-200), 20);
    }
  }
  return { tier: irreversibleReasons.length ? "irreversible_external" : local ? "recoverable_local" : "none",
    modifiedFiles, executedCommands, irreversibleReasons };
}

export function buildInTurnCheckpointSummary(entries: readonly SessionTimelineEntry[], maxChars = 2500, partial = "") {
  const effects = classifyTurnSideEffects(entries);
  let progress = partial.trim();
  for (let i = entries.length - 1; !progress && i >= 0; i--) {
    const msg = entries[i].message;
    if (msg?.type !== "session-output") continue;
    const item = record(msg.payload.jsonPayload?.item);
    if (item.type === "agentMessage" && typeof item.text === "string") progress = item.text.trim();
  }
  const instruction = "上个账号执行中断，已自动切换。上述本地文件修改与命令已在当前工作区执行，请先通过检查文件状态或 git status / git diff / git log -1 核对实际进度，严禁重复执行已完成改动或重复提交，直接从断点继续完成剩余任务与验证。";
  const details = [
    "【本轮断点进度摘要，仅供核对】",
    "修改文件：" + effects.modifiedFiles.join("、").slice(-900),
    "执行命令：" + effects.executedCommands.join("；").slice(-800),
    "最近进展：" + clean(progress).slice(-500),
  ].join("\n");
  const limit = Math.max(0, Math.min(maxChars, 2500));
  return (details.slice(0, Math.max(0, limit - instruction.length - 1)) + "\n" + instruction).slice(0, limit);
}
