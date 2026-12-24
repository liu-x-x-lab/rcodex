import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extractHeuristicMemories,
  extractHeuristicPersonaUpdates,
  mergeBulletsIntoMarkdown,
  TaskBotMemoryCurator,
} from "./taskbot-memory-curator.js";
import { buildTaskBotHiddenInstructions } from "./taskbot-prompt.js";
import { TaskBotStore } from "./taskbot-store.js";

test("TaskBotMemoryCurator: extracts durable conventions/facts/persona, redacts secrets, and writes daily log + MEMORY.md", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-curator-"));
  const store = new TaskBotStore(tempDir, () => new Date("2026-12-01T11:30:00Z"));
  const curator = new TaskBotMemoryCurator(store, {
    debounceMs: 10,
    now: () => new Date("2026-12-01T11:30:00Z"),
  });

  try {
    const created = await store.createBot({
      id: "dev-bot",
      name: "研发小助手",
      template: "dev-assistant",
    });
    assert.equal(created.bot.personaState?.bootstrapStatus, "pending");

    const result = await curator.extractAndApply(
      (await store.requireBot("dev-bot")),
      {
        sourceType: "chat_turn",
        sourceLabel: "对话回合",
        userTexts: [
          "记住以后统一使用 pnpm 运行单测，不要直接推远端分支。",
          "以后叫我老刘，语气直接一点，先给结论再给代码定位。",
          "我的秘钥是 sk-" + "1234567890abcdef1234567890abcdef 不要记错。",
          "好的，谢谢。",
        ],
      },
    );

    assert.ok(result.addedMemories.length >= 1);
    assert.ok(result.appliedPersonaUpdates.length >= 2);
    assert.match(result.coreFiles.memory, /pnpm/);
    assert.doesNotMatch(result.coreFiles.memory, /sk-1234567890/);
    assert.match(result.coreFiles.identity, /老刘/);
    assert.match(result.coreFiles.identity, /语气直接一点/);
    assert.equal(result.coreFiles.dailyLogs.length, 1);

    const dailyLog = await store.readDailyMemoryLog("dev-bot", "2026-12-01");
    assert.match(dailyLog.content, /pnpm/);
    assert.match(dailyLog.content, /老刘/);

    // 重复提取同一内容不应重复写入 MEMORY.md
    const second = await curator.extractAndApply(
      (await store.requireBot("dev-bot")),
      {
        sourceType: "chat_turn",
        sourceLabel: "重复回合",
        userTexts: ["记住以后统一使用 pnpm 运行单测，不要直接推远端分支。"],
      },
    );
    assert.equal(second.addedMemories.length, 0);
  } finally {
    curator.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("TaskBotMemoryCurator: extracts persona from workspace README/AGENTS and marks bootstrap completed", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-persona-"));
  const repoDir = path.join(tempDir, "demo-repo");
  await fs.mkdir(repoDir, { recursive: true });
  await fs.writeFile(
    path.join(repoDir, "package.json"),
    JSON.stringify({ name: "fulcrum-bridge", description: "企业群消息与自动化插件平台" }),
  );
  await fs.writeFile(
    path.join(repoDir, "AGENTS.md"),
    "# 规范\n- 禁止直接修改生产环境容器配置文件\n- 必须通过单元测试后才能提交\n",
  );

  const store = new TaskBotStore(tempDir);
  const curator = new TaskBotMemoryCurator(store);

  try {
    await store.createBot({
      id: "fulcrum-bot",
      name: "Fulcrum 研发助手",
      workspacePath: repoDir,
      description: "负责 Fulcrum 后端插件开发与缺陷排查",
    });

    const beforeFiles = await store.readCoreFiles("fulcrum-bot");
    assert.equal(beforeFiles.personaState.bootstrapStatus, "pending");

    // 首次引导未完成时，隐藏系统指令应注入 Orca Bootstrap 引导协议
    const bot = await store.requireBot("fulcrum-bot");
    const promptBefore = buildTaskBotHiddenInstructions({
      bot,
      botHomeDir: store.botDir("fulcrum-bot"),
      coreFiles: beforeFiles,
      knowledgeFiles: [],
      stage: "direct",
      taskId: "primary",
    });
    assert.match(promptBefore, /IDENTITY\.md/);
    assert.match(promptBefore, /初次人格引导（Orca Bootstrap 协议）/);

    const extracted = await curator.extractPersonaFromContext("fulcrum-bot");
    assert.equal(extracted.personaState.bootstrapStatus, "completed");
    assert.ok(extracted.personaState.completeness >= 75);
    assert.match(extracted.coreFiles.identity, /fulcrum-bridge/);
    assert.match(extracted.coreFiles.identity, /禁止直接修改生产环境容器配置文件/);

    // 完成后隐藏指令不再反复引导
    const promptAfter = buildTaskBotHiddenInstructions({
      bot,
      botHomeDir: store.botDir("fulcrum-bot"),
      coreFiles: extracted.coreFiles,
      knowledgeFiles: [],
      stage: "direct",
      taskId: "primary",
    });
    assert.doesNotMatch(promptAfter, /初次人格引导（Orca Bootstrap 协议）/);
  } finally {
    curator.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("TaskBotMemoryCurator helpers: ignores questions/low-signal and prunes ledger when exceeding byte budget", () => {
  const mems = extractHeuristicMemories({
    sourceType: "chat_turn",
    sourceLabel: "test",
    userTexts: ["以后用 pnpm 跑测试吗？", "好的", "决定采用 SQLite WAL 模式存储会话索引。"],
  });
  assert.equal(mems.length, 1);
  assert.equal(mems[0]?.section, "decisions");

  const persona = extractHeuristicPersonaUpdates({
    sourceType: "chat_turn",
    sourceLabel: "test",
    userTexts: ["你负责维护支付网关模块，汇报时先给结论。"],
  });
  assert.ok(persona.length >= 1);

  const merged = mergeBulletsIntoMarkdown(
    "# 记忆\n\n## 长期约定\n- 保持中文回复\n\n## 已处理台账\n- 旧记录1\n- 旧记录2\n",
    "记忆",
    [{ sectionTitle: "已处理台账", text: "新交付记录：修复鉴权超时" }],
    140,
    "已处理台账",
  );
  assert.ok(Buffer.byteLength(merged.markdown, "utf8") <= 140);
  assert.match(merged.markdown, /保持中文回复/);
  assert.match(merged.markdown, /修复鉴权超时/);
});
