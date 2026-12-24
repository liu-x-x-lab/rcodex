import { imageMetadata, serveImageVariant } from "./image-thumbnail-service.js";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import {
  classifyBotGroupFile,
  type BotGroupFilePreviewKind,
} from "./botgroup/botgroup-files.js";
import type { DirectoryEntry } from "./directory-entry.js";
import {
  MAX_SESSION_DIRECTORY_ENTRIES,
  MAX_SESSION_FILE_PREVIEW_BYTES,
  parseSessionFileLinkHref,
  sessionFileETag,
  type ParsedSessionFileLink,
  type SessionDownloadFile,
} from "./session-file-access.js";
import {
  buildPrivateImageCacheHeaders,
  writeNotModifiedIfMatched,
} from "./http-image-cache.js";
import { streamSessionFileDownload } from "./session-file-download.js";
import type { TaskBotService } from "./taskbot-service.js";
import {
  assertValidBotId,
  TaskBotValidationError,
  type TaskBotConfig,
} from "./taskbot-types.js";
import { normalizeWorkspaceRelativePath, UPLOAD_TEMP_PREFIX } from "./workspace-file.js";
import { handleWorkspaceUpload } from "./workspace-upload.js";
import { forbidden } from "./workspace-upload-path.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";

import {
  ARTIFACT_PREFIX, ARTIFACT_REGISTRY, artifactCandidates, expandArtifactHref, resolveArtifact, type ResolveArtifactHome,
} from "./taskbot-session-artifacts.js";

export type TaskBotFileScope = "workspace" | "home";

export interface TaskBotDirectoryListing {
  botId: string;
  scope: TaskBotFileScope;
  workspaceKind: "bound" | "managed";
  path: string;
  parentPath: string | null;
  entries: Array<
    DirectoryEntry & {
      displayName?: string;
      previewKind?: BotGroupFilePreviewKind;
    }
  >;
  totalCount: number;
  truncated: boolean;
}

export interface ResolvedTaskBotFile extends SessionDownloadFile {
  scope: TaskBotFileScope;
  previewKind: BotGroupFilePreviewKind;
  mimeType: string;
  line?: number;
  column?: number;
}

export interface TaskBotTextFile extends ResolvedTaskBotFile {
  content: string;
}

// 小助手个人目录下的敏感凭据与内部状态文件：secrets.json 严禁任何读取/下载；其余内部文件仅在目录列表中隐藏。
const FORBIDDEN_HOME_ROOT_NAMES = new Set(["secrets.json", ARTIFACT_REGISTRY, ARTIFACT_PREFIX]);
const HIDDEN_HOME_ROOT_NAMES = new Set([...FORBIDDEN_HOME_ROOT_NAMES, "bot.json", "chat", "tasks"]);

