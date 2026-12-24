import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_DESKTOP_CONFIG,
  DesktopConfigStore,
} from "../src/config-store.js";

async function withTempStore(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-desktop-config-"));
  const filePath = path.join(directory, "desktop-config.json");
  try {
    await callback({ directory, filePath, store: new DesktopConfigStore(filePath) });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("配置不存在或损坏时返回安全默认值", async () => {
  await withTempStore(async ({ filePath, store }) => {
    assert.deepEqual(await store.load(), DEFAULT_DESKTOP_CONFIG);

    await fs.writeFile(filePath, "{broken", "utf8");
    assert.deepEqual(await store.load(), DEFAULT_DESKTOP_CONFIG);
  });
});

test("旧 Gateway origin 会迁移并只持久化非敏感 profile", async () => {
  await withTempStore(async ({ filePath, store }) => {
    await fs.writeFile(filePath, JSON.stringify({
      gatewayOrigin: "https://gateway.example.com",
      token: "secret-token",
      username: "admin",
      password: "password",
      unknown: "ignored",
      window: {
        bounds: { x: 20, y: 30, width: 1280, height: 760 },
        maximized: true,
        token: "nested-secret",
      },
    }), "utf8");

    const migrated = await store.load();
    assert.equal(migrated.version, 2);
    assert.equal(migrated.gateways.length, 1);
    assert.equal(migrated.gateways[0].origin, "https://gateway.example.com");
    assert.equal(migrated.activeGatewayId, migrated.gateways[0].id);
    assert.deepEqual(migrated.window, {
      bounds: { x: 20, y: 30, width: 1280, height: 760 },
      maximized: true,
    });

    await store.save(migrated);
    const stored = await store.load();
    assert.deepEqual(stored, migrated);
    assert.deepEqual(stored.window, {
      bounds: { x: 20, y: 30, width: 1280, height: 760 },
      maximized: true,
    });
    assert.equal(stored.gateways[0].name, "gateway.example.com");

    const raw = await fs.readFile(filePath, "utf8");
    assert.doesNotMatch(raw, /secret|admin|password|unknown/);
    assert.doesNotMatch(raw, /gatewayOrigin/);
  });
});

test("配置只持久化 Gateway profiles 和窗口状态", async () => {
  await withTempStore(async ({ filePath, store }) => {
    await store.save({
      version: 2,
      gateways: [{
        id: "office",
        name: "Office",
        origin: "https://office.example.com",
        lastUsedAt: 100,
        consoleVersion: "1.5.1",
        token: "nested-secret",
      }],
      activeGatewayId: "office",
      token: "secret-token",
      window: {
        bounds: { x: 20, y: 30, width: 1280, height: 760 },
        maximized: true,
      },
    });

    assert.deepEqual(await store.load(), {
      version: 2,
      gateways: [{
        id: "office",
        name: "Office",
        origin: "https://office.example.com",
        lastUsedAt: 100,
        consoleVersion: "1.5.1",
      }],
      activeGatewayId: "office",
      window: {
        bounds: { x: 20, y: 30, width: 1280, height: 760 },
        maximized: true,
      },
    });
    const raw = await fs.readFile(filePath, "utf8");
    assert.doesNotMatch(raw, /secret/);
  });
});

test("原子替换失败时保留旧配置", async () => {
  await withTempStore(async ({ filePath }) => {
    const originalStore = new DesktopConfigStore(filePath);
    await originalStore.save({
      version: 2,
      gateways: [{
        id: "old",
        name: "Old",
        origin: "http://old.example.com",
        lastUsedAt: 1,
      }],
      activeGatewayId: "old",
    });

    const failingFs = {
      ...fs,
      rename: async () => {
        throw new Error("rename failed");
      },
    };
    const failingStore = new DesktopConfigStore(filePath, { fsImpl: failingFs });

    await assert.rejects(
      () => failingStore.save({
        version: 2,
        gateways: [{
          id: "new",
          name: "New",
          origin: "http://new.example.com",
          lastUsedAt: 2,
        }],
        activeGatewayId: "new",
      }),
      /rename failed/,
    );
    assert.equal((await originalStore.load()).activeGatewayId, "old");
  });
});

test("双地址持久化、清空模式和损坏备用地址均保留主空间", async () => {
  await withTempStore(async ({ store }) => {
    const base = { id: "a", name: "A", origin: "https://a.example", lastUsedAt: 1 };
    const save = async (lanOrigin, connectionMode) => {
      await store.save({ gateways: [{ ...base, lanOrigin, connectionMode }] });
      return (await store.load()).gateways[0];
    };
    assert.deepEqual(await save(" 192.168.1.2:8787/console ", "lan_only"), {
      ...base, lanOrigin: "http://192.168.1.2:8787", connectionMode: "lan_only",
    });
    assert.equal((await save("lan.local", "invalid")).connectionMode, "auto");
    assert.deepEqual(await save("", "lan_only"), base);
    assert.deepEqual(await save("file:///invalid", "auto"), base);
  });
});
