import assert from "node:assert/strict";
import test from "node:test";
import * as fs from "node:fs/promises";
import path from "node:path";
import { MarketService } from "./templates/market-service.js";
import { MarketTransport } from "./templates/market-transport.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { UserPluginRouteService } from "./user-plugins/route.js";
import { pack, digest, unpack } from "./market/ustar-bundle.js";
import { pluginInfo } from "./market/plugin-permissions.js";

const manifest = {
  schemaVersion: 2,
  pluginApi: 1,
  id: "demo.plugin",
  name: "示例",
  profile: "data-only",
  capabilities: [],
  engines: { gateway: ">=1.0.0" },
  version: "1.0.0",
  defaultEnabled: true,
};
const bundle = (data: object) =>
  new Map([["manifest.json", Buffer.from(JSON.stringify(data))]]);
test("拒绝双清单、未知权限、无效网络授权和清单扩展字段", () => {
  for (const extra of [
    { capabilities: ["admin"] },
    { capabilities: ["network:egress"] },
    { trustTier: "builtin" },
  ])
    assert.throws(
      () => pluginInfo(bundle({ ...manifest, ...extra })),
      /manifest_invalid/,
    );
  assert.throws(
    () =>
      pluginInfo(bundle(manifest).set("rcodex-plugin.json", Buffer.from("{}"))),
    /manifest_invalid/,
  );
});
test("插件确认、篡改、默认禁用、权限升版、重启与私密文件剥离", async (t) => {
  const root = await fs.mkdtemp(path.resolve(".plugin-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const options = {
    pluginsDir: root + "/plugins",
    stateDir: root + "/state",
    skillsTargetDir: root + "/skills",
    bundledPluginsDir: null,
  };
  const manager = new UserPluginManager(options);
  await manager.initialize();
  const id = "mkt_0123456789abcdef";
  let files = bundle(manifest),
    bytes = await pack(files, "plugin"),
    permissions = pluginInfo(files).permissions;
  let corrupt = false;
  const transport = new MarketTransport(
    "https://example.org",
    async () => ({
      installationId: "test-installation",
      installationSecret: "test-secret",
    }),
    async (url, init) => {
      const asset = {
        id,
        kind: "plugin",
        bundleSha256: digest(bytes),
        reviewStatus: "approved",
        permissions,
      };
      if (String(url).endsWith("assets/bundle")) {
        const raw = Buffer.from(init!.body as Uint8Array);
        assert.deepEqual(
          [
            ...(
              await unpack(raw.subarray(4 + raw.readUInt32BE()), "plugin")
            ).keys(),
          ],
          ["manifest.json"],
        );
        return Response.json({ asset });
      }
      if (String(url).endsWith("/bundle"))
        return new Response(corrupt ? "bad" : new Uint8Array(bytes));
      return Response.json({ asset });
    },
  );
  const route = new UserPluginRouteService(
    manager,
    undefined,
    new MarketService(transport, null!, null!),
  );
  async function call(body: unknown, action = "assets/" + id + "/install") {
    const result = await route.handle({
      method: "POST",
      pathname: "/plugins/market/relay/" + action,
      body,
    });
    assert.ok(result);
    return result;
  }
  const ack = {
    confirmRiskAcknowledged: true,
    acknowledgedFingerprint: permissions.fingerprint,
  };
  assert.equal((await call({})).statusCode, 400);
  assert.equal(
    (await call({ ...ack, acknowledgedFingerprint: "bad" })).statusCode,
    409,
  );
  corrupt = true;
  assert.equal((await call(ack)).statusCode, 502);
  corrupt = false;
  const actual = permissions;
  permissions = { ...permissions, hasScriptHooks: true };
  assert.equal((await call(ack)).statusCode, 409);
  permissions = actual;
  assert.equal(manager.getPlugin(manifest.id), undefined);
  assert.equal((await call(ack)).statusCode, 200);
  assert.equal(manager.getPlugin(manifest.id)?.trustTier, "community");
  assert.equal(manager.getPlugin(manifest.id)?.enabled, false);
  const dir = options.pluginsDir + "/" + manifest.id;
  for (const d of ["node_modules", ".git", ".env.local", "secret-store"]) {
    await fs.mkdir(dir + "/" + d);
    await fs.writeFile(dir + "/" + d + "/private", "sk-" + "x".repeat(32));
  }
  assert.equal(
    (await call({ localId: manifest.id }, "publish")).statusCode,
    200,
  );
  await manager.enablePlugin(manifest.id);
  files = bundle({
    ...manifest,
    version: "1.1.0",
    capabilities: ["workspace:read"],
  });
  bytes = await pack(files, "plugin");
  permissions = pluginInfo(files).permissions;
  const upgrade = { ...ack, conflictMode: "upgrade" };
  assert.equal((await call(upgrade)).body.error, "plugin_permission_changed");
  assert.equal(manager.getPlugin(manifest.id)?.enabled, true);
  assert.equal(
    (
      await call({
        ...upgrade,
        acknowledgedFingerprint: permissions.fingerprint,
      })
    ).statusCode,
    200,
  );
  const restarted = new UserPluginManager(options);
  await restarted.initialize();
  assert.equal(restarted.getPlugin(manifest.id)?.enabled, false);
  assert.equal(restarted.getPlugin(manifest.id)?.trustTier, "community");
  assert.equal(restarted.getPlugin(manifest.id)?.version, "1.1.0");
});
