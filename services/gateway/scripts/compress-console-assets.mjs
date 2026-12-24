import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  brotliCompress,
  constants,
  gzip,
} from "node:zlib";

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const COMPRESSIBLE_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".mjs",
  ".svg",
  ".txt",
]);
const MIN_SOURCE_BYTES = 1_024;
const MIN_SAVINGS_BYTES = 128;
const MAX_COMPRESSED_RATIO = 0.95;

async function collectFiles(rootDir) {
  const files = [];
  const pendingDirectories = [rootDir];
  while (pendingDirectories.length > 0) {
    const currentDir = pendingDirectories.pop();
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        pendingDirectories.push(entryPath);
      } else if (entry.isFile() && entry.name !== ".console-assets-history.json") {
        files.push(entryPath);
      }
    }
  }
  return files.sort();
}

function shouldKeepCompressedVariant(sourceBytes, compressedBytes) {
  return sourceBytes >= MIN_SOURCE_BYTES
    && sourceBytes - compressedBytes >= MIN_SAVINGS_BYTES
    && compressedBytes / sourceBytes <= MAX_COMPRESSED_RATIO;
}

export async function compressConsoleAssets(rootDir) {
  const discoveredFiles = await collectFiles(rootDir);
  const staleSidecars = discoveredFiles.filter((filePath) =>
    filePath.toLowerCase().endsWith(".br") || filePath.toLowerCase().endsWith(".gz"));
  const staleSidecarSet = new Set(staleSidecars);
  const sourceFiles = discoveredFiles.filter((filePath) => !staleSidecarSet.has(filePath));
  const report = {
    sourceFileCount: sourceFiles.length,
    sourceBytes: 0,
    compressibleFileCount: 0,
    compressibleBytes: 0,
    brotliFileCount: 0,
    brotliBytes: 0,
    gzipFileCount: 0,
    gzipBytes: 0,
  };

  // 资产数量有限，顺序处理可以把构建阶段峰值内存稳定在单个最大文件附近。
  for (const sourcePath of sourceFiles) {
    const stats = await fs.stat(sourcePath);
    report.sourceBytes += stats.size;
    const extension = path.extname(sourcePath).toLowerCase();
    if (!COMPRESSIBLE_EXTENSIONS.has(extension) || stats.size < MIN_SOURCE_BYTES) {
      continue;
    }

    report.compressibleFileCount += 1;
    report.compressibleBytes += stats.size;
    let source;
    for (const [suffix, kind] of [[".br", "brotli"], [".gz", "gzip"]]) {
      const target = sourcePath + suffix;
      let size;
      if (staleSidecarSet.has(target)) {
        const existing = await fs.stat(target);
        if (existing.mtimeMs >= stats.mtimeMs && existing.size > 0) size = existing.size;
      }
      if (!size) {
        source ??= await fs.readFile(sourcePath);
        const data = kind === "gzip" ? await gzipAsync(source, { level: 9 }) :
          await brotliCompressAsync(source, { params: {
            [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            [constants.BROTLI_PARAM_QUALITY]: 9,
          } });
        if (!shouldKeepCompressedVariant(source.length, data.length)) continue;
        await fs.writeFile(target, data);
        size = data.length;
      }
      staleSidecarSet.delete(target);
      report[kind + "FileCount"]++;
      report[kind + "Bytes"] += size;
    }
  }
  // 只清除孤立、无收益或源文件不再适合压缩的侧车。
  for (const file of staleSidecarSet) await fs.rm(file, { force: true });
  return report;
}

/**
 * 仅预压缩 dist/console-v2 构建产物，确保前端静态入口与哈希资源支持 .br/.gz 协商；
 * 已封存的 Console V1（src/console-assets）不再参与构建或压缩。
 */
export async function compressAllConsoleAssets(gatewayRoot) {
  const v2Dir = path.join(gatewayRoot, "dist", "console-v2");
  const hasV2 = await fs.stat(v2Dir).then((s) => s.isDirectory()).catch(() => false);
  if (!hasV2) {
    throw new Error(`缺少 Console v2 压缩目标目录：${v2Dir}`);
  }
  const consoleV2 = await compressConsoleAssets(v2Dir);
  return { consoleV2 };
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  const gatewayRoot = path.resolve(path.dirname(scriptPath), "..");
  const report = await compressAllConsoleAssets(gatewayRoot);
  console.log(JSON.stringify(report));
}
