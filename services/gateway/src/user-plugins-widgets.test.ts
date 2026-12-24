import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  USER_PLUGIN_MANIFEST_FILENAME,
  USER_PLUGIN_MAX_WIDGETS,
  USER_PLUGIN_WIDGET_ASSET_MAX_BYTES,
  loadPluginManifestFromDir,
} from "./user-plugins/manifest.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { UserPluginRouteService } from "./user-plugins/route.js";

async function withTempRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-widgets-"));
  try {
    await fn(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

function petWidget(stateAsset = "./assets/idle.webp") {
  return {
    id: "cowgirl",
    title: "小牛娘桌宠",
    kind: "pet",
    defaultAnchor: "bottom-right",
    defaultSize: "md",
    defaultState: "idle",
    states: {
      idle: {
        asset: stateAsset,
        bubbles: ["在呢"],
        minDwellMs: 1500,
      },
    },
  };
}

function pluginManifest(id: string, options: { defaultEnabled?: boolean; widgets?: unknown[] } = {}) {
  return {
    schemaVersion: 2,
    pluginApi: 1,
    id,
    name: "测试桌宠",
    version: "1.0.0",
    description: "测试声明式挂件",
    engines: { gateway: ">=2.0.0" },
    profile: "data-only",
    capabilities: [],
    ...(options.defaultEnabled !== undefined ? { defaultEnabled: options.defaultEnabled } : {}),
    contributes: {
      widgets: options.widgets ?? [petWidget()],
    },
  };
}

async function writePlugin(
  parentDir: string,
  id: string,
  manifest: Record<string, unknown>,
): Promise<string> {
  const pluginDir = path.join(parentDir, id);
  await fs.mkdir(path.join(pluginDir, "assets"), { recursive: true });
  await fs.writeFile(path.join(pluginDir, "assets", "idle.webp"), Buffer.from("idle-webp"));
  await fs.writeFile(path.join(pluginDir, "assets", "icon.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  await fs.writeFile(path.join(pluginDir, USER_PLUGIN_MANIFEST_FILENAME), JSON.stringify(manifest));
  return pluginDir;
}

test("contributes.widgets 合法字段、默认 hitbox、数量与路径边界校验", async () => {
  await withTempRoot(async (root) => {
    const validDir = await writePlugin(root, "valid-pet", pluginManifest("valid-pet", {
      defaultEnabled: false,
    }));
    const valid = await loadPluginManifestFromDir(validDir, "valid-pet", { gatewayVersion: "2.0.7" });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.manifest.defaultEnabled, false);
      assert.equal(valid.manifest.widgets.length, 1);
      assert.deepEqual(valid.manifest.widgets[0]?.hitbox, {
        widthRatio: 0.52,
        heightRatio: 0.86,
      });
      assert.equal(valid.manifest.widgets[0]?.defaultState, "idle");
      assert.equal(valid.manifest.widgets[0]?.states.idle?.asset, "assets/idle.webp");
      assert.deepEqual(valid.manifest.widgets[0]?.states.idle?.bubbles, ["在呢"]);
    }

    const tooManyDir = await writePlugin(
      root,
      "too-many-widgets",
      pluginManifest("too-many-widgets", {
        widgets: Array.from({ length: USER_PLUGIN_MAX_WIDGETS + 1 }, (_, index) => ({
          ...petWidget(),
          id: `pet-${index}`,
        })),
      }),
    );
    const tooMany = await loadPluginManifestFromDir(tooManyDir, "too-many-widgets");
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) assert.match(tooMany.error, /contributes\.widgets.*上限 4/);

    const missingDefaultDir = await writePlugin(
      root,
      "missing-default",
      pluginManifest("missing-default", {
        widgets: [{ ...petWidget(), defaultState: "missing" }],
      }),
    );
    const missingDefault = await loadPluginManifestFromDir(missingDefaultDir, "missing-default");
    assert.equal(missingDefault.ok, false);
    if (!missingDefault.ok) assert.match(missingDefault.error, /defaultState 必须存在于 states/);

    const invalidHitboxDir = await writePlugin(
      root,
      "invalid-hitbox",
      pluginManifest("invalid-hitbox", {
        widgets: [{ ...petWidget(), hitbox: { widthRatio: 1.2, heightRatio: 0.86 } }],
      }),
    );
    const invalidHitbox = await loadPluginManifestFromDir(invalidHitboxDir, "invalid-hitbox");
    assert.equal(invalidHitbox.ok, false);
    if (!invalidHitbox.ok) assert.match(invalidHitbox.error, /hitbox\.widthRatio/);

    const tooManyStatesDir = await writePlugin(
      root,
      "too-many-states",
      pluginManifest("too-many-states", {
        widgets: [{
          ...petWidget(),
          states: Object.fromEntries(
            Array.from({ length: 17 }, (_, index) => [
              `state_${index}`,
              { asset: "./assets/idle.webp" },
            ]),
          ),
        }],
      }),
    );
    const tooManyStates = await loadPluginManifestFromDir(tooManyStatesDir, "too-many-states");
    assert.equal(tooManyStates.ok, false);
    if (!tooManyStates.ok) assert.match(tooManyStates.error, /states 数量必须为 1\.\.16/);

    const outsideAsset = path.join(root, "outside.webp");
    await fs.writeFile(outsideAsset, Buffer.from("outside"));
    const escapingDir = path.join(root, "escaping-pet");
    await fs.mkdir(path.join(escapingDir, "assets"), { recursive: true });
    await fs.symlink(outsideAsset, path.join(escapingDir, "assets", "escape.webp"));
    await fs.writeFile(
      path.join(escapingDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify(pluginManifest("escaping-pet", {
        widgets: [petWidget("./assets/escape.webp")],
      })),
    );
    const escaping = await loadPluginManifestFromDir(escapingDir, "escaping-pet");
    assert.equal(escaping.ok, false);
    if (!escaping.ok) assert.match(escaping.error, /越出插件根目录/);
  });
});

test("defaultEnabled 物化、脱敏 assetUrl 与资源路由 403/304/415/413", async () => {
  await withTempRoot(async (root) => {
    const bundledPluginsDir = path.join(root, "bundled");
    const pluginsDir = path.join(root, "plugins");
    const stateDir = path.join(root, "state");
    const skillsDir = path.join(root, "skills");

    const widget = {
      ...petWidget(),
      states: {
        idle: { asset: "./assets/idle.webp", bubbles: ["在呢"], minDwellMs: 1500 },
        icon: { asset: "./assets/icon.svg" },
      },
    };
    await writePlugin(
      bundledPluginsDir,
      "rcodex.enabled-pet",
      pluginManifest("rcodex.enabled-pet", { defaultEnabled: true, widgets: [widget] }),
    );
    await writePlugin(
      bundledPluginsDir,
      "rcodex.disabled-pet",
      pluginManifest("rcodex.disabled-pet", { defaultEnabled: false, widgets: [widget] }),
    );

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir,
      gatewayVersion: "2.0.7",
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const enabled = manager.getPlugin("rcodex.enabled-pet");
    const disabled = manager.getPlugin("rcodex.disabled-pet");
    assert.equal(enabled?.enabled, true);
    assert.equal(disabled?.enabled, false);
    const idleView = enabled?.contributes.widgets[0]?.states.idle;
    assert.equal(idleView?.asset, "assets/idle.webp");
    assert.equal(
      idleView?.assetUrl,
      "/user-plugins/rcodex.enabled-pet/assets/assets/idle.webp",
    );
    assert.ok(!JSON.stringify(enabled?.contributes.widgets).includes(root));

    const assetPath = "/user-plugins/rcodex.enabled-pet/assets/assets/idle.webp";
    const first = await route.handle({ method: "GET", pathname: assetPath });
    assert.equal(first?.statusCode, 200);
    assert.equal(first?.rawBody?.contentType, "image/webp");
    assert.equal(first?.rawBody?.headers?.["Cache-Control"], "private, max-age=86400");
    assert.equal(first?.rawBody?.headers?.["X-Content-Type-Options"], "nosniff");
    assert.deepEqual(first?.rawBody?.data, Buffer.from("idle-webp"));
    const etag = first?.rawBody?.headers?.ETag;
    assert.ok(etag);

    const notModified = await route.handle({
      method: "GET",
      pathname: assetPath,
      ifNoneMatch: `W/${etag}`,
    });
    assert.equal(notModified?.statusCode, 304);
    assert.equal(notModified?.rawBody?.data, "");

    const svg = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/assets/icon.svg",
    });
    assert.equal(svg?.statusCode, 200);
    assert.equal(svg?.rawBody?.contentType, "image/svg+xml");
    assert.equal(svg?.rawBody?.headers?.["Content-Security-Policy"], "default-src 'none'; sandbox");

    const traversal = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/%2e%2e/outside.webp",
    });
    assert.equal(traversal?.statusCode, 400);

    const unsupported = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/notes.txt",
    });
    assert.equal(unsupported?.statusCode, 415);

    await fs.writeFile(path.join(pluginsDir, "rcodex.enabled-pet", "assets", "extra.webp"), "extra");
    const undeclared = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.enabled-pet/assets/assets/extra.webp",
    });
    assert.equal(undeclared?.statusCode, 404);

    const disabledAsset = await route.handle({
      method: "GET",
      pathname: "/user-plugins/rcodex.disabled-pet/assets/assets/idle.webp",
    });
    assert.equal(disabledAsset?.statusCode, 403);

    await fs.writeFile(
      path.join(pluginsDir, "rcodex.enabled-pet", "assets", "idle.webp"),
      Buffer.alloc(USER_PLUGIN_WIDGET_ASSET_MAX_BYTES + 1),
    );
    const tooLarge = await route.handle({ method: "GET", pathname: assetPath });
    assert.equal(tooLarge?.statusCode, 413);
  });
});

