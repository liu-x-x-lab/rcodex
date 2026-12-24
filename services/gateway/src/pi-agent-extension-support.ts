import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";

export const MAX_RESOURCE_FILE_BYTES = 256 * 1024;
export const MAX_CONFIG_FILE_BYTES = 1024 * 1024;

export type PiResourceCategory = "extensions" | "skills" | "prompts";
export type PiResourceScope = "global" | "workspace" | "package";

export interface PiAgentSettings {
  extensions?: unknown;
  skills?: unknown;
  prompts?: unknown;
  packages?: unknown;
}

export interface PackageSetting {
  source: string;
  autoload: boolean;
  filters?: string[];
}

export interface ResourceCandidate {
  filePath: string;
  scope: PiResourceScope;
  gatewaySkillId?: string;
}

export interface ScanState {
  candidates: Map<string, ResourceCandidate>;
  visitedEntries: number;
  truncated: boolean;
  maxItems: number;
}

export function rememberCandidate(
  state: ScanState,
  candidate: ResourceCandidate,
): void {
  if (state.candidates.has(candidate.filePath)) return;
  if (state.candidates.size >= state.maxItems) {
    state.truncated = true;
    return;
  }
  state.candidates.set(candidate.filePath, candidate);
}

export function isAllowedResourceFile(
  category: PiResourceCategory,
  filePath: string,
  depth: number,
): boolean {
  const extension = path.extname(filePath).toLowerCase();
  if (category === "extensions") {
    return [".ts", ".js", ".mts", ".mjs", ".cts", ".cjs"].includes(extension);
  }
  if (extension !== ".md") return false;
  if (category === "prompts") return depth === 0;
  return path.basename(filePath) === "SKILL.md" || depth === 0;
}

export async function safeDirectoryRoot(
  directory: string,
): Promise<string | undefined> {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    return await realpath(directory);
  } catch {
    return undefined;
  }
}

export async function readBoundedJson<T>(
  filePath: string,
): Promise<T | undefined> {
  const content = await readBoundedText(filePath, MAX_CONFIG_FILE_BYTES);
  if (content === undefined) return undefined;
  try {
    return JSON.parse(content) as T;
  } catch {
    return undefined;
  }
}

export async function readBoundedText(
  filePath: string,
  maxBytes: number,
): Promise<string | undefined> {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) {
      return undefined;
    }
    return await readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

export function markdownMetadata(content: string): {
  name?: string;
  description?: string;
  disableModelInvocation?: string;
  body: string;
} {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { body: normalized };
  const end = normalized.indexOf("\n---", 4);
  if (end < 0) return { body: normalized };
  const frontmatter = normalized.slice(4, end);
  const values = new Map<string, string>();
  const lines = frontmatter.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value === ">" || value === "|") && index + 1 < lines.length) {
      const folded: string[] = [];
      while (index + 1 < lines.length && /^\s+/.test(lines[index + 1] ?? "")) {
        index += 1;
        folded.push((lines[index] ?? "").trim());
      }
      value = folded.join(value === ">" ? " " : "\n");
    }
    values.set(key, unquote(value));
  }
  const bodyStart = normalized.indexOf("\n", end + 1);
  return {
    name: values.get("name"),
    description: values.get("description"),
    disableModelInvocation: values.get("disable-model-invocation"),
    body: bodyStart >= 0 ? normalized.slice(bodyStart + 1) : "",
  };
}

export function firstContentLine(content: string): string | undefined {
  for (const line of content.split("\n")) {
    const value = line.trim().replace(/^#{1,6}\s+/, "");
    if (value) return value;
  }
  return undefined;
}

function unquote(value: string): string {
  if (
    value.length >= 2
    && ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

export function packageSettings(
  value: unknown,
  category: PiResourceCategory,
): PackageSetting[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === "string" && entry.trim()) {
      return [{ source: entry.trim(), autoload: true }];
    }
    const record = asRecord(entry);
    const source = boundedText(record?.source, 2_048);
    if (!source) return [];
    const rawFilters = record?.[category];
    return [{
      source,
      autoload: record?.autoload !== false,
      ...(Array.isArray(rawFilters)
        ? { filters: stringArray(rawFilters) }
        : {}),
    }];
  });
}

export function filterPackageCandidates(
  candidates: ResourceCandidate[],
  packageRoot: string,
  setting: PackageSetting,
): ResourceCandidate[] {
  if (!setting.filters) return setting.autoload ? candidates : [];
  if (setting.filters.length === 0) return [];
  const positives = setting.filters.filter(
    (entry) => !entry.startsWith("!") && !entry.startsWith("-"),
  );
  const negatives = setting.filters
    .filter((entry) => entry.startsWith("!") || entry.startsWith("-"))
    .map((entry) => globRegex(normalizePath(path.resolve(packageRoot, entry.slice(1)))));
  return candidates.filter((candidate) => {
    const normalized = normalizePath(candidate.filePath);
    if (negatives.some((matcher) => matcher.test(normalized))) return false;
    if (positives.length === 0) return setting.autoload;
    return positives.some((entry) => {
      const cleaned = entry.startsWith("+") ? entry.slice(1) : entry;
      const matcher = globRegex(normalizePath(path.resolve(packageRoot, cleaned)));
      const resourceName = path.basename(
        path.basename(candidate.filePath) === "SKILL.md"
          ? path.dirname(candidate.filePath)
          : candidate.filePath,
        path.extname(candidate.filePath),
      );
      return matcher.test(normalized) || cleaned === resourceName;
    });
  });
}

