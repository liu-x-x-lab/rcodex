import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { handleBotGroupFileRoute } from "./botgroup/botgroup-files.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { imageMetadata, ThumbnailQueue } from "./image-thumbnail-service.js";
import { piImageHeader } from "./pi-agent-image-header.js";
import { handleTaskBotFileRoute } from "./taskbot-files.js";
import type { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

async function fixture(t: test.TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "thumbnail-")));
  const workspace = path.join(root, "workspace");
  await fs.mkdir(workspace);
  const bots = new TaskBotStore(root);
  await bots.ensureRoot();
  await bots.createBot({ id: "artist", name: "画师", provider: "codex", workspacePath: workspace });
  const groups = new BotGroupStore(root);
  await groups.createGroup({ id: "artists", name: "画室", members: [{ botId: "artist", role: "lead" }] });
  const groupDir = await groups.ensureGroupWorkspace("artists");
  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url!, "http://localhost");
    const input = { req, res, pathname, searchParams, method: req.method!, authorized: !searchParams.has("guest"),
      allowedFilesystemRoots: [workspace] };
    if (await handleTaskBotFileRoute({ ...input, service: { store: bots } as TaskBotService })) return;
    if (await handleBotGroupFileRoute({ ...input, service: { store: groups } as BotGroupService })) return;
    res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await fs.rm(root, { force: true, recursive: true });
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const bot = base + "/taskbots/artist/files", group = base + "/botgroups/artists/files";
  const url = (name: string, endpoint = bot) =>
    endpoint + "/download?inline=1&variant=thumb&scope=workspace&path=" + encodeURIComponent(name);
  return { root, workspace, groupDir, groups, bot, group, url };
}

test("同图单飞、全局并发 2、等待 8，溢出、超时和编码失败均回落", async () => {
  const queue = new ThumbnailQueue(40);
  const gate = Promise.withResolvers<Buffer>();
  let calls = 0;
  const work = () => { calls++; return gate.promise; };
  const first = queue.run("first", work);
  assert.equal(first, queue.run("first", work));
  const second = queue.run("second", work);
  const waiting = Array.from({ length: 8 }, (_, i) => queue.run(String(i), work));
  assert.equal(await queue.run("overflow", work), undefined);
  assert.equal(calls, 2);
  assert.deepEqual(await Promise.all(waiting), Array(8).fill(undefined));
  gate.resolve(Buffer.from("ok"));
  await Promise.all([first, second]);
  assert.equal(await queue.run("error", async () => { throw new Error("ENOENT"); }), undefined);
  assert.equal((await queue.run("first", work))?.toString(), "ok");
  assert.equal(calls, 3);
});

test("小图与小 GIF 原样返回，像素炸弹、伪装图片、SVG、越界、软链均不转码", async t => {
  const { root, workspace, url, bot } = await fixture(t);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
  const bomb = Buffer.from(png);
  bomb.writeUInt32BE(9000, 16);
  bomb.writeUInt32BE(8000, 20);
  for (const [name, bytes] of Object.entries({ "small.png": png, "bomb.png": bomb, "small.gif": gif, "fake.jpg": png })) {
    await fs.writeFile(path.join(workspace, name), bytes);
    const r = await fetch(url(name));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-image-variant"), "original");
    assert.equal(r.headers.get("x-image-original-bytes"), String(bytes.length));
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  }
  const meta = await (await fetch(bot + "/resolve?href=small.gif")).json();
  assert.equal(meta.file.imageWidth, 1);
  assert.equal(meta.file.imageHeight, 1);
  assert.equal(meta.file.isAnimatedGif, false);
  await fs.writeFile(path.join(workspace, "x.svg"), "<svg/>");
  assert.equal((await fetch(url("x.svg"))).status, 415);
  assert.equal((await fetch(url("../x.png"))).status, 403);
  assert.equal((await fetch(url("small.png") + "&guest")).status, 401);
  await fs.symlink(path.join(workspace, "small.png"), path.join(workspace, "sym.png"));
  assert.equal((await fetch(url("sym.png"))).status, 403);
  const big = path.join(workspace, "big.png");
  await fs.writeFile(big, png);
  await fs.truncate(big, 25 * 1024 * 1024 + 1);
  const skipped = await fetch(url("big.png"), { method: "HEAD" });
  assert.equal(skipped.headers.get("x-image-variant"), "original");
  await assert.rejects(fs.stat(path.join(root, "cache")), { code: "ENOENT" });
});