test("官方小牛娘插件默认关闭、8 态齐全且素材总量不超过 2.5 MiB", async () => {
  await withTempRoot(async (root) => {
    const manager = new UserPluginManager({
      pluginsDir: path.join(root, "plugins"),
      stateDir: path.join(root, "state"),
      skillsTargetDir: path.join(root, "skills"),
      bundledPluginsDir: path.resolve(process.cwd(), "../../plugins"),
      gatewayVersion: "2.0.7",
    });
    await manager.initialize();

    const plugin = manager.getPlugin("rcodex.cowgirl-pet");
    assert.ok(plugin);
    assert.equal(plugin?.enabled, false);
    assert.equal(plugin?.needsPermissionConfirm, false);
    assert.equal(plugin?.contributes.widgets.length, 1);
    const widget = plugin?.contributes.widgets[0];
    assert.equal(widget?.kind, "pet");
    assert.deepEqual(Object.keys(widget?.states ?? {}).sort(), [
      "approval",
      "burst",
      "completed",
      "failed",
      "idle",
      "running",
      "sleep",
      "thinking",
    ]);

    const pluginDir = plugin?.pluginDir;
    assert.ok(pluginDir);
    let totalBytes = 0;
    for (const state of Object.values(widget?.states ?? {})) {
      const stat = await fs.stat(path.join(pluginDir!, state.asset));
      totalBytes += stat.size;
      assert.ok(stat.size <= USER_PLUGIN_WIDGET_ASSET_MAX_BYTES);
    }
    assert.ok(totalBytes <= 2.5 * 1024 * 1024, `素材总量 ${totalBytes} 超过 2.5 MiB`);
  });
});
