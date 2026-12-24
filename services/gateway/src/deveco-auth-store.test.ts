import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  clearDevecoCredential,
  clearDevecoJwt,
  decodeDevecoJwtClaims,
  readDevecoCredential,
  readDevecoJwt,
  resolveDevecoPaths,
  writeDevecoCredential,
  writeDevecoJwt,
} from "./deveco-auth-store.js";

function makePaths() {
  const root = mkdtempSync(path.join(tmpdir(), "rcodex-deveco-store-"));
  const paths = resolveDevecoPaths({ HOME: root } as NodeJS.ProcessEnv, root);
  mkdirSync(paths.configDir, { recursive: true, mode: 0o700 });
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  return {
    root,
    paths,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function makeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

test("路径解析遵循 XDG 与 DEVECO_CONFIG_DIR 优先级", () => {
  const home = "/home/tester";
  const base = resolveDevecoPaths({}, home);
  assert.equal(base.configDir, path.join(home, ".config", "deveco"));
  assert.equal(base.dataDir, path.join(home, ".local", "share", "deveco"));

  const xdg = resolveDevecoPaths({ XDG_CONFIG_HOME: "/xdg/conf", XDG_DATA_HOME: "/xdg/data" }, home);
  assert.equal(xdg.configDir, path.join("/xdg/conf", "deveco"));
  assert.equal(xdg.dataDir, path.join("/xdg/data", "deveco"));

  const explicit = resolveDevecoPaths({ DEVECO_CONFIG_DIR: "/custom/deveco" }, home);
  assert.equal(explicit.configDir, "/custom/deveco");
});

test("鸿蒙沙箱 XDG 路径会被重置回 HOME，避免凭据写错目录", () => {
  const home = "/home/tester";
  const paths = resolveDevecoPaths(
    {
      XDG_CONFIG_HOME: "/data/storage/el2/base/haps/entry/files",
      XDG_DATA_HOME: "/data/storage/el2/base/haps/entry/files/data",
      DEVECO_CONFIG_DIR: "/data/storage/el2/base/haps/entry/files/deveco",
    } as NodeJS.ProcessEnv,
    home,
  );
  assert.equal(paths.configDir, path.join(home, ".config", "deveco"));
  assert.equal(paths.dataDir, path.join(home, ".local", "share", "deveco"));
});

test("凭据落盘使用 CLI 同格式的 AES-256-GCM 密文，并可原样读回", () => {
  const { paths, cleanup } = makePaths();
  try {
    writeDevecoCredential(paths, {
      accessToken: "access-token-1",
      refreshToken: "refresh-token-1",
      expiresAt: 1_800_000_000_000,
      realName: true,
    });

    const raw = JSON.parse(readFileSync(paths.authFile, "utf8")) as Record<string, Record<string, unknown>>;
    const entry = raw.deveco!;
    assert.equal(entry.type, "oauth");
    assert.equal(entry.expires, 1_800_000_000_000);
    assert.equal(entry.isRealName, true);
    const access = entry.access as Record<string, unknown>;
    assert.equal(access.algorithm, "aes-256-gcm");
    assert.equal(access.version, 1);
    assert.notEqual(access.ciphertext, "access-token-1");
    assert.equal(typeof access.iv, "string");
    assert.equal(typeof access.authTag, "string");

    const credential = readDevecoCredential(paths);
    assert.equal(credential?.accessToken, "access-token-1");
    assert.equal(credential?.refreshToken, "refresh-token-1");
    assert.equal(credential?.expiresAt, 1_800_000_000_000);
    assert.equal(credential?.realName, true);

    // DEK 与 KEK 必须按 CLI 约定生成，且 KEK 长度固定 32 字节
    const dek = JSON.parse(readFileSync(paths.dekFile, "utf8")) as Record<string, unknown>;
    assert.equal(dek.algorithm, "aes-256-gcm");
    assert.equal(dek.kekId, "kek-v1");
    assert.equal(typeof dek.encryptedDek, "string");
    assert.equal(statSync(path.join(paths.keysDir, "kek-v1.bin")).size, 32);
  } finally {
    cleanup();
  }
});

test("写入 deveco 凭据不影响其它 provider 条目", () => {
  const { paths, cleanup } = makePaths();
  try {
    const existing = {
      openai: { type: "api", key: "plain-key" },
      deveco: { type: "oauth", access: "stale", refresh: "stale", expires: 1 },
    };
    writeFileSync(paths.authFile, JSON.stringify(existing, null, 2), { mode: 0o600 });
    writeDevecoCredential(paths, { accessToken: "access-2", refreshToken: "refresh-2", expiresAt: 2 });

    const raw = JSON.parse(readFileSync(paths.authFile, "utf8")) as Record<string, Record<string, unknown>>;
    assert.deepEqual(raw.openai, { type: "api", key: "plain-key" });
    assert.equal(readDevecoCredential(paths)?.accessToken, "access-2");

    clearDevecoCredential(paths);
    const afterClear = JSON.parse(readFileSync(paths.authFile, "utf8")) as Record<string, unknown>;
    assert.equal("deveco" in afterClear, false);
    assert.deepEqual(afterClear.openai, { type: "api", key: "plain-key" });
  } finally {
    cleanup();
  }
});

test("JWT 会话票加密落盘、可读回并解析出用户信息", () => {
  const { paths, cleanup } = makePaths();
  try {
    const jwt = makeJwt({ userId: "u-1", userName: "tester", exp: 1_900_000_000, iat: 1_800_000_000 });
    writeDevecoJwt(paths, jwt);

    const onDisk = JSON.parse(readFileSync(paths.tokenFile, "utf8")) as Record<string, unknown>;
    assert.equal(onDisk.algorithm, "aes-256-gcm");
    assert.equal(onDisk.ciphertext === jwt, false);

    assert.equal(readDevecoJwt(paths), jwt);
    const claims = decodeDevecoJwtClaims(jwt);
    assert.deepEqual(claims, { userId: "u-1", userName: "tester", exp: 1_900_000_000, iat: 1_800_000_000 });

    clearDevecoJwt(paths);
    assert.equal(readDevecoJwt(paths), undefined);
  } finally {
    cleanup();
  }
});

test("损坏的 token.enc 视为未登录而不是抛错", () => {
  const { paths, cleanup } = makePaths();
  try {
    writeFileSync(paths.tokenFile, JSON.stringify({ version: 1, algorithm: "aes-256-gcm", ciphertext: "x", iv: "y", authTag: "z", timeStamp: 1 }), {
      mode: 0o600,
    });
    assert.equal(readDevecoJwt(paths), undefined);
    assert.equal(decodeDevecoJwtClaims("not-a-jwt"), undefined);
  } finally {
    cleanup();
  }
});
