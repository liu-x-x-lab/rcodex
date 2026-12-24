import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import { GitRepoSourceAdapter, type GitRunner } from "./skill-center/marketplace-git-scanner.js";
import { defaultSources, marketKey, TTL, INDEX_BYTES, SKILL_SOURCE_GIT_MAX_STAGING_BYTES } from "./skill-center/marketplace-source-types.js";
import { guardUrl, parseCommunityIndex, type SourceOptions } from "./skill-center/marketplace-source-fetcher.js";
import { SkillMarketplaceService } from "./skill-center/marketplace-service.js";
import { SkillCenterManager } from "./skill-center/manager.js";
import { SkillCenterRouteService } from "./skill-center/route.js";

const dnsLookup = async () => [{ address: "93.184.216.34", family: 4 as const }];
const preset = defaultSources("", new Date(0).toISOString())[1];
const sha = "a".repeat(40);
const tree = (names: string[]) => names.map(p => "100644 blob " + sha + "\t" + p + "\0").join("");
const index = (commitSha = sha) => ({ schemaVersion: 1, items: [{
  id: "pdf", name: "PDF", summary: "PDF tools", categories: ["office"], trustLevel: "verified",
  installSpec: { type: "git", repoUrl: "https://github.com/example/tools", gitRef: "main", commitSha },
  scriptFiles: ["scripts/build.py"],
}] });
async function sandbox(t: TestContext, options: SourceOptions = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "market-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const stateDir = path.join(root, "state");
  let revision = sha;
  const manager = new SkillCenterManager({
    stateDir, skillsTargetDir: path.join(root, "skills"), claudeSkillsDir: path.join(root, "claude"),
    piSkillsDir: path.join(root, "pi"), antigravityProfilesDir: path.join(root, "agy"), isRuntimeEnabled: () => false,
    gitCloneExecutor: async args => {
      assert.ok(args.includes("http.followRedirects=false"));
      const dir = args.at(-1)!;
      await fs.mkdir(path.join(dir, ".git"), { recursive: true });
      await fs.writeFile(path.join(dir, ".git", "HEAD"), revision + "\n");
      await fs.writeFile(path.join(dir, "SKILL.md"), "PDF " + revision);
    },
  });
  const create = () => new SkillMarketplaceService({ manager, dnsLookup, remoteIndexUrl: "",
    gitRunner: async () => { throw new Error("offline"); }, fetchImpl: async () => Response.json(index(revision)), ...options });
  const service = create();
  const route = new SkillCenterRouteService(manager, service);
  const request = async (method: string, url: string, body?: Record<string, unknown>) => {
    const [endpoint, query] = url.split("?");
    return (await route.handle({ method, pathname: "/skill-center/marketplace/" + endpoint, body, searchParams: new URLSearchParams(query) }))!;
  };
  return { service, manager, request, create, stateDir, setRevision(value: string) { revision = value; } };
}

test("社区 JSON 双格式限制可信等级，展开相对路径与 GitHub 子目录，命名空间截断不碰撞", () => {
  const config = { ...preset, url: "https://raw.githubusercontent.com/a/b/main/.claude-plugin/marketplace.json" };
  const doc = parseCommunityIndex({ plugins: [
    { source: "./", skills: ["./skills/pdf", "./skills/docx"], category: "documents" },
    { source: { source: "github", repo: "org/repo", ref: "dev", path: "dir" }, name: "tools" },
    { source: "https://git.example.org/a/b", name: "single" },
  ] }, config);
  assert.equal(doc.items.length, 4);
  assert.equal(doc.items[0].previewMarkdownUrl, "https://raw.githubusercontent.com/a/b/main/skills/pdf/SKILL.md");
  assert.deepEqual(doc.items[0].categories, ["office"]);
  assert.equal(doc.items[2].previewMarkdownUrl, "https://raw.githubusercontent.com/org/repo/dev/dir/SKILL.md");
  assert.equal(doc.items[3].previewMarkdownUrl, "https://git.example.org/a/b/raw/branch/main/SKILL.md");
  const raw = index();
  const result = parseCommunityIndex({ ...raw, items: [...raw.items, { ...raw.items[0], id: "evil",
    installSpec: { type: "builtin-md", markdown: "bad" } }] }, config);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].trustLevel, "community");
  assert.equal(result.items[0].hasScripts, true);
  const key = marketKey(config.id, "a".repeat(64));
  assert.equal(key.length, 64);
  assert.notEqual(key, marketKey(config.id, "a".repeat(63) + "b"));
});