function writeJsonResponse(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function parseScope(raw: string | null): TaskBotFileScope {
  const value = (raw ?? "workspace").trim().toLowerCase();
  if (value === "" || value === "workspace") return "workspace";
  if (value === "home") return "home";
  throw new TaskBotValidationError(
    "文件作用域仅支持 workspace 或 home",
    "taskbot_invalid_file_scope",
    400,
  );
}

function isForbiddenHomePath(relativePath: string): boolean {
  const firstSegment = relativePath.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
  if (!firstSegment) return false;
  return FORBIDDEN_HOME_ROOT_NAMES.has(firstSegment) || firstSegment.startsWith(ARTIFACT_REGISTRY + ".");
}

function isHiddenHomeEntry(relativeParent: string, entryName: string): boolean {
  if (relativeParent !== "") return false;
  const lower = entryName.toLowerCase();
  return isForbiddenHomePath(lower) || HIDDEN_HOME_ROOT_NAMES.has(lower) || lower.startsWith("avatar.");
}

async function resolveBotScopeRoot(input: {
  service: TaskBotService;
  botId: string;
  scope: TaskBotFileScope;
  allowedFilesystemRoots: string[];
}): Promise<{
  bot: TaskBotConfig;
  rootDir: string;
  homeDir: string;
  workspaceKind: "bound" | "managed";
  isBotHomeDir: boolean;
}> {
  const botId = assertValidBotId(input.botId);
  const bot = await input.service.store.getBot(botId);
  if (!bot) {
    throw new TaskBotValidationError(`找不到智能体 ${botId}`, "taskbot_not_found", 404);
  }
  const homeDir = path.resolve(input.service.store.botDir(bot.id));
  if (input.scope === "home") {
    return { bot, rootDir: homeDir, homeDir, workspaceKind: "managed", isBotHomeDir: true };
  }
  const boundWorkspace = bot.workspacePath?.trim();
  if (boundWorkspace) {
    const resolved = path.resolve(boundWorkspace);
    if (!isPathWithinAllowedRoots(resolved, input.allowedFilesystemRoots)) {
      throw new TaskBotValidationError(
        "该智能体绑定的工作目录不在 Gateway 允许访问范围内",
        "workspace_not_allowed",
        403,
      );
    }
    return {
      bot,
      rootDir: resolved,
      homeDir,
      workspaceKind: "bound",
      isBotHomeDir: resolved === homeDir,
    };
  }
  return { bot, rootDir: homeDir, homeDir, workspaceKind: "managed", isBotHomeDir: true };
}

async function resolveSafeBotPath(input: {
  rootDir: string;
  homeDir: string;
  relativePath: string;
  isBotHomeDir: boolean;
  allowRoot?: boolean;
  notFoundCode: string;
}): Promise<{ absolutePath: string; relativePath: string }> {
  let relativePath: string;
  try {
    relativePath = normalizeWorkspaceRelativePath(input.relativePath, {
      allowRoot: input.allowRoot,
    });
  } catch {
    throw new TaskBotValidationError("文件路径无效或试图离开智能体目录", "taskbot_file_path_escape", 403);
  }
  if (relativePath.split("/").some(part => part.toLowerCase() === ".gemini")
    || (input.isBotHomeDir && isForbiddenHomePath(relativePath))) {
    throw new TaskBotValidationError("安全策略禁止访问智能体凭据文件", "taskbot_file_forbidden", 403);
  }
  const absolutePath = path.resolve(input.rootDir, relativePath || ".");
  // 缺失文件无法 realpath，macOS 的 /var 别名会误报越界。先做词法校验，逐段检查后再验真实路径。
  const relative = path.relative(input.rootDir, absolutePath);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new TaskBotValidationError("文件路径试图离开智能体目录", "taskbot_file_path_escape", 403);
  }
  // 即使绑定工作区是小助手主目录的父目录，也禁止经 workspace 作用域读取 secrets.json。
  if (!input.isBotHomeDir && isPathWithinAllowedRoots(absolutePath, [input.homeDir])) {
    const relFromHome = path.relative(input.homeDir, absolutePath).split(path.sep).join("/");
    if (isForbiddenHomePath(relFromHome)) {
      throw new TaskBotValidationError("安全策略禁止访问智能体凭据文件", "taskbot_file_forbidden", 403);
    }
  }

  let currentPath = input.rootDir;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    currentPath = path.join(currentPath, segment);
    const stats = await fs.lstat(currentPath).catch(() => undefined);
    if (!stats) {
      throw new TaskBotValidationError("找不到指定的文件或目录", input.notFoundCode, 404);
    }
    if (stats.isSymbolicLink()) {
      throw new TaskBotValidationError(
        "安全策略禁止访问符号链接目标",
        "taskbot_file_symlink_not_allowed",
        403,
      );
    }
  }

  const [realRoot, realFile] = await Promise.all([fs.realpath(input.rootDir), fs.realpath(absolutePath)]);
  if (realFile !== path.resolve(realRoot, relativePath) || !isPathWithinAllowedRoots(absolutePath, [input.rootDir])) {
    throw new TaskBotValidationError("文件路径试图离开智能体目录", "taskbot_file_path_escape", 403);
  }
  return { absolutePath, relativePath };
}

