import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { brotliCompress, gzip } from "node:zlib";
import { promisify } from "node:util";
import { ConsoleAssetEtagCache } from "./console-asset-encoding.js";
import { serveConsoleAsset, serveConsoleV2Asset, servePrimaryConsoleAsset } from "./console-static.js";

let server: http.Server;
let baseUrl = "";
const testModulePath = new URL("./console-assets/vendor/test-module.mjs", import.meta.url);
const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

async function startAssetServer(assetsDir: string): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const etagCache = new ConsoleAssetEtagCache();
  const assetServer = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (await serveConsoleAsset(req, res, pathname, { assetsDir, etagCache })) {
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve) => {
    assetServer.listen(0, "127.0.0.1", resolve);
  });
  const address = assetServer.address();
  assert.ok(address && typeof address !== "string");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      assetServer.close((error) => error ? reject(error) : resolve());
    }),
  };
}

before(async () => {
  await fs.writeFile(testModulePath, "export const ready = true;\n");
  server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (await serveConsoleAsset(req, res, pathname)) {
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  await fs.rm(testModulePath, { force: true });
});

test("Console HTML 禁止存储但保留校验能力且普通资源保持短缓存", async () => {
  const htmlResponse = await fetch(`${baseUrl}/console/`);
  assert.equal(htmlResponse.status, 200);
  assert.equal(htmlResponse.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(htmlResponse.headers.get("cache-control"), "no-store");
  const etag = htmlResponse.headers.get("etag");
  assert.ok(etag);
  await htmlResponse.arrayBuffer();

  // 未变化的 HTML 走 304，避免每次完整下载。
  const revalidated = await fetch(`${baseUrl}/console/`, { headers: { "If-None-Match": etag } });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.headers.get("cache-control"), "no-store");

  const cssResponse = await fetch(`${baseUrl}/console/console.css`);
  assert.equal(cssResponse.status, 200);
  assert.equal(cssResponse.headers.get("cache-control"), "public, max-age=300");
});

test("会话背景直接以 WebP 提供并保留实体缓存", async () => {
  const license = await fetch(`${baseUrl}/console/OpenClaw-background-LICENSE.txt`);
  assert.equal(license.status, 200);
  assert.match(await license.text(), /Copyright \(c\) 2026 OpenClaw Foundation/);
  for (const name of ["claw-light", "claw-dark"]) {
    const url = `${baseUrl}/console/${name}.webp`;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/webp");
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(8, 12).toString(), "WEBP");
    assert.equal((await fetch(url, { headers: { "If-None-Match": response.headers.get("etag")! } })).status, 304);
  }
});

test("Console 尾部斜杠重定向到可复用相对资源的规范地址", async () => {
  const response = await fetch(`${baseUrl}/console/`, {
    redirect: "manual",
  });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/console");
});

