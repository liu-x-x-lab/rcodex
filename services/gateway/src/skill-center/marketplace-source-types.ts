import { createHash } from "node:crypto";
import { SKILL_CENTER_ID_RE } from "./secret-store.js";
import type { SkillMarketplaceIndexDocument, SkillMarketplaceTrustLevel } from "./marketplace-types.js";

export const OFFICIAL = "rcodex-official";
export const MAX_SOURCES = 16;
export const SKILL_SOURCE_GIT_MAX_DEPTH = 4;
export const SKILL_SOURCE_GIT_MAX_TREE_ENTRIES = 5000;
export const SKILL_SOURCE_MAX_SKILLS = 200;
export const SKILL_SOURCE_MAX_SKILL_MD_BYTES = 32 * 1024;
export const SKILL_SOURCE_GIT_LS_REMOTE_TIMEOUT_MS = 8000;
export const SKILL_SOURCE_GIT_CLONE_TIMEOUT_MS = 20000;
export const SKILL_SOURCE_GIT_TOTAL_TIMEOUT_MS = 30000;
export const SKILL_SOURCE_GIT_MAX_STAGING_BYTES = 50 * 1024 * 1024;
export const INDEX_BYTES = 2 * 1024 * 1024;
export const TTL = 15 * 60_000;
export type SkillMarketplaceSourceKind = "json_index" | "git_repo";
export interface SkillMarketplaceSourceConfig {
  id: string;
  name: string;
  description?: string;
  kind: SkillMarketplaceSourceKind;
  url: string;
  gitRef?: string;
  scanRoots?: string[];
  enabled: boolean;
  builtin: boolean;
  preset: boolean;
  trustLevel: SkillMarketplaceTrustLevel;
  homepageUrl?: string;
  addedAt: string;
  updatedAt: string;
}
export interface SkillMarketplaceSourceView extends SkillMarketplaceSourceConfig {
  skillCount: number;
  lastSyncedAt?: string;
  commitSha?: string;
  stale: boolean;
  syncing: boolean;
  truncated?: boolean;
  lastError?: string;
}
export interface SourceCache {
  index: SkillMarketplaceIndexDocument;
  fetchedAt: number;
  etag?: string;
  commitSha?: string;
  truncated?: boolean;
  fingerprint?: string;
}
export interface SkillMarketplaceConflictInfo {
  kind: "id_conflict";
  existingSkillId: string;
  existingOrigin: string;
  existingSourceId?: string;
  suggestedSkillId: string;
}
export function marketKey(sourceId: string, rawId: string) {
  if (!SKILL_CENTER_ID_RE.test(rawId)) throw new Error("skill_id_invalid");
  const key = sourceId + "--" + rawId;
  return key.length <= 64 ? key : key.slice(0, 55) + "-" + createHash("sha256").update(key).digest("hex").slice(0, 8);
}
export function defaultSources(url: string, time: string): SkillMarketplaceSourceConfig[] {
  const common = { enabled: true, addedAt: time, updatedAt: time };
  return [
    { ...common, id: OFFICIAL, name: "rCodex 官方精选", url, kind: "json_index", builtin: true, preset: false, trustLevel: "verified" },
    ...[
      ["anthropics-skills", "Anthropic Official Skills", "anthropics/skills", "skills"],
      ["vercel-agent-skills", "Vercel Agent Skills", "vercel-labs/agent-skills", "skills"],
      ["openai-skills", "OpenAI Codex Skills", "openai/skills", "skills/.curated"],
      ["obra-superpowers", "Obra Superpowers", "obra/superpowers", "skills"],
    ].map(([id, name, repo, root]): SkillMarketplaceSourceConfig => ({
      ...common, id, name, kind: "git_repo", url: "https://github.com/" + repo, gitRef: "main",
      scanRoots: [root], builtin: false, preset: true, trustLevel: "community", homepageUrl: "https://github.com/" + repo,
    })),
  ];
}