/** 列出单个小助手工作区或专属目录下的文件，完全不依赖会话。 */
export async function listTaskBotDirectory(input: {
  service: TaskBotService;
  botId: string;
  scope: TaskBotFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
}): Promise<TaskBotDirectoryListing> {
  const { bot, rootDir, homeDir, workspaceKind, isBotHomeDir } = await resolveBotScopeRoot(input);
  if (input.relativePath.split(/[\\/]/)[0].toLowerCase() === ARTIFACT_PREFIX) {
    throw new TaskBotValidationError("禁止浏览会话产物目录", "taskbot_file_forbidden", 403);
  }
  const rootStats = await fs.lstat(rootDir).catch(() => undefined);
  if (!rootStats && !input.relativePath.trim()) {
    return {
      botId: bot.id,
      scope: input.scope,
      workspaceKind,
      path: "",
      parentPath: null,
      entries: [],
      totalCount: 0,
      truncated: false,
    };
  }
  if (!rootStats?.isDirectory() || rootStats.isSymbolicLink()) {
    throw new TaskBotValidationError("智能体工作目录不存在或不可访问", "taskbot_directory_not_found", 404);
  }

  const resolved = await (async (): Promise<{ absolutePath: string; relativePath: string }> => {
    const preNormalized = (() => {
      try {
        return normalizeWorkspaceRelativePath(input.relativePath, { allowRoot: true });
      } catch {
        return "";
      }
    })();
    const customOutputsDir = path.resolve(input.service.store.outputsDir(bot.id));
    const defaultOutputsDir = path.resolve(path.join(homeDir, "outputs"));
    const isExternalOutputs = isBotHomeDir && customOutputsDir !== defaultOutputsDir;
    if (isExternalOutputs && (preNormalized === "outputs" || preNormalized.startsWith("outputs/"))) {
      const subRel = preNormalized.slice("outputs".length).replace(/^\/+/, "");
      const subResolved = await resolveSafeBotPath({
        rootDir: await input.service.store.checkedOutputsDir(bot),
        homeDir,
        relativePath: subRel,
        isBotHomeDir: false,
        allowRoot: true,
        notFoundCode: "taskbot_directory_not_found",
      });
      return {
        absolutePath: subResolved.absolutePath,
        relativePath: subResolved.relativePath ? `outputs/${subResolved.relativePath}` : "outputs",
      };
    }
    return resolveSafeBotPath({
      rootDir,
      homeDir,
      relativePath: input.relativePath,
      isBotHomeDir,
      allowRoot: true,
      notFoundCode: "taskbot_directory_not_found",
    });
  })();
  const directoryStats = await fs.lstat(resolved.absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new TaskBotValidationError("目标目录不存在", "taskbot_directory_not_found", 404);
  }

  const rawEntries = await fs.readdir(resolved.absolutePath, { withFileTypes: true });
  const filteredEntries = rawEntries.filter(
    (entry) => !entry.name.startsWith(UPLOAD_TEMP_PREFIX) && entry.name.toLowerCase() !== ARTIFACT_PREFIX
      && !(resolved.absolutePath === homeDir && isHiddenHomeEntry("", entry.name)),
  );
  const sortedEntries = filteredEntries.sort((left, right) => {
    if (left.isDirectory() !== right.isDirectory()) {
      return left.isDirectory() ? -1 : 1;
    }
    return left.name.localeCompare(right.name, "zh-CN");
  });
  const limited = sortedEntries.slice(0, MAX_SESSION_DIRECTORY_ENTRIES);
  const entries = await Promise.all(
    limited.map(async (entry) => {
      const absPath = path.join(resolved.absolutePath, entry.name);
      const stats = await fs.lstat(absPath).catch(() => undefined);
      if (!stats || stats.isSymbolicLink()) return null;
      const entryRelPath = path.posix.join(resolved.relativePath, entry.name);
      if (stats.isDirectory()) {
        return {
          name: entry.name,
          path: entryRelPath,
          type: "directory" as const,
          size: null,
          modifiedAt: stats.mtime.toISOString(),
        };
      }
      if (!stats.isFile()) return null;
      const { previewKind } = classifyBotGroupFile(entry.name);
      return {
        name: entry.name,
        displayName: entry.name,
        path: entryRelPath,
        type: "file" as const,
        size: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        previewKind,
      };
    }),
  );

  const customOutputsDir = path.resolve(input.service.store.outputsDir(bot.id));
  const defaultOutputsDir = path.resolve(path.join(homeDir, "outputs"));
  const hasExternalOutputsRoot = isBotHomeDir && customOutputsDir !== defaultOutputsDir;
  let totalCount = filteredEntries.length;
  const extraEntries: TaskBotDirectoryListing["entries"] = [];
  if (hasExternalOutputsRoot && resolved.relativePath === "" && !filteredEntries.some((e) => e.name === "outputs")) {
    const outStats = await fs.lstat(customOutputsDir).catch(() => undefined);
    if (outStats?.isDirectory() && !outStats.isSymbolicLink()) {
      extraEntries.push({
        name: "outputs",
        path: "outputs",
        type: "directory" as const,
        size: null,
        modifiedAt: outStats.mtime.toISOString(),
      });
      totalCount += 1;
    }
  }
  const mergedEntries = [
    ...extraEntries,
    ...entries.filter((item): item is NonNullable<typeof item> => item !== null),
  ];

  return {
    botId: bot.id,
    scope: input.scope,
    workspaceKind,
    path: resolved.relativePath,
    parentPath:
      resolved.relativePath.length === 0
        ? null
        : path.posix.dirname(resolved.relativePath) === "."
          ? ""
          : path.posix.dirname(resolved.relativePath),
    entries: mergedEntries,
    totalCount,
    truncated: totalCount > MAX_SESSION_DIRECTORY_ENTRIES,
  };
}

