import { isAcpSessionProvider } from "./acp/acp-provider-catalog.js";
import { claudeCompletedTool } from "./claude-code-session-projection.js";
import { piCompletedTool } from "./pi-agent-session-projection.js";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";

export interface SessionChangedFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed" | "unknown";
  insertions: number;
  deletions: number;
  hasLargeDiff: boolean;
  summary: string;
  updatedAt: string;
}

export interface SessionChangesSummary {
  files: SessionChangedFile[];
  changedFilesCount: number;
  insertions: number;
  deletions: number;
  hasLargeDiff: boolean;
  updatedAt?: string;
}

export interface SessionFileDiffChunk {
  path: string;
  diff: string;
  cursor: number;
  nextCursor?: number;
  truncated: boolean;
  maxLines: number;
  totalLines: number;
  ignoreWhitespace?: boolean;
  oldLineStart?: number;
  newLineStart?: number;
}

export interface SessionDiffLineIndex {
  content: string;
  lineOffsets: Uint32Array;
  oldLineStarts: Uint32Array;
  newLineStarts: Uint32Array;
  ignoreWhitespace: boolean;
}

const MAX_DIFF_LINES = 300;
const MAX_DIFF_REQUEST_LINES = 1_000;
const LARGE_DIFF_LINES = 800;
const LARGE_DIFF_BYTES = 40_000;

export interface SessionChangeUpdate {
  path: string;
  previousPath?: string;
  status: SessionChangedFile["status"];
  diff: string;
  insertions: number;
  deletions: number;
  updatedAt: string;
  diffTruncated?: boolean;
  diffContentRef?: string;
  replaceDiff?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizePath(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/^["']|["']$/g, "") : "";
}

function getOutputPayload(message: ServerMessage): Record<string, unknown> | undefined {
  if (message.type !== "session-output") {
    return undefined;
  }
  return message.payload as unknown as Record<string, unknown>;
}

function getJsonPayload(message: ServerMessage): Record<string, unknown> {
  const payload = getOutputPayload(message);
  const jsonPayload = payload?.jsonPayload;
  return isRecord(jsonPayload) ? jsonPayload : {};
}

function countDiffLines(diff: string): { insertions: number; deletions: number } {
  let insertions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) {
      continue;
    }
    if (line.startsWith("+")) {
      insertions += 1;
    } else if (line.startsWith("-")) {
      deletions += 1;
    }
  }
  return { insertions, deletions };
}

function statusFromDiff(diff: string): SessionChangedFile["status"] {
  if (/^new file mode /m.test(diff) || /^--- \/dev\/null/m.test(diff)) {
    return "added";
  }
  if (/^deleted file mode /m.test(diff) || /^\+\+\+ \/dev\/null/m.test(diff)) {
    return "deleted";
  }
  if (/^rename from /m.test(diff) || /^rename to /m.test(diff)) {
    return "renamed";
  }
  return "modified";
}

function pathFromDiffHeader(diff: string): string {
  const header = diff.match(/^diff --git a\/(.+?) b\/(.+)$/m);
  if (header) {
    return normalizePath(header[2]);
  }

  const addedPath = diff.match(/^\+\+\+ b\/(.+)$/m);
  if (addedPath) {
    return normalizePath(addedPath[1]);
  }

  const deletedPath = diff.match(/^--- a\/(.+)$/m);
  if (deletedPath) {
    return normalizePath(deletedPath[1]);
  }

  return "";
}

function previousPathFromDiff(diff: string): string | undefined {
  const rename = diff.match(/^rename from (.+)$/m);
  if (rename) {
    return normalizePath(rename[1]) || undefined;
  }
  const header = diff.match(/^diff --git a\/(.+?) b\/(.+)$/m);
  if (header && header[1] !== header[2]) {
    return normalizePath(header[1]) || undefined;
  }
  return undefined;
}

function splitUnifiedDiff(diff: string): SessionChangeUpdate[] {
  const chunks: string[] = [];
  let current: string[] = [];
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ") && current.length > 0) {
      chunks.push(current.join("\n"));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    chunks.push(current.join("\n"));
  }

  return chunks
    .map((chunk): SessionChangeUpdate | undefined => {
      const filePath = pathFromDiffHeader(chunk);
      if (!filePath) {
        return undefined;
      }
      const counts = countDiffLines(chunk);
      return {
        path: filePath,
        previousPath: previousPathFromDiff(chunk),
        status: statusFromDiff(chunk),
        diff: chunk,
        insertions: counts.insertions,
        deletions: counts.deletions,
        updatedAt: "",
      } satisfies SessionChangeUpdate;
    })
    .filter((item): item is SessionChangeUpdate => Boolean(item));
}

