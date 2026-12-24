import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  USER_PLUGIN_ID_RE,
  USER_PLUGIN_MANIFEST_FILENAME,
  compareSemver,
  extractPluginPublisher,
  loadPluginManifestFromDir,
  parseSemver,
  type ManifestLoadResult,
} from "./manifest.js";
import {
  hostMatchesWhitelist,
  isCloudMetadataOrLinkLocalHost,
  isPrivateOrLocalHost,
  parseAllowedPluginHostsFromEnv,
} from "./network-guard.js";

const execFileAsync = promisify(execFile);

export const GIT_CLONE_TIMEOUT_MS = 30_000;
export const GIT_LS_REMOTE_TIMEOUT_MS = 10_000;
export const GIT_PROBE_CLONE_TIMEOUT_MS = 15_000;
export const GIT_PLUGIN_MAX_BYTES = 20 * 1024 * 1024;
export const GIT_PLUGIN_MAX_FILES = 2_000;

const SAFE_GIT_URL_RE = /^(https?:\/\/[^\s\u0000-\u001f]+|ssh:\/\/[^\s\u0000-\u001f]+|git@[A-Za-z0-9._-]+:[^\s\u0000-\u001f]+)$/;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9._/-]{1,128}$/;

export class GitPluginInstallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "GitPluginInstallError";
  }
}

export type GitCloneExecutor = (args: string[], timeoutMs: number) => Promise<void>;
export type GitLsRemoteExecutor = (args: string[], timeoutMs: number) => Promise<string>;

const NON_INTERACTIVE_GIT_ENV = {
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "echo",
};

async function defaultGitCloneExecutor(args: string[], timeoutMs: number): Promise<void> {
  await execFileAsync("git", args, {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    env: NON_INTERACTIVE_GIT_ENV,
  });
}

async function defaultGitLsRemoteExecutor(args: string[], timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    timeout: timeoutMs,
    maxBuffer: 512 * 1024,
    env: NON_INTERACTIVE_GIT_ENV,
  });
  return stdout;
}

export function validateGitRepoUrl(
  rawUrl: string,
  options: { allowedHosts?: string[] } = {},
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) {
    throw new GitPluginInstallError("git_url_invalid", "Git 仓库地址不能为空且不超过 512 字符");
  }
  if (trimmed.startsWith("-") || /^(file:|ext::)/i.test(trimmed)) {
    throw new GitPluginInstallError(
      "git_url_protocol_forbidden",
      "仅允许 https://、ssh://、git@ 或内网/白名单允许的 http:// 协议，禁止 file:// 与 ext::",
    );
  }
  if (!SAFE_GIT_URL_RE.test(trimmed)) {
    throw new GitPluginInstallError(
      "git_url_invalid",
      "Git 仓库地址格式无效，仅支持 https://、http://（内网/白名单）、ssh:// 或 git@host:path",
    );
  }
  const host = extractGitRepoHost(trimmed);
  if (!host || isCloudMetadataOrLinkLocalHost(host)) {
    throw new GitPluginInstallError(
      "git_url_protocol_forbidden",
      `安全策略永久禁止使用云元数据或链路本地地址 (${host ?? "unknown"}) 作为仓库协议源`,
    );
  }

  const allowedHosts = options.allowedHosts ?? parseAllowedPluginHostsFromEnv();
  if (allowedHosts.length > 0 && !hostMatchesWhitelist(host, allowedHosts)) {
    throw new GitPluginInstallError(
      "git_host_not_allowed",
      `仓库主机 "${host}" 未在 RCODEX_PLUGIN_ALLOWED_HOSTS 允许列表中`,
      403,
    );
  }

  if (/^http:\/\//i.test(trimmed)) {
    const isWhitelistedHttp = allowedHosts.length > 0 && hostMatchesWhitelist(host, allowedHosts);
    const allowInsecureEnv = process.env.RCODEX_PLUGIN_ALLOW_INSECURE_HTTP === "1";
    if (!isPrivateOrLocalHost(host) && !isWhitelistedHttp && !allowInsecureEnv) {
      throw new GitPluginInstallError(
        "git_url_protocol_forbidden",
        "公网仓库禁止使用明文 http:// 协议，请改用 https:// / ssh:// / git@；仅内网私有地址或白名单主机允许 http://",
      );
    }
  }

  return trimmed;
}