async function resolveRegularBotFile(input: {
  resolveAntigravityHomeDir?: ResolveArtifactHome;
  service: TaskBotService;
  botId: string;
  scope: TaskBotFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
  maxBytes?: number;
  tooLargeCode?: string;
}): Promise<ResolvedTaskBotFile> {
  const { bot, rootDir, homeDir, isBotHomeDir } = await resolveBotScopeRoot(input);
  const customOutputsDir = path.resolve(input.service.store.outputsDir(bot.id));
  const defaultOutputsDir = path.resolve(path.join(homeDir, "outputs"));
  let normalizedRelInput = "";
  try {
    normalizedRelInput = normalizeWorkspaceRelativePath(input.relativePath, { allowRoot: false });
  } catch {
    throw new TaskBotValidationError("文件路径无效或试图离开智能体目录", "taskbot_file_path_escape", 403);
  }
  const useExternalOutputs =
    isBotHomeDir
    && customOutputsDir !== defaultOutputsDir
    && normalizedRelInput.startsWith("outputs/");
  const artifact = normalizedRelInput.startsWith(ARTIFACT_PREFIX + "/");
  if (artifact && input.scope !== "home") {
    throw new TaskBotValidationError("禁止通过工作区访问会话产物", "taskbot_file_forbidden", 403);
  }
  const finalResolved = artifact
    ? await resolveArtifact(input)
    : useExternalOutputs
    ? await resolveSafeBotPath({
        rootDir: await input.service.store.checkedOutputsDir(bot),
        homeDir,
        relativePath: normalizedRelInput.slice("outputs/".length),
        isBotHomeDir: false,
        notFoundCode: "taskbot_file_not_found",
      }).then((res) => ({
        absolutePath: res.absolutePath,
        relativePath: `outputs/${res.relativePath}`,
      }))
    : await resolveSafeBotPath({
        rootDir,
        homeDir,
        relativePath: input.relativePath,
        isBotHomeDir,
        notFoundCode: "taskbot_file_not_found",
      });
  const stats = await fs.lstat(finalResolved.absolutePath).catch(() => undefined);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new TaskBotValidationError("找不到指定的文件", "taskbot_file_not_found", 404);
  }
  if (input.maxBytes !== undefined && stats.size > input.maxBytes) {
    throw new TaskBotValidationError(
      "文件超出在线预览体积上限（10 MB），请直接下载查看",
      input.tooLargeCode ?? "taskbot_file_preview_too_large",
      413,
    );
  }
  const displayName = path.posix.basename(finalResolved.relativePath);
  const { previewKind, mimeType } = classifyBotGroupFile(displayName);
  return {
    scope: input.scope,
    absolutePath: finalResolved.absolutePath,
    relativePath: finalResolved.relativePath,
    displayName,
    size: stats.size,
    modifiedAt: stats.mtime.toISOString(),
    etag: sessionFileETag(stats),
    previewKind,
    mimeType,
  };
}

