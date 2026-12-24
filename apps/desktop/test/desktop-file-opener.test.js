import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DesktopFileOpenCache } from "../src/desktop-file-open-cache.js";
import { DesktopFileOpener } from "../src/desktop-file-opener.js";

const LOCAL_ORIGIN = "http://127.0.0.1:8787";
const REMOTE_ORIGIN = "https://gateway.example.test";
const RELAY_ORIGIN = "https://relay.rcodex.org/gw-0123456789abcdef";
const PROXY_ORIGIN = "http://127.0.0.1:48787/gw-0123456789abcdef";
const DEFAULT_REQUEST = {
  action: "default",
  downloadPath: "/botgroups/group-a/files/download?scope=deliverables&path=map.drawio",
  fileName: "map.drawio",
};

function downloadResponse({ fileName = "map.drawio", body = "<mxfile />", etag = '"rev-1"', headers, status = 200 } = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${fileName}"`,
      "content-length": String(body === null ? 0 : Buffer.byteLength(body)),
      etag,
      ...headers,
    },
  });
}

async function harness(testContext, { origin = REMOTE_ORIGIN, proxyOrigin = "", cacheOptions, respond } = {}) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "rcodex-desktop-open-")));
  testContext.after(() => fs.rm(home, { recursive: true, force: true }));
  const requests = [];
  const opened = [];
  const revealed = [];
  const state = { current: true };
  const context = {
    origin,
    proxyOrigin,
    isCurrent: () => state.current,
    getActiveGateway: async () => ({ id: "gateway-a", origin }),
    fetch: (url, options) => {
      requests.push({ url, ...options });
      return respond?.(url, options) ?? downloadResponse();
    },
  };
  const opener = new DesktopFileOpener({
    cache: new DesktopFileOpenCache({ home, ...cacheOptions }),
    shell: {
      async openPath(file) {
        opened.push(file);
        return "";
      },
      showItemInFolder(file) {
        revealed.push(file);
      },
    },
  });
  return {
    home, opened, revealed, requests, state,
    root: path.join(home, ".rcodex", "desktop", "open-cache"),
    open: (input = {}, token = "session-token") => opener.openRemoteOrLocalFile({ ...DEFAULT_REQUEST, ...input }, token, context),
  };
}

test("阻断可执行、脚本、快捷方式和 HTML/SVG，含大小写、双后缀与浏览器复合后缀", async (testContext) => {
  const runtime = await harness(testContext);
  const names = [
    "demo.applescript", "demo.scpt", "demo.terminal", "demo.webloc", "demo.lnk", "demo.url", "demo.hta",
    "demo.html", "demo.sh", "demo.command", "demo.exe", "demo.APP", "demo.desktop", "demo.svg",
    "demo.Exe.drawio", "demo.drawio.svg", "demo.htｍl.txt", "demo.js.pdf", "demo.ｅｘｅ",
  ];
  for (const fileName of names) {
    const result = await runtime.open({ fileName });
    assert.equal(result.code, "desktop_file_unsafe_type", fileName);
  }
  assert.equal((await runtime.open({ downloadPath: "/sessions/run-1/files/download?path=demo.sh" })).code, "desktop_file_unsafe_type");
  assert.equal(runtime.requests.length, 0);
  assert.deepEqual(runtime.opened, []);
});

test("阻断非下载路由、任意主机、双编码、路径穿越和带鉴权参数的地址", async (testContext) => {
  const runtime = await harness(testContext);
  const invalidPaths = [
    "https://other.example.test/botgroups/group-a/files/download?path=map.drawio",
    "//other.example.test/botgroups/group-a/files/download?path=map.drawio",
    "/botgroups/group-a/files/content?path=map.drawio",
    "/api/botgroups/%2e%2e/files/download?path=map.drawio",
    "/botgroups/group-a/files/download?path=%252e%252e%252fmap.drawio",
    "/sessions/run-1/files/download?path=dir%5C..%5Cmap.drawio",
    "/botgroups/group-a/files/download?scope=external&path=map.drawio",
    "/botgroups/group-a/files/download?path=map.drawio&token=token",
    "/botgroups/group-a/files/download?path=map.drawio&path=other.drawio",
    "/nodes/node-a/api/nodes/node-b/api/workspace/files/download?path=map.drawio",
    "/workspace/files/download?workspacePath=%2Ftmp&path=%2Fmap.drawio",
    "/workspace/files/download?path=map.drawio",
  ];
  for (const downloadPath of invalidPaths) {
    assert.equal((await runtime.open({ downloadPath })).code, "desktop_file_invalid_download_path", downloadPath);
  }
  assert.equal(runtime.requests.length, 0);
  assert.deepEqual(runtime.opened, []);
});

