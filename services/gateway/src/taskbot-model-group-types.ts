import type { ProviderType } from "./provider-config.js";
import type { SessionProvider, SessionReasoningEffort } from "./session.js";

export const TASKBOT_MAX_MODEL_GROUPS = 30;
export const TASKBOT_MODEL_GROUP_MAX_NAME_CHARS = 40;
export const TASKBOT_MODEL_GROUP_MAX_DESC_CHARS = 200;
export const TASKBOT_MODEL_GROUP_MAX_HISTORY = 5;
export const TASKBOT_MODEL_GROUP_BATCH_MAX_GROUPS = 30;
export const TASKBOT_MODEL_GROUP_BATCH_MAX_BOTS = 100;
export const TASKBOT_MODEL_GROUP_BATCH_MAX_BODY_BYTES = 32 * 1024;
export const TASKBOT_MODEL_GROUP_IDEMPOTENCY_MAX_ENTRIES = 128;
export const TASKBOT_MODEL_GROUP_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface TaskBotModelSpec {
  provider: SessionProvider;
  providerConfigId: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
}

export interface TaskBotModelGroupSwitchRecord {
  revision: number;
  switchedAt: string;
  from: TaskBotModelSpec;
  to: TaskBotModelSpec;
  affectedBotCount: number;
  runningBotCount: number;
}

export interface TaskBotModelGroup extends TaskBotModelSpec {
  id: string;
  name: string;
  description: string;
  revision: number;
  recentSwitches?: TaskBotModelGroupSwitchRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface ModelGroupBatchSwitchConflict {
  groupId: string;
  reason: "revision_conflict" | "source_provider_mismatch";
  expectedRevision?: number;
  actualRevision: number;
  expectedSourceProviderConfigId?: string;
  actualSourceProviderConfigId: string;
}

export interface ModelGroupBatchSwitchItemInput {
  groupId: string;
  expectedRevision: number;
  model?: string | null;
  reasoningEffort?: SessionReasoningEffort | null;
}

export interface ModelGroupBatchSwitchInput {
  clientRequestId: string;
  sourceProviderConfigId: string;
  targetProviderConfigId: string;
  items: ModelGroupBatchSwitchItemInput[];
}

export interface ModelGroupBatchSwitchItemResult {
  groupId: string;
  revision: number;
  updatedBotIds: string[];
  deferredRunningBotIds: string[];
  materializedFailedBotIds: string[];
}

export interface ModelGroupBatchSwitchResponse {
  ok: true;
  committed: true;
  groups: TaskBotModelGroupPublicView[];
  results: ModelGroupBatchSwitchItemResult[];
}

export interface TaskBotModelGroupIdempotencyEntry {
  clientRequestId: string;
  requestHash: string;
  createdAt: string;
  response: ModelGroupBatchSwitchResponse;
}

export interface TaskBotModelGroupStoreFile {
  version: 1;
  groups: TaskBotModelGroup[];
  idempotency?: TaskBotModelGroupIdempotencyEntry[];
}

export type ModelGroupProviderHealth = "ready" | "disabled" | "missing" | "missing_credentials";

export interface TaskBotModelGroupPublicView extends TaskBotModelGroup {
  providerDisplayName?: string;
  providerType?: ProviderType;
  providerHealth: ModelGroupProviderHealth;
  effectiveModel?: string;
  memberBotIds: string[];
  memberCount: number;
  runningMemberCount: number;
}

export interface SwitchImpactSummary {
  totalMembers: number;
  willUpdateCount: number;
  unchangedCount: number;
  skippedOverrideCount: number;
  runningNowCount: number;
  independentPatrolCount: number;
}

export interface SwitchImpactBotItem {
  botId: string;
  name: string;
  current: TaskBotModelSpec;
  status: "idle" | "running_chat" | "running_task" | "running_group" | "running_heartbeat";
  effectTiming: "immediate" | "next_turn" | "unchanged";
  hasIndependentPatrolModel: boolean;
}

export interface ModelGroupSwitchInput extends Omit<Partial<TaskBotModelSpec>, "model"> {
  providerConfigId: string;
  model?: string | null;
  resetOverrides?: boolean;
  expectedRevision?: number;
}

export interface ModelGroupPatchInput {
  name?: unknown;
  description?: unknown;
  provider?: unknown;
  providerConfigId?: unknown;
  model?: unknown;
  reasoningEffort?: unknown;
  expectedRevision?: unknown;
  addBotIds?: unknown;
  removeBotIds?: unknown;
  allowTransfer?: unknown;
  transferFromOtherGroups?: unknown;
  expectedSourceRevisions?: unknown;
}

export interface ModelGroupMutationResult {
  group: TaskBotModelGroupPublicView;
  updatedBotIds: string[];
  deferredRunningBotIds: string[];
  skippedOverrideBotIds: string[];
  materializedFailedBotIds: string[];
  groups?: TaskBotModelGroupPublicView[];
  addedBotIds?: string[];
  removedBotIds?: string[];
  transferredBotIds?: string[];
  transferredFrom?: string[];
  affectedGroups?: TaskBotModelGroupPublicView[];
}

export interface ModelGroupCreateInput extends Omit<Partial<TaskBotModelSpec>, "model"> {
  name: string;
  description?: string;
  providerConfigId: string;
  model?: string | null;
  memberBotIds?: string[];
  allowTransfer?: boolean;
  transferFromOtherGroups?: boolean;
  expectedSourceRevisions?: Record<string, number>;
}

export interface ModelGroupMemberInput {
  addBotIds?: string[];
  removeBotIds?: string[];
  botIds?: string[];
  allowTransfer?: boolean;
  transferFromOtherGroups?: boolean;
  expectedRevision?: number;
  expectedSourceRevisions?: Record<string, number>;
}

export function modelSpecEqual(a: TaskBotModelSpec, b: TaskBotModelSpec): boolean {
  return a.provider === b.provider
    && a.providerConfigId === b.providerConfigId
    && (a.model ?? undefined) === (b.model ?? undefined)
    && (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null);
}

/** 将模型四元组序列化为去重键，保证 null/undefined 等价。 */
export function modelSpecKey(spec: TaskBotModelSpec): string {
  return JSON.stringify([
    spec.provider,
    spec.providerConfigId,
    spec.model ?? null,
    spec.reasoningEffort ?? null,
  ]);
}

/** 按 from 四元组去重并保留最近记录，最多保留 maxItems 条。 */
export function dedupeRecentSwitches(
  records: readonly TaskBotModelGroupSwitchRecord[] | undefined,
  maxItems = TASKBOT_MODEL_GROUP_MAX_HISTORY,
): TaskBotModelGroupSwitchRecord[] {
  if (!records || records.length === 0) return [];
  const seen = new Set<string>();
  const result: TaskBotModelGroupSwitchRecord[] = [];
  for (const record of records) {
    const key = modelSpecKey(record.from);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(record);
    if (result.length >= maxItems) break;
  }
  return result;
}