test("网络边界拒绝私网、元数据、协议降级、重定向与超限流，添加失败不落配置", async t => {
  let calls = 0;
  const { request, service } = await sandbox(t, { fetchImpl: async (_, init) => {
    assert.equal(init?.redirect, "manual");
    return ++calls === 1 ? Response.redirect("https://127.0.0.1/", 302) : new Response(Buffer.alloc(INDEX_BYTES + 1));
  } });
  for (const url of ["https://127.0.0.1/x.json", "https://169.254.169.254/x.json", "http://github.com/a/b",
    "file:///tmp/s", "ssh://git.example.org/a/b", "https://user:secret@example.org/x.json", "https://10.0.0.1/test.json"]) {
    assert.ok((await request("POST", "sources", { url })).statusCode >= 400);
  }
  assert.equal(calls, 0);
  for (let i = 0; i < 2; i++) assert.equal((await request("POST", "sources", { url: "https://example.org/a.json" })).statusCode, 502);
  assert.equal((await service.listSources()).items.length, 5);
  const privateDns = async () => [{ address: "192.168.1.10", family: 4 as const }];
  await assert.rejects(guardUrl("https://git.example.org/a/b", { dnsLookup: privateDns }, true));
  await guardUrl("https://git.example.org/a/b", { dnsLookup: privateDns, allowedHosts: ["git.example.org"] }, true);
  await assert.rejects(guardUrl("https://169.254.169.254/a", { allowedHosts: ["169.254.169.254"] }));
});

test("Git 探针与降级克隆、深度、节点、脚本、技能数量、读取上限和临时目录清理", async () => {
  let clones = 0, shows = 0, tmp = "";
  let names = ["skills/node_modules/no/SKILL.md", "skills/a/b/c/d/e/SKILL.md", "skills/a/b/c/d/SKILL.md",
    "skills/a/b/c/d/scripts/run.py", "other/SKILL.md", "skills/.curated/ok/SKILL.md", "skills/.system/no/SKILL.md"];
  const gitRunner: GitRunner = async (args, options) => {
    assert.ok(options.timeout <= 30_000);
    switch (args[0]) {
      case "ls-remote":
        assert.ok(options.timeout <= 8000);
        return sha + "\trefs/heads/main\n";
      case "clone":
        tmp = options.cwd;
        clones++;
        assert.ok(options.timeout <= 20_000 && args.includes("--no-checkout") && args.includes("--depth=1"));
        if (args.includes("--filter=blob:none")) throw new Error("filter_unsupported");
        return "";
      case "rev-parse": return sha;
      case "ls-tree": return tree(names);
      case "show":
        assert.equal(options.limit, 32768);
        shows++;
        return "---\ndescription: Test\ntags: [qa, ops]\nversion: 1.2\n---\nHello";
      default: throw new Error("unexpected git");
    }
  };
  const adapter = new GitRepoSourceAdapter({ gitRunner, dnsLookup });
  const cache = await adapter.fetch(preset);
  assert.deepEqual(cache.index.items.map(i => i.id), ["ok", "d"]);
  assert.equal(cache.index.items[1].hasScripts, true);
  assert.equal(cache.index.items[1].previewExcerpt, "Hello");
  assert.equal(cache.index.items[1].version, "1.2");
  assert.equal((await adapter.fetch(preset, cache)).index, cache.index);
  assert.equal(clones, 2);
  await assert.rejects(fs.stat(tmp), { code: "ENOENT" });
  names = Array.from({ length: 201 }, (_, i) => "skills/s" + i + "/SKILL.md");
  shows = 0;
  assert.equal((await adapter.fetch(preset)).truncated, true);
  assert.equal(shows, 200);
  names = ["skills/first/SKILL.md", ...Array.from({ length: 4999 }, (_, i) => "file" + i), "skills/last/SKILL.md"];
  const capped = await adapter.fetch(preset);
  assert.equal(capped.truncated, true);
  assert.equal(capped.index.items.length, 1);
  const oversized = new GitRepoSourceAdapter({ dnsLookup, gitRunner: async (args, options) => {
    const value = await gitRunner(args, options);
    if (args[0] === "clone") {
      const file = path.join(options.cwd, "pack");
      await fs.writeFile(file, "");
      await fs.truncate(file, SKILL_SOURCE_GIT_MAX_STAGING_BYTES + 1);
    }
    return value;
  } });
  await assert.rejects(oversized.fetch(preset), { code: "source_repo_too_large" });
  await assert.rejects(fs.stat(tmp), { code: "ENOENT" });
});

