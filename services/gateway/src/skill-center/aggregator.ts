import type { McpServer as AcpMcpServer } from "@agentclientprotocol/sdk";
import { interpolateSettingsTemplate } from "../user-plugins/hook-runner.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import { interpolateMcpSecrets } from "./mcp-tester.js";
import type { SkillCenterManager, SkillRuntimeName } from "./manager.js";
import {
  SkillRuntimeResolver,
  type ResolvedPromptSkill,
  type SkillResolutionContext,
} from "./projections/prompt-resolver.js";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export interface AggregatedMcpResult {
  codexServers: Record<string, Record<string, unknown>>;
  claudeServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
  acpServers: AcpMcpServer[];
  shadowedPluginMcps: Array<{ pluginId: string; serverKey: string }>;
}

/**
 * 无状态只读能力聚合器：统一聚合独立技能中心 + 兼容旧版 V1 未迁移插件，
 * 同时提供多维上下文 Skill Prompt 解析（Scoped 防串味 + 远端摘要注入）。
 * 优先级：已有手写配置 > 独立技能中心（mcp_<id>） > 旧版 V1 插件（plugin_<pluginId>_<serverKey>）。
 */
export class RuntimeCapabilityAggregator {
  private readonly skillCenterManager?: SkillCenterManager;
  private readonly userPluginManager?: UserPluginManager;
  private readonly skillResolver?: SkillRuntimeResolver;

  constructor(options: {
    skillCenterManager?: SkillCenterManager;
    userPluginManager?: UserPluginManager;
  }) {
    this.skillCenterManager = options.skillCenterManager;
    this.userPluginManager = options.userPluginManager;
    if (this.skillCenterManager) {
      this.skillResolver = new SkillRuntimeResolver(() =>
        this.skillCenterManager!.getSkillProjectionInputs(),
      );
    }

    if (this.userPluginManager && this.skillCenterManager) {
      this.userPluginManager.setShadowedMcpResolver((pluginId, serverKeys) => {
        const activeCenterIds = this.skillCenterManager!.getActiveMcpIdSet();
        return serverKeys.filter(
          (key) =>
            activeCenterIds.has(key.toLowerCase())
            || activeCenterIds.has(`${pluginId}-${key}`.toLowerCase()),
        );
      });
    }
  }

  /** 解析当前上下文需要动态注入会话提示词的 Skills 列表。 */
  resolveContextSkills(context: SkillResolutionContext): ResolvedPromptSkill[] {
    return this.skillResolver?.resolveForContext(context) ?? [];
  }

  /** 生成当前上下文动态激活的 Skill 提示词段落（Scoped 隔离 + DeepSeek 远端 4KB 摘要裁剪）。 */
  async buildContextSkillPromptInstructions(context: SkillResolutionContext): Promise<string> {
    if (!this.skillResolver) return "";
    return this.skillResolver.buildPromptInstructions(context);
  }