/** 权威解析单个小助手 workspace/home 作用域内的常规文件（供跨群投放安全校验，拒绝敏感内部文件与符号链接）。 */
export async function resolveTaskBotFileForDispatch(input: {
  resolveAntigravityHomeDir?: ResolveArtifactHome;
  service: TaskBotService;
  botId: string;
  scope: TaskBotFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
}): Promise<ResolvedTaskBotFile> {
  const file = await resolveRegularBotFile(input);
  const homeDir = path.resolve(input.service.store.botDir(assertValidBotId(input.botId)));
  if (isPathWithinAllowedRoots(file.absolutePath, [homeDir])) {
    const relFromHome = path.relative(homeDir, file.absolutePath).split(path.sep).join("/");
    const firstSegment = relFromHome.split("/").filter(Boolean)[0] ?? "";
    if (firstSegment && isHiddenHomeEntry("", firstSegment)) {
      throw new TaskBotValidationError(
        "安全策略禁止投放智能体内部配置或私密状态文件",
        "taskbot_file_forbidden",
        403,
      );
    }
  }
  return file;
}

/** 读取小助手内文本/代码文件内容（严格 UTF-8 与 10 MB 预览上限保护）。 */
export async function readTaskBotTextFile(input: {
  resolveAntigravityHomeDir?: ResolveArtifactHome;
  service: TaskBotService;
  botId: string;
  scope: TaskBotFileScope;
  relativePath: string;
  allowedFilesystemRoots: string[];
}): Promise<TaskBotTextFile> {
  const file = await resolveRegularBotFile({
    ...input,
    maxBytes: MAX_SESSION_FILE_PREVIEW_BYTES,
    tooLargeCode: "taskbot_file_preview_too_large",
  });
  if (file.previewKind !== "text") {
    throw new TaskBotValidationError(
      "该文件为二进制或媒体文件，请通过下载或图片预览打开",
      "taskbot_file_binary",
      415,
    );
  }
  const handle = await fs.open(file.absolutePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  const bytes = await handle.readFile().finally(() => handle.close());
  if (bytes.length > MAX_SESSION_FILE_PREVIEW_BYTES) {
    throw new TaskBotValidationError(
      "文件超出在线预览体积上限（10 MB），请直接下载查看",
      "taskbot_file_preview_too_large",
      413,
    );
  }
  const probeLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) {
      throw new TaskBotValidationError(
        "该文件包含二进制内容，请直接下载查看",
        "taskbot_file_binary",
        415,
      );
    }
  }
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new TaskBotValidationError(
      "该文件不是 UTF-8 文本格式，请直接下载查看",
      "taskbot_file_binary",
      415,
    );
  }
  return { ...file, content, size: bytes.length };
}