test("默认四源首屏不等待，全量与单源复用在途任务，跨源最多两个，超时保留磁盘缓存", async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let now = Date.now(), probes = 0, active = 0, maxActive = 0, offline = false;
  const { service, create, request } = await sandbox(t, { now: () => now, gitRunner: async (args) => {
    if (args[0] === "ls-remote") {
      probes++;
      maxActive = Math.max(maxActive, ++active);
      await gate;
      active--;
      if (offline) throw new Error("secret");
      return sha + "\trefs/heads/main";
    }
    if (args[0] === "rev-parse") return sha;
    if (args[0] === "ls-tree") return tree(["skills/tool/SKILL.md", "skills/.curated/curated/SKILL.md"]);
    return "";
  } });
  const first = await service.listSkills();
  assert.ok(first.total >= 45 && first.stale);
  assert.equal(first.sourcesSummary?.filter(v => v.preset && v.enabled && v.syncing).length, 4);
  await service.listSkills();
  const jobs = [service.refreshSources(), service.refreshSources(preset.id)];
  release();
  await Promise.all(jobs);
  assert.equal(probes, 4);
  assert.equal(maxActive, 2);
  assert.equal((await service.listSkills({ sourceId: "openai-skills" })).total, 1);
  assert.equal(probes, 4);
  now += TTL + 1;
  offline = true;
  const cold = create();
  const stale = await cold.listSkills({ sourceId: "openai-skills" });
  assert.equal(stale.total, 1);
  assert.equal(stale.stale, true);
  await cold.refreshSources();
  const result = await request("POST", "sources/openai-skills/refresh");
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.refreshed, false);
  assert.doesNotMatch(JSON.stringify(result.body), /secret/);
  assert.equal((await request("POST", "sources/openai-skills/refresh?strict=1")).statusCode, 502);
  assert.equal((await service.listSkills({ sourceId: "openai-skills" })).total, 1);
});

