import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ACCOUNT_AVATAR_MAX_BYTES,
  AccountProfileStore,
  AccountProfileValidationError,
  DEFAULT_ACCOUNT_DISPLAY_NAME,
} from "./account-profile-store.js";
import { isAuthorizedRequest } from "./auth.js";
import { loadGatewayConfig } from "./config.js";
import { createQrLoginTicket } from "./qr-login-ticket.js";
import { handleAccountRoutes } from "./routes/account-routes.js";
import {
  bindHttpRequestContext,
  PROTECTED_PREFIXES,
  writeJson,
} from "./routes/gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { handlePublicAndAuthRoutes } from "./routes/public-and-auth-routes.js";

function makePngBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(size, 16), 0x42);
  // PNG 魔数: 89 50 4E 47 0D 0A 1A 0A
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  return buf;
}

function makeWebpBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(size, 16), 0x11);
  buf.write("RIFF", 0, "ascii");
  buf.write("WEBP", 8, "ascii");
  return buf;
}

function buildMultipartBody(fieldName: string, filename: string, contentType: string, data: Buffer): {
  boundary: string;
  body: Buffer;
} {
  const boundary = "----rCodexTestBoundary7d9e";
  const head = Buffer.from(
    `--${boundary}\r\n`
      + `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n`
      + `Content-Type: ${contentType}\r\n\r\n`,
    "utf-8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf-8");
  return {
    boundary,
    body: Buffer.concat([head, data, tail]),
  };
}

