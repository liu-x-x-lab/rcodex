import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertBuiltinTemplateClean } from "./template-sanitizer.js";
import {
  assertValidTemplateId,
  normalizeOrgBlueprintInput,
  normalizeRoleTemplateInput,
  TEMPLATE_SCHEMA_VERSION,
  toOrgBlueprintSummary,
  toRoleTemplateSummary,
  type OrgBlueprint,
  type OrgBlueprintSummary,
  type RoleTemplate,
  type RoleTemplateSummary,
} from "./template-types.js";

interface BuiltinTemplateManifest {
  schemaVersion: number;
  roles: string[];
  blueprints: string[];
}

export interface BuiltinTemplateCatalog {
  roles: readonly RoleTemplate[];
  roleSummaries: readonly RoleTemplateSummary[];
  roleById: ReadonlyMap<string, RoleTemplate>;
  blueprints: readonly OrgBlueprint[];
  blueprintSummaries: readonly OrgBlueprintSummary[];
  blueprintById: ReadonlyMap<string, OrgBlueprint>;
}

const BUILTIN_TIMESTAMP = "2026-12-01T00:00:00.000Z";

let cachedDefaultBuiltinDir: string | undefined;

/** 定位内置黄金模板资产目录（同时兼容 dist/ 运行产物与 src/ 开发测试态）。 */
export function resolveBuiltinTemplatesDir(): string {
  if (cachedDefaultBuiltinDir) return cachedDefaultBuiltinDir;
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "..", "builtin-templates"),
    path.resolve(currentDir, "..", "..", "src", "builtin-templates"),
    path.resolve(currentDir, "..", "..", "dist", "builtin-templates"),
  ];
  for (const dir of candidates) {
    try {
      if (fs.statSync(path.join(dir, "manifest.json")).isFile()) {
        cachedDefaultBuiltinDir = dir;
        return dir;
      }
    } catch {
      // 继续尝试下一个候选路径
    }
  }
  return candidates[0]!;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/**
 * 同步只读加载并校验官方内置模板资产：
 * - 验证 Schema 与 ID 规范（builtin-role-* / builtin-bp-*）；
 * - 将官方蓝图成员按 roleTemplateId 水合完整定义；
 * - 强制执行 scanTemplateSensitivity 零泄漏门禁（0 block & 0 warn）；
 * - 冻结所有内存对象供高并发 O(1) 只读查询。
 */