export function extractGitRepoHost(repoUrl: string): string | undefined {
  const trimmed = repoUrl.trim();
  const scpMatch = trimmed.match(/^git@([A-Za-z0-9._-]+):/);
  if (scpMatch) return scpMatch[1]!.toLowerCase();
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

export function extractGitRepoOwner(repoUrl: string): string | undefined {
  const trimmed = repoUrl.trim();
  const scpMatch = trimmed.match(/^git@[A-Za-z0-9._-]+:([^/]+)\//);
  if (scpMatch) {
    return scpMatch[1]!.trim().toLowerCase() || undefined;
  }
  try {
    const parsed = new URL(trimmed);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length >= 2) {
      return segments[0]!.trim().toLowerCase() || undefined;
    }
  } catch {
    // 非标准 URL 忽略
  }
  return undefined;
}

/**
 * 确定性计算已剥离 .git 后插件目录的 SHA-256 完整性指纹（用于升级快照校验与一键回滚）。
 */
export async function computeDirectoryIntegritySha256(rootDir: string): Promise<string> {
  const rootReal = await fs.realpath(rootDir);
  const hasher = createHash("sha256");

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const fullPath = path.join(currentDir, entry.name);
      const rel = path.relative(rootReal, fullPath).replaceAll("\\", "/");
      const lstat = await fs.lstat(fullPath);
      if (lstat.isSymbolicLink()) {
        const linkTarget = await fs.readlink(fullPath);
        hasher.update(`L:${rel}->${linkTarget}\n`);
      } else if (lstat.isDirectory()) {
        hasher.update(`D:${rel}\n`);
        await walk(fullPath);
      } else if (lstat.isFile()) {
        hasher.update(`F:${rel}:${lstat.size}\n`);
        const buf = await fs.readFile(fullPath);
        hasher.update(buf);
      }
    }
  }

  await walk(rootReal);
  return hasher.digest("hex");
}

async function readGitHeadCommitSha(cloneDir: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", cloneDir, "rev-parse", "HEAD"], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
    const sha = stdout.trim().toLowerCase();
    return /^[a-f0-9]{7,64}$/.test(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

export function validateGitRef(rawRef?: string): string | undefined {
  if (rawRef === undefined) return undefined;
  const trimmed = rawRef.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith("-")
    || trimmed.includes("..")
    || trimmed.includes("//")
    || !SAFE_GIT_REF_RE.test(trimmed)
  ) {
    throw new GitPluginInstallError("git_ref_invalid", "分支或 Tag 名称格式非法");
  }
  return trimmed;
}

/**
 * 校验克隆目录大小、文件数上限，并检测是否存在指向目录外部的符号链接逃逸。
 */
async function validateClonedTree(rootDir: string): Promise<void> {
  const rootReal = await fs.realpath(rootDir);
  let totalBytes = 0;
  let totalFiles = 0;

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      totalFiles += 1;
      if (totalFiles > GIT_PLUGIN_MAX_FILES) {
        throw new GitPluginInstallError(
          "git_plugin_too_many_files",
          `插件文件数量超出上限（${GIT_PLUGIN_MAX_FILES}）`,
        );
      }
      const fullPath = path.join(currentDir, entry.name);
      const lstat = await fs.lstat(fullPath);
      if (lstat.isSymbolicLink()) {
        let resolved: string;
        try {
          resolved = await fs.realpath(fullPath);
        } catch {
          throw new GitPluginInstallError(
            "git_plugin_broken_symlink",
            `插件包含悬空符号链接: ${path.relative(rootReal, fullPath)}`,
          );
        }
        const inside = resolved === rootReal || resolved.startsWith(rootReal + path.sep);
        if (!inside) {
          throw new GitPluginInstallError(
            "git_plugin_symlink_escape",
            `插件包含越界符号链接（禁止逃逸出插件目录）: ${path.relative(rootReal, fullPath)}`,
          );
        }
        continue;
      }
      if (lstat.isDirectory()) {
        await walk(fullPath);
      } else if (lstat.isFile()) {
        totalBytes += lstat.size;
        if (totalBytes > GIT_PLUGIN_MAX_BYTES) {
          throw new GitPluginInstallError(
            "git_plugin_too_large",
            "插件体积超出 20MB 上限",
          );
        }
      }
    }
  }

  await walk(rootReal);
}

async function moveDirectoryAtomic(sourceDir: string, targetDir: string): Promise<void> {
  try {
    await fs.rename(sourceDir, targetDir);
  } catch (error) {
    const errCode = (error as NodeJS.ErrnoException)?.code;
    if (errCode !== "EXDEV") throw error;
    await fs.cp(sourceDir, targetDir, { recursive: true, verbatimSymlinks: true });
    await fs.rm(sourceDir, { recursive: true, force: true });
  }
}

