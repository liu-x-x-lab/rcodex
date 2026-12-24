import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { BotGroupConfig } from "../botgroup/botgroup-types.js";
import type { RemoteSession } from "../session.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { TaskBotStore } from "../taskbot-store.js";
import type { TaskBotPublicView } from "../taskbot-types.js";
import type {
  PluginBotRosterGroupItem,
  PluginBotRosterItem,
} from "./rpc-service.js";
import {
  classifyTelemetrySource,
  controlledGroupNames,
  sanitizeTelemetryShortText,
  type PluginSessionAttribution,
} from "./telemetry-service.js";

export const BOT_ROSTER_MAX_BOTS = 100;
export const BOT_ROSTER_MAX_GROUPS_PER_BOT = 32;
export const BOT_ATTRIBUTION_CACHE_TTL_MS = 30_000;
const TASK_SCAN_LIMIT_PER_BOT = 12;

export function sanitizeBotRosterText(raw: unknown, maxLen: number): string {
  return sanitizeTelemetryShortText(raw, maxLen);
}

/**
 * 构建脱敏且受控容量的智能体花名册（上限 100 条，单智能体最多 32 个群；严禁透出提示词/路径/密钥/邮箱）。
 */
export function buildSanitizedBotRoster(
  bots: TaskBotPublicView[],
  groups: BotGroupConfig[],
  opts?: { includeDisabled?: boolean },
): PluginBotRosterItem[] {
  const includeDisabled = opts?.includeDisabled === true;
  const groupsByBotId = new Map<string, PluginBotRosterGroupItem[]>();

  for (const group of groups) {
    const groupName = sanitizeBotRosterText(group.name, 64) || group.id;
    for (const member of group.members ?? []) {
      const list = groupsByBotId.get(member.botId) ?? [];
      if (list.length >= BOT_ROSTER_MAX_GROUPS_PER_BOT) continue;
      const handle = sanitizeBotRosterText(member.handle, 48);
      const role = sanitizeBotRosterText(member.role, 48);
      list.push({
        groupId: group.id,
        groupName,
        ...(handle ? { handle } : {}),
        ...(role ? { role } : {}),
      });
      groupsByBotId.set(member.botId, list);
    }
  }

  const filtered = includeDisabled ? bots : bots.filter((bot) => bot.enabled);
  const sorted = filtered.slice().sort((a, b) => {
    const nameDiff = (a.name || a.id).localeCompare(b.name || b.id, "zh-CN");
    return nameDiff !== 0 ? nameDiff : a.id.localeCompare(b.id);
  });

  return sorted.slice(0, BOT_ROSTER_MAX_BOTS).map((bot) => {
    const botGroups = groupsByBotId.get(bot.id) ?? [];
    const primaryRole =
      botGroups[0]?.role
      || sanitizeBotRosterText(bot.description, 48)
      || undefined;
    const safeName = sanitizeBotRosterText(bot.name, 64) || bot.id;
    const safeModel = sanitizeBotRosterText(bot.model, 80);

    return {
      id: bot.id,
      name: safeName,
      ...(primaryRole ? { role: primaryRole } : {}),
      provider: String(bot.provider || "codex"),
      ...(safeModel ? { model: safeModel } : {}),
      enabled: bot.enabled === true,
      groups: botGroups,
    };
  });
}

interface CachedAttributionSnapshot {
  builtAtMs: number;
  persistedBySessionId: Map<string, PluginSessionAttribution>;
  botById: Map<string, { id: string; name: string }>;
  botByName: Map<string, { id: string; name: string }>;
  groupById: Map<
    string,
    {
      id: string;
      name: string;
      memberByBotId: Map<string, { botId: string; handle?: string }>;
      memberByName: Map<string, { botId: string; name: string; handle?: string }>;
    }
  >;
  groupByName: Map<string, string>;
}

