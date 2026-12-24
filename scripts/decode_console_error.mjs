#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  BASE64_VALUE[BASE64_CHARS.charCodeAt(i)] = i;
}

const BUILD_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const FRAME_RE = /^\/?assets\/([A-Za-z0-9._-]+\.js):(\d{1,7}):(\d{1,7})$/;

/**
 * 零依赖解码单个 Source Map v3 VLQ 段为增量整数数组。
 */
export function decodeVlqSegment(segment) {
  const values = [];
  let index = 0;
  while (index < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;
    while (continuation) {
      if (index >= segment.length) {
        throw new Error(`无效 VLQ 段（提前结束）: ${segment}`);
      }
      const code = segment.charCodeAt(index++);
      const digit = code < 128 ? BASE64_VALUE[code] : -1;
      if (digit === -1) {
        throw new Error(`无效 VLQ Base64 字符: ${segment[index - 1]}`);
      }
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    const isNegative = (result & 1) === 1;
    const magnitude = result >>> 1;
    values.push(isNegative ? -magnitude : magnitude);
  }
  return values;
}

/**
 * 解析 frame 字符串（例如 assets/index-a1b2c3d4.js:12:3456）。
 */
export function parseConsoleFrame(frame) {
  if (typeof frame !== "string") {
    throw new Error("缺少 --frame 参数");
  }
  const match = frame.trim().match(FRAME_RE);
  if (!match) {
    throw new Error(`frame 格式非法，期望 assets/<file>.js:<line>:<col>，实际: ${frame}`);
  }
  const line = Number(match[2]);
  const column = Number(match[3]);
  if (line < 1 || column < 1) {
    throw new Error(`frame 行列号必须从 1 开始: ${frame}`);
  }
  return { file: match[1], line, column };
}

/**
 * 在 Source Map v3 对象中反解 1-indexed 的生成行列号。
 */
export function decodeFrameFromSourceMap(sourceMap, targetLine, targetColumn) {
  if (!sourceMap || typeof sourceMap.mappings !== "string") {
    throw new Error("Source Map 缺少有效的 mappings 字段");
  }
  const sources = Array.isArray(sourceMap.sources) ? sourceMap.sources : [];
  const names = Array.isArray(sourceMap.names) ? sourceMap.names : [];
  const sourceRoot = typeof sourceMap.sourceRoot === "string" ? sourceMap.sourceRoot : "";

  const targetLineZero = targetLine - 1;
  const targetColZero = targetColumn - 1;
  if (targetLineZero < 0 || targetColZero < 0) return null;

  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let nameIndex = 0;

  let lineStart = 0;
  let currentLine = 0;
  const mappings = sourceMap.mappings;

  while (currentLine <= targetLineZero && lineStart <= mappings.length) {
    let lineEnd = mappings.indexOf(";", lineStart);
    if (lineEnd === -1) lineEnd = mappings.length;

    let generatedColumn = 0;
    let bestMatch = null;
    if (lineEnd > lineStart) {
      const lineStr = mappings.slice(lineStart, lineEnd);
      const segments = lineStr.split(",");
      for (const segment of segments) {
        if (!segment) continue;
        const fields = decodeVlqSegment(segment);
        generatedColumn += fields[0];
        let matchedEntry = null;
        if (fields.length >= 4) {
          sourceIndex += fields[1];
          originalLine += fields[2];
          originalColumn += fields[3];
          let currentNameIndex = null;
          if (fields.length >= 5) {
            nameIndex += fields[4];
            currentNameIndex = nameIndex;
          }
          matchedEntry = {
            sourceIndex,
            originalLine,
            originalColumn,
            nameIndex: currentNameIndex,
          };
        }
        if (currentLine === targetLineZero && matchedEntry) {
          if (generatedColumn <= targetColZero) {
            bestMatch = matchedEntry;
          } else if (bestMatch) {
            break;
          } else {
            // 若目标列早于本行首个映射段，返回本行首个可用位置供排障参考
            bestMatch = matchedEntry;
            break;
          }
        }
      }
    }

    if (currentLine === targetLineZero) {
      if (!bestMatch) return null;
      const rawSource = sources[bestMatch.sourceIndex] ?? null;
      const file = rawSource ? `${sourceRoot}${rawSource}` : null;
      const name = bestMatch.nameIndex !== null ? (names[bestMatch.nameIndex] ?? null) : null;
      return {
        file,
        line: bestMatch.originalLine + 1,
        column: bestMatch.originalColumn + 1,
        name,
      };
    }

    currentLine += 1;
    lineStart = lineEnd + 1;
  }
  return null;
}

/**
 * 从私有归档目录加载指定 build 与 frame 的 .map 并离线反解。
 */
export function decodeConsoleErrorFrame({ buildId, frame, archiveRoot }) {
  if (typeof buildId !== "string" || !BUILD_ID_RE.test(buildId) || buildId === "." || buildId === "..") {
    throw new Error(`无效的构建 ID: ${String(buildId)}`);
  }
  const parsed = parseConsoleFrame(frame);
  const buildDir = path.resolve(archiveRoot, buildId);
  const rootResolved = path.resolve(archiveRoot);
  if (!buildDir.startsWith(`${rootResolved}${path.sep}`)) {
    throw new Error("非法归档路径");
  }
  const mapPath = path.resolve(buildDir, `${parsed.file}.map`);
  if (!mapPath.startsWith(`${buildDir}${path.sep}`)) {
    throw new Error("非法 Source Map 路径");
  }
  if (!fs.existsSync(mapPath)) {
    throw new Error(`未找到归档 Source Map: ${mapPath}`);
  }
  const sourceMap = JSON.parse(fs.readFileSync(mapPath, "utf8"));
  const decoded = decodeFrameFromSourceMap(sourceMap, parsed.line, parsed.column);
  return {
    build: buildId,
    generated: `assets/${parsed.file}:${parsed.line}:${parsed.column}`,
    decoded,
  };
}

function parseArgs(argv) {
  const opts = { buildId: "", frame: "", archiveRoot: "", json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--build" && argv[i + 1]) opts.buildId = argv[++i];
    else if (arg === "--frame" && argv[i + 1]) opts.frame = argv[++i];
    else if (arg === "--archive-root" && argv[i + 1]) opts.archiveRoot = argv[++i];
    else if (arg === "--json") opts.json = true;
    else throw new Error(`未知参数: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const args = parseArgs(process.argv.slice(2));
  const archiveRoot = path.resolve(args.archiveRoot || path.join(rootDir, ".local/archive/sourcemaps/console"));
  const result = decodeConsoleErrorFrame({
    buildId: args.buildId,
    frame: args.frame,
    archiveRoot,
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (!result.decoded) {
    console.log(`${result.generated} -> 未找到映射位置`);
  } else {
    const fn = result.decoded.name ? ` (${result.decoded.name})` : "";
    console.log(`${result.generated} -> ${result.decoded.file}:${result.decoded.line}:${result.decoded.column}${fn}`);
  }
}