test("Console vendor 字体使用正确 MIME 与长期 immutable 缓存", async () => {
  const cssResponse = await fetch(`${baseUrl}/console/vendor/inter-5.2.8/wght.css`);
  assert.equal(cssResponse.status, 200);
  assert.equal(cssResponse.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(
    cssResponse.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );

  const fontResponse = await fetch(
    `${baseUrl}/console/vendor/inter-5.2.8/files/inter-latin-wght-normal.woff2`,
  );
  assert.equal(fontResponse.status, 200);
  assert.equal(fontResponse.headers.get("content-type"), "font/woff2");
  assert.equal(
    fontResponse.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );
  assert.ok(Number(fontResponse.headers.get("content-length")) > 20_000);
});

test("Console 代码阅读器 ESM bundle 使用 JavaScript MIME", async () => {
  const response = await fetch(`${baseUrl}/console/vendor/test-module.mjs`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("Console 静态资源协商 Brotli、gzip 与 identity 实体", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-static-"));
  const content = Buffer.from("console static payload\n".repeat(1_000));
  const assetPath = path.join(tempDir, "app.js");
  await fs.writeFile(assetPath, content);
  await fs.writeFile(`${assetPath}.br`, await brotliCompressAsync(content));
  await fs.writeFile(`${assetPath}.gz`, await gzipAsync(content));
  const testServer = await startAssetServer(tempDir);

  try {
    const brotliStats = await fs.stat(`${assetPath}.br`);
    const brotliResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "gzip, br" },
    });
    assert.equal(brotliResponse.status, 200);
    assert.equal(brotliResponse.headers.get("content-encoding"), "br");
    assert.equal(brotliResponse.headers.get("vary"), "Accept-Encoding");
    assert.equal(Number(brotliResponse.headers.get("content-length")), brotliStats.size);
    assert.equal(brotliResponse.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.ok(brotliResponse.headers.get("etag"));

    const gzipResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    assert.equal(gzipResponse.headers.get("content-encoding"), "gzip");
    assert.notEqual(gzipResponse.headers.get("etag"), brotliResponse.headers.get("etag"));

    const identityResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "identity" },
    });
    assert.equal(identityResponse.headers.get("content-encoding"), null);
    assert.equal(Number(identityResponse.headers.get("content-length")), content.length);
    assert.notEqual(identityResponse.headers.get("etag"), brotliResponse.headers.get("etag"));
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Console 条件请求返回 304，HEAD 只返回实体元数据", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-cache-"));
  const content = Buffer.from("cacheable payload\n".repeat(1_000));
  const assetPath = path.join(tempDir, "app.css");
  await fs.writeFile(assetPath, content);
  await fs.writeFile(`${assetPath}.br`, await brotliCompressAsync(content));
  const testServer = await startAssetServer(tempDir);

  try {
    const initial = await fetch(`${testServer.baseUrl}/console/app.css`, {
      headers: { "Accept-Encoding": "br" },
    });
    const etag = initial.headers.get("etag");
    assert.ok(etag);

    const cached = await fetch(`${testServer.baseUrl}/console/app.css`, {
      headers: {
        "Accept-Encoding": "br",
        "If-None-Match": etag,
      },
    });
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), "");
    assert.equal(cached.headers.get("content-length"), null);
    assert.equal(cached.headers.get("etag"), etag);

    const head = await fetch(`${testServer.baseUrl}/console/app.css`, {
      method: "HEAD",
      headers: { "Accept-Encoding": "br" },
    });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("content-encoding"), "br");
    assert.equal(Number(head.headers.get("content-length")), (await fs.stat(`${assetPath}.br`)).size);
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Console 压缩旁路文件不能通过 URL 直接访问", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-sidecar-"));
  const assetPath = path.join(tempDir, "app.js");
  await fs.writeFile(assetPath, "export const ready = true;\n");
  await fs.writeFile(`${assetPath}.br`, "private-sidecar");
  const testServer = await startAssetServer(tempDir);

  try {
    const response = await fetch(`${testServer.baseUrl}/console/app.js.br`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error, "console_asset_not_found");
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Gateway 协议声明 DeepSeek Harness Agent Preset 查询路由", async () => {
  const protocolSource = await fs.readFile(new URL("./routes/public-and-auth-routes.ts", import.meta.url), "utf8");
  const providerSource = await fs.readFile(new URL("./routes/provider-routes.ts", import.meta.url), "utf8");
  assert.match(protocolSource, /\/providers\/:id\/agent-presets/);
  assert.match(providerSource, /deepseekHarnessClient\.listAgentPresets\(provider\)/);
});