export interface BotAttributionServiceDeps {
  taskBotStore: Pick<TaskBotStore, "listBots" | "listChatThreads" | "listTasks" | "getTask">;
  taskBotService: Pick<TaskBotService, "getActiveSessionAttributions">;
  botGroupService: Pick<BotGroupService, "getActiveSessionAttributions"> & {
    store: Pick<BotGroupService["store"], "listGroups" | "getMemberSessions" | "getMemberSessionHistory">;
  };
  cacheTtlMs?: number;
  now?: () => number;
}

/**
 * 三层会话归属解析与花名册服务（内存实时绑定 > 持久化会话索引 > 标题精确反查），
 * 内置 30 秒 TTL 内存缓存与 single-flight 刷新，防止遥测热路径同步扫盘。
 */
export class BotAttributionService {
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private snapshot?: CachedAttributionSnapshot;
  private refreshInFlight?: Promise<void>;

  constructor(private readonly deps: BotAttributionServiceDeps) {
    this.cacheTtlMs = deps.cacheTtlMs ?? BOT_ATTRIBUTION_CACHE_TTL_MS;
    this.now = deps.now ?? Date.now;
  }

  /** 按需预热或刷新 TTL 缓存（single-flight 去重）。 */
  async ensureCacheWarm(): Promise<void> {
    const nowMs = this.now();
    if (this.snapshot && nowMs - this.snapshot.builtAtMs < this.cacheTtlMs) {
      return;
    }
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = this.rebuildCache().finally(() => {
      this.refreshInFlight = undefined;
    });
    return this.refreshInFlight;
  }

  /** 强刷缓存（用于测试或写操作后主动失效）。 */
  invalidateCache(): void {
    this.snapshot = undefined;
  }

  async listBots(opts?: { includeDisabled?: boolean }): Promise<PluginBotRosterItem[]> {
    const [bots, groups] = await Promise.all([
      this.deps.taskBotStore.listBots(),
      this.deps.botGroupService.store.listGroups(),
    ]);
    return buildSanitizedBotRoster(bots, groups, opts);
  }

  /**
   * 同步批量解析会话归属（O(1) 查表；若缓存过期则后台异步触发刷新，绝不阻塞 telemetry.getLive()）。
   */
  resolveSessionAttributions(sessions: RemoteSession[]): Map<string, PluginSessionAttribution> {
    const result = new Map<string, PluginSessionAttribution>();
    if (sessions.length === 0) return result;

    const snap = this.snapshot;
    if (!snap || this.now() - snap.builtAtMs >= this.cacheTtlMs) {
      void this.ensureCacheWarm().catch(() => undefined);
    }

    // 优先级 1：内存实时活跃绑定（每次调用直接 O(1) 读取最新 Map）
    const activeGroupBySession = new Map<
      string,
      { groupId: string; botId: string; botName: string }
    >();
    for (const item of this.deps.botGroupService.getActiveSessionAttributions()) {
      activeGroupBySession.set(item.sessionId, item);
    }
    const activeBotBySession = new Map<string, string>();
    for (const item of this.deps.taskBotService.getActiveSessionAttributions()) {
      activeBotBySession.set(item.sessionId, item.botId);
    }

    for (const session of sessions) {
      const sid = session.id;
      const activeGroup = activeGroupBySession.get(sid);
      if (activeGroup) {
        const groupInfo = snap?.groupById.get(activeGroup.groupId);
        const memberInfo = groupInfo?.memberByBotId.get(activeGroup.botId);
        const botInfo = snap?.botById.get(activeGroup.botId);
        result.set(sid, {
          botId: activeGroup.botId,
          botName: botInfo?.name || activeGroup.botName,
          groupId: activeGroup.groupId,
          ...(groupInfo?.name ? { groupName: groupInfo.name } : {}),
          ...(memberInfo?.handle ? { botHandle: memberInfo.handle } : {}),
        });
        continue;
      }

      const activeBotId = activeBotBySession.get(sid);
      if (activeBotId) {
        const botInfo = snap?.botById.get(activeBotId);
        result.set(sid, {
          botId: activeBotId,
          ...(botInfo?.name ? { botName: botInfo.name } : {}),
        });
        continue;
      }

      // 优先级 2：持久化会话索引
      const persisted = snap?.persistedBySessionId.get(sid);
      if (persisted) {
        result.set(sid, persisted);
        continue;
      }

      // 优先级 3：标题精确反查兜底（历史遗留会话）
      if (snap) {
        const titleFallback = this.resolveByTitle(session, snap);
        if (titleFallback) {
          result.set(sid, titleFallback);
        }
      }
    }

    return result;
  }

