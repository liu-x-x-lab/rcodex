import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AccountProfileStore } from "./account-profile-store.js";
import { accountAvatar, inspectAvatar, boundedAvatar } from "./leaderboard-avatar.js";
import { TokenTelemetryScheduler } from "./token-telemetry-scheduler.js";
import { leaderboardRoute } from "./leaderboard-route.js";

const png = Buffer.alloc(32768);
png.write("89504e470d0a1a0a", "hex");
const thumb = inspectAvatar(png, "image/png");

async function fixture(t: import("node:test").TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-avatar-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AccountProfileStore(dir);
  await store.initialize();
  const source = { store, dir, username: "account" };
  const calls: RequestInit[] = [];
  let enabled = true;
  let listed = false;
  let fail = false;
  const service = new TokenTelemetryScheduler({
    account: source,
    reportUrl: "https://example.org/relay/reports",
    statePath: path.join(dir, "state.json"),
    preference: {
      getStatus: () => ({ enabled, lockedByEnv: false, tokenReportIntervalMinutes: 60 }),
      setEnabled: async (value) => ({
        enabled: (enabled = value),
        lockedByEnv: false,
        tokenReportIntervalMinutes: 60,
      }),
    },
    identity: async () => ({ installationId: "private-id", installationSecret: "private-secret" }),
    collect: () => [],
    request: async (url, init = {}) => {
      calls.push(init);
      if (init.method === "PUT") {
        if (fail) throw new Error("offline");
        return Response.json({ ok: true, avatarHash: thumb.hash });
      }
      if (init.method === "PATCH") {
        const input = JSON.parse(String(init.body));
        listed = input.publicOptIn ?? listed;
        return Response.json({ ok: true, profile: { publicOptIn: listed, displayName: input.displayName } });
      }
      if (String(url).endsWith(thumb.hash))
        return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
      const item = { avatarMode: "custom", avatarHash: thumb.hash, publicOptIn: listed };
      return Response.json({ items: [item], me: item });
    },
  });
  return {
    source,
    calls,
    service,
    fail: (value: boolean) => {
      fail = value;
    },
  };
}

test("未公开只存私有缩略图，开启写回昵称，二进制只发缩略图，隐身不再同步", async (t) => {
  const { source, calls, service } = await fixture(t);
  await source.store.saveAvatar(source.username, Buffer.concat([png, png]));
  service.accountChanged();
  await service.uploadAvatar(thumb);
  assert.equal(fs.statSync(path.join(source.dir, "leaderboard-avatar-thumb.png")).mode & 0o777, 0o600);
  await assert.rejects(
    service.patch({ publicOptIn: true, syncFromAccountProfile: true }),
    /display_name_required/,
  );
  assert.equal(calls.length, 0);
  await service.patch({ publicOptIn: true, syncFromAccountProfile: true, displayName: "星际开发者" });
  assert.equal(source.store.getDisplayName(source.username), "星际开发者");
  assert.deepEqual(Buffer.from(calls[1].body as Uint8Array), png);
  assert.equal(calls[1].method, "PUT");
  const result = await leaderboardRoute(
    {
      pathname: "/console-api/leaderboard",
      method: "GET",
      authorizedAsUser: true,
      searchParams: new URLSearchParams(),
      readBody: async () => ({}),
    },
    service,
  );
  const body = result?.body as { items: { avatarUrl: string }[]; me: { avatarUrl: string } };
  assert.equal(body.items[0].avatarUrl, "/console-api/leaderboard/avatars/" + thumb.hash);
  assert.equal(body.me.avatarUrl, body.items[0].avatarUrl);
  assert.deepEqual((await service.getAvatar(thumb.hash)).bytes, png);
  assert.equal(calls.at(-1)?.headers, undefined);
  await service.patch({ publicOptIn: false, displayName: "隐私昵称" });
  assert.equal(calls.at(-1)?.body, '{"publicOptIn":false}');
  const n = calls.length;
  service.accountChanged();
  await service.uploadAvatar(thumb);
  assert.equal(calls.length, n);
});

test("头像魔数与流式超限，版本变更丢弃旧头像", async (t) => {
  const { source } = await fixture(t);
  assert.throws(() => inspectAvatar(Buffer.from("<svg/>"), "image/png"), /invalid_avatar/);
  assert.throws(() => inspectAvatar(png, "image/jpeg"), /invalid_avatar/);
  await assert.rejects(
    boundedAvatar(
      (async function* () {
        yield png;
        yield png;
      })(),
      "image/png",
    ),
    /avatar_too_large/,
  );
  await source.store.saveAvatar(source.username, png);
  const original = source.store.getProfile.bind(source.store);
  let reads = 0;
  t.mock.method(source.store, "getProfile", (username: string) => ({
    ...original(username),
    avatarVersion: ++reads,
  }));
  assert.equal(await accountAvatar(source), undefined);
});

test("小图同步失败不阻断资料保存，下次同步补偿；换预设不重发旧图", async (t) => {
  const { source, service, fail, calls } = await fixture(t);
  await source.store.saveAvatar(source.username, png);
  fail(true);
  await service.patch({ publicOptIn: true, displayName: "新昵称" });
  assert.equal(source.store.getDisplayName(source.username), "新昵称");
  fail(false);
  await service.sync(false);
  for (let i = 0; i < 100 && calls.length < 4; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(calls.filter((c) => c.method === "PUT").length, 2);
  await source.store.updateProfile(source.username, { avatarMode: "preset", avatarPresetId: "cat-1" });
  service.accountChanged();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(String(calls.at(-1)?.body)).avatarPresetId, "cat-1");
});

test("开启仍在途时关闭，撤回最后执行且不再发送头像", async (t) => {
  const { source, service, calls } = await fixture(t);
  await source.store.saveAvatar(source.username, png);
  const joining = service.patch({ publicOptIn: true, displayName: "新昵称" });
  // 让身份读取先完成，确保测试的是 HTTP 已发出后才撤回。
  await Promise.resolve();
  assert.equal(calls.length, 1);
  await Promise.all([joining, service.patch({ enableTelemetry: false, publicOptIn: false })]);
  assert.equal(service.status().telemetryEnabled, false);
  assert.equal(calls.at(-1)?.body, '{"publicOptIn":false}');
  assert.equal(
    calls.some((c) => c.method === "PUT"),
    false,
  );
});
