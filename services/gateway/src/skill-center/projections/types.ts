import type {
  SkillBindings,
  SkillProjectionStatusItem,
  SkillTargetRuntime,
} from "../types.js";

export interface SkillProjectionSkillInput {
  id: string;
  name: string;
  description: string;
  dirPath: string;
  enabled: boolean;
  bindings: SkillBindings;
}

export interface DirectorySyncResult {
  directoryExists: boolean;
  createdDirectory: boolean;
  syncedSkillIds: Set<string>;
  failedSkills: Map<string, string>;
  orphanRemoved: number;
  directoryError?: string;
}

export interface SkillProjectionRuntimeResult {
  runtime: SkillTargetRuntime;
  statusesBySkillId: Map<string, SkillProjectionStatusItem>;
}

export interface SkillProjectionAdapter {
  readonly runtime: SkillTargetRuntime;
  sync(skills: SkillProjectionSkillInput[]): Promise<SkillProjectionRuntimeResult>;
}
