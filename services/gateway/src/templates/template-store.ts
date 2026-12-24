import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { mapWithConcurrency } from "../botgroup/botgroup-types.js";
import { loadBuiltinTemplateCatalog, type BuiltinTemplateCatalog } from "./template-builtin-loader.js";
import { scanTemplateSensitivity } from "./template-sanitizer.js";
import {
  assertTemplatePayloadBytes,
  assertValidTemplateId,
  normalizeOrgBlueprintInput,
  normalizeRoleTemplateInput,
  parseTemplateCategory,
  slugifyTemplateId,
  TEMPLATE_MAX_CUSTOM_BLUEPRINTS,
  TEMPLATE_MAX_CUSTOM_ROLES,
  TEMPLATE_SCHEMA_VERSION,
  TemplateValidationError,
  toOrgBlueprintSummary,
  toRoleTemplateSummary,
  type OrgBlueprint,
  type OrgBlueprintSummary,
  type RoleTemplate,
  type RoleTemplateSummary,
  type SanitizationFinding,
  type TemplateCategory,
  type TemplateSource,
} from "./template-types.js";

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, filePath);
}

async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

export interface TemplateListFilter {
  source?: "all" | TemplateSource;
  category?: TemplateCategory;
  q?: string;
}

export interface TemplateCounts {
  all: number;
  builtin: number;
  custom: number;
}

function assertCleanSensitivityForSave(
  findings: SanitizationFinding[],
  acknowledgeWarnings: boolean,
): void {
  const hasBlock = findings.some((f) => f.severity === "block");
  if (hasBlock) {
    throw new TemplateValidationError(
      "检测到疑似密钥或访问令牌，请先清理后再保存模板",
      "template_secret_detected",
      422,
      { findings },
    );
  }
  const hasWarn = findings.some((f) => f.severity === "warn");
  if (hasWarn && !acknowledgeWarnings) {
    throw new TemplateValidationError(
      "检测到本机路径、内网地址或邮箱等敏感信息，请确认继续或一键脱敏后保存",
      "template_sensitive_warnings",
      422,
      { findings },
    );
  }
}

function matchesSearchFilter(
  item: { name: string; description: string; tags: readonly string[]; category: TemplateCategory },
  category: TemplateCategory | undefined,
  query: string,
): boolean {
  if (category && item.category !== category) return false;
  if (!query) return true;
  const haystack = `${item.name}\n${item.description}\n${item.tags.join(" ")}`.toLowerCase();
  return haystack.includes(query);
}

export function parseTemplateSourceFilter(raw: string | null | undefined): "all" | TemplateSource {
  if (!raw || raw.trim() === "" || raw.trim() === "all") return "all";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "builtin" || normalized === "custom") return normalized;
  throw new TemplateValidationError("source 参数仅支持 all、builtin 或 custom", "template_invalid_filter", 400);
}

export function parseOptionalCategoryFilter(raw: string | null | undefined): TemplateCategory | undefined {
  if (!raw || !raw.trim() || raw.trim().toLowerCase() === "all") return undefined;
  return parseTemplateCategory(raw.trim().toLowerCase());
}

/**
 * 组织与角色模板存储层：
 * - 官方内置模板由只读目录加载并冻结内存索引；
 * - 用户自定义模板原子写盘至 <dataDir>/templates/{roles,blueprints}/<id>.json；
 * - 内存中维护轻量 Summary 索引，列表查询 O(1) 无大文件重读，写入通过键级写锁串行化。
 */
export class TemplateStore {
  readonly rootDir: string;
  readonly rolesDir: string;
  readonly blueprintsDir: string;
  private readonly builtinCatalog: BuiltinTemplateCatalog;
  private readonly now: () => Date;
  private readonly writeLocks = new Map<string, Promise<unknown>>();
  private readonly customRoleSummaries = new Map<string, RoleTemplateSummary>();
  private readonly customBlueprintSummaries = new Map<string, OrgBlueprintSummary>();
  private customIndexLoadPromise: Promise<void> | undefined;
  private customIndexLoaded = false;

  constructor(
    dataDir: string,
    options?: {
      builtinDir?: string;
      now?: () => Date;
    },
  ) {
    this.rootDir = path.resolve(dataDir, "templates");
    this.rolesDir = path.join(this.rootDir, "roles");
    this.blueprintsDir = path.join(this.rootDir, "blueprints");
    this.builtinCatalog = loadBuiltinTemplateCatalog(options?.builtinDir);
    this.now = options?.now ?? (() => new Date());
  }