test("本机文件须匹配同一鉴权下载的强指纹，只有纯回环直连才能直接打开", async (testContext) => {
  let etag;
  const bytes = Buffer.from("<mxfile />");
  const runtime = await harness(testContext, {
    origin: LOCAL_ORIGIN,
    respond: (_url, options) => options.method === "HEAD"
      ? downloadResponse({ body: null, etag, headers: { "content-length": String(bytes.length) } })
      : downloadResponse({ body: bytes, etag }),
  });
  const localHintPath = path.join(runtime.home, "map.drawio");
  await fs.writeFile(localHintPath, bytes);
  const stats = await fs.stat(localHintPath);
  const signature = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
  etag = `"${createHash("sha256").update(signature).digest("hex")}"`;

  const direct = await runtime.open({ localHintPath });
  assert.deepEqual(direct, { ok: true, openedPath: localHintPath, source: "local" });
  assert.equal(runtime.requests[0].method, "HEAD");
  assert.equal(runtime.requests[0].headers.authorization, "Bearer session-token");
  assert.equal(runtime.requests[0].credentials, "include");
  assert.equal(runtime.requests[0].redirect, "error");
  assert.equal(runtime.requests[0].url, `${LOCAL_ORIGIN}${DEFAULT_REQUEST.downloadPath}`);

  etag = '"different-file"';
  const unmatched = await runtime.open({ localHintPath });
  assert.equal(unmatched.source, "cached-download");
  assert.notEqual(unmatched.openedPath, localHintPath);
  assert.deepEqual(runtime.requests.map((request) => request.method), ["HEAD", "HEAD", "GET"]);
});

test("远端、远程节点、只读和群外票据均忽略本机路径，按受控路由下载", async (testContext) => {
  const remote = await harness(testContext);
  const local = await harness(testContext, { origin: LOCAL_ORIGIN });
  const localHintPath = path.join(local.home, "map.drawio");
  await fs.writeFile(localHintPath, "本机内容");
  const cases = [
    [remote, "/api/sessions/agent-1/files/download?path=map.drawio", "/sessions/agent-1/files/download?path=map.drawio", false],
    [local, "/nodes/node-a/api/workspace/files/download?path=map.drawio&workspacePath=%2Fproject", "/nodes/node-a/api/filesystem/download?path=map.drawio&workspacePath=%2Fproject", false],
    [local, DEFAULT_REQUEST.downloadPath, DEFAULT_REQUEST.downloadPath, true],
    [local, "/botgroups/group-a/files/download?fileToken=bgr_v1.example.signature", "/botgroups/group-a/files/download?fileToken=bgr_v1.example.signature", false],
  ];
  for (const [runtime, downloadPath, upstream, readonly] of cases) {
    const result = await runtime.open({ downloadPath, localHintPath, readonly });
    assert.equal(result.source, "cached-download");
    assert.equal(path.dirname(path.dirname(result.openedPath)), runtime.root);
    assert.equal((await fs.stat(result.openedPath)).mode & 0o222, 0);
    assert.equal(await fs.readFile(result.openedPath, "utf8"), "<mxfile />");
    assert.equal(new URL(runtime.requests.at(-1).url).pathname + new URL(runtime.requests.at(-1).url).search, upstream);
  }
  assert.equal([...local.requests, ...remote.requests].every((request) => request.method === "GET"), true);
  assert.equal(await fs.readFile(localHintPath, "utf8"), "本机内容");
});

