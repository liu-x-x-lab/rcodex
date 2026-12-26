#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
const sourcePath = path.join(repoRoot, 'apps/console/src/components/badges/v3/catalog.ts');
const outputPath = path.join(repoRoot, 'apps/mobile/assets/leaderboard/catalog.json');

const ALLOWED_TAGS = new Set([
  'defs',
  'linearGradient',
  'stop',
  'polygon',
  'path',
  'circle',
  'ellipse',
  'rect',
]);
const MAX_OUTPUT_BYTES = 64 * 1024;

function parseCatalogTs(sourceText) {
  const nodesMarker = 'export const nodes: VectorNode[] = ';
  const shapesMarker = 'export const shapes: Record<string,{name:string;frames:number[][]}> = ';
  const nodesIdx = sourceText.indexOf(nodesMarker);
  const shapesIdx = sourceText.indexOf(shapesMarker);
  if (nodesIdx < 0 || shapesIdx < 0 || shapesIdx <= nodesIdx) {
    throw new Error('无法在 catalog.ts 中定位 nodes 或 shapes 导出段');
  }

  const rawNodes = sourceText.slice(nodesIdx + nodesMarker.length, shapesIdx).trim();
  const rawShapes = sourceText.slice(shapesIdx + shapesMarker.length).trim();

  const nodes = JSON.parse(rawNodes);
  // catalog.ts 中 shapes 键名未加双引号（如 tier_origin:{...}），仅对行首键名补引号后走纯 JSON.parse。
  const quotedShapes = rawShapes.replace(
    /^(\s*)([a-z][a-z0-9_]*)\s*:/gm,
    '$1"$2":',
  );
  const shapes = JSON.parse(quotedShapes);
  return { nodes, shapes };
}

function validateCatalog(nodes, shapes) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    throw new Error('nodes 必须为非空数组');
  }
  for (let i = 0; i < nodes.length; i += 1) {
    const entry = nodes[i];
    if (!Array.isArray(entry) || entry.length < 2 || entry.length > 3) {
      throw new Error(`节点 #${i} 结构非法`);
    }
    const [tag, attrs, children] = entry;
    if (typeof tag !== 'string' || !ALLOWED_TAGS.has(tag)) {
      throw new Error(`节点 #${i} 使用了不在白名单内的 SVG 标签: ${String(tag)}`);
    }
    if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) {
      throw new Error(`节点 #${i} 属性必须为对象`);
    }
    for (const [k, v] of Object.entries(attrs)) {
      if (typeof k !== 'string' || typeof v !== 'string') {
        throw new Error(`节点 #${i} 属性 ${k} 非字符串`);
      }
    }
    if (children !== undefined) {
      if (!Array.isArray(children)) {
        throw new Error(`节点 #${i} children 必须为索引数组`);
      }
      for (const childIdx of children) {
        if (!Number.isInteger(childIdx) || childIdx < 0 || childIdx >= nodes.length) {
          throw new Error(`节点 #${i} 子节点索引越界: ${String(childIdx)}`);
        }
      }
    }
  }

  // DFS 环检测
  const visitState = new Uint8Array(nodes.length); // 0=unvisited, 1=visiting, 2=done
  function dfsCycle(idx) {
    if (visitState[idx] === 1) {
      throw new Error(`检测到节点环引用: #${idx}`);
    }
    if (visitState[idx] === 2) return;
    visitState[idx] = 1;
    const children = nodes[idx][2];
    if (Array.isArray(children)) {
      for (const c of children) dfsCycle(c);
    }
    visitState[idx] = 2;
  }
  for (let i = 0; i < nodes.length; i += 1) {
    dfsCycle(i);
  }

  // 校验所有 shape 与帧、渐变引用完整性
  const shapeEntries = Object.entries(shapes);
  if (shapeEntries.length === 0) {
    throw new Error('shapes 不能为空');
  }
  let totalFrames = 0;
  for (const [shapeId, shape] of shapeEntries) {
    if (!shape || typeof shape.name !== 'string' || !Array.isArray(shape.frames) || shape.frames.length === 0) {
      throw new Error(`shape ${shapeId} 结构非法`);
    }
    for (let f = 0; f < shape.frames.length; f += 1) {
      const frame = shape.frames[f];
      if (!Array.isArray(frame) || frame.length === 0) {
        throw new Error(`shape ${shapeId} 第 ${f} 帧为空`);
      }
      totalFrames += 1;
      const definedIds = new Set();
      const referencedIds = new Set();

      function walk(idx) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= nodes.length) {
          throw new Error(`shape ${shapeId} 第 ${f} 帧节点索引越界: ${String(idx)}`);
        }
        const [, attrs, children] = nodes[idx];
        if (typeof attrs.id === 'string' && attrs.id) {
          definedIds.add(attrs.id);
        }
        for (const attrKey of ['fill', 'stroke']) {
          const val = attrs[attrKey];
          if (typeof val === 'string') {
            const match = /^url\(#([^)]+)\)$/.exec(val.trim());
            if (match) referencedIds.add(match[1]);
          }
        }
        if (Array.isArray(children)) {
          for (const c of children) walk(c);
        }
      }
      for (const rootIdx of frame) walk(rootIdx);
      for (const refId of referencedIds) {
        if (!definedIds.has(refId)) {
          throw new Error(`shape ${shapeId} 第 ${f} 帧存在悬空渐变引用: ${refId}`);
        }
      }
    }
  }
  return { shapeCount: shapeEntries.length, frameCount: totalFrames };
}

