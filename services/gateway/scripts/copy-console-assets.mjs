import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compressConsoleAssets } from "./compress-console-assets.mjs";

const manifest = ".console-assets-history.json";
const hashed = /^[\w.-]+-[\w-]+\.[a-z0-9]+$/i;

async function optional(promise, fallback) {
  return promise.catch(error => {
    if (error.code !== "ENOENT") throw error;
    return fallback;
  });
}

async function listAssets(dir) {
  const folder = path.join(dir, "assets");
  const stat = await optional(fs.lstat(folder));
  if (!stat) return [];
  if (!stat.isDirectory()) throw new Error("无效 Console assets 目录");
  return (await fs.readdir(folder, { withFileTypes: true }))
    .filter(entry => entry.isFile() && hashed.test(entry.name))
    .map(entry => entry.name).sort();
}

async function retainHistory(live, stage) {
  const current = await listAssets(stage);
  const previous = await listAssets(live);
  const raw = await optional(fs.readFile(path.join(live, manifest), "utf8"));
  // 首次升级没有清单，旧目录按一版计。重复构建相同资源集合不占历史名额。
  const versions = [current];
  const available = new Set(previous);
  const included = new Set(current);
  for (const files of raw ? JSON.parse(raw).slice(0, 3) : [previous]) {
    const names = files.filter(name => available.has(name));
    if (!names.length || versions.some(v => v.join("/") === names.join("/"))) continue;
    versions.push(names);
    for (const name of names) {
      if (included.has(name)) continue;
      included.add(name);
      const original = await fs.lstat(path.join(live, "assets", name));
      for (const suffix of ["", ".br", ".gz"]) {
        const src = path.join(live, "assets", name + suffix);
        // copyFile 会更新 mtime，不能把原来过期的侧车误判为最新。
        if (suffix) {
          const sidecar = await optional(fs.lstat(src));
          if (!sidecar?.isFile() || sidecar.mtimeMs < original.mtimeMs) continue;
        }
        await fs.copyFile(src, path.join(stage, "assets", name + suffix), fs.constants.COPYFILE_EXCL);
      }
    }
    if (versions.length === 3) break;
  }
  await fs.writeFile(path.join(stage, manifest), JSON.stringify(versions), { flag: "wx" });
}

async function validate(stage) {
  const html = await optional(fs.readFile(path.join(stage, "index.html"), "utf8"));
  if (!html) throw new Error("缺少 Console v2 构建产物：index.html");
  const entries = [...html.matchAll(/<script\b[^>]*?\ssrc=["'](?:\.\/|\/)?assets\/([\w.-]+\.js)["']/gi)];
  if (!entries.length) throw new Error("缺少 Console 入口脚本");
  for (const [, name] of entries) {
    const stat = await optional(fs.lstat(path.join(stage, "assets", name)));
    if (!stat?.isFile() || !stat.size) throw new Error("缺少 Console 入口：" + name);
  }
}

export async function copyConsoleAssets(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const gatewayRoot = path.resolve(options.gatewayRoot ?? path.resolve(scriptDir, ".."));
  const legacyTargetDir = path.resolve(options.targetDir ?? path.join(gatewayRoot, "dist", "console-assets"));
  const consoleV2SourceDir = path.resolve(
    options.consoleV2SourceDir ?? path.resolve(gatewayRoot, "..", "..", "apps", "console", "dist"),
  );
  const consoleV2TargetDir = path.resolve(
    options.consoleV2TargetDir ?? path.join(gatewayRoot, "dist", "console-v2"),
  );

  const parent = path.dirname(consoleV2TargetDir);
  const id = process.pid + "-" + Date.now();
  const stage = path.join(parent, ".console-v2-staging-" + id);
  const old = path.join(parent, ".console-v2-old-" + id);
  await fs.mkdir(parent, { recursive: true });
  await fs.mkdir(stage);
  try {
    if (!(await optional(fs.stat(consoleV2SourceDir)))?.isDirectory()) {
      throw new Error("缺少 Console v2 构建产物：" + consoleV2SourceDir);
    }
    await fs.cp(consoleV2SourceDir, stage, { recursive: true, filter: async src => {
      if ((await fs.lstat(src)).isSymbolicLink()) throw new Error("Console 产物包含符号链接");
      if (path.basename(src) === manifest) return false;
      if (/\.(br|gz)$/i.test(src)) {
        const source = await optional(fs.lstat(src.slice(0, -3)));
        return source?.isFile() && (await fs.lstat(src)).mtimeMs >= source.mtimeMs;
      }
      return true;
    } });
    // 必须先验证新版，避免历史文件掩盖入口缺失。
    await validate(stage);
    if (options.retainPreviousAssets !== false && process.env.RCODEX_CONSOLE_NO_RETAIN_HISTORY !== "1") {
      await retainHistory(consoleV2TargetDir, stage);
    }
    await compressConsoleAssets(stage);
    await fs.rm(legacyTargetDir, { recursive: true, force: true });
    const moved = await optional(fs.rename(consoleV2TargetDir, old).then(() => true), false);
    try {
      await fs.rename(stage, consoleV2TargetDir);
    } catch (error) {
      if (moved) await fs.rename(old, consoleV2TargetDir);
      throw error;
    }
    if (moved) void fs.rm(old, { recursive: true, force: true, maxRetries: 3 })
      .catch(error => console.warn("旧 Console 目录清理失败", error.code));
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
  return { copiedConsoleV2: true };
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  await copyConsoleAssets();
}