test("Relay/P2P 使用当前代理前缀、Range 与 If-Match，缓存在本机后才唤起", async (testContext) => {
  const totalBytes = 2 * 1024 * 1024 + 12;
  const content = Buffer.alloc(totalBytes, "a");
  const runtime = await harness(testContext, {
    origin: RELAY_ORIGIN,
    proxyOrigin: PROXY_ORIGIN,
    respond: (_url, options) => {
      const [, start, requestedEnd] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.range).map(Number);
      const end = Math.min(requestedEnd, totalBytes - 1);
      return downloadResponse({
        body: content.subarray(start, end + 1), status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${totalBytes}` },
      });
    },
  });
  const result = await runtime.open();
  assert.equal(result.source, "cached-download");
  assert.deepEqual(runtime.opened, [result.openedPath]);
  assert.equal((await fs.stat(result.openedPath)).mode & 0o222, 0);
  assert.deepEqual(await fs.readFile(result.openedPath), content);
  assert.equal(runtime.requests.length, 2);
  assert.equal(runtime.requests[0].url, `${PROXY_ORIGIN}${DEFAULT_REQUEST.downloadPath}`);
  assert.equal(runtime.requests[0].headers.range, "bytes=0-2097151");
  assert.equal(runtime.requests[1].headers.range, "bytes=2097152-4194303");
  assert.equal(runtime.requests[1].headers["if-match"], '"rev-1"');
});

test("Relay 分段版本变化时清除部分文件，空文件在同一 ETag 下可定位", async (testContext) => {
  const total = 2 * 1024 * 1024 + 1;
  const changed = await harness(testContext, {
    origin: RELAY_ORIGIN, proxyOrigin: PROXY_ORIGIN,
    respond: (_url, options) => options.headers["if-match"]
      ? downloadResponse({ status: 206, etag: '"rev-2"', body: "z", headers: { "content-range": `bytes ${total - 1}-${total - 1}/${total}` } })
      : downloadResponse({ status: 206, body: Buffer.alloc(total - 1), headers: { "content-range": `bytes 0-${total - 2}/${total}` } }),
  });
  assert.equal((await changed.open()).code, "desktop_file_changed");
  assert.deepEqual(await fs.readdir(changed.root), []);
  assert.deepEqual(changed.opened, []);

  const empty = await harness(testContext, {
    origin: RELAY_ORIGIN, proxyOrigin: PROXY_ORIGIN,
    respond: (_url, options) => options.headers.range
      ? downloadResponse({ status: 416, body: null, headers: { "content-range": "bytes */0" } })
      : downloadResponse({ body: null }),
  });
  const reveal = await empty.open({ action: "reveal" });
  assert.equal(reveal.source, "cached-download");
  assert.deepEqual(empty.revealed, [reveal.openedPath]);
  assert.equal((await fs.stat(reveal.openedPath)).size, 0);
  assert.equal(empty.requests[1].headers["if-match"], '"rev-1"');
});

test("响应文件名、MIME 和伪装的二进制或文档不得绕过拦截；SVG 只允许定位", async (testContext) => {
  let responseOptions = { fileName: "map.exe.pdf" };
  const runtime = await harness(testContext, { respond: () => downloadResponse(responseOptions) });
  for (const options of [responseOptions,
    { headers: { "content-disposition": "attachment; filename=map.drawio; filename*=UTF-8''map.drawio.svg" } },
    { headers: { "content-type": "text/html; charset=utf-8" } },
    { body: Buffer.from([0x7f, 0x45, 0x4c, 0x46]) },
    { body: "<?xml version='1.0'?><!-- dummy --><svg></svg>" },
  ]) {
    responseOptions = options;
    assert.equal((await runtime.open()).code, "desktop_file_unsafe_type");
    assert.deepEqual(runtime.opened, []);
  }
  responseOptions = { fileName: "map.drawio.svg", body: "<svg/>" };
  const reveal = await runtime.open({ action: "reveal", fileName: "map.drawio.svg" });
  assert.equal(reveal.source, "cached-download");
  assert.deepEqual(runtime.revealed, [reveal.openedPath]);
  responseOptions = { body: "<mxfile />", fileName: "map.drawio.xml" };
  assert.equal((await runtime.open({ fileName: "map.drawio.xml" })).ok, true);
});

test("缓存重新鉴权后复用强 ETag，按 LRU 回收并拒绝 Content-Length 或流式超限", async (testContext) => {
  let oversize = false;
  const runtime = await harness(testContext, {
    cacheOptions: { maxFileBytes: 5, maxCacheBytes: 8 },
    respond: (url) => oversize
      ? new Response("123456", { headers: { "content-disposition": "attachment; filename=map.drawio" } })
      : downloadResponse({ fileName: new URL(url).searchParams.get("path"), body: "map!" }),
  });
  const open = (name) => runtime.open({ downloadPath: `/botgroups/group-a/files/download?path=${name}.drawio` });
  const first = await open("first");
  const oldest = await open("oldest");
  const past = new Date(1000);
  await fs.utimes(path.dirname(oldest.openedPath), past, past);
  const reused = await open("first");
  const third = await open("third");
  assert.equal(reused.openedPath, first.openedPath);
  assert.equal(await fs.readFile(third.openedPath, "utf8"), "map!");
  await assert.rejects(fs.stat(oldest.openedPath), { code: "ENOENT" });
  assert.equal((await fs.readdir(runtime.root)).length, 2);
  assert.equal(runtime.requests.length, 4);

  oversize = true;
  assert.equal((await open("large")).code, "desktop_file_too_large");
  assert.equal(runtime.opened.length, 4);
  const announced = await harness(testContext, {
    respond: () => downloadResponse({ headers: { "content-length": String(100 * 1024 * 1024 + 1) } }),
  });
  assert.equal((await announced.open()).code, "desktop_file_too_large");
  await assert.rejects(fs.stat(announced.root), { code: "ENOENT" });
});

test("缓存不跟随目录软链，空间切换与并发请求不会唤起文件", async (testContext) => {
  const linked = await harness(testContext);
  const outside = path.join(linked.home, "other-directory");
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(linked.home, ".rcodex"), process.platform === "win32" ? "junction" : "dir");
  assert.equal((await linked.open()).code, "desktop_file_cache_failed");
  assert.deepEqual(await fs.readdir(outside), []);

  const response = Promise.withResolvers();
  const requested = Promise.withResolvers();
  const runtime = await harness(testContext, {
    respond: () => {
      requested.resolve();
      return response.promise;
    },
  });
  const pending = runtime.open();
  await requested.promise;
  assert.equal((await runtime.open()).code, "desktop_file_busy");
  runtime.state.current = false;
  response.resolve(downloadResponse());
  assert.equal((await pending).code, "desktop_file_stale");
  assert.deepEqual(runtime.opened, []);
  await assert.rejects(fs.stat(runtime.root), { code: "ENOENT" });
});