function buildCompactJson() {
  const sourceText = fs.readFileSync(sourcePath, 'utf8');
  const sourceSha256 = createHash('sha256').update(sourceText, 'utf8').digest('hex');
  const { nodes, shapes } = parseCatalogTs(sourceText);
  const { shapeCount, frameCount } = validateCatalog(nodes, shapes);

  // 固定 key 顺序保证跨平台字节级确定性输出
  const orderedShapes = {};
  for (const key of Object.keys(shapes)) {
    orderedShapes[key] = {
      name: shapes[key].name,
      frames: shapes[key].frames,
    };
  }

  const payload = {
    version: 1,
    sourceSha256,
    nodeCount: nodes.length,
    shapeCount,
    frameCount,
    nodes,
    shapes: orderedShapes,
  };
  const compact = JSON.stringify(payload) + '\n';
  const bytes = Buffer.byteLength(compact, 'utf8');
  if (bytes > MAX_OUTPUT_BYTES) {
    throw new Error(`生成资产超过 64 KiB 上限: ${bytes} bytes`);
  }
  return { compact, bytes, nodeCount: nodes.length, shapeCount, frameCount, sourceSha256 };
}

const isCheck = process.argv.includes('--check');
const result = buildCompactJson();

if (isCheck) {
  if (!fs.existsSync(outputPath)) {
    console.error(`[badges] 缺少资产文件: ${outputPath}`);
    process.exit(1);
  }
  const existing = fs.readFileSync(outputPath, 'utf8');
  if (existing !== result.compact) {
    console.error('[badges] assets/leaderboard/catalog.json 与 Console catalog.ts 不同步，请重新运行 export_leaderboard_badges.mjs');
    process.exit(1);
  }
  console.log(
    `[badges] CHECK OK: ${result.nodeCount} nodes, ${result.shapeCount} shapes, ${result.frameCount} frames, ${result.bytes} bytes (sha256:${result.sourceSha256.slice(0, 12)})`,
  );
} else {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, result.compact, 'utf8');
  console.log(
    `[badges] GENERATED: ${outputPath} (${result.nodeCount} nodes, ${result.shapeCount} shapes, ${result.frameCount} frames, ${result.bytes} bytes)`,
  );
}