export function loadBuiltinTemplateCatalog(
  builtinDir = resolveBuiltinTemplatesDir(),
): BuiltinTemplateCatalog {
  const manifestPath = path.join(builtinDir, "manifest.json");
  const rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BuiltinTemplateManifest;
  if (!rawManifest || rawManifest.schemaVersion !== TEMPLATE_SCHEMA_VERSION) {
    throw new Error(`builtin-templates/manifest.json schemaVersion 无效: ${String(rawManifest?.schemaVersion)}`);
  }
  if (!Array.isArray(rawManifest.roles) || !Array.isArray(rawManifest.blueprints)) {
    throw new Error("builtin-templates/manifest.json 缺少 roles 或 blueprints 列表");
  }

  const roleById = new Map<string, RoleTemplate>();
  const roles: RoleTemplate[] = [];

  for (const roleFile of rawManifest.roles) {
    const filePath = path.join(builtinDir, "roles", roleFile);
    const rawRole = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const normalized = normalizeRoleTemplateInput(rawRole);
    const id = assertValidTemplateId(normalized.id ?? "");
    if (!id.startsWith("builtin-role-")) {
      throw new Error(`内置角色模板 ID 必须以 builtin-role- 开头：${id}`);
    }
    if (!normalized.avatar.presetId || !normalized.avatar.mediaUrl?.startsWith("/taskbots/avatars/preset-")) {
      throw new Error(`内置角色模板 ${id} 必须使用预设头像 preset-*`);
    }
    if (!normalized.identity.trim() || !normalized.soul.trim()) {
      throw new Error(`内置角色模板 ${id} 缺少 identity 或 soul 正文`);
    }
    const role: RoleTemplate = {
      id,
      schemaVersion: TEMPLATE_SCHEMA_VERSION,
      source: "builtin",
      readonly: true,
      name: normalized.name,
      description: normalized.description,
      category: normalized.category,
      tags: normalized.tags,
      avatar: normalized.avatar,
      recommendedRole: normalized.recommendedRole,
      defaultHandle: normalized.defaultHandle,
      defaultFocus: normalized.defaultFocus,
      executionMode: normalized.executionMode,
      permissionMode: normalized.permissionMode,
      worktreeMode: normalized.worktreeMode,
      ...(normalized.modelPreference ? { modelPreference: normalized.modelPreference } : {}),
      recommendedSkills: normalized.recommendedSkills,
      knowledgeFileCount: normalized.knowledgeFiles.length,
      identity: normalized.identity,
      soul: normalized.soul,
      knowledgeFiles: normalized.knowledgeFiles,
      createdAt: BUILTIN_TIMESTAMP,
      updatedAt: BUILTIN_TIMESTAMP,
    };
    assertBuiltinTemplateClean(id, role);
    deepFreeze(role);
    roleById.set(id, role);
    roles.push(role);
  }

  const blueprintById = new Map<string, OrgBlueprint>();
  const blueprints: OrgBlueprint[] = [];

  for (const bpFile of rawManifest.blueprints) {
    const filePath = path.join(builtinDir, "blueprints", bpFile);
    const rawBp = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const rawMembers = Array.isArray(rawBp.members) ? rawBp.members : [];
    // 允许官方蓝图成员引用官方角色模板并在加载期自动水合字段。
    const hydratedMembers = rawMembers.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const rec = entry as Record<string, unknown>;
      const refId = typeof rec.roleTemplateId === "string" ? rec.roleTemplateId.trim().toLowerCase() : "";
      if (!refId) return entry;
      const baseRole = roleById.get(refId);
      if (!baseRole) {
        throw new Error(`内置蓝图 ${bpFile} 引用了不存在的内置角色模板：${refId}`);
      }
      return {
        memberKey: rec.memberKey ?? baseRole.defaultHandle,
        roleTemplateId: baseRole.id,
        name: rec.name ?? baseRole.name,
        role: rec.role ?? baseRole.recommendedRole,
        handle: rec.handle ?? baseRole.defaultHandle,
        focus: rec.focus ?? baseRole.defaultFocus,
        description: rec.description ?? baseRole.description,
        avatar: rec.avatar ?? baseRole.avatar,
        executionMode: rec.executionMode ?? baseRole.executionMode,
        permissionMode: rec.permissionMode ?? baseRole.permissionMode,
        worktreeMode: rec.worktreeMode ?? baseRole.worktreeMode,
        modelPreference: rec.modelPreference ?? baseRole.modelPreference,
        recommendedSkills: rec.recommendedSkills ?? baseRole.recommendedSkills,
        identity: rec.identity ?? baseRole.identity,
        soul: rec.soul ?? baseRole.soul,
        knowledgeFiles: rec.knowledgeFiles ?? baseRole.knowledgeFiles,
      };
    });

    const normalized = normalizeOrgBlueprintInput({
      ...rawBp,
      members: hydratedMembers,
    });
    const id = assertValidTemplateId(normalized.id ?? "");
    if (!id.startsWith("builtin-bp-")) {
      throw new Error(`内置组织蓝图 ID 必须以 builtin-bp- 开头：${id}`);
    }
    const blueprint: OrgBlueprint = {
      id,
      schemaVersion: TEMPLATE_SCHEMA_VERSION,
      source: "builtin",
      readonly: true,
      name: normalized.name,
      description: normalized.description,
      category: normalized.category,
      tags: normalized.tags,
      requiresWorkspace: normalized.requiresWorkspace,
      defaultWorktreeMode: normalized.defaultWorktreeMode,
      memberCount: normalized.members.length,
      memberPreviews: normalized.members.map((m) => ({
        memberKey: m.memberKey,
        ...(m.roleTemplateId ? { roleTemplateId: m.roleTemplateId } : {}),
        name: m.name,
        role: m.role,
        handle: m.handle,
        focus: m.focus,
        avatar: m.avatar,
      })),
      orchestration: normalized.orchestration,
      members: normalized.members,
      createdAt: BUILTIN_TIMESTAMP,
      updatedAt: BUILTIN_TIMESTAMP,
    };
    assertBuiltinTemplateClean(id, blueprint);
    deepFreeze(blueprint);
    blueprintById.set(id, blueprint);
    blueprints.push(blueprint);
  }

  const roleSummaries = roles.map(toRoleTemplateSummary);
  const blueprintSummaries = blueprints.map(toOrgBlueprintSummary);
  deepFreeze(roleSummaries);
  deepFreeze(blueprintSummaries);
  deepFreeze(roles);
  deepFreeze(blueprints);

  return {
    roles,
    roleSummaries,
    roleById,
    blueprints,
    blueprintSummaries,
    blueprintById,
  };
}
