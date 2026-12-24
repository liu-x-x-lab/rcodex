import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ConsoleAssetEtagCache,
  matchesIfNoneMatch,
  preferredConsoleEncodings,
} from "./console-asset-encoding.js";
import { compressConsoleAssets } from "../scripts/compress-console-assets.mjs";

test("Console 编码协商尊重质量权重并在同权重时优先 Brotli", () => {
  assert.deepEqual(preferredConsoleEncodings("gzip, deflate, br"), ["br", "gzip"]);
  assert.deepEqual(preferredConsoleEncodings("br;q=0.4, gzip;q=0.8"), ["gzip", "br"]);
  assert.deepEqual(preferredConsoleEncodings("*;q=0.5, br;q=0"), ["gzip"]);
  assert.deepEqual(preferredConsoleEncodings("identity"), []);
});

test("Console ETag 基于实体内容且文件指纹变化后失效", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-etag-"));
  const assetPath = path.join(tempDir, "app.js");
  const cache = new ConsoleAssetEtagCache();
  try {
    await fs.writeFile(assetPath, "const value = 1;\n");
    const firstStats = await fs.stat(assetPath);
    const first = await cache.get(assetPath, firstStats);
    const cached = await cache.get(assetPath, firstStats);
    assert.equal(cached, first);
    assert.match(first, /^"sha256-[A-Za-z0-9_-]+"$/);

    await fs.writeFile(assetPath, "const value = 2;\n");
    // 同长度快速覆写可能落在同一文件系统时钟刻度，显式满足“指纹变化”的前置条件。
    await fs.utimes(assetPath, firstStats.atime, new Date(firstStats.mtimeMs + 1_000));
    const secondStats = await fs.stat(assetPath);
    assert.notEqual(secondStats.mtimeMs, firstStats.mtimeMs);
    const second = await cache.get(assetPath, secondStats);
    assert.notEqual(second, first);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("If-None-Match 支持实体列表、弱比较和通配符", () => {
  const etag = '"sha256-example"';
  assert.equal(matchesIfNoneMatch(etag, etag), true);
  assert.equal(matchesIfNoneMatch(`"other", W/${etag}`, etag), true);
  assert.equal(matchesIfNoneMatch("*", etag), true);
  assert.equal(matchesIfNoneMatch('"other"', etag), false);
});

test("Console 构建预压缩只保留有收益的文本旁路文件", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-compress-"));
  try {
    const largePath = path.join(tempDir, "app.js");
    const smallPath = path.join(tempDir, "small.css");
    const randomPath = path.join(tempDir, "random.txt");
    const imagePath = path.join(tempDir, "image.png");
    await fs.writeFile(largePath, "const rcodex = 'console';\n".repeat(2_000));
    await fs.writeFile(smallPath, "body{}\n");
    await fs.writeFile(randomPath, randomBytes(8_192));
    await fs.writeFile(imagePath, Buffer.alloc(8_192, 1));
    await fs.writeFile(`${smallPath}.br`, "stale");
    await fs.writeFile(`${imagePath}.gz`, "stale");

    const report = await compressConsoleAssets(tempDir);

    assert.ok((await fs.stat(`${largePath}.br`)).size < (await fs.stat(largePath)).size);
    assert.ok((await fs.stat(`${largePath}.gz`)).size < (await fs.stat(largePath)).size);
    await assert.rejects(fs.stat(`${smallPath}.br`), { code: "ENOENT" });
    await assert.rejects(fs.stat(`${smallPath}.gz`), { code: "ENOENT" });
    await assert.rejects(fs.stat(`${randomPath}.br`), { code: "ENOENT" });
    await assert.rejects(fs.stat(`${randomPath}.gz`), { code: "ENOENT" });
    await assert.rejects(fs.stat(`${imagePath}.br`), { code: "ENOENT" });
    await assert.rejects(fs.stat(`${imagePath}.gz`), { code: "ENOENT" });
    assert.equal(report.sourceFileCount, 4);
    assert.equal(report.brotliFileCount, 1);
    assert.equal(report.gzipFileCount, 1);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("预压缩重复运行保留新侧车，独立重建缺失及过期版本", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "console-compress-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "chunk.js");
  await fs.writeFile(file, "let hello = 1;\n".repeat(500));
  const report = await compressConsoleAssets(dir);
  const before = await fs.stat(file + ".br");
  await fs.rm(file + ".gz");
  assert.deepEqual(await compressConsoleAssets(dir), report);
  assert.equal((await fs.stat(file + ".br")).mtimeMs, before.mtimeMs);
  await fs.utimes(file + ".br", 1, 1);
  await fs.writeFile(path.join(dir, "orphan.js.gz"), "stale");
  await compressConsoleAssets(dir);
  assert.ok((await fs.stat(file + ".br")).mtimeMs > 1000);
  await assert.rejects(fs.stat(path.join(dir, "orphan.js.gz")), { code: "ENOENT" });
});
