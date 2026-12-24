import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  detectAvatarMediaFormat,
  handleTaskBotAvatarMediaRoute,
  saveTaskBotAvatarMedia,
} from "./taskbot-avatar-media.js";
import { TASKBOT_PRESET_AVATARS } from "./taskbot-preset-avatars.js";
import { defaultAvatarForBot, parseTaskBotAvatar } from "./taskbot-types.js";

function makePngBuffer(): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("0000000dIHDRmockpngbody", "ascii"),
  ]);
}

function makeGifBuffer(): Buffer {
  return Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!", "binary");
}

function makeMp4Buffer(): Buffer {
  return Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypisom\x00\x00\x02\x00isommp41", "binary"),
    Buffer.from("0123456789abcdef".repeat(4), "ascii"),
  ]);
}

test("detectAvatarMediaFormat 精确识别 PNG / GIF / MP4 / WebM 并拒绝 SVG", () => {
  assert.equal(detectAvatarMediaFormat(makePngBuffer())?.mimeType, "image/png");
  assert.equal(detectAvatarMediaFormat(makeGifBuffer())?.mimeType, "image/gif");
  assert.equal(detectAvatarMediaFormat(makeMp4Buffer())?.mediaKind, "video");

  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16, 0x01)]);
  assert.equal(detectAvatarMediaFormat(webm)?.mimeType, "video/webm");

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "utf8");
  assert.equal(detectAvatarMediaFormat(svg), undefined);
});