export interface InstallGitPluginOptions {
  pluginsDir: string;
  repoUrl: string;
  ref?: string;
  /** 若提供，用于校验更新时仓库内的 manifest.id 必须匹配该 ID 并允许覆盖 */
  expectedIdForUpdate?: string;
  /** 当前 Gateway 版本，用于校验 schemaVersion: 2 engines.gateway */
  gatewayVersion?: string;
  /** 若来自官方已签名市场，可豁免 <publisher>. 与 git owner 严格一致约束 */
  trustedOfficialMarketplace?: boolean;
  allowedHosts?: string[];
  /** 升级时用于保留旧版本快照的根目录（默认为 <pluginsDir>/.snapshots/<id>），仅留最近 1 份 */
  snapshotPluginDir?: string;
  previousSnapshotMeta?: {
    version?: string;
    sourceCommitSha?: string;
  };
  gitCloneExecutor?: GitCloneExecutor;
}

export interface InstallGitPluginResult {
  id: string;
  pluginDir: string;
  repoUrl: string;
  ref?: string;
  sourceCommitSha?: string;
  integritySha256: string;
  snapshotDirName?: string;
  manifestResult: Extract<ManifestLoadResult, { ok: true }>;
}

/**
 * 安全浅克隆 Git 仓库（禁用 hooks 与 submodules，30s 超时 / 20MB 体积限额），校验通过后原子移入 pluginsDir。
 */