  private async serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.writeLocks.set(key, next);
    try {
      return await next;
    } finally {
      if (this.writeLocks.get(key) === next) {
        this.writeLocks.delete(key);
      }
    }
  }

  private async ensureCustomIndex(): Promise<void> {
    if (this.customIndexLoaded) return;
    if (this.customIndexLoadPromise) {
      await this.customIndexLoadPromise;
      return;
    }
    this.customIndexLoadPromise = (async () => {
      await Promise.all([
        fs.mkdir(this.rolesDir, { recursive: true }),
        fs.mkdir(this.blueprintsDir, { recursive: true }),
      ]);
      const [roleFiles, bpFiles] = await Promise.all([
        fs.readdir(this.rolesDir, { withFileTypes: true }).catch(() => []),
        fs.readdir(this.blueprintsDir, { withFileTypes: true }).catch(() => []),
      ]);
      const roleJsonNames = roleFiles
        .filter((e) => e.isFile() && e.name.endsWith(".json") && !e.name.startsWith("."))
        .map((e) => e.name);
      const bpJsonNames = bpFiles
        .filter((e) => e.isFile() && e.name.endsWith(".json") && !e.name.startsWith("."))
        .map((e) => e.name);

      await mapWithConcurrency(roleJsonNames, 8, async (fileName) => {
        try {
          const loaded = await readJsonFile<RoleTemplate>(path.join(this.rolesDir, fileName));
          if (!loaded || typeof loaded.id !== "string") return;
          if (this.builtinCatalog.roleById.has(loaded.id)) return;
          this.customRoleSummaries.set(loaded.id, toRoleTemplateSummary({
            ...loaded,
            source: "custom",
            readonly: false,
            schemaVersion: TEMPLATE_SCHEMA_VERSION,
          }));
        } catch {
          // 忽略单个损坏文件，避免阻断整个模板库。
        }
      });

      await mapWithConcurrency(bpJsonNames, 8, async (fileName) => {
        try {
          const loaded = await readJsonFile<OrgBlueprint>(path.join(this.blueprintsDir, fileName));
          if (!loaded || typeof loaded.id !== "string") return;
          if (this.builtinCatalog.blueprintById.has(loaded.id)) return;
          this.customBlueprintSummaries.set(loaded.id, toOrgBlueprintSummary({
            ...loaded,
            source: "custom",
            readonly: false,
            schemaVersion: TEMPLATE_SCHEMA_VERSION,
          }));
        } catch {
          // 忽略单个损坏文件。
        }
      });

      this.customIndexLoaded = true;
    })().finally(() => {
      this.customIndexLoadPromise = undefined;
    });

    await this.customIndexLoadPromise;
  }

  private roleFilePath(id: string): string {
    return path.join(this.rolesDir, `${assertValidTemplateId(id)}.json`);
  }

  private blueprintFilePath(id: string): string {
    return path.join(this.blueprintsDir, `${assertValidTemplateId(id)}.json`);
  }

  async listRoles(filter: TemplateListFilter = {}): Promise<{
    roles: RoleTemplateSummary[];
    counts: TemplateCounts;
  }> {
    await this.ensureCustomIndex();
    const source = filter.source ?? "all";
    const query = (filter.q ?? "").trim().toLowerCase();

    const matchedBuiltin = this.builtinCatalog.roleSummaries.filter((item) =>
      matchesSearchFilter(item, filter.category, query),
    );
    const matchedCustom = [...this.customRoleSummaries.values()]
      .filter((item) => matchesSearchFilter(item, filter.category, query))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const counts: TemplateCounts = {
      all: matchedBuiltin.length + matchedCustom.length,
      builtin: matchedBuiltin.length,
      custom: matchedCustom.length,
    };

    const roles =
      source === "builtin"
        ? matchedBuiltin.map((item) => ({ ...item, tags: [...item.tags], avatar: { ...item.avatar }, recommendedSkills: [...item.recommendedSkills] }))
        : source === "custom"
          ? matchedCustom
          : [...matchedCustom, ...matchedBuiltin.map((item) => ({ ...item, tags: [...item.tags], avatar: { ...item.avatar }, recommendedSkills: [...item.recommendedSkills] }))];

    return { roles, counts };
  }

  async getRole(rawId: string): Promise<RoleTemplate | undefined> {
    const id = assertValidTemplateId(rawId);
    const builtin = this.builtinCatalog.roleById.get(id);
    if (builtin) return builtin;
    await this.ensureCustomIndex();
    const loaded = await readJsonFile<RoleTemplate>(this.roleFilePath(id));
    if (!loaded) return undefined;
    return {
      ...loaded,
      source: "custom",
      readonly: false,
      schemaVersion: TEMPLATE_SCHEMA_VERSION,
    };
  }

  async requireRole(rawId: string): Promise<RoleTemplate> {
    const role = await this.getRole(rawId);
    if (!role) {
      throw new TemplateValidationError(`找不到指定的角色模板：${rawId}`, "template_not_found", 404);
    }
    return role;
  }

  async createRole(
    rawInput: unknown,
    options: { acknowledgeWarnings?: boolean } = {},
  ): Promise<{ role: RoleTemplate; findings: SanitizationFinding[] }> {
    assertTemplatePayloadBytes(rawInput);
    const normalized = normalizeRoleTemplateInput(rawInput);
    const findings = scanTemplateSensitivity(normalized);
    assertCleanSensitivityForSave(findings, Boolean(options.acknowledgeWarnings));

    return await this.serialized("roles:create", async () => {
      await this.ensureCustomIndex();
      if (this.customRoleSummaries.size >= TEMPLATE_MAX_CUSTOM_ROLES) {
        throw new TemplateValidationError(
          `自定义角色模板数量已达上限（${TEMPLATE_MAX_CUSTOM_ROLES}）`,
          "template_role_limit_reached",
          409,
        );
      }

      let id = normalized.id;
      if (id) {
        if (this.builtinCatalog.roleById.has(id) || id.startsWith("builtin-role-")) {
          throw new TemplateValidationError(
            "不能使用或覆盖官方内置角色模板标识",
            "template_builtin_readonly",
            403,
          );
        }
        if (this.customRoleSummaries.has(id)) {
          throw new TemplateValidationError(`角色模板标识 ${id} 已存在`, "template_already_exists", 409);
        }
      } else {
        const base = slugifyTemplateId(normalized.name, "role");
        let candidate = base.startsWith("builtin-") ? `custom-${base.slice(0, 48)}` : base;
        if (this.builtinCatalog.roleById.has(candidate) || this.customRoleSummaries.has(candidate)) {
          candidate = `${candidate.slice(0, 52)}-${randomBytes(2).toString("hex")}`;
        }
        id = candidate;
      }

      const nowIso = this.now().toISOString();
      const role: RoleTemplate = {
        id,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        source: "custom",
        readonly: false,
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
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await atomicWriteFile(this.roleFilePath(id), `${JSON.stringify(role, null, 2)}\n`);
      this.customRoleSummaries.set(id, toRoleTemplateSummary(role));
      return { role, findings };
    });
  }

  async updateRole(
    rawId: string,
    rawPatch: unknown,
    options: { acknowledgeWarnings?: boolean } = {},
  ): Promise<{ role: RoleTemplate; findings: SanitizationFinding[] }> {
    const id = assertValidTemplateId(rawId);
    if (this.builtinCatalog.roleById.has(id)) {
      throw new TemplateValidationError("官方内置角色模板为只读资产，无法修改", "template_builtin_readonly", 403);
    }
    if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) {
      throw new TemplateValidationError("请求体必须为 JSON 对象", "template_invalid_json", 400);
    }
    assertTemplatePayloadBytes(rawPatch);

    return await this.serialized(`role:${id}`, async () => {
      await this.ensureCustomIndex();
      const existing = await readJsonFile<RoleTemplate>(this.roleFilePath(id));
      if (!existing) {
        throw new TemplateValidationError(`找不到指定的角色模板：${id}`, "template_not_found", 404);
      }

      const patch = rawPatch as Record<string, unknown>;
      const merged = normalizeRoleTemplateInput({
        ...existing,
        ...patch,
        id,
      });
      const findings = scanTemplateSensitivity(merged);
      assertCleanSensitivityForSave(findings, Boolean(options.acknowledgeWarnings));

      const nowIso = this.now().toISOString();
      const updated: RoleTemplate = {
        id,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        source: "custom",
        readonly: false,
        name: merged.name,
        description: merged.description,
        category: merged.category,
        tags: merged.tags,
        avatar: merged.avatar,
        recommendedRole: merged.recommendedRole,
        defaultHandle: merged.defaultHandle,
        defaultFocus: merged.defaultFocus,
        executionMode: merged.executionMode,
        permissionMode: merged.permissionMode,
        worktreeMode: merged.worktreeMode,
        ...(merged.modelPreference ? { modelPreference: merged.modelPreference } : {}),
        recommendedSkills: merged.recommendedSkills,
        knowledgeFileCount: merged.knowledgeFiles.length,
        identity: merged.identity,
        soul: merged.soul,
        knowledgeFiles: merged.knowledgeFiles,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      };

      await atomicWriteFile(this.roleFilePath(id), `${JSON.stringify(updated, null, 2)}\n`);
      this.customRoleSummaries.set(id, toRoleTemplateSummary(updated));
      return { role: updated, findings };
    });
  }

  async deleteRole(rawId: string): Promise<{ deletedId: string }> {
    const id = assertValidTemplateId(rawId);
    if (this.builtinCatalog.roleById.has(id)) {
      throw new TemplateValidationError("官方内置角色模板为只读资产，无法删除", "template_builtin_readonly", 403);
    }
    return await this.serialized(`role:${id}`, async () => {
      await this.ensureCustomIndex();
      const filePath = this.roleFilePath(id);
      const existing = await readJsonFile<RoleTemplate>(filePath);
      if (!existing) {
        throw new TemplateValidationError(`找不到指定的角色模板：${id}`, "template_not_found", 404);
      }
      await fs.unlink(filePath);
      this.customRoleSummaries.delete(id);
      return { deletedId: id };
    });
  }

  async listBlueprints(filter: TemplateListFilter = {}): Promise<{
    blueprints: OrgBlueprintSummary[];
    counts: TemplateCounts;
  }> {
    await this.ensureCustomIndex();
    const source = filter.source ?? "all";
    const query = (filter.q ?? "").trim().toLowerCase();

    const matchedBuiltin = this.builtinCatalog.blueprintSummaries.filter((item) =>
      matchesSearchFilter(item, filter.category, query),
    );
    const matchedCustom = [...this.customBlueprintSummaries.values()]
      .filter((item) => matchesSearchFilter(item, filter.category, query))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const counts: TemplateCounts = {
      all: matchedBuiltin.length + matchedCustom.length,
      builtin: matchedBuiltin.length,
      custom: matchedCustom.length,
    };

    const cloneBuiltin = (bp: OrgBlueprintSummary): OrgBlueprintSummary => ({
      ...bp,
      tags: [...bp.tags],
      memberPreviews: bp.memberPreviews.map((m) => ({ ...m, avatar: { ...m.avatar } })),
    });

    const blueprints =
      source === "builtin"
        ? matchedBuiltin.map(cloneBuiltin)
        : source === "custom"
          ? matchedCustom
          : [...matchedCustom, ...matchedBuiltin.map(cloneBuiltin)];

    return { blueprints, counts };
  }

  async getBlueprint(rawId: string): Promise<OrgBlueprint | undefined> {
    const id = assertValidTemplateId(rawId);
    const builtin = this.builtinCatalog.blueprintById.get(id);
    if (builtin) return builtin;
    await this.ensureCustomIndex();
    const loaded = await readJsonFile<OrgBlueprint>(this.blueprintFilePath(id));
    if (!loaded) return undefined;
    return {
      ...loaded,
      source: "custom",
      readonly: false,
      schemaVersion: TEMPLATE_SCHEMA_VERSION,
    };
  }

  async requireBlueprint(rawId: string): Promise<OrgBlueprint> {
    const bp = await this.getBlueprint(rawId);
    if (!bp) {
      throw new TemplateValidationError(`找不到指定的组织蓝图：${rawId}`, "template_not_found", 404);
    }
    return bp;
  }

  async createBlueprint(
    rawInput: unknown,
    options: { acknowledgeWarnings?: boolean } = {},
  ): Promise<{ blueprint: OrgBlueprint; findings: SanitizationFinding[] }> {
    assertTemplatePayloadBytes(rawInput);
    const normalized = normalizeOrgBlueprintInput(rawInput);
    const findings = scanTemplateSensitivity(normalized);
    assertCleanSensitivityForSave(findings, Boolean(options.acknowledgeWarnings));

    return await this.serialized("blueprints:create", async () => {
      await this.ensureCustomIndex();
      if (this.customBlueprintSummaries.size >= TEMPLATE_MAX_CUSTOM_BLUEPRINTS) {
        throw new TemplateValidationError(
          `自定义组织蓝图数量已达上限（${TEMPLATE_MAX_CUSTOM_BLUEPRINTS}）`,
          "template_blueprint_limit_reached",
          409,
        );
      }

      let id = normalized.id;
      if (id) {
        if (this.builtinCatalog.blueprintById.has(id) || id.startsWith("builtin-bp-")) {
          throw new TemplateValidationError(
            "不能使用或覆盖官方内置组织蓝图标识",
            "template_builtin_readonly",
            403,
          );
        }
        if (this.customBlueprintSummaries.has(id)) {
          throw new TemplateValidationError(`组织蓝图标识 ${id} 已存在`, "template_already_exists", 409);
        }
      } else {
        const base = slugifyTemplateId(normalized.name, "bp");
        let candidate = base.startsWith("builtin-") ? `custom-${base.slice(0, 48)}` : base;
        if (this.builtinCatalog.blueprintById.has(candidate) || this.customBlueprintSummaries.has(candidate)) {
          candidate = `${candidate.slice(0, 52)}-${randomBytes(2).toString("hex")}`;
        }
        id = candidate;
      }

      const nowIso = this.now().toISOString();
      const blueprint: OrgBlueprint = {
        id,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        source: "custom",
        readonly: false,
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
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await atomicWriteFile(this.blueprintFilePath(id), `${JSON.stringify(blueprint, null, 2)}\n`);
      this.customBlueprintSummaries.set(id, toOrgBlueprintSummary(blueprint));
      return { blueprint, findings };
    });
  }

  async updateBlueprint(
    rawId: string,
    rawPatch: unknown,
    options: { acknowledgeWarnings?: boolean } = {},
  ): Promise<{ blueprint: OrgBlueprint; findings: SanitizationFinding[] }> {
    const id = assertValidTemplateId(rawId);
    if (this.builtinCatalog.blueprintById.has(id)) {
      throw new TemplateValidationError("官方内置组织蓝图为只读资产，无法修改", "template_builtin_readonly", 403);
    }
    if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) {
      throw new TemplateValidationError("请求体必须为 JSON 对象", "template_invalid_json", 400);
    }
    assertTemplatePayloadBytes(rawPatch);

    return await this.serialized(`blueprint:${id}`, async () => {
      await this.ensureCustomIndex();
      const existing = await readJsonFile<OrgBlueprint>(this.blueprintFilePath(id));
      if (!existing) {
        throw new TemplateValidationError(`找不到指定的组织蓝图：${id}`, "template_not_found", 404);
      }

      const patch = rawPatch as Record<string, unknown>;
      const merged = normalizeOrgBlueprintInput({
        ...existing,
        ...patch,
        orchestration:
          patch.orchestration && typeof patch.orchestration === "object" && !Array.isArray(patch.orchestration)
            ? { ...existing.orchestration, ...(patch.orchestration as Record<string, unknown>) }
            : existing.orchestration,
        id,
      });
      const findings = scanTemplateSensitivity(merged);
      assertCleanSensitivityForSave(findings, Boolean(options.acknowledgeWarnings));

      const nowIso = this.now().toISOString();
      const updated: OrgBlueprint = {
        id,
        schemaVersion: TEMPLATE_SCHEMA_VERSION,
        source: "custom",
        readonly: false,
        name: merged.name,
        description: merged.description,
        category: merged.category,
        tags: merged.tags,
        requiresWorkspace: merged.requiresWorkspace,
        defaultWorktreeMode: merged.defaultWorktreeMode,
        memberCount: merged.members.length,
        memberPreviews: merged.members.map((m) => ({
          memberKey: m.memberKey,
          ...(m.roleTemplateId ? { roleTemplateId: m.roleTemplateId } : {}),
          name: m.name,
          role: m.role,
          handle: m.handle,
          focus: m.focus,
          avatar: m.avatar,
        })),
        orchestration: merged.orchestration,
        members: merged.members,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      };

      await atomicWriteFile(this.blueprintFilePath(id), `${JSON.stringify(updated, null, 2)}\n`);
      this.customBlueprintSummaries.set(id, toOrgBlueprintSummary(updated));
      return { blueprint: updated, findings };
    });
  }

  async deleteBlueprint(rawId: string): Promise<{ deletedId: string }> {
    const id = assertValidTemplateId(rawId);
    if (this.builtinCatalog.blueprintById.has(id)) {
      throw new TemplateValidationError("官方内置组织蓝图为只读资产，无法删除", "template_builtin_readonly", 403);
    }
    return await this.serialized(`blueprint:${id}`, async () => {
      await this.ensureCustomIndex();
      const filePath = this.blueprintFilePath(id);
      const existing = await readJsonFile<OrgBlueprint>(filePath);
      if (!existing) {
        throw new TemplateValidationError(`找不到指定的组织蓝图：${id}`, "template_not_found", 404);
      }
      await fs.unlink(filePath);
      this.customBlueprintSummaries.delete(id);
      return { deletedId: id };
    });
  }
}