  private resolveByTitle(
    session: RemoteSession,
    snap: CachedAttributionSnapshot,
  ): PluginSessionAttribution | undefined {
    const rawTitle = (session.displayName || session.title || "").trim();
    if (!rawTitle) return undefined;
    const { sourceType } = classifyTelemetrySource(session);

    if (sourceType === "botgroup") {
      const names = controlledGroupNames(session);
      if (!names?.bot) return undefined;
      const { group: groupNameRaw, bot: botNameRaw } = names;
      const groupId = snap.groupByName.get(groupNameRaw);
      const groupInfo = groupId ? snap.groupById.get(groupId) : undefined;
      if (groupInfo) {
        const member = groupInfo.memberByName.get(botNameRaw);
        if (member) {
          return {
            botId: member.botId,
            botName: member.name,
            groupId: groupInfo.id,
            groupName: groupInfo.name,
            ...(member.handle ? { botHandle: member.handle } : {}),
          };
        }
        const globalBot = snap.botByName.get(botNameRaw);
        return {
          ...(globalBot ? { botId: globalBot.id, botName: globalBot.name } : { botName: botNameRaw }),
          groupId: groupInfo.id,
          groupName: groupInfo.name,
        };
      }
      const globalBot = snap.botByName.get(botNameRaw);
      if (globalBot) {
        return {
          botId: globalBot.id,
          botName: globalBot.name,
          groupName: groupNameRaw,
        };
      }
      return undefined;
    }

    if (sourceType === "taskbot") {
      const match = rawTitle.match(/^\[(?:智能体|小助手)\]\s*([^·:\n]{1,64})/);
      if (!match?.[1]?.trim()) return undefined;
      const botNameRaw = match[1].trim();
      const bot = snap.botByName.get(botNameRaw);
      if (!bot) return undefined;
      return {
        botId: bot.id,
        botName: bot.name,
      };
    }

    return undefined;
  }