test("saveTaskBotAvatarMedia 支持 GIF 与小视频+封面落盘去重，并拒绝非法格式", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-avatar-media-"));
  try {
    const gifRes1 = await saveTaskBotAvatarMedia(tmpDir, {
      dataBase64: `data:image/gif;base64,${makeGifBuffer().toString("base64")}`,
    });
    const gifRes2 = await saveTaskBotAvatarMedia(tmpDir, {
      dataBase64: makeGifBuffer().toString("base64"),
    });
    assert.equal(gifRes1.mediaKind, "image");
    assert.equal(gifRes1.mimeType, "image/gif");
    assert.equal(gifRes1.mediaUrl, gifRes2.mediaUrl, "同内容头像应内容寻址去重");

    const videoRes = await saveTaskBotAvatarMedia(tmpDir, {
      dataBase64: `data:video/mp4;base64,${makeMp4Buffer().toString("base64")}`,
      posterBase64: `data:image/png;base64,${makePngBuffer().toString("base64")}`,
    });
    assert.equal(videoRes.mediaKind, "video");
    assert.equal(videoRes.mimeType, "video/mp4");
    assert.ok(videoRes.posterUrl?.endsWith(".png"));

    await assert.rejects(
      () => saveTaskBotAvatarMedia(tmpDir, {
        dataBase64: Buffer.from("<svg><script>x</script></svg>").toString("base64"),
      }),
      /仅支持/,
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("handleTaskBotAvatarMediaRoute 支持鉴权、HTTP 200、ETag 304 与视频 Range 206 分片响应", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-avatar-http-"));
  const mp4 = makeMp4Buffer();
  const saved = await saveTaskBotAvatarMedia(tmpDir, { dataBase64: mp4.toString("base64") });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const authorized = req.headers.authorization === "Bearer ok";
    const handled = await handleTaskBotAvatarMediaRoute({
      method: req.method || "GET",
      pathname: url.pathname,
      authorized,
      req,
      res,
      avatarsDir: tmpDir,
    });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    // 未认证返回 401
    const unauth = await fetch(`http://127.0.0.1:${port}${saved.mediaUrl}`);
    assert.equal(unauth.status, 401);

    // 完整读取返回 200 与 ETag
    const full = await fetch(`http://127.0.0.1:${port}${saved.mediaUrl}`, {
      headers: { Authorization: "Bearer ok" },
    });
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-type"), "video/mp4");
    assert.equal(full.headers.get("accept-ranges"), "bytes");
    const etag = full.headers.get("etag") || "";
    assert.ok(etag);
    const fullBuf = Buffer.from(await full.arrayBuffer());
    assert.deepEqual(fullBuf, mp4);

    // If-None-Match 命中 304
    const notMod = await fetch(`http://127.0.0.1:${port}${saved.mediaUrl}`, {
      headers: { Authorization: "Bearer ok", "If-None-Match": etag },
    });
    assert.equal(notMod.status, 304);

    // Range 分片返回 206
    const partial = await fetch(`http://127.0.0.1:${port}${saved.mediaUrl}`, {
      headers: { Authorization: "Bearer ok", Range: "bytes=0-15" },
    });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("content-range"), `bytes 0-15/${mp4.length}`);
    const partBuf = Buffer.from(await partial.arrayBuffer());
    assert.deepEqual(partBuf, mp4.subarray(0, 16));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("parseTaskBotAvatar 校验受管媒体路径并支持清空恢复默认形象", () => {
  const base = defaultAvatarForBot("demo-bot");
  const withVideo = parseTaskBotAvatar(
    {
      mediaUrl: "/taskbots/avatars/av-1234567890abcdef1234.mp4",
      mediaKind: "video",
      posterUrl: "/taskbots/avatars/av-abcdef1234567890abcd.webp",
    },
    base,
  );
  assert.equal(withVideo.mediaUrl, "/taskbots/avatars/av-1234567890abcdef1234.mp4");
  assert.equal(withVideo.mediaKind, "video");
  assert.equal(withVideo.posterUrl, "/taskbots/avatars/av-abcdef1234567890abcd.webp");

  // 拒绝任意外部 URL 或路径穿越
  const malicious = parseTaskBotAvatar({ mediaUrl: "https://evil.example/a.gif" }, base);
  assert.equal(malicious.mediaUrl, undefined);

  // 支持显式 null 清空恢复默认
  const cleared = parseTaskBotAvatar({ mediaUrl: null }, withVideo);
  assert.equal(cleared.mediaUrl, undefined);
  assert.equal(cleared.posterUrl, undefined);
});

test("handleTaskBotAvatarMediaRoute 支持回退读取内置预设拟人头像并校验 16 款预设清单", async () => {
  assert.equal(TASKBOT_PRESET_AVATARS.length, 16);
  const base = defaultAvatarForBot("pm-director");
  for (const preset of TASKBOT_PRESET_AVATARS) {
    const parsed = parseTaskBotAvatar(
      { mediaUrl: preset.mediaUrl, mediaKind: preset.mediaKind },
      base,
    );
    assert.equal(parsed.mediaUrl, preset.mediaUrl);
    assert.equal(parsed.mediaKind, "image");
  }

  const userDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-avatar-user-"));
  const presetDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-avatar-preset-"));
  const webpMock = Buffer.concat([
    Buffer.from("RIFF", "ascii"),
    Buffer.from([0x12, 0x00, 0x00, 0x00]),
    Buffer.from("WEBP", "ascii"),
    Buffer.from("VP8 mockpresetavatar", "ascii"),
  ]);
  await fs.writeFile(path.join(presetDir, "preset-pm.webp"), webpMock);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const handled = await handleTaskBotAvatarMediaRoute({
      method: req.method || "GET",
      pathname: url.pathname,
      authorized: req.headers.authorization === "Bearer ok",
      req,
      res,
      avatarsDir: userDir,
      presetAvatarsDir: presetDir,
    });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    const hit = await fetch(`http://127.0.0.1:${port}/taskbots/avatars/preset-pm.webp`, {
      headers: { Authorization: "Bearer ok" },
    });
    assert.equal(hit.status, 200);
    assert.equal(hit.headers.get("content-type"), "image/webp");
    assert.deepEqual(Buffer.from(await hit.arrayBuffer()), webpMock);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(userDir, { recursive: true, force: true });
    await fs.rm(presetDir, { recursive: true, force: true });
  }
});