test("REST 来源增删启停与重启、跨源重名拒绝和并存、精确升级与删除保留已装技能", async t => {
  const { service, manager, request, create, stateDir, setRevision } = await sandbox(t);
  const body = { url: "https://example.org/skills.json", kind: "auto", name: "自定义" };
  assert.equal((await request("DELETE", "sources/anthropics-skills")).statusCode, 403);
  assert.equal((await request("PATCH", "sources/rcodex-official", { enabled: false })).statusCode, 403);
  assert.equal((await request("PATCH", "sources/openai-skills", { scanRoots: ["../"] })).statusCode, 400);
  assert.equal((await request("PATCH", "sources/openai-skills", { name: "伪造" })).statusCode, 403);
  assert.equal((await request("GET", "sources")).body.maxSources, 16);
  const added = await request("POST", "sources", body);
  assert.equal(added.statusCode, 201);
  const { id } = added.body.source as { id: string };
  assert.equal((await request("POST", "sources", body)).statusCode, 409);
  const file = path.join(stateDir, "marketplace-sources-cache", id + ".cache.json");
  for (const p of [file, path.join(stateDir, "marketplace-sources.json")]) assert.equal((await fs.stat(p)).mode & 0o777, 0o600);
  await request("PATCH", "sources/" + id, { enabled: false });
  assert.equal((await create().listSources()).items.find(v => v.id === id)?.enabled, false);
  assert.equal((await service.listSkills({ sourceId: id })).total, 0);
  await request("PATCH", "sources/" + id, { enabled: true });
  await manager.createSkill({ id: "pdf", name: "原技能", markdown: "保留原文" });
  const item = (await service.listSkills({ sourceId: id, trustLevel: "custom" })).items[0];
  assert.equal(item.id, id + "--pdf");
  assert.equal(item.sourceName, "自定义");
  assert.equal(item.installed, false);
  assert.equal(item.conflict?.existingSkillId, "pdf");
  const url = "skills/" + item.id + "/install";
  const conflict = await request("POST", url, {});
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.body.error, "skill_id_conflict");
  assert.equal(conflict.body.suggestedSkillId, item.id);
  assert.equal((await request("POST", url, { conflictStrategy: "rename", targetSkillId: "../bad" })).statusCode, 400);
  const installed = await request("POST", url, { conflictStrategy: "rename", targetSkillId: "pdf-two" });
  assert.equal(installed.statusCode, 201);
  assert.equal((await service.installSkill(item.id)).alreadyInstalled, true);
  assert.equal(manager.findByLocalId("pdf-two")?.marketSourceId, id);
  assert.equal(manager.findByLocalId("pdf-two")?.marketRawId, "pdf");
  const next = "b".repeat(40);
  setRevision(next);
  await service.refreshSources(id);
  const updates = await service.checkUpdates();
  assert.deepEqual(updates.items.map(i => i.skillId), ["pdf-two"]);
  assert.equal((await service.updateSkill(item.id)).item.installedCommitSha, next);
  assert.equal((await service.checkUpdates()).count, 0);
  assert.equal((await request("DELETE", "sources/" + id)).statusCode, 200);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  await assert.rejects(service.updateSkill("pdf-two"), { code: "skill_market_not_found" });
  assert.equal((await manager.listSkills()).find(s => s.id === "pdf")?.markdown, "保留原文");
  assert.equal(manager.findByLocalId("pdf-two")?.marketId, item.id);
});

test("跨来源显式覆盖保留禁用状态与绑定，旧来源不再命中", async t => {
  const { service, manager } = await sandbox(t);
  const { source } = await service.addSource({ url: "https://example.org/skills.json" });
  await manager.initialize();
  const old = await manager.createSkill({ id: "pdf", name: "旧技能", markdown: "old", enabled: false,
    bindings: { scope: "scoped", botIds: ["bot-one"] }, marketMeta: { marketId: "pdf", marketVersion: "old" } });
  const item = (await service.installSkill(source.id + "--pdf", { conflictStrategy: "overwrite" })).item;
  assert.equal(item.id, "pdf");
  assert.equal(item.marketVersion, undefined);
  assert.equal(item.enabled, false);
  assert.deepEqual(item.bindings, old.bindings);
  assert.equal(manager.findByMarketId("pdf"), undefined);
  assert.equal(item.marketSourceId, source.id);
});

test("刷新中删除来源不会回写旧缓存", async t => {
  let unblock!: () => void;
  let start!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  const started = new Promise<void>(resolve => { start = resolve; });
  let calls = 0;
  const { service, stateDir } = await sandbox(t, { fetchImpl: async () => {
    if (++calls > 1) { start(); await gate; }
    return Response.json(index());
  } });
  const { source } = await service.addSource({ url: "https://example.org/market.json" });
  const refresh = service.refreshSources(source.id);
  await started;
  await service.changeSource(source.id);
  unblock();
  await refresh;
  await assert.rejects(fs.stat(path.join(stateDir, "marketplace-sources-cache", source.id + ".cache.json")), { code: "ENOENT" });
  assert.equal((await service.listSources()).items.length, 5);
});