  private async rebuildCache(): Promise<void> {
    const [bots, groups] = await Promise.all([
      this.deps.taskBotStore.listBots().catch(() => [] as TaskBotPublicView[]),
      this.deps.botGroupService.store.listGroups().catch(() => [] as BotGroupConfig[]),
    ]);

    const botById = new Map<string, { id: string; name: string }>();
    const botByName = new Map<string, { id: string; name: string }>();
    for (const bot of bots) {
      const safeName = sanitizeBotRosterText(bot.name, 64) || bot.id;
      const entry = { id: bot.id, name: safeName };
      botById.set(bot.id, entry);
      if (!botByName.has(safeName)) {
        botByName.set(safeName, entry);
      }
      if (bot.name && !botByName.has(bot.name.trim())) {
        botByName.set(bot.name.trim(), entry);
      }
    }

    const groupById: CachedAttributionSnapshot["groupById"] = new Map();
    const groupByName = new Map<string, string>();
    const persistedBySessionId = new Map<string, PluginSessionAttribution>();

    for (const group of groups) {
      const safeGroupName = sanitizeBotRosterText(group.name, 64) || group.id;
      const memberByBotId = new Map<string, { botId: string; handle?: string }>();
      const memberByName = new Map<string, { botId: string; name: string; handle?: string }>();
      for (const m of group.members ?? []) {
        const safeHandle = sanitizeBotRosterText(m.handle, 48) || undefined;
        memberByBotId.set(m.botId, { botId: m.botId, ...(safeHandle ? { handle: safeHandle } : {}) });
        const botInfo = botById.get(m.botId);
        if (botInfo) {
          memberByName.set(botInfo.name, {
            botId: m.botId,
            name: botInfo.name,
            ...(safeHandle ? { handle: safeHandle } : {}),
          });
        }
      }
      groupById.set(group.id, {
        id: group.id,
        name: safeGroupName,
        memberByBotId,
        memberByName,
      });
      if (!groupByName.has(safeGroupName)) {
        groupByName.set(safeGroupName, group.id);
      }
      if (group.name && !groupByName.has(group.name.trim())) {
        groupByName.set(group.name.trim(), group.id);
      }
    }

    // 并发读取群持久化会话绑定与历史索引
    await Promise.all(
      groups.map(async (group) => {
        const groupInfo = groupById.get(group.id)!;
        const [memberSessions, history] = await Promise.all([
          this.deps.botGroupService.store.getMemberSessions(group.id).catch(() => ({})),
          this.deps.botGroupService.store.getMemberSessionHistory(group.id).catch(() => []),
        ]);
        for (const rec of history) {
          if (!rec.sessionId) continue;
          const botInfo = botById.get(rec.botId);
          const memberInfo = groupInfo.memberByBotId.get(rec.botId);
          const handle = memberInfo?.handle || sanitizeBotRosterText(rec.botHandle, 48) || undefined;
          persistedBySessionId.set(rec.sessionId, {
            botId: rec.botId,
            botName: botInfo?.name || sanitizeBotRosterText(rec.botName, 64) || rec.botId,
            groupId: group.id,
            groupName: groupInfo.name,
            ...(handle ? { botHandle: handle } : {}),
          });
        }
        // 当前 member-sessions 绑定优先级高于旧 history 记录
        for (const binding of Object.values(memberSessions)) {
          if (!binding?.sessionId) continue;
          const botInfo = botById.get(binding.botId);
          const memberInfo = groupInfo.memberByBotId.get(binding.botId);
          persistedBySessionId.set(binding.sessionId, {
            botId: binding.botId,
            botName: botInfo?.name || binding.botId,
            groupId: group.id,
            groupName: groupInfo.name,
            ...(memberInfo?.handle ? { botHandle: memberInfo.handle } : {}),
          });
        }
      }),
    );

    // 并发读取 TaskBot 持久化单聊线程与近期任务会话归属
    await Promise.all(
      bots.map(async (bot) => {
        const safeBotName = botById.get(bot.id)?.name || bot.id;
        const [threads, taskPage] = await Promise.all([
          this.deps.taskBotStore.listChatThreads(bot.id).catch(() => []),
          this.deps.taskBotStore.listTasks(bot.id, { limit: TASK_SCAN_LIMIT_PER_BOT }).catch(() => ({ items: [] })),
        ]);
        for (const thread of threads) {
          if (thread.sessionId && !persistedBySessionId.has(thread.sessionId)) {
            persistedBySessionId.set(thread.sessionId, {
              botId: bot.id,
              botName: safeBotName,
            });
          }
        }
        const taskDetails = await Promise.all(taskPage.items.map((taskSummary) => (
          this.deps.taskBotStore.getTask(bot.id, taskSummary.id).catch(() => undefined)
        )));
        for (const detail of taskDetails) {
          if (detail?.activeSessionId && !persistedBySessionId.has(detail.activeSessionId)) {
            persistedBySessionId.set(detail.activeSessionId, {
              botId: bot.id,
              botName: safeBotName,
            });
          }
        }
      }),
    );

    this.snapshot = {
      builtAtMs: this.now(),
      persistedBySessionId,
      botById,
      botByName,
      groupById,
      groupByName,
    };
  }
}