  getActiveMcpServers(filter: { runtime?: SkillRuntimeName; botId?: string } = {}): AggregatedMcpResult {
    const codexServers: Record<string, Record<string, unknown>> = {};
    const claudeServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> = {};
    const acpServers: AcpMcpServer[] = [];
    const shadowedPluginMcps: Array<{ pluginId: string; serverKey: string }> = [];

    const activeCenterIds = new Set<string>();

    // 1. 独立技能中心（高优先级）
    if (this.skillCenterManager) {
      for (const entry of this.skillCenterManager.getActiveMcpEntries(filter.runtime)) {
        activeCenterIds.add(entry.id.toLowerCase());
        const { runtimeName, def, secrets } = entry;
        if (def.transport === "stdio") {
          const resolvedArgs = def.args.map((arg) => interpolateMcpSecrets(arg, secrets));
          const resolvedEnv: Record<string, string> = {};
          if (def.env) {
            for (const [k, v] of Object.entries(def.env)) {
              resolvedEnv[k] = interpolateMcpSecrets(v, secrets);
            }
          }
          const hasEnv = Object.keys(resolvedEnv).length > 0;
          codexServers[runtimeName] = {
            enabled: true,
            command: def.command,
            args: resolvedArgs,
            ...(def.cwd ? { cwd: def.cwd } : {}),
            ...(hasEnv ? { env: resolvedEnv } : {}),
          };
          claudeServers[runtimeName] = {
            command: def.command,
            args: resolvedArgs,
            ...(hasEnv ? { env: resolvedEnv } : {}),
          };
          acpServers.push({
            name: runtimeName,
            command: def.command,
            args: resolvedArgs,
            env: Object.entries(resolvedEnv).map(([name, value]) => ({ name, value })),
          });
        } else {
          const resolvedUrl = interpolateMcpSecrets(def.url, secrets);
          const resolvedHeaders: Record<string, string> = {};
          if (def.headers) {
            for (const [k, v] of Object.entries(def.headers)) {
              resolvedHeaders[k] = interpolateMcpSecrets(v, secrets);
            }
          }
          const hasHeaders = Object.keys(resolvedHeaders).length > 0;
          codexServers[runtimeName] = {
            enabled: true,
            url: resolvedUrl,
            ...(hasHeaders ? { http_headers: resolvedHeaders } : {}),
          };
          acpServers.push({
            type: def.transport,
            name: runtimeName,
            url: resolvedUrl,
            headers: Object.entries(resolvedHeaders).map(([name, value]) => ({ name, value })),
          });
        }
      }
    }

    // 2. 向下兼容旧版 V1 未迁移插件 MCP（同名时让位于技能中心）
    if (this.userPluginManager) {
      for (const item of this.userPluginManager.getActiveMcpEntries()) {
        const shadowed =
          activeCenterIds.has(item.serverKey.toLowerCase())
          || activeCenterIds.has(`${item.pluginId}-${item.serverKey}`.toLowerCase());
        if (shadowed) {
          shadowedPluginMcps.push({ pluginId: item.pluginId, serverKey: item.serverKey });
          continue;
        }
        const { prefixedName, def, pluginDir, publicSettings, secrets } = item;
        if (def.transport === "stdio") {
          const resolvedArgs = def.args.map((arg) =>
            interpolateSettingsTemplate(arg, publicSettings, secrets),
          );
          const resolvedEnv: Record<string, string> = {};
          if (def.env) {
            for (const [envKey, envVal] of Object.entries(def.env)) {
              resolvedEnv[envKey] = interpolateSettingsTemplate(envVal, publicSettings, secrets);
            }
          }
          const hasEnv = Object.keys(resolvedEnv).length > 0;
          const cwd = def.cwd ?? pluginDir;
          codexServers[prefixedName] = {
            enabled: true,
            command: def.command,
            args: resolvedArgs,
            cwd,
            ...(hasEnv ? { env: resolvedEnv } : {}),
          };
          claudeServers[prefixedName] = {
            command: def.command,
            args: resolvedArgs,
            ...(hasEnv ? { env: resolvedEnv } : {}),
          };
          acpServers.push({
            name: prefixedName,
            command: def.command,
            args: resolvedArgs,
            env: Object.entries(resolvedEnv).map(([name, value]) => ({ name, value })),
          });
        } else {
          const resolvedUrl = interpolateSettingsTemplate(def.url, publicSettings, secrets);
          const resolvedHeaders: Record<string, string> = {};
          if (def.headers) {
            for (const [hKey, hVal] of Object.entries(def.headers)) {
              resolvedHeaders[hKey] = interpolateSettingsTemplate(hVal, publicSettings, secrets);
            }
          }
          const hasHeaders = Object.keys(resolvedHeaders).length > 0;
          codexServers[prefixedName] = {
            enabled: true,
            url: resolvedUrl,
            ...(hasHeaders ? { http_headers: resolvedHeaders } : {}),
          };
          acpServers.push({
            type: def.transport,
            name: prefixedName,
            url: resolvedUrl,
            headers: Object.entries(resolvedHeaders).map(([name, value]) => ({ name, value })),
          });
        }
      }
    }

    return { codexServers, claudeServers, acpServers, shadowedPluginMcps };
  }

  mergeCodexThreadConfig(
    baseConfig: Record<string, unknown> = {},
    filter: { botId?: string } = {},
  ): Record<string, unknown> {
    const { codexServers } = this.getActiveMcpServers({
      runtime: "codex",
      ...(filter.botId ? { botId: filter.botId } : {}),
    });
    if (Object.keys(codexServers).length === 0) {
      return baseConfig;
    }
    return {
      ...baseConfig,
      mcp_servers: {
        ...codexServers,
        ...asRecord(baseConfig.mcp_servers),
      },
    };
  }
}
