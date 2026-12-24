import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { SkillCenterManager } from "./skill-center/manager.js";
import { relaySkills } from "./skill-center/relay-market-skill-service.js";
import { MarketService } from "./templates/market-service.js";
import { MarketTransport } from "./templates/market-transport.js";
import { pack, digest } from "./market/ustar-bundle.js";
test("社区技能发布帧、摘要拒绝、冲突并存和覆盖安装", async (t) => {
  const dir = await fs.mkdtemp(".skill-test-");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const manager = new SkillCenterManager({
    stateDir: dir,
    skillsTargetDir: dir + "/agents",
    claudeSkillsDir: dir + "/claude",
    piSkillsDir: dir + "/pi",
    antigravityProfilesDir: dir + "/ag",
    isRuntimeEnabled: () => false,
  });
  await manager.initialize();
  const markdown = "---\nname: demo\ndescription: 示例\n---\n正文";
  await manager.createSkill({
    id: "demo",
    name: "demo",
    markdown,
    enabled: false,
  });
  const bytes = await pack(
    new Map([
      ["SKILL.md", Buffer.from(markdown)],
      ["run.sh", Buffer.from("exit 1")],
    ]),
    "skill",
  );
  const id = "mkt_0123456789abcdef",
    asset = {
      id,
      kind: "skill",
      bundleSha256: digest(bytes),
      reviewStatus: "approved",
    };
  let bad = true;
  const transport = new MarketTransport(
    "https://example.org",
    async () => ({
      installationId: "test-installation",
      installationSecret: "test-secret",
    }),
    async (url, init) => {
      assert.equal(init?.redirect, "error");
      if (String(url).endsWith("assets/bundle")) {
        const raw = Buffer.from(init!.body as Uint8Array);
        assert.equal(
          JSON.parse(raw.subarray(4, 4 + raw.readUInt32BE()).toString())
            .sourceLocalId,
          "demo",
        );
        return Response.json({ asset });
      }
      if (String(url).endsWith("/bundle"))
        return new Response(bad ? "bad" : new Uint8Array(bytes));
      return Response.json({ asset });
    },
  );
  const service = relaySkills(
    new MarketService(transport, null!, null!),
    manager,
  );
  const post = (
    body: Record<string, unknown>,
    path = "assets/" + id + "/install",
  ) => service.handle("POST", path, new URLSearchParams(), body);
  assert.equal((await post({ localId: "demo" }, "publish")).statusCode, 200);
  assert.equal((await post({})).body.error, "market_hash_mismatch");
  bad = false;
  assert.equal((await post({})).body.error, "skill_id_conflict");
  assert.equal(
    (await post({ conflictMode: "rename", newId: "copy" })).statusCode,
    200,
  );
  assert.equal((await post({ conflictMode: "overwrite" })).statusCode, 200);
  assert.equal(
    (await fs.stat(manager.skillsDir + "/demo/run.sh")).mode & 0o777,
    0o600,
  );
  assert.equal(manager.findByLocalId("copy")?.enabled, true);
});