function draftFromFileChange(change: Record<string, unknown>): SessionChangeUpdate | undefined {
  const filePath = normalizePath(change.path ?? change.filePath ?? change.relativePath);
  if (!filePath) {
    return undefined;
  }

  const diff = typeof change.diff === "string" ? change.diff : "";
  const counts = countDiffLines(diff);
  const status = change.status?.toString() as SessionChangedFile["status"] | undefined;
  return {
    path: filePath,
    previousPath: normalizePath(change.previousPath ?? change.oldPath) || undefined,
    status:
      status === "added" || status === "modified" || status === "deleted" || status === "renamed"
        ? status
        : diff
          ? statusFromDiff(diff)
          : "unknown",
    diff,
    insertions: Number.isSafeInteger(change.insertions) && Number(change.insertions) >= 0 ? Number(change.insertions) : counts.insertions,
    deletions: Number.isSafeInteger(change.deletions) && Number(change.deletions) >= 0 ? Number(change.deletions) : counts.deletions,
    ...(change.diffTruncated === true ? { diffTruncated: true } : {}),
    ...(typeof change.diffContentRef === 'string' ? { diffContentRef: change.diffContentRef } : {}),
    ...(change.replaceDiff === true ? { replaceDiff: true } : {}),
    updatedAt: "",
  };
}

export function extractSessionChangeUpdates(
  entry: SessionTimelineEntry,
): SessionChangeUpdate[] {
  const message = entry.message;
  const payload = getOutputPayload(message);
  if (!payload) {
    return [];
  }

  const eventType = payload.eventType?.toString() ?? "";
  const jsonPayload = getJsonPayload(message);
  const drafts: SessionChangeUpdate[] = [];

  if (eventType === "turn/diff/updated") {
    const diff = typeof jsonPayload.diff === "string" ? jsonPayload.diff : payload.chunk?.toString() ?? "";
    drafts.push(...splitUnifiedDiff(diff));
  }

  const piItem = claudeCompletedTool(message) ?? piCompletedTool(message);
  const item = piItem ?? (eventType === 'item/completed' && isRecord(jsonPayload.item) ? jsonPayload.item : undefined);
  if (item) {
    const isAcpSource =
      jsonPayload.sourceProtocol === "acp"
      || isAcpSessionProvider(
        typeof jsonPayload.sourceProvider === "string" ? jsonPayload.sourceProvider : undefined,
      );
    if ((item.type === "fileChange" || isAcpSource) && Array.isArray(item.changes)) {
      for (const change of item.changes) {
        if (!isRecord(change)) {
          continue;
        }
        const draft = draftFromFileChange(change);
        if (draft) {
          drafts.push(draft);
        }
      }
    }
  }

  return drafts.map((draft) => ({
    ...draft,
    updatedAt: message.timestamp,
  }));
}

export function buildSessionChanges(entries: SessionTimelineEntry[]): SessionChangesSummary {
  const byPath = new Map<string, SessionChangeUpdate>();
  const seenClaudeTools = new Set<string>();

  for (const entry of entries) {
    const tool = claudeCompletedTool(entry.message);
    if (tool && seenClaudeTools.has(tool.id)) continue;
    if (tool) seenClaudeTools.add(tool.id);
    for (const draft of extractSessionChangeUpdates(entry)) {
      const previous = byPath.get(draft.path);
      byPath.set(draft.path, {
        path: draft.path,
        previousPath: draft.previousPath ?? previous?.previousPath,
        status: draft.status === "unknown" ? previous?.status ?? "unknown" : draft.status,
        diff: draft.replaceDiff ? draft.diff : draft.diff || previous?.diff || "",
        diffTruncated: draft.diffTruncated,
        insertions: draft.replaceDiff ? draft.insertions : draft.insertions || previous?.insertions || 0,
        deletions: draft.replaceDiff ? draft.deletions : draft.deletions || previous?.deletions || 0,
        updatedAt: draft.updatedAt || previous?.updatedAt || "",
      });
    }
  }

  const files = [...byPath.values()]
    .map((draft) => {
      const lineCount = draft.diff ? draft.diff.split("\n").length : 0;
      const hasLargeDiff = draft.diffTruncated === true || lineCount > LARGE_DIFF_LINES || Buffer.byteLength(draft.diff, "utf-8") > LARGE_DIFF_BYTES;
      const activity = `${draft.insertions} 增 / ${draft.deletions} 删`;
      return {
        path: draft.path,
        status: draft.status,
        insertions: draft.insertions,
        deletions: draft.deletions,
        hasLargeDiff,
        summary: hasLargeDiff ? `${activity}，diff 较大，点开后按需加载` : activity,
        updatedAt: draft.updatedAt,
      } satisfies SessionChangedFile;
    })
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.path.localeCompare(right.path));

  return {
    files,
    changedFilesCount: files.length,
    insertions: files.reduce((total, file) => total + file.insertions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    hasLargeDiff: files.some((file) => file.hasLargeDiff),
    updatedAt: files[0]?.updatedAt,
  };
}

