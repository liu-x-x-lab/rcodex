import fs from "node:fs/promises";
import path from "node:path";
import {
  distillConversationBatch,
  resolveDistillModelTarget,
  type BatchDistillTurn,
  type DistillAutoRouteSettings,
  type DistilledMemoryCandidate,
} from "../src/memory-bridge/memory-batch-distiller.js";
import { computeMemorySemanticSimilarity } from "../src/memory-bridge/memory-fingerprint.js";
import type { StoredProviderConfig } from "../src/provider-config.js";

interface RawBotGroupMessage {
  seq: number;
  senderType: "user" | "bot" | "system";
  senderBotId?: string;
  senderName: string;
  content: string;
  createdAt: string;
}

function parseCliArgs(argv: string[]): {
  dataDir: string;
  groupId: string;
  limit: number;
  outPath: string;
} {
  let dataDir = "/data/remote_vibecoding_app/services/gateway/data";
  let groupId = "product-design-studio";
  let limit = 100;
  let outPath = path.join(dataDir, "botgroups", groupId, "workspace", "memory-shadow-audit-report.md");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) dataDir = argv[++i]!;
    else if (arg === "--group-id" && argv[i + 1]) groupId = argv[++i]!;
    else if (arg === "--limit" && argv[i + 1]) limit = Math.max(10, Number(argv[++i]) || 100);
    else if (arg === "--out" && argv[i + 1]) outPath = argv[++i]!;
  }
  return { dataDir, groupId, limit, outPath };
}