/** 解析单个小助手消息里的 file://、绝对路径或相对路径链接，自动匹配工作区与小助手目录。 */
export async function resolveTaskBotFileLink(input: {
  resolveAntigravityHomeDir?: ResolveArtifactHome;
  service: TaskBotService;
  botId: string;
  href: string;
  allowedFilesystemRoots: string[];
}): Promise<ResolvedTaskBotFile> {
  const trimmedHref = expandArtifactHref(input.href.trim());
  if (!trimmedHref) {
    throw new TaskBotValidationError("文件链接为空", "taskbot_file_link_invalid", 400);
  }

  let scopesToTry: TaskBotFileScope[] = ["workspace", "home"];
  const isExplicitAbsoluteOrFileHref = /^file:/i.test(trimmedHref)
    || path.isAbsolute(trimmedHref)
    || /^[A-Za-z]:[\\/]/.test(trimmedHref);
  if (isExplicitAbsoluteOrFileHref) {
    try {
      const homeRoot = await resolveBotScopeRoot({
        service: input.service,
        botId: input.botId,
        scope: "home",
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      // 当链接显式指向 botHomeDir 内绝对/file:// 路径时优先命中 home（兼容绑定目录为上级目录场景）。
      if (homeRoot.bot.workspacePath?.trim()) {
        const parsedInHome = parseSessionFileLinkHref({ workspacePath: homeRoot.rootDir, href: trimmedHref });
        if (parsedInHome.length > 0) {
          scopesToTry = ["home", "workspace"];
        }
      }
    } catch (error) {
      if (error instanceof TaskBotValidationError && error.code === "taskbot_not_found") {
        throw error;
      }
    }
  }
  const triedRoots = new Set<string>();
  let sawEscape = false;
  let sawNotFound = false;

  for (const scope of scopesToTry) {
    let rootDir: string;
    try {
      const resolvedRoot = await resolveBotScopeRoot({
        service: input.service,
        botId: input.botId,
        scope,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      rootDir = resolvedRoot.rootDir;
    } catch (error) {
      if (error instanceof TaskBotValidationError && error.code === "taskbot_not_found") {
        throw error;
      }
      continue;
    }

    if (triedRoots.has(rootDir)) continue;
    triedRoots.add(rootDir);

    let candidates: ParsedSessionFileLink[];
    try {
      candidates = parseSessionFileLinkHref({ workspacePath: rootDir, href: trimmedHref });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "session_file_link_external") {
        throw new TaskBotValidationError("外部网页链接无需通过文件接口解析", "taskbot_file_link_external", 400);
      }
      if (code === "session_file_path_escape") {
        sawEscape = true;
        continue;
      }
      throw new TaskBotValidationError("文件链接格式无效", "taskbot_file_link_invalid", 400);
    }

    for (const candidate of candidates) {
      try {
        const file = await resolveRegularBotFile({
          service: input.service,
          botId: input.botId,
          scope,
          relativePath: candidate.relativePath,
          allowedFilesystemRoots: input.allowedFilesystemRoots,
        });
        return {
          ...file,
          ...(candidate.line ? { line: candidate.line } : {}),
          ...(candidate.column ? { column: candidate.column } : {}),
        };
      } catch (error) {
        if (error instanceof TaskBotValidationError && error.code === "taskbot_file_not_found") {
          sawNotFound = true;
          continue;
        }
        throw error;
      }
    }
  }

  // 当智能体启用了独立托管输出目录时，显式兜底识别指向 outputsDir 的绝对路径或 file:// 链接。
  try {
    const homeRoot = await resolveBotScopeRoot({
      service: input.service,
      botId: input.botId,
      scope: "home",
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    });
    const customOutputsDir = path.resolve(input.service.store.outputsDir(homeRoot.bot.id));
    if (customOutputsDir !== path.resolve(path.join(homeRoot.homeDir, "outputs"))) {
      const outputCandidates = parseSessionFileLinkHref({
        workspacePath: customOutputsDir,
        href: trimmedHref,
      });
      for (const candidate of outputCandidates) {
        try {
          const file = await resolveRegularBotFile({
            service: input.service,
            botId: input.botId,
            scope: "home",
            relativePath: `outputs/${candidate.relativePath}`,
            allowedFilesystemRoots: input.allowedFilesystemRoots,
          });
          return {
            ...file,
            ...(candidate.line ? { line: candidate.line } : {}),
            ...(candidate.column ? { column: candidate.column } : {}),
          };
        } catch (error) {
          if (error instanceof TaskBotValidationError && error.code === "taskbot_file_not_found") {
            sawNotFound = true;
            continue;
          }
          throw error;
        }
      }
    }
  } catch (error) {
    if (error instanceof TaskBotValidationError && error.code === "taskbot_not_found") {
      throw error;
    }
    const code = error instanceof Error ? error.message : "";
    if (code === "session_file_path_escape") {
      sawEscape = true;
    }
  }

  // 普通工作区和交付物优先。虚拟路径仍走与直接读、下载相同的二次授权。
  const candidates = await artifactCandidates(input, trimmedHref);
  for (const candidate of candidates ?? []) {
    try {
      const file = await resolveRegularBotFile({ ...input, scope: "home", relativePath: candidate.relativePath });
      return { ...file, line: candidate.line, column: candidate.column };
    } catch (error) {
      if (!(error instanceof TaskBotValidationError && error.code === "taskbot_file_not_found")) throw error;
      sawNotFound = true;
    }
  }
  if (sawNotFound) {
    throw new TaskBotValidationError("在该智能体目录中找不到该文件", "taskbot_file_not_found", 404);
  }
  if (sawEscape) {
    throw new TaskBotValidationError("该文件不在该智能体的工作区或专属目录内", "taskbot_file_path_escape", 403);
  }
  throw new TaskBotValidationError("无法定位该文件", "taskbot_file_not_found", 404);
}

/**
 * 处理不依赖会话的单个小助手文件浏览、链接解析、文本预览与流式下载路由：
 * - GET /taskbots/:botId/workspace-files?scope=workspace|home&path=...
 * - POST /taskbots/:botId/workspace-files/upload?scope=workspace&path=...
 * - GET /taskbots/:botId/workspace-files/resolve?href=...
 * - GET /taskbots/:botId/workspace-files/content?scope=workspace|home&path=...
 * - GET|HEAD /taskbots/:botId/workspace-files/download?scope=workspace|home&path=...(&inline=1)
 * （独立于既有 /taskbots/:botId/files 核心人格文件读写接口）
 */
export async function handleTaskBotFileRoute(input: {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  authorized: boolean;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  resolveAntigravityHomeDir?: ResolveArtifactHome;
  service: TaskBotService;
  allowedFilesystemRoots: string[];
}): Promise<boolean> {
  const listMatch = input.pathname.match(/^\/taskbots\/([^/]+)\/workspace-files$/);
  const resolveMatch = input.pathname.match(/^\/taskbots\/([^/]+)\/(?:workspace-)?files\/resolve$/);
  const contentMatch = input.pathname.match(/^\/taskbots\/([^/]+)\/workspace-files\/content$/);
  const downloadMatch = input.pathname.match(/^\/taskbots\/([^/]+)\/(?:workspace-)?files\/download$/);
  const uploadMatch = input.pathname.match(/^\/taskbots\/([^/]+)\/workspace-files\/upload$/);
  if (!listMatch && !resolveMatch && !contentMatch && !downloadMatch && !uploadMatch) return false;

  if (downloadMatch) {
    if (input.method !== "GET" && input.method !== "HEAD") return false;
  } else if (input.method !== (uploadMatch ? "POST" : "GET")) {
    return false;
  }

  if (!input.authorized) {
    writeJsonResponse(input.res, 401, {
      ok: false,
      error: "unauthorized",
      message: "缺少有效认证信息",
    });
    return true;
  }

  try {
    const rawBotId = (listMatch ?? resolveMatch ?? contentMatch ?? downloadMatch ?? uploadMatch)![1]!;
    const botId = assertValidBotId(decodeURIComponent(rawBotId));

    if (uploadMatch) {
      const scope = parseScope(input.searchParams.get("scope"));
      await handleWorkspaceUpload({
        ...input, dataDir: path.dirname(input.service.store.rootDir),
        resolveRoot: async () => {
          const target = await resolveBotScopeRoot({ ...input, botId, scope });
          if (scope !== "workspace" || target.isBotHomeDir || target.bot.id !== botId) forbidden();
          if (input.searchParams.get("path")?.split(/[\\/]/).includes(ARTIFACT_PREFIX)) forbidden();
          return { rootDir: target.rootDir };
        },
      });
      return true;
    }

    if (listMatch) {
      const scope = parseScope(input.searchParams.get("scope"));
      const relativePath = input.searchParams.get("path") ?? "";
      const listing = await listTaskBotDirectory({
        service: input.service,
        botId,
        scope,
        relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      writeJsonResponse(input.res, 200, { ok: true, listing });
      return true;
    }

    if (resolveMatch) {
      const href = input.searchParams.get("href") ?? "";
      const resolved = await resolveTaskBotFileLink({
        resolveAntigravityHomeDir: input.resolveAntigravityHomeDir,
        service: input.service,
        botId,
        href,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      const { absolutePath: _hidden, ...publicFile } = resolved;
      writeJsonResponse(input.res, 200, { ok: true, file: { ...publicFile, ...await imageMetadata(_hidden, undefined, publicFile.etag) } });
      return true;
    }

    if (contentMatch) {
      const scope = parseScope(input.searchParams.get("scope"));
      const relativePath = input.searchParams.get("path") ?? "";
      const file = await readTaskBotTextFile({
        resolveAntigravityHomeDir: input.resolveAntigravityHomeDir,
        service: input.service,
        botId,
        scope,
        relativePath,
        allowedFilesystemRoots: input.allowedFilesystemRoots,
      });
      input.res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": Buffer.byteLength(file.content, "utf8"),
        "Cache-Control": "private, no-store",
        "X-RCodex-File-Path": encodeURIComponent(file.relativePath),
        "X-RCodex-File-Scope": file.scope,
        "Last-Modified": new Date(file.modifiedAt).toUTCString(),
      });
      input.res.end(file.content);
      return true;
    }

    const scope = parseScope(input.searchParams.get("scope"));
    const relativePath = input.searchParams.get("path") ?? "";
    const inlineRequested = input.searchParams.get("inline") === "1";
    const file = await resolveRegularBotFile({
      resolveAntigravityHomeDir: input.resolveAntigravityHomeDir,
      service: input.service,
      botId,
      scope,
      relativePath,
      allowedFilesystemRoots: input.allowedFilesystemRoots,
    });
    if (input.searchParams.get("variant") === "thumb" && file.previewKind !== "image") {
      throw new TaskBotValidationError("不支持该缩略图格式", "image_variant_unsupported", 415);
    }
    if (inlineRequested && file.previewKind === "image") {
      const handle = await fs.open(file.absolutePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
      try {
        const stats = await handle.stat();
        if (!stats.isFile()) {
          throw new TaskBotValidationError("找不到指定的文件", "taskbot_file_not_found", 404);
        }
        if (sessionFileETag(stats) !== file.etag) {
          throw new TaskBotValidationError("文件已变化，请重新下载", "image_file_changed", 412);
        }
        if (await serveImageVariant(input.req, input.res, input.searchParams,
          { handle, stats, absolutePath: file.absolutePath }, path.dirname(input.service.store.rootDir), false)) return true;
        const fallbackName = file.displayName.replaceAll(/[^A-Za-z0-9._-]/g, "_") || "image";
        const contentDisposition = `inline; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(file.displayName)}`;
        const cacheHeaders = buildPrivateImageCacheHeaders({
          stats,
          immutable: false,
        });
        if (
          writeNotModifiedIfMatched(input.req, input.res, cacheHeaders, {
            "Content-Type": file.mimeType,
            "Content-Disposition": contentDisposition,
          })
        ) {
          return true;
        }
        input.res.writeHead(200, {
          "Content-Type": file.mimeType,
          "Content-Length": stats.size,
          "Content-Disposition": contentDisposition,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": cacheHeaders.cacheControl,
          ETag: cacheHeaders.etag,
          "Last-Modified": cacheHeaders.lastModified,
        });
        if (input.method === "HEAD" || stats.size === 0) {
          input.res.end();
          return true;
        }
        await new Promise<void>((resolve, reject) => {
          const stream = handle.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 });
          stream.on("error", reject);
          input.res.on("close", resolve);
          input.res.on("finish", resolve);
          stream.pipe(input.res);
        });
      } finally {
        await handle.close();
      }
      return true;
    }

    await streamSessionFileDownload(input.req, input.res, file);
    return true;
  } catch (error) {
    if (input.res.headersSent || input.res.destroyed) {
      input.res.destroy();
      return true;
    }
    if (error instanceof TaskBotValidationError) {
      writeJsonResponse(input.res, error.statusCode, {
        ok: false,
        error: error.code,
        message: error.message,
      });
      return true;
    }
    if (error instanceof URIError) {
      writeJsonResponse(input.res, 400, {
        ok: false,
        error: "taskbot_invalid_uri",
        message: "请求路径编码不正确",
      });
      return true;
    }
    const message = error instanceof Error ? error.message : "智能体文件处理失败";
    writeJsonResponse(input.res, 500, {
      ok: false,
      error: "taskbot_file_error",
      message,
    });
    return true;
  }
}