export async function installPluginFromGit(
  options: InstallGitPluginOptions,
): Promise<InstallGitPluginResult> {
  const repoUrl = validateGitRepoUrl(options.repoUrl, { allowedHosts: options.allowedHosts });
  const ref = validateGitRef(options.ref);
  const executeGit = options.gitCloneExecutor ?? defaultGitCloneExecutor;

  await fs.mkdir(options.pluginsDir, { recursive: true });
  const stagingRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-plugin-git-"));
  const cloneDir = path.join(stagingRoot, "repo");

  try {
    const gitArgs = [
      "-c",
      "core.hooksPath=/dev/null",
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-recurse-submodules",
      ...(ref ? ["--branch", ref] : []),
      "--",
      repoUrl,
      cloneDir,
    ];
    try {
      await executeGit(gitArgs, GIT_CLONE_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof GitPluginInstallError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      throw new GitPluginInstallError(
        "git_clone_failed",
        `Git 拉取失败: ${msg}`,
        502,
      );
    }

    // 先在 .git 存在时读取精确 commit SHA，再剥离 .git 元数据防体积膨胀与 hooks 残留。
    const sourceCommitSha = await readGitHeadCommitSha(cloneDir);
    await fs.rm(path.join(cloneDir, ".git"), { recursive: true, force: true });

    await validateClonedTree(cloneDir);

    const manifestPath = path.join(cloneDir, USER_PLUGIN_MANIFEST_FILENAME);
    let rawManifestText: string;
    try {
      rawManifestText = await fs.readFile(manifestPath, "utf8");
    } catch {
      throw new GitPluginInstallError(
        "git_plugin_manifest_missing",
        `仓库根目录缺少 ${USER_PLUGIN_MANIFEST_FILENAME}`,
      );
    }

    let rawManifestObj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawManifestText) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("manifest 根元素必须为对象");
      }
      rawManifestObj = parsed as Record<string, unknown>;
    } catch (error) {
      throw new GitPluginInstallError(
        "git_plugin_manifest_invalid",
        `清单解析失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const declaredId = typeof rawManifestObj.id === "string" ? rawManifestObj.id.trim() : "";
    if (!USER_PLUGIN_ID_RE.test(declaredId)) {
      throw new GitPluginInstallError(
        "git_plugin_id_invalid",
        "manifest.id 不符合命名规范",
      );
    }
    if (options.expectedIdForUpdate && declaredId !== options.expectedIdForUpdate) {
      throw new GitPluginInstallError(
        "git_plugin_id_mismatch",
        `更新仓库中的 manifest.id (${declaredId}) 与当前插件 (${options.expectedIdForUpdate}) 不一致`,
      );
    }

    // 防抢注校验：<publisher>.<slug> 非官方市场安装时，<publisher> 必须匹配 Git 仓库 owner
    const publisher = extractPluginPublisher(declaredId);
    if (publisher && !options.trustedOfficialMarketplace) {
      const repoOwner = extractGitRepoOwner(repoUrl);
      if (!repoOwner || repoOwner !== publisher) {
        throw new GitPluginInstallError(
          "plugin_publisher_mismatch",
          `社区插件发布者前缀 "${publisher}" 与仓库所有者 "${repoOwner ?? "unknown"}" 不一致，已拒绝安装`,
          403,
        );
      }
    }

    const loaded = await loadPluginManifestFromDir(cloneDir, declaredId, {
      gatewayVersion: options.gatewayVersion,
    });
    if (!loaded.ok) {
      throw new GitPluginInstallError("git_plugin_manifest_invalid", loaded.error);
    }

    const integritySha256 = await computeDirectoryIntegritySha256(cloneDir);

    const targetDir = path.join(options.pluginsDir, declaredId);
    const exists = await fs.stat(targetDir).then(() => true).catch(() => false);
    if (exists && !options.expectedIdForUpdate) {
      throw new GitPluginInstallError(
        "plugin_already_exists",
        `插件 "${declaredId}" 已存在，请勿重复安装`,
        409,
      );
    }

    let snapshotDirName: string | undefined;
    if (exists && options.expectedIdForUpdate) {
      const backupDir = path.join(
        options.pluginsDir,
        `.backup-${declaredId}-${randomBytes(4).toString("hex")}`,
      );
      await fs.rename(targetDir, backupDir);
      try {
        await moveDirectoryAtomic(cloneDir, targetDir);
        if (options.snapshotPluginDir) {
          const prevVer = (options.previousSnapshotMeta?.version || "prev").replace(/[^A-Za-z0-9._-]/g, "_");
          const prevSha = (options.previousSnapshotMeta?.sourceCommitSha || "local").slice(0, 8).replace(/[^a-f0-9]/gi, "0");
          snapshotDirName = `${prevVer}-${prevSha}`;
          const snapshotTarget = path.join(options.snapshotPluginDir, snapshotDirName);
          // 清理更旧快照，保证每个插件仅保留最近 1 份回滚快照
          await fs.rm(options.snapshotPluginDir, { recursive: true, force: true }).catch(() => undefined);
          await fs.mkdir(options.snapshotPluginDir, { recursive: true });
          await moveDirectoryAtomic(backupDir, snapshotTarget);
        } else {
          await fs.rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
        }
      } catch (error) {
        await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
        await fs.rename(backupDir, targetDir).catch(() => undefined);
        throw error;
      }
    } else {
      await moveDirectoryAtomic(cloneDir, targetDir);
    }

    const finalLoaded = await loadPluginManifestFromDir(targetDir, declaredId, {
      gatewayVersion: options.gatewayVersion,
    });
    if (!finalLoaded.ok) {
      throw new GitPluginInstallError("git_plugin_manifest_invalid", finalLoaded.error);
    }

  return {
    id: declaredId,
    pluginDir: finalLoaded.pluginDir,
    repoUrl,
    ...(ref ? { ref } : {}),
    ...(sourceCommitSha ? { sourceCommitSha } : {}),
    integritySha256,
    ...(snapshotDirName ? { snapshotDirName } : {}),
    manifestResult: finalLoaded,
  };
  } finally {
    await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface ProbeGitPluginUpdateOptions {
  repoUrl: string;
  ref?: string;
  currentVersion: string;
  currentCommitSha?: string;
  allowedHosts?: string[];
  gitLsRemoteExecutor?: GitLsRemoteExecutor;
  gitCloneExecutor?: GitCloneExecutor;
}

export interface ProbeGitPluginUpdateResult {
  status: "update_available" | "up_to_date";
  hasUpdate: boolean;
  latestVersion?: string;
  latestCommitSha?: string;
  updateKind?: "version" | "commit";
}

function parseLsRemoteCommitSha(stdout: string, ref?: string): string | undefined {
  const entries: Array<{ sha: string; refName: string }> = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-f0-9]{40,64})\s+(\S+)$/i);
    if (!match) continue;
    entries.push({ sha: match[1]!.toLowerCase(), refName: match[2]! });
  }
  if (entries.length === 0) return undefined;

  if (ref) {
    // 优先匹配 annotated tag 剥离后的真实 commit SHA（refs/tags/<ref>^{}）
    const peeled = entries.find((e) => e.refName === `refs/tags/${ref}^{}`);
    if (peeled) return peeled.sha;
    const headExact = entries.find((e) => e.refName === `refs/heads/${ref}`);
    if (headExact) return headExact.sha;
    const tagExact = entries.find((e) => e.refName === `refs/tags/${ref}`);
    if (tagExact) return tagExact.sha;
    const direct = entries.find((e) => e.refName === ref);
    if (direct) return direct.sha;
  } else {
    const headEntry = entries.find((e) => e.refName === "HEAD");
    if (headEntry) return headEntry.sha;
  }
  return entries[0]!.sha;
}

/**
 * 两阶段只读远端更新探测（零破坏性，不修改本地安装目录与快照）：
 * 1) 阶段一执行 `git ls-remote`（10s），SHA 一致立刻返回 up_to_date；
 * 2) 阶段二仅当 SHA 变化或本地缺 SHA 时浅克隆至临时目录（15s）读取 manifest.version 并即刻清理。
 */
export async function probeGitPluginRemoteUpdate(
  options: ProbeGitPluginUpdateOptions,
): Promise<ProbeGitPluginUpdateResult> {
  const repoUrl = validateGitRepoUrl(options.repoUrl, { allowedHosts: options.allowedHosts });
  const ref = validateGitRef(options.ref);
  const executeLsRemote = options.gitLsRemoteExecutor ?? defaultGitLsRemoteExecutor;
  const executeClone = options.gitCloneExecutor ?? defaultGitCloneExecutor;

  const lsRemoteArgs = ref
    ? ["ls-remote", "--", repoUrl, `refs/heads/${ref}`, `refs/tags/${ref}`, ref]
    : ["ls-remote", "--", repoUrl, "HEAD"];

  let lsRemoteStdout: string;
  try {
    lsRemoteStdout = await executeLsRemote(lsRemoteArgs, GIT_LS_REMOTE_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof GitPluginInstallError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    throw new GitPluginInstallError("git_ls_remote_failed", `远端版本探测失败: ${msg}`, 502);
  }

  const remoteCommitSha = parseLsRemoteCommitSha(lsRemoteStdout, ref);
  if (!remoteCommitSha) {
    throw new GitPluginInstallError("git_ls_remote_empty", "未从远程仓库获取到目标引用提交", 502);
  }

  const normalizedCurrentSha = options.currentCommitSha?.trim().toLowerCase();
  if (normalizedCurrentSha && normalizedCurrentSha === remoteCommitSha) {
    return {
      status: "up_to_date",
      hasUpdate: false,
      latestVersion: options.currentVersion,
      latestCommitSha: remoteCommitSha,
    };
  }

  // 阶段二：SHA 变化或本地缺 SHA 时，临时浅克隆仅读取根目录 manifest.version
  const stagingRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-plugin-probe-"));
  const cloneDir = path.join(stagingRoot, "repo");
  let latestVersion: string | undefined;
  let probeHeadSha: string | undefined;

  try {
    const cloneArgs = [
      "-c",
      "core.hooksPath=/dev/null",
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-recurse-submodules",
      ...(ref ? ["--branch", ref] : []),
      "--",
      repoUrl,
      cloneDir,
    ];
    await executeClone(cloneArgs, GIT_PROBE_CLONE_TIMEOUT_MS);
    probeHeadSha = await readGitHeadCommitSha(cloneDir);

    const rawManifestText = await fs.readFile(path.join(cloneDir, USER_PLUGIN_MANIFEST_FILENAME), "utf8");
    const parsed = JSON.parse(rawManifestText) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const candidateVersion = typeof (parsed as Record<string, unknown>).version === "string"
        ? (parsed as Record<string, unknown>).version as string
        : "";
      const trimmedVer = candidateVersion.trim();
      if (trimmedVer && parseSemver(trimmedVer)) {
        latestVersion = trimmedVer;
      }
    }
  } catch (error) {
    // 若阶段二浅克隆失败但阶段一已明确检测到 SHA 变化，降级返回 commit 级更新提示
    if (normalizedCurrentSha && remoteCommitSha !== normalizedCurrentSha) {
      return {
        status: "update_available",
        hasUpdate: true,
        latestCommitSha: remoteCommitSha,
        updateKind: "commit",
      };
    }
    if (error instanceof GitPluginInstallError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    throw new GitPluginInstallError("git_probe_clone_failed", `读取远端插件清单失败: ${msg}`, 502);
  } finally {
    await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  const finalCommitSha = probeHeadSha ?? remoteCommitSha;
  if (latestVersion && parseSemver(options.currentVersion) && compareSemver(latestVersion, options.currentVersion) > 0) {
    return {
      status: "update_available",
      hasUpdate: true,
      latestVersion,
      latestCommitSha: finalCommitSha,
      updateKind: "version",
    };
  }

  if (normalizedCurrentSha && finalCommitSha !== normalizedCurrentSha) {
    return {
      status: "update_available",
      hasUpdate: true,
      ...(latestVersion ? { latestVersion } : {}),
      latestCommitSha: finalCommitSha,
      updateKind: "commit",
    };
  }

  return {
    status: "up_to_date",
    hasUpdate: false,
    ...(latestVersion ? { latestVersion } : {}),
    latestCommitSha: finalCommitSha,
  };
}

/**
 * 供独立技能中心复用：安全浅克隆仓库并提取 SKILL.md 所在子目录到 targetSkillDir（总大小 <= maxBytes）。
 */
export async function cloneSkillFromGitRepo(options: {
  repoUrl: string;
  ref?: string;
  subdir?: string;
  targetSkillDir: string;
  maxBytes?: number;
  gitCloneExecutor?: GitCloneExecutor;
  allowedHosts?: string[];
}): Promise<{ repoUrl: string; ref?: string; subdir?: string; commitSha?: string }> {
  const repoUrl = validateGitRepoUrl(options.repoUrl, { allowedHosts: options.allowedHosts });
  const ref = validateGitRef(options.ref);
  const executeGit = options.gitCloneExecutor ?? defaultGitCloneExecutor;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;

  const stagingRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-skill-git-"));
  const cloneDir = path.join(stagingRoot, "repo");
  try {
    const gitArgs = [
      "-c",
      "core.hooksPath=/dev/null",
      "-c", "http.followRedirects=false",
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-recurse-submodules",
      ...(ref ? ["--branch", ref] : []),
      "--",
      repoUrl,
      cloneDir,
    ];
    try {
      await executeGit(gitArgs, GIT_CLONE_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof GitPluginInstallError) throw error;
      throw new GitPluginInstallError(
        "git_clone_failed",
        `Git 拉取 Skill 失败: ${error instanceof Error ? error.message : String(error)}`,
        502,
      );
    }
    // 剥离 .git 前轻量提取 HEAD commit SHA 供技能市场更新检测使用（失败不阻塞安装）。
    const commitSha = await readGitHeadCommitSha(cloneDir);
    await fs.rm(path.join(cloneDir, ".git"), { recursive: true, force: true });
    await validateClonedTree(cloneDir);

    const rootReal = await fs.realpath(cloneDir);
    const subdir = options.subdir?.trim().replace(/^\.\//, "").replace(/\/+$/, "");
    let sourceDir = rootReal;
    if (subdir) {
      if (path.isAbsolute(subdir) || subdir.includes("..")) {
        throw new GitPluginInstallError("skill_subdir_invalid", "Skill 子目录路径非法");
      }
      sourceDir = await fs.realpath(path.join(rootReal, subdir)).catch(() => {
        throw new GitPluginInstallError("skill_subdir_missing", `仓库中不存在子目录: ${subdir}`);
      });
      if (sourceDir !== rootReal && !sourceDir.startsWith(rootReal + path.sep)) {
        throw new GitPluginInstallError("skill_subdir_escape", "Skill 子目录禁止越出仓库根目录");
      }
    }

    const mdReal = await fs.realpath(path.join(sourceDir, "SKILL.md")).catch(() => {
      throw new GitPluginInstallError("skill_markdown_missing", "目标目录缺少 SKILL.md 文件");
    });
    if (!mdReal.startsWith(sourceDir + path.sep)) {
      throw new GitPluginInstallError("skill_symlink_escape", "SKILL.md 符号链接越界");
    }

    // 校验提取目录总字节 <= maxBytes
    let totalBytes = 0;
    const stack = [sourceDir];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      const items = await fs.readdir(dir, { withFileTypes: true });
      for (const item of items) {
        const p = path.join(dir, item.name);
        const st = await fs.lstat(p);
        if (st.isDirectory()) stack.push(p);
        else if (st.isFile()) {
          totalBytes += st.size;
          if (totalBytes > maxBytes) {
            throw new GitPluginInstallError("skill_too_large", "Skill 目录大小超出 2MB 上限");
          }
        }
      }
    }

    await fs.mkdir(path.dirname(options.targetSkillDir), { recursive: true });
    await fs.rm(options.targetSkillDir, { recursive: true, force: true }).catch(() => undefined);
    await moveDirectoryAtomic(sourceDir, options.targetSkillDir);
    return {
      repoUrl,
      ...(ref ? { ref } : {}),
      ...(subdir ? { subdir } : {}),
      ...(commitSha ? { commitSha } : {}),
    };
  } finally {
    await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

export type ScaffoldCapabilityName = "skill" | "hook" | "mcp" | "fileViewer";

export interface ScaffoldPluginOptions {
  pluginsDir: string;
  id: string;
  name: string;
  description?: string;
  capabilities?:
    | ScaffoldCapabilityName[]
    | { skill?: boolean; hook?: boolean; mcp?: boolean; fileViewer?: boolean };
}

function normalizeCapabilities(
  input: ScaffoldPluginOptions["capabilities"],
): { skill: boolean; hook: boolean; mcp: boolean; fileViewer: boolean } {
  if (Array.isArray(input)) {
    return {
      skill: input.includes("skill"),
      hook: input.includes("hook"),
      mcp: input.includes("mcp"),
      fileViewer: input.includes("fileViewer"),
    };
  }
  if (input && typeof input === "object") {
    return {
      skill: Boolean(input.skill),
      hook: Boolean(input.hook),
      mcp: Boolean(input.mcp),
      fileViewer: Boolean(input.fileViewer),
    };
  }
  return { skill: true, hook: true, mcp: false, fileViewer: false };
}

/**
 * 在 pluginsDir/<id> 生成可立即扫描并运行的最小插件脚手架。
 */
export async function scaffoldLocalPlugin(
  options: ScaffoldPluginOptions,
): Promise<Extract<ManifestLoadResult, { ok: true }>> {
  const id = options.id.trim();
  const name = options.name.trim();
  if (!USER_PLUGIN_ID_RE.test(id)) {
    throw new GitPluginInstallError(
      "plugin_id_invalid",
      "插件 ID 必须以小写字母或数字开头，长度 2~48，仅含 [a-z0-9-]",
    );
  }
  if (!name || name.length > 80) {
    throw new GitPluginInstallError("plugin_name_invalid", "插件名称不能为空且不超过 80 字符");
  }
  const caps = normalizeCapabilities(options.capabilities);
  if (!caps.skill && !caps.hook && !caps.mcp && !caps.fileViewer) {
    caps.skill = true;
  }

  await fs.mkdir(options.pluginsDir, { recursive: true });
  const targetDir = path.join(options.pluginsDir, id);
  const exists = await fs.stat(targetDir).then(() => true).catch(() => false);
  if (exists) {
    throw new GitPluginInstallError("plugin_already_exists", `插件目录 "${id}" 已存在`, 409);
  }

  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-plugin-scaffold-"));
  const draftDir = path.join(stagingDir, id);
  try {
    await fs.mkdir(draftDir, { recursive: true });

    const manifestObj: Record<string, unknown> = {
      schemaVersion: 1,
      id,
      name,
      version: "0.1.0",
      description: options.description?.trim() || `${name} 自定义本地插件`,
    };

    const settingsSchema: Array<Record<string, unknown>> = [];

    if (caps.skill) {
      const skillName = `${id}-helper`;
      const skillDir = path.join(draftDir, "skills", skillName);
      await fs.mkdir(skillDir, { recursive: true });
      await fs.writeFile(
        path.join(skillDir, "SKILL.md"),
        [
          "---",
          `name: ${skillName}`,
          `description: ${name} 提供的示例工作流规范。`,
          "---",
          "",
          `# ${name} Skill`,
          "",
          "在此编写给智能体遵守的任务步骤、注意事项或领域知识。",
          "",
        ].join("\n"),
        "utf8",
      );
      manifestObj.skills = [`./skills/${skillName}`];
    }

    if (caps.hook) {
      await fs.writeFile(
        path.join(draftDir, "hook.mjs"),
        [
          "// 从 stdin 读取事件载荷，勿将敏感令牌写入日志。",
          "let raw = '';",
          "process.stdin.setEncoding('utf8');",
          "process.stdin.on('data', (chunk) => { raw += chunk; });",
          "process.stdin.on('end', () => {",
          "  const data = raw ? JSON.parse(raw) : {};",
          "  console.log(`[${data.pluginId}] handled ${data.event}`);",
          "});",
          "",
        ].join("\n"),
        "utf8",
      );
      manifestObj.hooks = [
        {
          id: "on-session-done",
          events: ["session.completed"],
          mode: "script",
          script: "./hook.mjs",
          timeoutMs: 10000,
        },
      ];
      settingsSchema.push({
        key: "note",
        label: "备注说明",
        type: "string",
        placeholder: "可选配置项示例",
      });
    }

    if (caps.mcp) {
      await fs.writeFile(
        path.join(draftDir, "mcp.mjs"),
        [
          "// 最小 stdio JSON-RPC 2.0 MCP 服务示例（可按需替换为 @modelcontextprotocol/sdk）。",
          "import readline from 'node:readline';",
          "const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });",
          "rl.on('line', (line) => {",
          "  if (!line.trim()) return;",
          "  const req = JSON.parse(line);",
          "  if (req.id === undefined) return;",
          "  if (req.method === 'initialize') {",
          "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'example-mcp', version: '0.1.0' } } }) + '\\n');",
          "  } else if (req.method === 'tools/list') {",
          "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [] } }) + '\\n');",
          "  } else {",
          "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } }) + '\\n');",
          "  }",
          "});",
          "",
        ].join("\n"),
        "utf8",
      );
      manifestObj.mcpServers = {
        helper: {
          transport: "stdio",
          command: "node",
          args: ["./mcp.mjs"],
        },
      };
    }

    if (caps.fileViewer) {
      await fs.mkdir(path.join(draftDir, "viewer"), { recursive: true });
      await fs.writeFile(
        path.join(draftDir, "viewer", "index.html"),
        [
          "<!doctype html>",
          '<html lang="zh-CN">',
          "<head>",
          '  <meta charset="utf-8">',
          '  <meta name="viewport" content="width=device-width, initial-scale=1">',
          `  <title>${name} - 文件预览</title>`,
          "  <style>",
          "    :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, sans-serif; }",
          "    body { margin: 0; padding: 16px; background: #14171c; color: #e6e8ec; }",
          "    body[data-theme='light'] { background: #ffffff; color: #18181b; }",
          "    pre { margin: 0; padding: 12px; border-radius: 8px; background: rgba(127,127,127,0.12); overflow: auto; font-size: 12px; line-height: 1.6; }",
          "  </style>",
          "</head>",
          "<body>",
          '  <pre id="viewer-root">等待宿主推送文件内容…</pre>',
          "  <script>",
          "    (function () {",
          "      var PROTOCOL = 'rcodex-file-viewer/v1';",
          "      var sessionNonce = null;",
          "      var root = document.getElementById('viewer-root');",
          "      function post(type, payload) {",
          "        window.parent.postMessage({ protocol: PROTOCOL, nonce: sessionNonce, type: type, payload: payload }, '*');",
          "      }",
          "      window.addEventListener('message', function (event) {",
          "        if (event.source !== window.parent) return;",
          "        var msg = event.data;",
          "        if (!msg || msg.protocol !== PROTOCOL) return;",
          "        if (msg.type === 'host:load') {",
          "          sessionNonce = msg.nonce || null;",
          "          var payload = msg.payload || {};",
          "          document.body.setAttribute('data-theme', payload.theme === 'light' ? 'light' : 'dark');",
          "          root.textContent = String(payload.content || '');",
          "          post('viewer:rendered', { pages: [{ id: 'main', name: payload.fileName || '预览' }], activePageIndex: 0, zoom: 1 });",
          "        } else if (msg.type === 'host:set-theme' && msg.nonce === sessionNonce) {",
          "          document.body.setAttribute('data-theme', msg.payload && msg.payload.theme === 'light' ? 'light' : 'dark');",
          "        }",
          "      });",
          "      window.parent.postMessage({ protocol: PROTOCOL, type: 'viewer:boot' }, '*');",
          "    })();",
          "  </script>",
          "</body>",
          "</html>",
          "",
        ].join("\n"),
        "utf8",
      );
      manifestObj.fileViewers = [
        {
          id: "default-viewer",
          title: `${name} 预览`,
          extensions: [".txt"],
          mode: "sandbox-html",
          entry: "./viewer/index.html",
          embedProtocol: "rcodex-v1",
          contentFormat: "text",
          maxFileSizeBytes: 5 * 1024 * 1024,
          exports: [],
          capabilities: {
            paperThemes: false,
            multiPage: false,
          },
        },
      ];
    }

    if (settingsSchema.length > 0) {
      manifestObj.settingsSchema = settingsSchema;
    }

    await fs.writeFile(
      path.join(draftDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify(manifestObj, null, 2) + "\n",
      "utf8",
    );

    await moveDirectoryAtomic(draftDir, targetDir);
    const loaded = await loadPluginManifestFromDir(targetDir, id);
    if (!loaded.ok) {
      throw new GitPluginInstallError("scaffold_invalid", loaded.error, 500);
    }
    return loaded;
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