export function buildSessionFileDiffChunk(
  entries: SessionTimelineEntry[],
  filePath: string,
  cursor = 0,
): SessionFileDiffChunk | undefined {
  const normalizedPath = normalizePath(filePath);
  if (!normalizedPath) {
    return undefined;
  }

  let diff = "";
  let diffTruncated = false;
  const seenClaudeTools = new Set<string>();
  for (const entry of entries) {
    const tool = claudeCompletedTool(entry.message);
    if (tool && seenClaudeTools.has(tool.id)) continue;
    if (tool) seenClaudeTools.add(tool.id);
    for (const draft of extractSessionChangeUpdates(entry)) {
      if (draft.path === normalizedPath && (draft.diff || draft.replaceDiff)) {
        diff = draft.diff;
        diffTruncated = draft.diffTruncated === true;
      }
    }
  }

  if (!diff) {
    return undefined;
  }

  const chunk = buildSessionDiffChunk(diff, normalizedPath, cursor);
  return chunk ? { ...chunk, truncated: chunk.truncated || diffTruncated } : undefined;
}

export function buildSessionDiffChunk(
  diff: string,
  filePath: string,
  cursor = 0,
  requestedLines = MAX_DIFF_LINES,
  ignoreWhitespace = false,
): SessionFileDiffChunk | undefined {
  const normalizedPath = normalizePath(filePath);
  if (!normalizedPath || !diff) {
    return undefined;
  }
  return buildSessionDiffChunkFromIndex(
    buildSessionDiffLineIndex(diff, ignoreWhitespace),
    normalizedPath,
    cursor,
    requestedLines,
  );
}

export function buildSessionDiffLineIndex(
  diff: string,
  ignoreWhitespace = false,
): SessionDiffLineIndex {
  const content = ignoreWhitespace ? filterWhitespaceOnlyChanges(diff) : diff;
  const offsets: number[] = [0];
  for (let index = 0; index < content.length; index += 1) {
    if (content.charCodeAt(index) === 10) offsets.push(index + 1);
  }
  const lineOffsets = Uint32Array.from(offsets);
  const oldLineStarts = new Uint32Array(lineOffsets.length);
  const newLineStarts = new Uint32Array(lineOffsets.length);
  let oldLine = 0;
  let newLine = 0;
  for (let lineIndex = 0; lineIndex < lineOffsets.length; lineIndex += 1) {
    const from = lineOffsets[lineIndex];
    const to = lineIndex + 1 < lineOffsets.length
      ? lineOffsets[lineIndex + 1] - 1
      : content.length;
    const line = content.slice(from, to);
    oldLineStarts[lineIndex] = oldLine;
    newLineStarts[lineIndex] = newLine;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
    } else if (oldLine > 0 && newLine > 0) {
      if (line.startsWith("-") && !line.startsWith("---")) {
        oldLine += 1;
      } else if (line.startsWith("+") && !line.startsWith("+++")) {
        newLine += 1;
      } else if (line.startsWith(" ")) {
        oldLine += 1;
        newLine += 1;
      }
    }
  }
  return { content, lineOffsets, oldLineStarts, newLineStarts, ignoreWhitespace };
}

export function buildSessionDiffChunkFromIndex(
  index: SessionDiffLineIndex,
  filePath: string,
  cursor = 0,
  requestedLines = MAX_DIFF_LINES,
): SessionFileDiffChunk | undefined {
  const normalizedPath = normalizePath(filePath);
  if (!normalizedPath || !index.content) return undefined;
  const totalLines = index.lineOffsets.length;
  const start = Math.min(totalLines, Math.max(0, cursor));
  const maxLines = Number.isFinite(requestedLines)
    ? Math.min(MAX_DIFF_REQUEST_LINES, Math.max(1, Math.floor(requestedLines)))
    : MAX_DIFF_LINES;
  const end = Math.min(totalLines, start + maxLines);
  const fromOffset = index.lineOffsets[start] ?? index.content.length;
  const toOffset = end < totalLines
    ? Math.max(fromOffset, index.lineOffsets[end] - 1)
    : index.content.length;
  const oldLineStart = index.oldLineStarts[start] || undefined;
  const newLineStart = index.newLineStarts[start] || undefined;
  return {
    path: normalizedPath,
    diff: index.content.slice(fromOffset, toOffset),
    cursor: start,
    nextCursor: end < totalLines ? end : undefined,
    truncated: end < totalLines,
    maxLines,
    totalLines,
    ignoreWhitespace: index.ignoreWhitespace,
    oldLineStart,
    newLineStart,
  };
}

function normalizedWhitespaceLine(line: string): string {
  return line.trim().replace(/\s+/g, " ");
}

export function filterWhitespaceOnlyChanges(diff: string): string {
  const output: string[] = [];
  const lines = diff.split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.startsWith("-") || line.startsWith("---")) {
      output.push(line);
      index += 1;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (index < lines.length && lines[index].startsWith("-") && !lines[index].startsWith("---")) {
      removed.push(lines[index]);
      index += 1;
    }
    while (index < lines.length && lines[index].startsWith("+") && !lines[index].startsWith("+++")) {
      added.push(lines[index]);
      index += 1;
    }
    const whitespaceOnly = removed.length === added.length
      && removed.length > 0
      && removed.every((value, itemIndex) => (
        normalizedWhitespaceLine(value.slice(1))
        === normalizedWhitespaceLine(added[itemIndex].slice(1))
      ));
    if (whitespaceOnly) {
      output.push(...added.map((value) => ` ${value.slice(1)}`));
    } else {
      output.push(...removed, ...added);
    }
  }
  return output.join("\n");
}
