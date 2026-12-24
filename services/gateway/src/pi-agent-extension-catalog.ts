import { createHash } from "node:crypto";
import {
  lstat,
  readdir,
  realpath,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { GatewayExtensionList } from "./codex-extension-service.js";
import type { GatewayRuntimeExtensionItem } from "./extension-center-types.js";
import {
  MAX_RESOURCE_FILE_BYTES,
  asRecord,
  boundedText,
  filterPackageCandidates,
  firstContentLine,
  globRegex,
  globScanRoot,
  hasGlob,
  isAllowedResourceFile,
  isPathInside,
  markdownMetadata,
  normalizePath,
  packageSettings,
  readBoundedJson,
  readBoundedText,
  rememberCandidate,
  resolvePackageRoot,
  resolvePathPattern,
  safeDirectoryRoot,
  stringArray,
  stripGlobSuffix,
  type PackageSetting,
  type PiAgentSettings,
  type PiResourceCategory,
  type PiResourceScope,
  type ResourceCandidate,
  type ScanState,
} from "./pi-agent-extension-support.js";

const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_ENTRIES = 4_000;
const MAX_EXTENSIONS = 200;
const MAX_SKILLS = 500;
const MAX_PROMPTS = 200;
const MAX_NAME_CHARS = 240;
const MAX_DESCRIPTION_CHARS = 800;

interface PiAgentInstalledPackageLocator {
  findInstalledPackageDirectory(): Promise<string | undefined>;
}

export interface PiAgentExtensionCatalogOptions {
  agentDir?: string;
  homeDir?: string;
}

export class PiAgentExtensionUnavailableError extends Error {
  constructor(message = "PI Agent 运行时尚未安装。") {
    super(message);
    this.name = "PiAgentExtensionUnavailableError";
  }
}

/**
 * PI Agent 资源发现器只读取目录项、Markdown frontmatter 和 package.json.pi。
 * 它不会 import Extension，也不会调用会执行第三方代码或安装依赖的 Resource Loader。
 */
export class PiAgentExtensionCatalog {
  private readonly agentDir: string;
  private readonly homeDir: string;

  constructor(
    private readonly installer: PiAgentInstalledPackageLocator,
    options: PiAgentExtensionCatalogOptions = {},
  ) {
    this.homeDir = path.resolve(options.homeDir ?? os.homedir());
    this.agentDir = path.resolve(
      options.agentDir
        ?? process.env.PI_CODING_AGENT_DIR?.trim()
        ?? path.join(this.homeDir, ".pi", "agent"),
    );
  }

  listExtensions(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    return this.listResources("extensions", workspacePath);
  }

  listSkills(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    return this.listResources("skills", workspacePath);
  }

  listPrompts(
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    return this.listResources("prompts", workspacePath);
  }

  private async listResources(
    category: PiResourceCategory,
    workspacePath: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    if (!await this.installer.findInstalledPackageDirectory()) {
      throw new PiAgentExtensionUnavailableError();
    }
    const workspace = path.resolve(workspacePath);
    const limit = category === "skills"
      ? MAX_SKILLS
      : category === "extensions"
        ? MAX_EXTENSIONS
        : MAX_PROMPTS;
    const state: ScanState = {
      candidates: new Map(),
      visitedEntries: 0,
      truncated: false,
      maxItems: limit + 1,
    };

    await this.scanTarget(
      path.join(this.agentDir, category),
      category,
      "global",
      state,
    );
    await this.scanTarget(
      path.join(workspace, ".pi", category),
      category,
      "workspace",
      state,
    );

    const globalSettings = await readBoundedJson<PiAgentSettings>(
      path.join(this.agentDir, "settings.json"),
    );
    const projectSettings = await readBoundedJson<PiAgentSettings>(
      path.join(workspace, ".pi", "settings.json"),
    );
    await this.scanSettingsResources(
      globalSettings,
      this.agentDir,
      category,
      "global",
      state,
    );
    await this.scanSettingsResources(
      projectSettings,
      path.join(workspace, ".pi"),
      category,
      "workspace",
      state,
    );
    await this.scanSettingsPackages(
      globalSettings,
      this.agentDir,
      category,
      state,
    );
    await this.scanSettingsPackages(
      projectSettings,
      path.join(workspace, ".pi"),
      category,
      state,
    );

    const candidates = [...state.candidates.values()];
    const items: GatewayRuntimeExtensionItem[] = [];
    const selected = candidates.slice(0, limit);
    // 文件元数据读取采用小批量并发，避免 Skill 接近 500 项时瞬间占满文件描述符。
    for (let index = 0; index < selected.length; index += 16) {
      const batch = await Promise.all(
        selected.slice(index, index + 16).map((candidate) =>
          this.toPublicItem(category, candidate)
        ),
      );
      items.push(...batch.filter(
        (item): item is GatewayRuntimeExtensionItem => Boolean(item),
      ));
    }
    return {
      items,
      truncated: state.truncated || candidates.length > limit,
      errors: [],
    };
  }

  private async scanSettingsResources(
    settings: PiAgentSettings | undefined,
    baseDirectory: string,
    category: PiResourceCategory,
    scope: Exclude<PiResourceScope, "package">,
    state: ScanState,
  ): Promise<void> {
    const values = stringArray(settings?.[category]);
    await this.scanConfiguredEntries(
      values,
      baseDirectory,
      category,
      scope,
      state,
    );
  }

  private async scanSettingsPackages(
    settings: PiAgentSettings | undefined,
    settingsDirectory: string,
    category: PiResourceCategory,
    state: ScanState,
  ): Promise<void> {
    for (const packageSetting of packageSettings(settings?.packages, category)) {
      if (state.candidates.size >= state.maxItems) {
        state.truncated = true;
        break;
      }
      const packageRoot = resolvePackageRoot(
        packageSetting.source,
        settingsDirectory,
        this.homeDir,
      );
      if (!packageRoot) continue;
      await this.scanPackage(
        packageRoot,
        category,
        packageSetting,
        state,
      );
    }
  }

  private async scanPackage(
    packageRoot: string,
    category: PiResourceCategory,
    setting: PackageSetting,
    state: ScanState,
  ): Promise<void> {
    const root = await safeDirectoryRoot(packageRoot);
    if (!root) return;
    const manifest = await readBoundedJson<Record<string, unknown>>(
      path.join(root, "package.json"),
    );
    if (!manifest) return;
    const piManifest = asRecord(manifest.pi);
    const configuredEntries = piManifest
      ? stringArray(piManifest[category])
      : [category];
    if (piManifest && !Array.isArray(piManifest[category])) return;

    const packageState: ScanState = {
      candidates: new Map(),
      visitedEntries: 0,
      truncated: false,
      maxItems: state.maxItems,
    };
    await this.scanConfiguredEntries(
      configuredEntries,
      root,
      category,
      "package",
      packageState,
      root,
    );
    const filtered = filterPackageCandidates(
      [...packageState.candidates.values()],
      root,
      setting,
    );
    for (const candidate of filtered) {
      rememberCandidate(state, candidate);
    }
    state.visitedEntries += packageState.visitedEntries;
    state.truncated ||= packageState.truncated;
  }

  private async scanConfiguredEntries(
    entries: string[],
    baseDirectory: string,
    category: PiResourceCategory,
    scope: PiResourceScope,
    state: ScanState,
    requiredBoundary?: string,
  ): Promise<void> {
    const positiveEntries = entries.filter(
      (entry) => !entry.startsWith("!") && !entry.startsWith("-"),
    );
    const exclusions = entries
      .filter((entry) => entry.startsWith("!") || entry.startsWith("-"))
      .map((entry) => resolvePathPattern(entry.slice(1), baseDirectory, this.homeDir))
      .filter((entry): entry is string => Boolean(entry))
      .map(globRegex);

    const localState: ScanState = {
      candidates: new Map(),
      visitedEntries: 0,
      truncated: false,
      maxItems: state.maxItems,
    };
    for (const rawEntry of positiveEntries) {
      const entry = rawEntry.startsWith("+") ? rawEntry.slice(1) : rawEntry;
      const resolvedPattern = resolvePathPattern(
        entry,
        baseDirectory,
        this.homeDir,
      );
      if (!resolvedPattern) continue;
      const scanRoot = globScanRoot(resolvedPattern);
      if (
        requiredBoundary
        && (!isPathInside(requiredBoundary, scanRoot)
          || !isPathInside(requiredBoundary, stripGlobSuffix(resolvedPattern)))
      ) {
        continue;
      }
      const matcher = hasGlob(resolvedPattern)
        ? globRegex(resolvedPattern)
        : undefined;
      await this.scanTarget(
        scanRoot,
        category,
        scope,
        localState,
        matcher,
      );
    }
    for (const candidate of localState.candidates.values()) {
      const normalized = normalizePath(candidate.filePath);
      if (!exclusions.some((matcher) => matcher.test(normalized))) {
        rememberCandidate(state, candidate);
      }
    }
    state.visitedEntries += localState.visitedEntries;
    state.truncated ||= localState.truncated;
  }

  private async scanTarget(
    targetPath: string,
    category: PiResourceCategory,
    scope: PiResourceScope,
    state: ScanState,
    matcher?: RegExp,
  ): Promise<void> {
    let info;
    try {
      info = await lstat(targetPath);
    } catch {
      return;
    }
    if (info.isSymbolicLink()) return;
    if (info.isFile()) {
      await this.rememberFile(targetPath, category, scope, state, matcher);
      return;
    }
    if (!info.isDirectory()) return;
    const root = await safeDirectoryRoot(targetPath);
    if (!root) return;
    await this.walkDirectory(root, root, category, scope, state, 0, matcher);
  }

  private async walkDirectory(
    root: string,
    directory: string,
    category: PiResourceCategory,
    scope: PiResourceScope,
    state: ScanState,
    depth: number,
    matcher?: RegExp,
  ): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || state.candidates.size >= state.maxItems) {
      state.truncated ||= depth > MAX_SCAN_DEPTH;
      return;
    }
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      state.visitedEntries += 1;
      if (
        state.visitedEntries > MAX_SCAN_ENTRIES
        || state.candidates.size >= state.maxItems
      ) {
        state.truncated = true;
        return;
      }
      const entryPath = path.join(directory, entry.name);
      let info;
      try {
        info = await lstat(entryPath);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) {
        // 仅允许识别 Gateway 技能中心投影的顶层 rcodex-skill--<id> 软链，用于去重标注；其余软链一律拦截。
        if (
          depth === 0
          && category === "skills"
          && entry.name.startsWith("rcodex-skill--")
        ) {
          const gatewaySkillId = entry.name.slice("rcodex-skill--".length).trim();
          const targetDir = await realpath(entryPath).catch(() => undefined);
          if (gatewaySkillId && targetDir) {
            const skillFile = path.join(targetDir, "SKILL.md");
            const skillInfo = await lstat(skillFile).catch(() => undefined);
            if (
              skillInfo
              && skillInfo.isFile()
              && !skillInfo.isSymbolicLink()
              && skillInfo.size <= MAX_RESOURCE_FILE_BYTES
            ) {
              rememberCandidate(state, { filePath: skillFile, scope, gatewaySkillId });
            }
          }
        }
        continue;
      }
      const resolved = await realpath(entryPath).catch(() => undefined);
      if (!resolved || !isPathInside(root, resolved)) continue;
      if (info.isDirectory()) {
        if (category !== "prompts") {
          await this.walkDirectory(
            root,
            resolved,
            category,
            scope,
            state,
            depth + 1,
            matcher,
          );
        }
      } else if (info.isFile()) {
        await this.rememberFile(
          resolved,
          category,
          scope,
          state,
          matcher,
          depth,
        );
      }
    }
  }

  private async rememberFile(
    filePath: string,
    category: PiResourceCategory,
    scope: PiResourceScope,
    state: ScanState,
    matcher?: RegExp,
    depth = 0,
  ): Promise<void> {
    const normalized = normalizePath(filePath);
    if (matcher && !matcher.test(normalized)) return;
    if (!isAllowedResourceFile(category, filePath, depth)) return;
    const info = await lstat(filePath).catch(() => undefined);
    if (
      !info
      || !info.isFile()
      || info.isSymbolicLink()
      || info.size > MAX_RESOURCE_FILE_BYTES
    ) {
      return;
    }
    rememberCandidate(state, { filePath, scope });
  }

  private async toPublicItem(
    category: PiResourceCategory,
    candidate: ResourceCandidate,
  ): Promise<GatewayRuntimeExtensionItem | undefined> {
    const id = createHash("sha256")
      .update(`${category}\0${candidate.filePath}`)
      .digest("hex")
      .slice(0, 20);
    if (category === "extensions") {
      const name = boundedText(
        path.basename(candidate.filePath, path.extname(candidate.filePath)),
        MAX_NAME_CHARS,
      );
      return name ? {
        kind: "pi-extension",
        id: `pi-extension:${id}`,
        name,
        scope: candidate.scope,
        enabled: true,
      } : undefined;
    }

    const content = await readBoundedText(
      candidate.filePath,
      MAX_RESOURCE_FILE_BYTES,
    );
    if (content === undefined) return undefined;
    const metadata = markdownMetadata(content);
    if (category === "skills") {
      const fallbackName = path.basename(candidate.filePath) === "SKILL.md"
        ? path.basename(path.dirname(candidate.filePath))
        : path.basename(candidate.filePath, path.extname(candidate.filePath));
      const name = boundedText(metadata.name ?? fallbackName, MAX_NAME_CHARS);
      const description = boundedText(
        metadata.description,
        MAX_DESCRIPTION_CHARS,
      );
      if (!name || !description) return undefined;
      return {
        kind: "pi-skill",
        id: `pi-skill:${id}`,
        name,
        description,
        scope: candidate.scope,
        enabled: true,
        modelInvocable: metadata.disableModelInvocation !== "true",
        ...(candidate.gatewaySkillId
          ? { managedBy: "gateway" as const, gatewaySkillId: candidate.gatewaySkillId }
          : {}),
      };
    }

    const name = boundedText(
      path.basename(candidate.filePath, path.extname(candidate.filePath)),
      MAX_NAME_CHARS,
    );
    const description = boundedText(
      metadata.description ?? firstContentLine(metadata.body),
      MAX_DESCRIPTION_CHARS,
    );
    return name ? {
      kind: "pi-prompt",
      id: `pi-prompt:${id}`,
      name,
      ...(description ? { description } : {}),
      scope: candidate.scope,
      enabled: true,
    } : undefined;
  }
}