test("真实 PNG/JPEG、大 GIF 首帧、只读票据、两档宽度、缓存复用和 304", async t => {
  try { execFileSync("ffmpeg", ["-version"]); }
  catch { t.skip("未安装 ffmpeg，跳过系统编码器联调"); return; }
  const { root, workspace, url, bot, groups, group, groupDir } = await fixture(t);
  // 模拟重启前已满的磁盘索引。稀疏文件无需实际分配 256 MiB。
  const stale = path.join(root, "cache/image-thumbs/00", "0".repeat(64) + ".webp");
  await fs.mkdir(path.dirname(stale), { recursive: true, mode: 0o700 });
  await fs.writeFile(stale, "");
  await fs.truncate(stale, 256 * 1024 * 1024);
  for (const ext of ["png", "jpg", "gif"]) {
    const name = "test." + ext;
    const file = path.join(ext === "jpg" ? groupDir : workspace, name);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=900x450:rate=1",
      "-frames:v", ext === "gif" ? "2" : "1", "-threads", "1", file]);
    if (ext === "gif") {
      assert.equal((await imageMetadata(file)).isAnimatedGif, true);
      await fs.appendFile(file, Buffer.alloc(512 * 1024));
    }
    const endpoint = ext === "jpg" ? group : bot;
    const info = await (await fetch(endpoint + "/resolve?href=" + name)).json();
    assert.equal(info.file.imageWidth, 900);
    assert.equal(info.file.imageHeight, 450);
    const uri = url(name, endpoint);
    const response = await fetch(uri + "&w=360");
    assert.equal(response.headers.get("x-image-variant"), "thumb", ext);
    assert.equal(response.headers.get("cache-control"), "private, no-cache");
    assert.equal(response.headers.get("x-image-width"), "900");
    assert.equal(response.headers.get("x-image-original-mime"), ext === "jpg" ? "image/jpeg" : "image/" + ext);
    const etag = response.headers.get("etag")!;
    assert.match(etag, /^"thumb-[a-f0-9]{24}"$/);
    const image = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(piImageHeader(image), { width: 360, height: 180, mimeType: "image/webp" });
    await assert.rejects(fs.stat(stale), { code: "ENOENT" });
    const head = await fetch(uri + "&w=1", { method: "HEAD" });
    assert.equal(head.headers.get("etag"), etag);
    assert.equal(head.headers.get("content-length"), String(image.length));
    const cached = await fetch(uri + "&w=360", { headers: { "If-None-Match": etag } });
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get("x-image-variant"), "thumb");
    const large = await fetch(uri + "&w=4096");
    assert.equal(piImageHeader(Buffer.from(await large.arrayBuffer()))?.width, 720);
    if (ext !== "png") continue;
    const href = pathToFileURL(file).href;
    await groups.appendMessage("artists", { senderType: "bot", senderName: "画师", kind: "chat", content: "![图](" + href + ")" });
    const ref = await (await fetch(group + "/resolve?href=" + encodeURIComponent(href))).json();
    assert.equal(ref.file.imageWidth, 900);
    assert(ref.file.fileToken);
    const tokenUrl = group + "/download?inline=1&variant=thumb&w=360&fileToken=" + encodeURIComponent(ref.file.fileToken);
    const referenced = await fetch(tokenUrl);
    assert.equal(referenced.headers.get("x-rcodex-file-readonly"), "1");
    assert.equal(referenced.headers.get("etag"), etag);
    assert.deepEqual(Buffer.from(await referenced.arrayBuffer()), image);
    await fs.appendFile(file, "x");
    assert.notEqual((await fetch(tokenUrl)).status, 200);
    assert.notEqual((await fetch(uri + "&w=360", { method: "HEAD" })).headers.get("etag"), etag);
  }
  const dir = path.join(root, "cache/image-thumbs");
  const files = (await fs.readdir(dir, { recursive: true })).filter(f => f.endsWith(".webp"));
  assert.equal(files.length, 7);
  if (process.platform !== "win32") assert.equal((await fs.stat(path.join(dir, files[0]))).mode & 0o777, 0o600);
});

test("独立进程无编码器、失败或 5 秒超时，均保留原图标头并清理临时文件", { skip: process.platform === "win32" }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "thumb-fallback-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const input = path.join(root, "source.png");
  const png = Buffer.alloc(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(600, 20);
  await fs.writeFile(input, png);
  const code = `
    import { serveImageVariant } from "./src/image-thumbnail-service.ts";
    import fs from "node:fs/promises";
    import http from "node:http";
    import assert from "node:assert/strict";
    const handle = await fs.open(process.env.INPUT, "r");
    const res = new http.ServerResponse({method:"GET"});
    const sent = await serveImageVariant({}, res, new URLSearchParams("variant=thumb"), {
      handle, stats: await handle.stat(), absolutePath: process.env.INPUT,
    }, process.env.ROOT);
    await handle.close();
    assert.equal(sent, false);
    assert.equal(res.getHeader("X-Image-Variant"), "original");
    assert.equal(res.getHeader("X-Image-Width"), 1200);
  `;
  const check = () => execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code],
    { env: { PATH: root, INPUT: input, ROOT: root, TMPDIR: root }, timeout: 12000 });
  check();
  for (const command of ["exit 1", "exec /bin/sleep 15"]) {
    await fs.writeFile(path.join(root, "ffmpeg"), '#!/bin/sh\n[ "$1" = "-version" ] && exit 0\n' + command, { mode: 0o700 });
    const start = Date.now();
    check();
    if (command.startsWith("exec")) assert(Date.now() - start >= 4500);
  }
  const files = await fs.readdir(path.join(root, "cache"), { recursive: true });
  assert(!files.some(name => name.includes(".tmp")));
});