export function resolvePackageRoot(
  source: string,
  settingsDirectory: string,
  homeDir: string,
): string | undefined {
  const normalized = source.trim();
  if (!normalized) return undefined;
  if (isLocalPackageSource(normalized)) {
    return resolvePathPattern(normalized, settingsDirectory, homeDir);
  }
  const packageName = parseNpmPackageName(normalized);
  if (packageName) {
    const root = path.join(settingsDirectory, "npm", "node_modules");
    const target = path.resolve(root, packageName);
    return isPathInside(root, target) ? target : undefined;
  }
  const git = parseGitPackageSource(normalized);
  if (git) {
    const root = path.join(settingsDirectory, "git");
    const target = path.resolve(root, git.host, git.repositoryPath);
    return isPathInside(root, target) ? target : undefined;
  }
  return undefined;
}

function isLocalPackageSource(source: string): boolean {
  return source.startsWith("/")
    || source.startsWith("./")
    || source.startsWith("../")
    || source.startsWith("~/")
    || /^[a-zA-Z]:[\\/]/.test(source);
}

function parseNpmPackageName(source: string): string | undefined {
  const value = source.startsWith("npm:") ? source.slice(4) : source;
  if (!value || value.includes("://") || value.startsWith("git:")) return undefined;
  if (value.startsWith("@")) {
    const slash = value.indexOf("/");
    if (slash < 2) return undefined;
    const version = value.indexOf("@", slash);
    const name = version >= 0 ? value.slice(0, version) : value;
    return /^@[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(name)
      ? name
      : undefined;
  }
  if (value.includes("/")) return undefined;
  const version = value.indexOf("@");
  const name = version >= 0 ? value.slice(0, version) : value;
  return /^[a-zA-Z0-9._-]+$/.test(name) ? name : undefined;
}

function parseGitPackageSource(
  source: string,
): { host: string; repositoryPath: string } | undefined {
  let value = source.startsWith("git:") ? source.slice(4) : source;
  if (value.startsWith("git@")) {
    const match = /^git@([^:]+):(.+)$/.exec(value);
    if (!match) return undefined;
    value = `ssh://${match[1]}/${match[2]}`;
  } else if (!/^(?:https?|ssh|git):\/\//.test(value)) {
    if (!value.includes("/")) return undefined;
    value = `https://${value}`;
  }
  try {
    const url = new URL(value);
    let repositoryPath = url.pathname.replace(/^\/+/, "").replace(/\.git$/, "");
    const refSeparator = repositoryPath.lastIndexOf("@");
    if (refSeparator > repositoryPath.lastIndexOf("/")) {
      repositoryPath = repositoryPath.slice(0, refSeparator);
    }
    if (!url.hostname || !repositoryPath) return undefined;
    return { host: url.hostname, repositoryPath };
  } catch {
    return undefined;
  }
}

export function resolvePathPattern(
  value: string,
  baseDirectory: string,
  homeDir: string,
): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("\0")) return undefined;
  const expanded = trimmed === "~"
    ? homeDir
    : trimmed.startsWith("~/")
      ? path.join(homeDir, trimmed.slice(2))
      : trimmed;
  return path.isAbsolute(expanded)
    ? path.normalize(expanded)
    : path.resolve(baseDirectory, expanded);
}

export function globScanRoot(pattern: string): string {
  if (!hasGlob(pattern)) return pattern;
  const firstGlob = pattern.search(/[?*[]/);
  const prefix = pattern.slice(0, firstGlob);
  return prefix.endsWith(path.sep) ? prefix.slice(0, -1) : path.dirname(prefix);
}

export function stripGlobSuffix(pattern: string): string {
  const firstGlob = pattern.search(/[?*[]/);
  return firstGlob < 0 ? pattern : pattern.slice(0, firstGlob);
}

export function hasGlob(value: string): boolean {
  return /[?*[]/.test(value);
}

export function globRegex(pattern: string): RegExp {
  const normalized = normalizePath(pattern);
  let expression = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index] ?? "";
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        expression += ".*";
        index += 1;
      } else {
        expression += "[^/]*";
      }
    } else if (char === "?") {
      expression += "[^/]";
    } else {
      expression += char.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    }
  }
  return new RegExp(`^${expression}$`);
}

export function normalizePath(value: string): string {
  return path.normalize(value).split(path.sep).join("/");
}

export function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === ""
    || (!relative.startsWith(`..${path.sep}`)
      && relative !== ".."
      && !path.isAbsolute(relative));
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) =>
        typeof entry === "string" && entry.trim() ? [entry.trim()] : []
      )
    : [];
}

export function boundedText(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= maxChars ? normalized : undefined;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
