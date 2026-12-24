import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { buildGroupChatStaticInstructions } from "./botgroup/botgroup-prompt.js";
import { buildTaskBotHiddenInstructions } from "./taskbot-prompt.js";
import {
  invalidateTaskBotSkillsCache,
  listAvailableTaskBotSkills,
  parseSkillFrontmatter,
  parseTaskBotSkills,
} from "./taskbot-skills.js";
import { TaskBotStore } from "./taskbot-store.js";

test("parseSkillFrontmatter 与 listAvailableTaskBotSkills 正确解析本机技能目录并去重", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-skills-"));
  try {
    const dirA = path.join(tmpDir, "agents-skills");
    const dirB = path.join(tmpDir, "gemini-skills");
    await fs.mkdir(path.join(dirA, "shadcn"), { recursive: true });
    await fs.mkdir(path.join(dirA, "ui-ux-pro-max"), { recursive: true });
    await fs.mkdir(path.join(dirB, "shadcn"), { recursive: true });
    await fs.mkdir(path.join(dirB, "glisse"), { recursive: true });

    await fs.writeFile(
      path.join(dirA, "shadcn", "SKILL.md"),
      [
        "---",
        "name: shadcn",
        "description: Manages shadcn components and projects.",
        "---",
        "# shadcn",
      ].join("\n"),
      "utf8",
    );
    await fs.writeFile(
      path.join(dirA, "ui-ux-pro-max", "SKILL.md"),
      [
        "---",
        "name: ui-ux-pro-max",
        "description: >",
        "  UI/UX design intelligence for web, mobile,",
        "  and desktop interfaces.",
        "---",
      ].join("\n"),
      "utf8",
    );
    await fs.writeFile(
      path.join(dirB, "shadcn", "SKILL.md"),
      "---\nname: shadcn-dup\ndescription: Duplicate should be ignored\n---\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(dirB, "glisse", "SKILL.md"),
      "---\nname: glisse\ndescription: Liquid Glass UI system\n---\n",
      "utf8",
    );

    const parsed = parseSkillFrontmatter("---\nname: demo\ndescription: 'Line A'\n---\n");
    assert.equal(parsed.name, "demo");
    assert.equal(parsed.description, "Line A");

    const skills = await listAvailableTaskBotSkills({
      roots: [
        { source: "agents", dir: dirA },
        { source: "gemini", dir: dirB },
      ],
      forceRefresh: true,
    });
    assert.equal(skills.length, 3);
    const shadcn = skills.find((s) => s.id === "shadcn");
    assert.ok(shadcn);
    assert.equal(shadcn.source, "agents");
    assert.equal(shadcn.description, "Manages shadcn components and projects.");
    const uipro = skills.find((s) => s.id === "ui-ux-pro-max");
    assert.equal(uipro?.description, "UI/UX design intelligence for web, mobile, and desktop interfaces.");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("TaskBotStore 持久化结构化 skills 并同时注入单聊与 BOT 群系统提示", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-skills-"));
  try {
    const store = new TaskBotStore(tmpDir);
    await store.ensureRoot();

    assert.throws(
      () => parseTaskBotSkills([{ id: "bad", path: "/tmp/../etc/passwd" }]),
      /路径不合法/,
    );

    const created = await store.createBot({
      id: "ux-designer",
      name: "UX 交互体验专家",
      skills: [
        {
          id: "shadcn",
          name: "shadcn",
          description: "Manages shadcn components and projects.",
          path: "/home/test/.agents/skills/shadcn/SKILL.md",
        },
      ],
    });
    assert.equal(created.bot.skills.length, 1);
    assert.equal(created.bot.skills[0]!.id, "shadcn");

    const updated = await store.updateBot("ux-designer", {
      skills: [
        ...created.bot.skills,
        {
          id: "ui-ux-pro-max",
          name: "ui-ux-pro-max",
          path: "/home/test/.agents/skills/ui-ux-pro-max/SKILL.md",
          note: "优先执行本地规则检索脚本",
        },
      ],
    });
    assert.equal(updated.skills?.length, 2);

    const coreFiles = await store.readCoreFiles("ux-designer");
    const singlePrompt = buildTaskBotHiddenInstructions({
      bot: updated,
      botHomeDir: store.botDir("ux-designer"),
      coreFiles,
      knowledgeFiles: [],
      stage: "direct",
      taskId: "t-1",
    });
    assert.match(singlePrompt, /=== 小助手专属技能（Skills） ===/);
    assert.match(singlePrompt, /\/home\/test\/\.agents\/skills\/shadcn\/SKILL\.md/);
    assert.match(singlePrompt, /优先执行本地规则检索脚本/);

    const groupPrompt = buildGroupChatStaticInstructions({
      group: {
        id: "design-group",
        name: "设计专家群",
        description: "",
        enabled: true,
        members: [{ botId: "ux-designer", role: "lead", handle: "ux", focus: "交互体验" }],
        orchestration: { autonomousEnabled: true },
        createdAt: "2026-12-03T00:00:00Z",
        updatedAt: "2026-12-03T00:00:00Z",
      },
      member: { botId: "ux-designer", role: "lead", handle: "ux", focus: "交互体验" },
      bot: updated,
      botHomeDir: store.botDir("ux-designer"),
      coreFiles,
      knowledgeFiles: [],
      nameByBotId: new Map([["ux-designer", "UX 交互体验专家"]]),
    });
    assert.match(groupPrompt, /## 专属技能（Skills）/);
    assert.match(groupPrompt, /shadcn/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("BotGroupStore 维护 O(1) 最新动态缩略预览并跳过内部进度事件", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-preview-"));
  try {
    const store = new BotGroupStore(tmpDir);
    await store.ensureRoot();
    await store.createGroup({
      id: "demo-group",
      name: "演示群",
      members: [{ botId: "pm", role: "lead", handle: "pm", focus: "产品" }],
    });
    await store.appendMessage("demo-group", {
      senderType: "bot",
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      kind: "chat",
      content: "## 结论\n已产出 **Phase 1** 完整改造方案，准备启动并行研发。",
    });
    await store.appendMessage("demo-group", {
      senderType: "bot",
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      kind: "stage_event",
      content: "内部进度回执",
      meta: { progress: true },
    });

    const index = await store.getMessageIndex("demo-group");
    assert.equal(index.lastMessageSenderName, "产品经理 · PM");
    assert.equal(index.lastMessagePreview, "结论 已产出 Phase 1 完整改造方案，准备启动并行研发。");
    assert.ok(index.lastMessageAt);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("listAvailableTaskBotSkills 冷缓存并发调用合并为单次目录扫描", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-skills-dedup-"));
  try {
    const dirA = path.join(tmpDir, "skills");
    await fs.mkdir(path.join(dirA, "alpha-skill"), { recursive: true });
    await fs.writeFile(
      path.join(dirA, "alpha-skill", "SKILL.md"),
      "---\nname: alpha-skill\ndescription: First skill\n---\n",
      "utf8",
    );

    invalidateTaskBotSkillsCache();
    const roots = [{ source: "agents", dir: dirA }];
    const [r1, r2, r3] = await Promise.all([
      listAvailableTaskBotSkills({ roots }),
      listAvailableTaskBotSkills({ roots }),
      listAvailableTaskBotSkills({ roots }),
    ]);

    assert.equal(r1.length, 1);
    assert.equal(r1[0]?.id, "alpha-skill");
    assert.equal(r1, r2);
    assert.equal(r2, r3);
  } finally {
    invalidateTaskBotSkillsCache();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