/** 按真实协作波次分批：管理员发起新议题时把上一波（含至少1条有效发言）切为一轮收口批次。 */
function splitIntoCollaborationBatches(messages: RawBotGroupMessage[]): Array<{
  seqRange: string;
  messages: RawBotGroupMessage[];
}> {
  const batches: Array<{ seqRange: string; messages: RawBotGroupMessage[] }> = [];
  let current: RawBotGroupMessage[] = [];

  const flush = () => {
    if (current.length === 0) return;
    const firstSeq = current[0]!.seq;
    const lastSeq = current[current.length - 1]!.seq;
    batches.push({
      seqRange: firstSeq === lastSeq ? `#${firstSeq}` : `#${firstSeq}~#${lastSeq}`,
      messages: current,
    });
    current = [];
  };

  for (const msg of messages) {
    if (msg.senderType === "system") continue;
    if (
      msg.senderType === "user"
      && current.some((m) => m.senderType === "bot")
    ) {
      flush();
    }
    current.push(msg);
    if (current.length >= 8) {
      flush();
    }
  }
  flush();
  return batches;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const providersPath = path.join(args.dataDir, "providers.json");
  const settingsPath = path.join(args.dataDir, "botgroups", "settings.json");
  const messagesPath = path.join(args.dataDir, "botgroups", args.groupId, "messages.ndjson");

  const [providersRaw, settingsRaw, messagesRaw] = await Promise.all([
    fs.readFile(providersPath, "utf8"),
    fs.readFile(settingsPath, "utf8").catch(() => "{}"),
    fs.readFile(messagesPath, "utf8"),
  ]);

  const providersList = JSON.parse(providersRaw) as StoredProviderConfig[];
  const settings = JSON.parse(settingsRaw) as DistillAutoRouteSettings;
  const providerMap = new Map(providersList.map((p) => [p.id, p]));
  const modelTarget = resolveDistillModelTarget(
    {
      list: () => providersList,
      get: (id) => providerMap.get(id),
    },
    settings,
  );

  if (!modelTarget) {
    throw new Error("未找到可用的轻量蒸馏模型配置，无法运行离线影子抽检。");
  }

  const allMessages = messagesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RawBotGroupMessage);

  const sampleMessages = allMessages.slice(-args.limit);
  const batches = splitIntoCollaborationBatches(sampleMessages);

  const acceptedEntries: Array<DistilledMemoryCandidate & { seqRange: string; merged?: boolean }> = [];
  const batchReports: Array<{
    seqRange: string;
    messageCount: number;
    ok: boolean;
    reason?: string;
    latencyMs: number;
    preview: string;
    kept: DistilledMemoryCandidate[];
    mergedCount: number;
  }> = [];

  for (const batch of batches) {
    const turns: BatchDistillTurn[] = batch.messages.map((m) => ({
      speakerType: m.senderType,
      speakerName: m.senderName,
      ...(m.senderBotId ? { botId: m.senderBotId } : {}),
      content: m.content,
      sourceRef: `botgroup:${args.groupId}#${m.seq}`,
      createdAt: m.createdAt,
    }));

    const existingSummaries = acceptedEntries.slice(-30).map((e) => `${e.title}：${e.content.slice(0, 140)}`);
    const t0 = Date.now();
    const res = await distillConversationBatch({
      turns,
      modelTarget,
      existingSummaries,
      timeoutMs: 25_000,
    });
    const latencyMs = Date.now() - t0;

    let mergedCount = 0;
    for (const item of res.items) {
      const candidateText = `${item.title}\n${item.content}`;
      const match = acceptedEntries.find(
        (existing) => computeMemorySemanticSimilarity(`${existing.title}\n${existing.content}`, candidateText) >= 0.88,
      );
      if (match) {
        mergedCount += 1;
        if (item.content.length > match.content.length) {
          match.content = item.content;
        }
        match.relatedPaths = [...new Set([...match.relatedPaths, ...item.relatedPaths])].slice(0, 8);
        match.merged = true;
      } else {
        acceptedEntries.push({ ...item, seqRange: batch.seqRange });
      }
    }

    const previewMsg = batch.messages
      .map((m) => `[${m.senderName}] ${m.content.replace(/\s+/g, " ").slice(0, 60)}`)
      .slice(0, 2)
      .join(" | ");

    batchReports.push({
      seqRange: batch.seqRange,
      messageCount: batch.messages.length,
      ok: res.ok,
      reason: res.reason,
      latencyMs,
      preview: previewMsg,
      kept: res.items,
      mergedCount,
    });
  }

  const droppedBatches = batchReports.filter((b) => b.ok && b.kept.length === 0);
  const failedBatches = batchReports.filter((b) => !b.ok);
  const totalRawCandidateTurns = sampleMessages.filter((m) => m.senderType !== "system").length;
  const botTurnsCount = sampleMessages.filter((m) => m.senderType === "bot").length;

  const lines: string[] = [
    `# 记忆采集聚批语义蒸馏 · 离线影子抽检报告`,
    ``,
    `- **抽检群组**：\`${args.groupId}\``,
    `- **样本区间**：最近 ${sampleMessages.length} 条真实消息（\`#${sampleMessages[0]?.seq ?? 0}\` ~ \`#${sampleMessages[sampleMessages.length - 1]?.seq ?? 0}\`，有效对话消息 ${totalRawCandidateTurns} 条，其中 Bot 发言 ${botTurnsCount} 条）`,
    `- **蒸馏模型**：\`${modelTarget.model}\`（复用 \`autoRouteProviderConfigId\`，离线只读试跑，**0 写入正式记忆库**）`,
    `- **聚批数量**：按协作议题收口切分为 **${batches.length} 批**`,
    `- **蒸馏结果汇总**：`,
    `  - 旧方案（每轮原文直灌）预计入库：**~${botTurnsCount} 条**（几乎每条汇报/派单/验收全进）`,
    `  - 新方案（聚批蒸馏 + 相似度 ≥0.88 合并）实际净沉淀：**${acceptedEntries.length} 条**（合并去重 ${batchReports.reduce((s, b) => s + b.mergedCount, 0)} 条，纯噪音整批丢弃 ${droppedBatches.length} 批，模型异常批次 ${failedBatches.length} 批）`,
    `  - **存储降噪比**：从 ${botTurnsCount} 条压缩至 **${acceptedEntries.length} 条**（过滤约 **${botTurnsCount > 0 ? Math.round(((botTurnsCount - acceptedEntries.length) / botTurnsCount) * 100) : 0}%** 的过程流水噪音）`,
    ``,
    `---`,
    ``,
    `## 一、提炼保留的长期记忆条目（共 ${acceptedEntries.length} 条）`,
    ``,
    `| # | 来源波次 | 类型 | 标题 | 原子化结论 | 关联路径 |`,
    `| :--- | :--- | :--- | :--- | :--- | :--- |`,
  ];

  acceptedEntries.forEach((entry, idx) => {
    const safeTitle = entry.title.replace(/\|/g, "\\|");
    const safeContent = entry.content.replace(/\|/g, "\\|");
    const pathsText = entry.relatedPaths.length > 0 ? `\`${entry.relatedPaths.join("`, `")}\`` : "-";
    lines.push(`| ${idx + 1} | ${entry.seqRange}${entry.merged ? " (含合并)" : ""} | \`${entry.kind}\` | ${safeTitle} | ${safeContent} | ${pathsText} |`);
  });

  lines.push(
    ``,
    `---`,
    ``,
    `## 二、各协作波次「保留 vs 丢弃」逐批对照明细`,
    ``,
  );

  for (const b of batchReports) {
    lines.push(`### ${b.seqRange}（${b.messageCount} 条消息，耗时 ${b.latencyMs}ms）`);
    lines.push(`- **上下文摘要**：${b.preview}`);
    if (!b.ok) {
      lines.push(`- **结果**：⚠️ 模型异常降级跳过（\`${b.reason}\`，未回退原文直灌）`);
    } else if (b.kept.length === 0) {
      lines.push(`- **结果**：🗑️ **整批丢弃**（识别为过程流水/发版回执/派单协调/寒暄，无跨会话长期知识）`);
    } else {
      lines.push(`- **结果**：✅ **提炼 ${b.kept.length} 条**${b.mergedCount > 0 ? `（其中 ${b.mergedCount} 条合并到既有结论）` : ""}`);
      for (const item of b.kept) {
        lines.push(`  - \`[${item.kind}]\` **${item.title}**：${item.content}`);
      }
    }
    lines.push(``);
  }

  await fs.mkdir(path.dirname(args.outPath), { recursive: true });
  await fs.writeFile(args.outPath, lines.join("\n"), "utf8");
  console.log(
    JSON.stringify(
      {
        outPath: args.outPath,
        sampleCount: sampleMessages.length,
        botTurnsCount,
        batchesCount: batches.length,
        keptCount: acceptedEntries.length,
        droppedBatchesCount: droppedBatches.length,
        failedBatchesCount: failedBatches.length,
        model: modelTarget.model,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