async function startAccountTestServer(dataDir: string) {
  const config = loadGatewayConfig({
    ...process.env,
    GATEWAY_DATA_DIR: dataDir,
    GATEWAY_AUTH_USERNAME: "admin",
    GATEWAY_AUTH_PASSWORD: "secret-password",
    GATEWAY_AUTH_TOKEN: "test-account-token-123",
  });
  const accountProfileStore = new AccountProfileStore(dataDir);
  await accountProfileStore.initialize();

  const deps = {
    config,
    accountProfileStore,
  } as unknown as GatewayRouteDeps;

  const server = http.createServer(async (req, res) => {
    bindHttpRequestContext(req, res);
    const url = req.url ?? "/";
    const requestUrl = new URL(url, `http://${req.headers.host ?? "127.0.0.1"}`);
    const pathname = requestUrl.pathname;
    const method = req.method ?? "GET";
    const isProtected = PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    const authorizedAsUser = isAuthorizedRequest(req, config);

    const ctx: GatewayHttpRequestContext = {
      req,
      res,
      url,
      requestUrl,
      pathname,
      method,
      authorizedAsUser,
      authorizedAsBoard: false,
    };

    if (await handlePublicAndAuthRoutes(ctx, deps)) return;
    if (isProtected && !authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
      return;
    }
    if (await handleAccountRoutes(ctx, { config, accountProfileStore })) return;
    writeJson(res, 404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    token: config.authToken,
    accountProfileStore,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test("PROTECTED_PREFIXES 包含 /account 保护账号资料接口鉴权", () => {
  assert.ok(PROTECTED_PREFIXES.includes("/account"));
});

test("AccountProfileStore 持久化昵称/预设头像、禁恢复默认及防路径穿越校验", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-account-store-"));
  try {
    const store = new AccountProfileStore(dataDir);
    await store.initialize();

    const initial = store.getProfile("admin");
    assert.equal(initial.username, "admin");
    assert.equal(initial.displayName, DEFAULT_ACCOUNT_DISPLAY_NAME);
    assert.equal(initial.avatarMode, "default");
    assert.equal(initial.avatarVersion, 0);

    // 1~24 字昵称正常保存；空值回退为“管理员”
    const updatedName = await store.updateProfile("admin", { displayName: "产品首席 · 刘工" });
    assert.equal(updatedName.displayName, "产品首席 · 刘工");

    const resetBlankName = await store.updateProfile("admin", { displayName: "   " });
    assert.equal(resetBlankName.displayName, DEFAULT_ACCOUNT_DISPLAY_NAME);

    // 超长昵称、控制字符与“恢复默认头像”一律拒绝
    await assert.rejects(
      () => store.updateProfile("admin", { displayName: "一".repeat(25) }),
      (err: unknown) => err instanceof AccountProfileValidationError && err.statusCode === 400,
    );
    await assert.rejects(
      () => store.updateProfile("admin", { displayName: "带换行\n昵称" }),
      (err: unknown) => err instanceof AccountProfileValidationError && err.statusCode === 400,
    );
    await assert.rejects(
      () => store.updateProfile("admin", { avatarMode: "default" }),
      (err: unknown) =>
        err instanceof AccountProfileValidationError
        && err.code === "account_avatar_reset_not_supported"
        && err.statusCode === 400,
    );

    // 上传合法 PNG 后应落盘私有目录并递增 avatarVersion；再次上传或切预设自动清理旧文件
    const custom1 = await store.saveAvatar("admin", makePngBuffer());
    assert.equal(custom1.avatarMode, "custom");
    assert.equal(custom1.avatarVersion, 1);
    assert.equal(custom1.avatarUrl, "/account/avatar/admin?v=1");

    const filesAfterFirstUpload = await fs.readdir(store.avatarsDir);
    assert.equal(filesAfterFirstUpload.length, 1);

    const custom2 = await store.saveAvatar("admin", makeWebpBuffer());
    assert.equal(custom2.avatarVersion, 2);
    assert.equal(custom2.avatarUrl, "/account/avatar/admin?v=2");
    const filesAfterSecondUpload = await fs.readdir(store.avatarsDir);
    assert.equal(filesAfterSecondUpload.length, 1);
    assert.notEqual(filesAfterSecondUpload[0], filesAfterFirstUpload[0]);

    // 拒绝 SVG 与超大文件
    await assert.rejects(
      () => store.saveAvatar("admin", Buffer.from("<svg onload=alert(1)></svg>", "utf-8")),
      (err: unknown) => err instanceof AccountProfileValidationError && err.statusCode === 400,
    );
    await assert.rejects(
      () => store.saveAvatar("admin", Buffer.alloc(ACCOUNT_AVATAR_MAX_BYTES + 1, 0)),
      (err: unknown) => err instanceof AccountProfileValidationError && err.statusCode === 413,
    );

    // 拒绝路径穿越读取
    await assert.rejects(
      () => store.readAvatarFile("../etc/passwd"),
      (err: unknown) => err instanceof AccountProfileValidationError && err.statusCode === 400,
    );

    // 切为预设后清理自定义头像磁盘文件
    const presetProfile = await store.updateProfile("admin", {
      avatarMode: "preset",
      avatarPresetId: "preset-lead",
      displayName: "架构负责人",
    });
    assert.equal(presetProfile.avatarMode, "preset");
    assert.equal(presetProfile.avatarPresetId, "preset-lead");
    assert.equal(presetProfile.avatarUrl, undefined);
    assert.equal(presetProfile.avatarVersion, 3);
    assert.deepEqual(await fs.readdir(store.avatarsDir), []);

    // 重启重载后完整恢复并保持文件权限收敛
    const reloaded = new AccountProfileStore(dataDir);
    await reloaded.initialize();
    assert.deepEqual(reloaded.getProfile("admin"), presetProfile);
    if (process.platform !== "win32") {
      const storeStat = await fs.stat(store.storePath);
      const avatarsStat = await fs.stat(store.avatarsDir);
      assert.equal(storeStat.mode & 0o777, 0o600);
      assert.equal(avatarsStat.mode & 0o777, 0o700);
    }
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("Account HTTP 路由覆盖鉴权、GET/PUT、multipart 头像上传读取、ETag 304 与 qr-login 回传 profile", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-account-http-"));
  const srv = await startAccountTestServer(dataDir);
  try {
    // 1. 未鉴权直接拦截 401
    const unauth = await fetch(`${srv.baseUrl}/account/profile`);
    assert.equal(unauth.status, 401);

    // 2. GET /account/profile 返回默认资料
    const getInit = await fetch(`${srv.baseUrl}/account/profile`, {
      headers: { Authorization: `Bearer ${srv.token}` },
    });
    assert.equal(getInit.status, 200);
    assert.equal(getInit.headers.get("cache-control"), "no-store");
    const initJson = (await getInit.json()) as { ok: boolean; profile: { displayName: string; avatarMode: string } };
    assert.equal(initJson.ok, true);
    assert.equal(initJson.profile.displayName, DEFAULT_ACCOUNT_DISPLAY_NAME);
    assert.equal(initJson.profile.avatarMode, "default");

    // 3. PUT /account/profile 更新昵称与预设（含拒绝 avatarMode="default"）
    const putBadReset = await fetch(`${srv.baseUrl}/account/profile`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${srv.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ avatarMode: "default" }),
    });
    assert.equal(putBadReset.status, 400);

    const putProfile = await fetch(`${srv.baseUrl}/account/profile`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${srv.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        displayName: "测试管理员",
        avatarMode: "preset",
        avatarPresetId: "preset-dev",
      }),
    });
    assert.equal(putProfile.status, 200);
    assert.equal(putProfile.headers.get("cache-control"), "no-store");
    const putJson = (await putProfile.json()) as {
      ok: boolean;
      profile: { displayName: string; avatarMode: string; avatarPresetId?: string };
    };
    assert.equal(putJson.profile.displayName, "测试管理员");
    assert.equal(putJson.profile.avatarMode, "preset");
    assert.equal(putJson.profile.avatarPresetId, "preset-dev");

    // 4. POST /account/avatar 拒收 SVG XSS；放行合法 PNG 并返回版本化头像 URL
    const svgUpload = buildMultipartBody(
      "file",
      "xss.svg",
      "image/svg+xml",
      Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "utf-8"),
    );
    const badUploadRes = await fetch(`${srv.baseUrl}/account/avatar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${srv.token}`,
        "Content-Type": `multipart/form-data; boundary=${svgUpload.boundary}`,
      },
      body: svgUpload.body,
    });
    assert.equal(badUploadRes.status, 400);

    const pngBytes = makePngBuffer(128);
    const pngUpload = buildMultipartBody("file", "avatar.png", "image/png", pngBytes);
    const okUploadRes = await fetch(`${srv.baseUrl}/account/avatar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${srv.token}`,
        "Content-Type": `multipart/form-data; boundary=${pngUpload.boundary}`,
      },
      body: pngUpload.body,
    });
    assert.equal(okUploadRes.status, 200);
    const uploadedJson = (await okUploadRes.json()) as {
      ok: boolean;
      profile: { avatarMode: string; avatarUrl?: string; avatarVersion: number };
    };
    assert.equal(uploadedJson.profile.avatarMode, "custom");
    assert.ok(uploadedJson.profile.avatarUrl?.startsWith("/account/avatar/admin?v="));

    // 5. GET /account/avatar/:username?v= 校验私有强缓存、nosniff、If-None-Match 304 与 ?token= 鉴权
    const avatarUrlWithToken = `${srv.baseUrl}${uploadedJson.profile.avatarUrl}&token=${encodeURIComponent(srv.token)}`;
    const avatarRes = await fetch(avatarUrlWithToken);
    assert.equal(avatarRes.status, 200);
    assert.equal(avatarRes.headers.get("content-type"), "image/png");
    assert.equal(avatarRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(avatarRes.headers.get("cache-control"), "private, max-age=2592000, immutable");
    const etag = avatarRes.headers.get("etag");
    assert.ok(etag);
    const fetchedBytes = Buffer.from(await avatarRes.arrayBuffer());
    assert.deepEqual(fetchedBytes, pngBytes);

    const notModifiedRes = await fetch(avatarUrlWithToken, {
      headers: { "If-None-Match": etag },
    });
    assert.equal(notModifiedRes.status, 304);

    // 无版本参数时回退弱缓存校验
    const unversionedRes = await fetch(`${srv.baseUrl}/account/avatar/admin`, {
      headers: { Authorization: `Bearer ${srv.token}` },
    });
    assert.equal(unversionedRes.status, 200);
    assert.equal(unversionedRes.headers.get("cache-control"), "private, no-cache");

    // 6. POST /auth/qr-login 返回最新 profile 且零鉴权字段变更
    const ticket = createQrLoginTicket({ lanBaseUrl: srv.baseUrl });
    const qrRes = await fetch(`${srv.baseUrl}/auth/qr-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pairingToken: ticket.token,
        baseUrl: srv.baseUrl,
      }),
    });
    assert.equal(qrRes.status, 200);
    const qrJson = (await qrRes.json()) as {
      token: string;
      username: string;
      profile?: { displayName: string; avatarMode: string; avatarUrl?: string };
    };
    assert.equal(qrJson.token, srv.token);
    assert.equal(qrJson.username, "admin");
    assert.equal(qrJson.profile?.displayName, "测试管理员");
    assert.equal(qrJson.profile?.avatarMode, "custom");
    assert.equal(qrJson.profile?.avatarUrl, uploadedJson.profile.avatarUrl);
  } finally {
    await srv.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
