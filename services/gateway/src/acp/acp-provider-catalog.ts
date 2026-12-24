import type { AcpAgentProfile } from "./acp-profile.js";
import { ANTIGRAVITY_ACP_PROFILE } from "./profiles/antigravity-profile.js";
import { DEVECO_CODE_ACP_PROFILE } from "./profiles/deveco-code-profile.js";

/**
 * 后端所有内置 ACP Provider 的单一真源目录。
 * 未来新增独立 ACP Agent 时，只需补充一份 Profile 并登记到此处，
 * 无需在事件过滤、变更提取、Token 统计与会话管理中重复枚举 Provider 名称。
 */
export const ACP_AGENT_PROFILES: readonly AcpAgentProfile[] = [
  ANTIGRAVITY_ACP_PROFILE,
  DEVECO_CODE_ACP_PROFILE,
];

const ACP_PROVIDER_SET = new Set<string>(ACP_AGENT_PROFILES.map((profile) => profile.provider));

export function isAcpSessionProvider(provider: string | undefined | null): boolean {
  return typeof provider === "string" && ACP_PROVIDER_SET.has(provider);
}

export function getAcpAgentProfile(provider: string | undefined | null): AcpAgentProfile | undefined {
  if (typeof provider !== "string") return undefined;
  return ACP_AGENT_PROFILES.find((profile) => profile.provider === provider);
}