test("Gateway 协议声明 Provider 独立额度路由并保留旧额度接口", async () => {
  const protocolSource = await fs.readFile(new URL("./routes/public-and-auth-routes.ts", import.meta.url), "utf8");
  const providerSource = await fs.readFile(new URL("./routes/provider-routes.ts", import.meta.url), "utf8");
  assert.match(protocolSource, /"\/providers\/:id\/usage"/);
  assert.match(providerSource, /resolveProviderUsageRequest\(/);
  assert.match(providerSource, /pathname === "\/provider\/usage"/);
  assert.match(providerSource, /legacyProviderUsageService\.getSnapshot\(forceRefresh\)/);
});

test("Gateway 接入受保护的统一扩展中心路由并保留 Codex 兼容接口", async () => {
  const httpUtilsSource = await fs.readFile(new URL("./routes/gateway-http-utils.ts", import.meta.url), "utf8");
  const platformSource = await fs.readFile(new URL("./routes/platform-routes.ts", import.meta.url), "utf8");
  const protocolSource = await fs.readFile(new URL("./routes/public-and-auth-routes.ts", import.meta.url), "utf8");
  assert.match(httpUtilsSource, /"\/extensions"/);
  assert.match(platformSource, /handleExtensionCenterRoute\(/);
  assert.match(protocolSource, /EXTENSION_CENTER_HTTP_ROUTES/);
  assert.match(protocolSource, /"\/codex\/extensions\/skills"/);
});

test("Gateway 兼容接口仍有当前 App 与 Console 消费者", async () => {
  const gatewaySource = [
    await fs.readFile(new URL("./routes/provider-routes.ts", import.meta.url), "utf8"),
    await fs.readFile(new URL("./routes/public-and-auth-routes.ts", import.meta.url), "utf8"),
  ].join("\n");
  const appWrapper = await fs.readFile(
    new URL("../../../apps/mobile/lib/services/gateway_api.dart", import.meta.url),
    "utf8",
  );
  assert.match(appWrapper, /extends protocol\.GatewayApi/);
  const api = new URL("../../../packages/rcodex_protocol/lib/services/gateway_api.dart", import.meta.url);
  const protocol = await fs.readFile(api, "utf8");
  const appApiSource = (await Promise.all(["runtime_configuration", "extensions", "provider_accounts"].map(async name => {
    const part = "gateway_api_" + name + ".dart";
    assert.ok(protocol.includes("part '" + part + "'"));
    return fs.readFile(new URL(part, api), "utf8");
  }))).join("\n");
  const consoleProviderSource = await fs.readFile(
    new URL("./console-assets/console-api-provider.js", import.meta.url),
    "utf8",
  );
  const consoleExtensionSource = await fs.readFile(
    new URL("./console-assets/console-extensions.js", import.meta.url),
    "utf8",
  );

  for (const route of [
    "/codex/provider-config",
    "/claude-code/config",
    "/codex/extensions/skills",
    "/codex/memory",
    "/codex/account-usage",
  ]) {
    assert.ok(
      gatewaySource.includes(route),
      `Gateway 缺少仍被当前客户端使用的兼容入口：${route}`,
    );
    assert.ok(
      appApiSource.includes(route),
      `App 已不再使用兼容入口，需重新评估是否可以删除：${route}`,
    );
  }

  assert.match(consoleProviderSource, /requestJson\("\/codex\/provider-config"\)/);
  assert.match(consoleProviderSource, /requestJson\("\/claude-code\/config"\)/);
  assert.match(consoleExtensionSource, /\/codex\/extensions\/skills/);
});

test("Console v2 静态托管支持规范斜杠重定向、哈希资源不可变缓存与路径穿越防护", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-v2-"));
  await fs.mkdir(path.join(tmpDir, "assets"), { recursive: true });
  await fs.writeFile(path.join(tmpDir, "index.html"), "<!doctype html><html><body>v2</body></html>");
  await fs.writeFile(path.join(tmpDir, "assets", "app-abc123.js"), "console.log('v2');");

  const v2Server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (await serveConsoleV2Asset(req, res, pathname, { assetsDir: tmpDir })) return;
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => v2Server.listen(0, "127.0.0.1", resolve));
  const address = v2Server.address();
  assert.ok(address && typeof address !== "string");
  const v2Base = `http://127.0.0.1:${address.port}`;

  try {
    const redirectResp = await fetch(`${v2Base}/console-v2`, { redirect: "manual" });
    assert.equal(redirectResp.status, 308);
    assert.equal(redirectResp.headers.get("location"), "/console-v2/");

    const htmlResp = await fetch(`${v2Base}/console-v2/`);
    assert.equal(htmlResp.status, 200);
    assert.equal(htmlResp.headers.get("cache-control"), "no-store");
    assert.match(await htmlResp.text(), /<body>v2<\/body>/);
    const etag = htmlResp.headers.get("etag")!;
    assert.equal((await fetch(`${v2Base}/console-v2/`, { headers: { "If-None-Match": etag } })).status, 304);

    const jsResp = await fetch(`${v2Base}/console-v2/assets/app-abc123.js`);
    assert.equal(jsResp.status, 200);
    assert.equal(jsResp.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.match(await jsResp.text(), /console\.log/);

    const traversalResp = await fetch(`${v2Base}/console-v2/..%2Fpackage.json`);
    assert.equal(traversalResp.status, 404);
  } finally {
    await new Promise<void>((resolve) => v2Server.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Console v2 静态托管支持 .br/.gz 压缩协商、禁止直访旁路与 SPA 回退", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-v2-enc-"));
  await fs.mkdir(path.join(tmpDir, "assets"), { recursive: true });
  const jsBody = Buffer.from("export const consoleV2 = 'ok';\n".repeat(400));
  const jsPath = path.join(tmpDir, "assets", "index-hash123.js");
  await fs.writeFile(path.join(tmpDir, "index.html"), "<!doctype html><html><body>spa-v2</body></html>");
  await fs.writeFile(jsPath, jsBody);
  await fs.writeFile(`${jsPath}.br`, await brotliCompressAsync(jsBody));
  await fs.writeFile(`${jsPath}.gz`, await gzipAsync(jsBody));

  const v2Server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (await serveConsoleV2Asset(req, res, pathname, { assetsDir: tmpDir })) return;
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => v2Server.listen(0, "127.0.0.1", resolve));
  const address = v2Server.address();
  assert.ok(address && typeof address !== "string");
  const v2Base = `http://127.0.0.1:${address.port}`;

  try {
    const brResp = await fetch(`${v2Base}/console-v2/assets/index-hash123.js`, {
      headers: { "Accept-Encoding": "gzip, br" },
    });
    assert.equal(brResp.status, 200);
    assert.equal(brResp.headers.get("content-encoding"), "br");
    assert.equal(brResp.headers.get("cache-control"), "public, max-age=31536000, immutable");
    await brResp.arrayBuffer();

    const gzResp = await fetch(`${v2Base}/console-v2/assets/index-hash123.js`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    assert.equal(gzResp.status, 200);
    assert.equal(gzResp.headers.get("content-encoding"), "gzip");
    await gzResp.arrayBuffer();

    const sidecarResp = await fetch(`${v2Base}/console-v2/assets/index-hash123.js.br`);
    assert.equal(sidecarResp.status, 404);

    // 无扩展名子路由走 SPA 回退，缺失的带扩展名资源返回 404。
    const spaResp = await fetch(`${v2Base}/console-v2/sessions`);
    assert.equal(spaResp.status, 200);
    assert.equal(spaResp.headers.get("cache-control"), "no-store");
    assert.match(await spaResp.text(), /spa-v2/);

    const missingAssetResp = await fetch(`${v2Base}/console-v2/assets/missing.js`);
    assert.equal(missingAssetResp.status, 404);
  } finally {
    await new Promise<void>((resolve) => v2Server.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("copyConsoleAssets 清理旧版 console-assets 与过期 console-v2、默认缺产物即报错且压缩仅覆盖 console-v2", async () => {
  const { copyConsoleAssets } = await import("../scripts/copy-console-assets.mjs");
  const { compressAllConsoleAssets } = await import("../scripts/compress-console-assets.mjs");
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-copy-"));
  const gatewayRoot = path.join(tmpRoot, "gateway");
  const legacyTarget = path.join(gatewayRoot, "dist", "console-assets");
  const v2Src = path.join(tmpRoot, "console-dist");
  const v2Target = path.join(gatewayRoot, "dist", "console-v2");

  try {
    await fs.mkdir(legacyTarget, { recursive: true });
    await fs.writeFile(path.join(legacyTarget, "index.html"), "<html>legacy-v1</html>");
    await fs.mkdir(v2Target, { recursive: true });
    await fs.writeFile(path.join(v2Target, "stale.js"), "stale");

    // 缺少新入口时旧目录必须保持可用。
    await assert.rejects(
      copyConsoleAssets({
        gatewayRoot,
        consoleV2SourceDir: v2Src,
      }),
      /缺少 Console v2 构建产物/,
    );
    assert.equal(await fs.readFile(path.join(v2Target, "stale.js"), "utf8"), "stale");

    // 存在 v2 构建时仅同步 dist/console-v2，不回写 dist/console-assets，并仅预压缩 dist/console-v2。
    await fs.mkdir(path.join(v2Src, "assets"), { recursive: true });
    await fs.writeFile(
      path.join(v2Src, "index.html"),
      "<!doctype html><html><script src=\"./assets/app-123.js\"></script></html>",
    );
    await fs.writeFile(
      path.join(v2Src, "assets", "app-123.js"),
      "export const v2Payload = 'hello';\n".repeat(150),
    );
    const copied = await copyConsoleAssets({
      gatewayRoot,
      consoleV2SourceDir: v2Src,
    });
    assert.equal(copied.copiedConsoleV2, true);
    await assert.rejects(fs.stat(legacyTarget));

    const report = await compressAllConsoleAssets(gatewayRoot);
    assert.equal("consoleAssets" in report, false);
    assert.ok(report.consoleV2 && report.consoleV2.brotliFileCount >= 1);
    assert.ok(report.consoleV2 && report.consoleV2.gzipFileCount >= 1);
    assert.ok((await fs.stat(path.join(v2Target, "assets", "app-123.js.br"))).isFile());
    assert.ok((await fs.stat(path.join(v2Target, "assets", "app-123.js.gz"))).isFile());
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("servePrimaryConsoleAsset 纯 V2 托管 /console 与 /console-v2、缺产物不回退 V1 并将 /console-v1 重定向至 /console/", async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-primary-"));
  const v2Dir = path.join(tmpRoot, "v2");
  await fs.mkdir(path.join(v2Dir, "assets"), { recursive: true });
  await fs.writeFile(path.join(v2Dir, "index.html"), "<!doctype html><html><body>CONSOLE_V2_MAIN</body></html>");
  await fs.writeFile(path.join(v2Dir, "assets", "main-hash.js"), "console.log('v2');");

  const primaryServer = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (await servePrimaryConsoleAsset(req, res, pathname, { v2AssetsDir: v2Dir })) {
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => primaryServer.listen(0, "127.0.0.1", () => resolve()));
  const address = primaryServer.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;

  try {
    // 1. /console 308 跳转 /console/，/console/ 返回 V2，/console/assets/* 命中强缓存
    const redirectMain = await fetch(`${url}/console`, { redirect: "manual" });
    assert.equal(redirectMain.status, 308);
    assert.equal(redirectMain.headers.get("location"), "/console/");

    const v2Html = await fetch(`${url}/console/`);
    assert.equal(v2Html.status, 200);
    assert.match(await v2Html.text(), /CONSOLE_V2_MAIN/);

    const v2Asset = await fetch(`${url}/console/assets/main-hash.js`);
    assert.equal(v2Asset.status, 200);
    assert.equal(v2Asset.headers.get("cache-control"), "public, max-age=31536000, immutable");

    // 2. /console-v2/ 保持兼容
    const v2Alias = await fetch(`${url}/console-v2/`);
    assert.equal(v2Alias.status, 200);
    assert.match(await v2Alias.text(), /CONSOLE_V2_MAIN/);

    // 3. /console-v1 及任意子路径统一 308 重定向至 /console/
    for (const method of ["GET", "HEAD"] as const) {
      for (const v1Path of ["/console-v1", "/console-v1/", "/console-v1/sessions", "/console-v1/console/console.css"]) {
        const v1Resp = await fetch(`${url}${v1Path}`, { method, redirect: "manual" });
        assert.equal(v1Resp.status, 308, `${method} ${v1Path}`);
        assert.equal(v1Resp.headers.get("location"), "/console/", `${method} ${v1Path}`);
        assert.equal(v1Resp.headers.get("cache-control"), "no-store", `${method} ${v1Path}`);
      }
    }

    // 4. 缺失 dist/console-v2 时 /console/ 返回 404，绝不静默回退 V1
    await fs.rm(v2Dir, { recursive: true, force: true });
    const missingV2 = await fetch(`${url}/console/`);
    assert.equal(missingV2.status, 404);
    assert.equal((await missingV2.json()).error, "console_asset_not_found");
  } finally {
    await new Promise<void>((resolve, reject) => primaryServer.close((err) => (err ? reject(err) : resolve())));
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("Console v2 托管根目录 Favicon 与品牌图标支持正确 MIME、5 分钟缓存、ETag 304 与二进制免压缩", async () => {
  const { copyConsoleAssets } = await import("../scripts/copy-console-assets.mjs");
  const { compressAllConsoleAssets } = await import("../scripts/compress-console-assets.mjs");
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-console-icons-"));
  const gatewayRoot = path.join(tmpRoot, "gateway");
  const v2Src = path.join(tmpRoot, "console-dist");
  const v2Target = path.join(gatewayRoot, "dist", "console-v2");

  await fs.mkdir(path.join(v2Src, "assets"), { recursive: true });
  await fs.writeFile(path.join(v2Src, "index.html"), "<!doctype html><html><link rel=\"icon\" href=\"./favicon.ico\" /><script src=\"./assets/index-hash.js\"></script></html>");
  await fs.writeFile(path.join(v2Src, "assets", "index-hash.js"), "console.log('v2');");
  const iconFixtures = [
    ["favicon.ico", Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]), "image/x-icon"],
    ["favicon-dark.ico", Buffer.from([0x00, 0x00, 0x01, 0x00, 0x02, 0x00]), "image/x-icon"],
    ["app-icon.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"],
    ["apple-touch-icon.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b]), "image/png"],
    ["rcodex-mark-light.svg", Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"></svg>"), "image/svg+xml; charset=utf-8"],
  ] as const;
  for (const [fileName, bytes] of iconFixtures) {
    await fs.writeFile(path.join(v2Src, fileName), bytes);
  }

  await copyConsoleAssets({ gatewayRoot, consoleV2SourceDir: v2Src });
  await compressAllConsoleAssets(gatewayRoot);

  // 位图与 ico 不应生成 .br/.gz 边车，避免无意义压缩和磁盘膨胀。
  for (const binaryIcon of ["favicon.ico", "favicon-dark.ico", "app-icon.png", "apple-touch-icon.png"]) {
    await assert.rejects(fs.stat(path.join(v2Target, `${binaryIcon}.br`)));
    await assert.rejects(fs.stat(path.join(v2Target, `${binaryIcon}.gz`)));
  }

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (await servePrimaryConsoleAsset(req, res, pathname, { v2AssetsDir: v2Target })) {
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    for (const [fileName, expectedBytes, expectedMime] of iconFixtures) {
      for (const prefix of ["/console", "/console-v2"]) {
        const resp = await fetch(`${baseUrl}${prefix}/${fileName}?v=r-branch`);
        assert.equal(resp.status, 200, `${prefix}/${fileName}`);
        assert.equal(resp.headers.get("content-type"), expectedMime);
        assert.equal(resp.headers.get("cache-control"), "public, max-age=300");
        const etag = resp.headers.get("etag");
        assert.ok(etag, `${prefix}/${fileName} 缺少 ETag`);
        assert.deepEqual(Buffer.from(await resp.arrayBuffer()), expectedBytes);

        const notModified = await fetch(`${baseUrl}${prefix}/${fileName}`, {
          headers: { "If-None-Match": etag },
        });
        assert.equal(notModified.status, 304);
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("切换仅保留两版旧 hash 及侧车，缺入口或切换失败回滚，纯净模式无历史", async t => {
  const { copyConsoleAssets } = await import("../scripts/copy-console-assets.mjs");
  const gatewayRoot = await fs.mkdtemp(path.join(os.tmpdir(), "console-rotate-"));
  t.after(() => fs.rm(gatewayRoot, { recursive: true, force: true }));
  const source = path.join(gatewayRoot, "web");
  const live = path.join(gatewayRoot, "dist", "console-v2");
  const options = { gatewayRoot, consoleV2SourceDir: source };
  const asset = (id: string) => "app-" + id + ".js";
  const publish = async (id: string, clean = false) => {
    await fs.rm(source, { force: true, recursive: true });
    await fs.mkdir(path.join(source, "assets"), { recursive: true });
    await fs.writeFile(path.join(source, "index.html"), `<script type="module" src="./assets/${asset(id)}"></script>`);
    await fs.writeFile(path.join(source, "assets", asset(id)), id.repeat(1000));
    await fs.writeFile(path.join(source, "assets", "same-shared123.css"), id.repeat(500));
    return copyConsoleAssets({ ...options, retainPreviousAssets: !clean });
  };
  for (const id of ["aaa111", "bbb222", "ccc333", "ccc333", "ddd444"]) await publish(id);
  const assets = path.join(live, "assets");
  for (const suffix of ["", ".br", ".gz"]) {
    await assert.rejects(fs.stat(path.join(assets, asset("aaa111") + suffix)), { code: "ENOENT" });
    for (const id of ["bbb222", "ccc333", "ddd444"]) await fs.access(path.join(assets, asset(id) + suffix));
  }
  assert.equal(await fs.readFile(path.join(assets, "same-shared123.css"), "utf8"), "ddd444".repeat(500));
  await fs.rm(path.join(source, "assets", asset("ddd444")));
  await assert.rejects(copyConsoleAssets(options), /入口/);
  await fs.access(path.join(assets, asset("ddd444")));
  const rename = fs.rename;
  const mock = t.mock.method(fs, "rename", async (from, to) => {
    if (String(from).includes(".console-v2-staging-") && to === live) throw new Error("模拟切换失败");
    return rename(from, to);
  });
  await assert.rejects(publish("eee555"), /模拟切换失败/);
  mock.mock.restore();
  assert.match(await fs.readFile(path.join(live, "index.html"), "utf8"), /ddd444/);
  await publish("fff666", true);
  await assert.rejects(fs.stat(path.join(assets, asset("ddd444"))), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(live, ".console-assets-history.json")), { code: "ENOENT" });
});

test("切换窗口 stat/open 仅重试一次，两个挂载点拒绝历史清单，404 日志限流脱敏", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "console-switch-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "assets"));
  const entry = path.join(root, "assets", "index-123abc.js");
  await fs.writeFile(entry, "entry");
  await fs.writeFile(path.join(root, "index.html"), '<script type="module" src="./assets/index-123abc.js"></script>');
  await fs.writeFile(path.join(root, ".console-assets-history.json"), "{}");
  const logs = t.mock.method(console, "warn", () => {});
  const app = http.createServer(async (req, res) => {
    await servePrimaryConsoleAsset(req, res, new URL(req.url!, "http://localhost").pathname, { v2AssetsDir: root });
  });
  await new Promise<void>(resolve => app.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => app.close(() => resolve())));
  const address = app.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  for (const method of ["stat", "open"] as const) {
    let calls = 0;
    const original = fs[method].bind(fs) as (...args: unknown[]) => Promise<unknown>;
    const mock = t.mock.method(fs, method, async (...args: unknown[]) => {
      if (args[0] === entry && ++calls === 1) throw Object.assign(new Error("switch"), { code: "ENOENT" });
      return original(...args);
    });
    assert.equal(await (await fetch(base + "/console/assets/index-123abc.js")).text(), "entry");
    assert.equal(calls, 2);
    mock.mock.restore();
  }
  // 服务端读失败不能重发响应头，也不能把异常正文当作日志字段。
  const originalOpen = fs.open;
  const opening = t.mock.method(fs, "open", async (name, flags) => {
    const handle = await originalOpen(name, flags);
    if (name === entry) {
      t.mock.method(handle, "createReadStream", () => {
        throw Object.assign(new Error("hidden-stream"), { code: "EIO" });
      });
    }
    return handle;
  });
  await assert.rejects(fetch(base + "/console/assets/index-123abc.js").then(r => r.text()));
  opening.mock.restore();
  for (const prefix of ["console", "console-v2"]) {
    assert.equal((await fetch(base + "/" + prefix + "/%2econsole-assets-history.json")).status, 404);
    assert.equal((await fetch(base + "/" + prefix + "/sessions")).headers.get("cache-control"), "no-store");
  }
  const headers = { referer: base + "/console/?token=hidden-query#secret", cookie: "hidden-cookie", authorization: "Bearer hidden-auth" };
  await Promise.all(Array.from({length: 16}, async (_, i) => {
    const prefix = i % 2 ? "console-v2" : "console";
    const resp = await fetch(base + "/" + prefix + "/assets/missing.js?key=hidden-key", { headers });
    assert.equal(resp.status, 404);
    await resp.text();
  }));
  assert.ok(logs.mock.calls.length > 0 && logs.mock.calls.length <= 10);
  const output = JSON.stringify(logs.mock.calls.map(call => call.arguments));
  assert.match(output, /index-123abc.js/);
  assert.match(output, /missing.js/);
  assert.match(output, /referer/);
  assert.match(output, /ENOENT/);
  assert.match(output, /EIO/);
  assert.doesNotMatch(output, /hidden-|secret|token=/);
});
