#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_KEEP_VERSIONS = 20;
const BUILD_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * 校验 buildId 格式，防止归档路径穿越。
 */
export function assertSafeBuildId(buildId) {
  if (typeof buildId !== "string" || !BUILD_ID_RE.test(buildId) || buildId === "." || buildId === "..") {
    throw new Error(`无效的构建 ID: ${String(buildId)}`);
  }
  return buildId;
}

/**
 * 跨文件系统安全移动单个文件（优先 rename，EXDEV 时复制后立即删除源文件）。
 */
function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (error) {
    if (error && error.code === "EXDEV") {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
      return;
    }
    throw error;
  }
}

/**
 * 按归档时间做 LRU 清理，仅保留最近 keep 个版本目录。
 */
export function pruneArchivedSourcemaps(archiveRoot, keep = DEFAULT_KEEP_VERSIONS) {
  const safeKeep = Number.isInteger(keep) && keep >= 1 ? keep : DEFAULT_KEEP_VERSIONS;
  if (!fs.existsSync(archiveRoot)) return [];

  const entries = fs.readdirSync(archiveRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && BUILD_ID_RE.test(entry.name))
    .map((entry) => {
      const dir = path.join(archiveRoot, entry.name);
      const manifestPath = path.join(dir, "manifest.json");
      let sortMs = fs.statSync(dir).mtimeMs;
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        const ts = Date.parse(parsed.archivedAt);
        if (Number.isFinite(ts)) sortMs = ts;
      } catch {
        // 缺少或损坏 manifest 时回退目录 mtime
      }
      return { name: entry.name, dir, sortMs };
    })
    .sort((a, b) => b.sortMs - a.sortMs || b.name.localeCompare(a.name));

  const removed = [];
  for (const stale of entries.slice(safeKeep)) {
    fs.rmSync(stale.dir, { recursive: true, force: true });
    removed.push(stale.name);
  }
  return removed;
}

/**
 * 将 dist/assets/*.map 立即移出至私有归档目录（严禁在 dist 中保留副本）。
 */
export function archiveConsoleSourcemaps({
  distAssetsDir,
  archiveRoot,
  buildId,
  keep = DEFAULT_KEEP_VERSIONS,
  now = new Date(),
}) {
  const safeBuildId = assertSafeBuildId(buildId);
  if (!fs.existsSync(distAssetsDir)) {
    return { buildId: safeBuildId, archivedDir: null, movedFiles: [], prunedBuilds: [] };
  }

  const mapFiles = fs.readdirSync(distAssetsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".map"))
    .map((entry) => entry.name)
    .sort();

  if (mapFiles.length === 0) {
    const prunedBuilds = pruneArchivedSourcemaps(archiveRoot, keep);
    return { buildId: safeBuildId, archivedDir: null, movedFiles: [], prunedBuilds };
  }

  const archivedDir = path.join(archiveRoot, safeBuildId);
  fs.mkdirSync(archivedDir, { recursive: true, mode: 0o700 });

  const movedFiles = [];
  for (const name of mapFiles) {
    const src = path.join(distAssetsDir, name);
    const dest = path.join(archivedDir, name);
    moveFile(src, dest);
    movedFiles.push(name);
  }

  // 二次核验：确保源目录不再残留任何 .map 文件
  const leftover = fs.readdirSync(distAssetsDir, { withFileTypes: true })
    .filter((entry) => entry.name.endsWith(".map"));
  if (leftover.length > 0) {
    throw new Error(`归档后 dist 目录仍残留 Source Map: ${leftover.map((e) => e.name).join(", ")}`);
  }

  const archivedAt = now.toISOString();
  fs.writeFileSync(
    path.join(archivedDir, "manifest.json"),
    `${JSON.stringify({ buildId: safeBuildId, archivedAt, files: movedFiles }, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  // 显式更新目录时间戳，保证同一秒内按构建顺序做 LRU 淘汰时顺序稳定
  const timeSec = now.getTime() / 1000;
  try {
    fs.utimesSync(archivedDir, timeSec, timeSec);
  } catch {
    // 忽略文件系统不支持 utimes 的场景
  }

  const prunedBuilds = pruneArchivedSourcemaps(archiveRoot, keep);
  return { buildId: safeBuildId, archivedDir, movedFiles, prunedBuilds };
}

function detectBuildIdFromIndex(distDir) {
  const indexPath = path.join(distDir, "index.html");
  if (!fs.existsSync(indexPath)) return "";
  const html = fs.readFileSync(indexPath, "utf8");
  const match = html.match(/name=["']rcodex-console-build["'][^>]*content=["']([A-Za-z0-9._-]{1,64})["']/i)
    ?? html.match(/content=["']([A-Za-z0-9._-]{1,64})["'][^>]*name=["']rcodex-console-build["']/i);
  return match ? match[1] : "";
}

function parseArgs(argv) {
  const opts = {
    buildId: "",
    distDir: "",
    archiveRoot: "",
    keep: DEFAULT_KEEP_VERSIONS,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--build" && argv[i + 1]) opts.buildId = argv[++i];
    else if (arg === "--dist" && argv[i + 1]) opts.distDir = argv[++i];
    else if (arg === "--archive-root" && argv[i + 1]) opts.archiveRoot = argv[++i];
    else if (arg === "--keep" && argv[i + 1]) opts.keep = Number(argv[++i]);
    else throw new Error(`未知参数: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const args = parseArgs(process.argv.slice(2));
  const distDir = path.resolve(args.distDir || path.join(rootDir, "apps/console/dist"));
  const distAssetsDir = path.basename(distDir) === "assets" ? distDir : path.join(distDir, "assets");
  const archiveRoot = path.resolve(args.archiveRoot || path.join(rootDir, ".local/archive/sourcemaps/console"));
  const buildId = args.buildId || detectBuildIdFromIndex(distDir) || Date.now().toString(36);

  const result = archiveConsoleSourcemaps({
    distAssetsDir,
    archiveRoot,
    buildId,
    keep: args.keep,
  });
  if (result.movedFiles.length === 0) {
    console.log(`[archive-sourcemaps] 未发现 .map 文件（build=${result.buildId}）`);
  } else {
    console.log(`[archive-sourcemaps] 已移出 ${result.movedFiles.length} 个 .map 至 ${result.archivedDir}`);
  }
  if (result.prunedBuilds.length > 0) {
    console.log(`[archive-sourcemaps] 已清理过期归档: ${result.prunedBuilds.join(", ")}`);
  }
}
