import type { MemoryBridgeService } from "./memory-bridge-service.js";
import { OpenVikingEntryState } from "./openviking-entry-state.js";
import { buildMemoryTags, formatMemoryMarkdownWithFrontmatter, normalizeVikingUri, sanitizeSlug, type MemoryScope, type MemoryScopeContext } from "./memory-bridge-types.js";
import { sha256Hex } from "./memory-fingerprint.js";
import { inferKindFromUri, toFrontmatterMeta } from "./memory-governance-store.js";
import { MemoryGovernanceError, type MemoryEntryIndexRecord } from "./memory-governance-types.js";
import { isOpenVikingResourceError, type OpenVikingDirectoryEntry } from "./openviking-client.js";

type Filters = MemoryScopeContext & { scope?: MemoryScope | "all"; botSubScope?: "project" | "global" };
type Identity = MemoryScopeContext & { scope: MemoryScope };

function roots(input: Filters, user: string) {
  const paths: string[] = [];
  const include = (scope: MemoryScope) => !input.scope || input.scope === "all" || input.scope === scope;
  const suffix = (id?: string) => id ? "/" + sanitizeSlug(id, "invalid") : "";
  if (include("project")) paths.push("resources/projects" + suffix(input.projectId));
  if (include("group")) paths.push("resources/groups" + suffix(input.groupId));
  if (include("user")) paths.push("user/" + user);
  if (include("bot_project") || include("bot_global")) {
    if (!input.botId) paths.push("agent");
    else {
      const base = "agent/bots" + suffix(input.botId);
      if (include("bot_project")) paths.push(base + "/projects" + suffix(input.projectId));
      if (include("bot_global")) paths.push(base + "/global", "agent" + suffix(input.botId) + "/memories");
    }
  }
  return paths.map(p => "viking://" + p);
}

// 远端返回结果也必须逐条校验，禁止从目录、结构地图、内部索引派生可删除的条目。
function identity(uri: string): Identity | undefined {
  if (uri.length > 1024 || /[%\\?#\x00-\x1f\x7f]|\/(?:\.|repo-map\/)|\/legacy-memory\.md$/i.test(uri)
      || !uri.startsWith("viking://") || normalizeVikingUri(uri) !== uri) return;
  const [root, area, key, section, project, ...rest] = uri.slice(9).split("/");
  if (!key || !section) return;
  if (root === "resources" && !/^(decisions|pitfalls|digests|conventions|rules|experiences|memories)$/.test(section)) return;
  if (root === "resources" && area === "projects") return { scope: "project", projectId: key };
  if (root === "resources" && area === "groups") return { scope: "group", groupId: key };
  if (root === "user" && (key === "preferences" || key === "memories")) return { scope: "user" };
  if (root !== "agent") return;
  if (key === "memories") return { scope: "bot_global", botId: area };
  if (area !== "bots" || !project) return;
  if (section === "global") return { scope: "bot_global", botId: key };
  if (section === "projects" && rest.length) return { scope: "bot_project", botId: key, projectId: project };
  return undefined;
}

export class OpenVikingEntryCatalog {
  private readonly index = new Map<string, MemoryEntryIndexRecord>();
  private revision = "";
  private change = 0;
  private readonly busy = new Set<string>();
  constructor(private readonly bridge: MemoryBridgeService) {}

  private current() {
    const revision = this.bridge.getAuthRevision();
    if (this.revision !== revision) {
      this.index.clear();
      this.revision = revision;
    }
    return revision;
  }

  // 同一权限版本内 id 稳定，切换服务后即使 URI 相同也不能用旧界面操作新目标。
  private id(uri: string) {
    return "ov:" + sha256Hex(this.revision + "\n" + uri).slice(0, 24);
  }

  created(entry: MemoryEntryIndexRecord, revision: string) {
    if (revision !== this.current() || !identity(entry.uri) || !this.bridge.canAccessRemoteUri(entry.uri)) {
      throw new MemoryGovernanceError("配置已切换，请刷新列表", "memory_config_changed", 409);
    }
    return this.remember({ ...entry, id: this.id(entry.uri) });
  }

  private remember(entry: MemoryEntryIndexRecord) {
    this.index.delete(entry.id);
    this.index.set(entry.id, entry);
    if (this.index.size > 1000) this.index.delete(this.index.keys().next().value!);
    return entry;
  }

  resolve(id: string) {
    this.current();
    const entry = this.index.get(id);
    if (!entry || !identity(entry.uri) || !this.bridge.canAccessRemoteUri(entry.uri)) {
      throw new MemoryGovernanceError("记忆不可用，请刷新列表", "memory_not_found", 404);
    }
    return this.remember(entry);
  }

  async read(id: string, level: "abstract" | "overview" | "full") {
    const entry = this.resolve(id);
    const client = this.bridge.client;
    const revision = this.current();
    try {
      const text = level === "abstract" ? await client.readAbstract(entry.uri)
        : level === "overview" ? await client.readOverview(entry.uri) : await client.readContent(entry.uri);
      if (revision !== this.current() || this.resolve(id).uri !== entry.uri) throw new Error("memory_config_changed");
      return text;
    } catch {
      throw new MemoryGovernanceError("远端内容暂不可用", "openviking_unavailable", 503);
    }
  }

  async mutate<T>(id: string, fn: (entry: MemoryEntryIndexRecord, local?: MemoryEntryIndexRecord) => Promise<T>) {
    const entry = this.resolve(id);
    const revision = this.current();
    if (this.busy.has(id) || this.busy.size >= 32) {
      throw new MemoryGovernanceError("正在处理记忆，请稍后重试", "memory_busy", 409);
    }
    this.busy.add(id);
    try {
      const local = await this.bridge.governanceStore.getEntryByUri(entry.uri);
      if (revision !== this.current() || this.resolve(id).uri !== entry.uri) {
        throw new MemoryGovernanceError("配置已切换，请刷新列表", "memory_config_changed", 409);
      }
      return await fn({ ...entry, version: Math.max(entry.version, local?.version ?? 1), pinned: !!local?.pinned }, local);
    } catch (error) {
      if (error instanceof MemoryGovernanceError) throw error;
      throw new MemoryGovernanceError("远端记忆操作失败", "openviking_unavailable", 503);
    } finally {
      this.busy.delete(id);
    }
  }

  private assertTarget(revision: string, uri: string) {
    if (revision !== this.current() || !identity(uri) || !this.bridge.canAccessRemoteUri(uri)) {
      throw new MemoryGovernanceError("目标不可用，请刷新列表", "memory_config_changed", 409);
    }
  }

  async save(previous: MemoryEntryIndexRecord, next: MemoryEntryIndexRecord, body: string,
    revision: string, local?: MemoryEntryIndexRecord) {
    const moving = previous.uri !== next.uri;
    const state = new OpenVikingEntryState(this.bridge);
    this.assertTarget(revision, previous.uri);
    this.assertTarget(revision, next.uri);
    const meta = toFrontmatterMeta(next);
    // 改域用独立的新路径，先创建，成功后才移除旧文件。切换连接时禁止在新端点执行清理。
    await this.bridge.client.writeContent({
      uri: next.uri, content: formatMemoryMarkdownWithFrontmatter(meta, next.title, body),
      mode: moving ? "create" : "replace", tags: buildMemoryTags(meta), tagMode: "replace", wait: false,
    });
    await state.write(next.uri, next);
    if (moving) {
      this.assertTarget(revision, previous.uri);
      await this.bridge.client.deleteFs(previous.uri, false);
      await state.write(previous.uri);
    }
    this.invalidate(previous.id);
    this.assertTarget(revision, next.uri);
    if (local?.pinned) {
      const mirror = { ...next, id: local.id, syncPending: false };
      if (moving) await this.bridge.governanceStore.migrateEntryUri(mirror, previous.uri, body, local.version);
      else await this.bridge.governanceStore.writeEntry(mirror, body, local.version);
    } else if (moving && local) {
      await this.retireLocal(local);
    }
    return this.created({ ...next, abstract: body.slice(0, 280) }, revision);
  }

  private async retireLocal(local: MemoryEntryIndexRecord) {
    if (local.status === "forgotten" || local.status === "superseded") return;
    const store = this.bridge.governanceStore;
    const disk = await store.readEntryBody(local.uri);
    if (!disk) throw new MemoryGovernanceError("本地原件暂不可读", "memory_unavailable", 503);
    const now = new Date().toISOString();
    // 只撤出活跃集合，保留本地原件，不对来自本地的投放源执行物理删除。
    await store.writeEntry({ ...local, status: "forgotten", pinned: false, syncPending: false,
      version: local.version + 1, forgottenAt: now, updatedAt: now }, disk.body, local.version);
  }

  async retire(entry: MemoryEntryIndexRecord, local: MemoryEntryIndexRecord | undefined, permanent: boolean) {
    const state = new OpenVikingEntryState(this.bridge);
    if (permanent) await this.bridge.client.deleteFs(entry.uri, false);
    else await this.bridge.client.setTags({ uri: entry.uri, tags: ["status=forgotten"], mode: "append" });
    await state.write(entry.uri);
    this.invalidate(entry.id);
    if (local) await this.retireLocal(local);
  }

  invalidate(id: string) {
    this.change++;
    this.index.delete(id);
    this.bridge.invalidateSearchCache();
  }

  private async browse(paths: string[], revision: string) {
    const queue = paths.map(uri => ({ uri, depth: 0 }));
    const files: OpenVikingDirectoryEntry[] = [];
    const seen = new Set(paths);
    const deadline = Date.now() + 3000;
    for (let i = 0; i < queue.length && i < 32 && files.length < 80; i++) {
      const { uri, depth } = queue[i]!;
      if (uri.startsWith("viking://user/") && !this.bridge.canAccessRemoteUri(uri + "/")) continue;
      const remaining = deadline - Date.now();
      if (remaining <= 0 || revision !== this.current() || !this.bridge.remoteReady()) break;
      let children: OpenVikingDirectoryEntry[];
      try {
        children = await this.bridge.client.listDirectory(uri, remaining);
      } catch (error) {
        if (isOpenVikingResourceError(error) && [403, 404].includes(error.status)) continue;
        throw error;
      }
      for (const child of children) {
        if (files.length >= 80) break;
        const next = child?.uri || (child?.name && uri + "/" + child.name);
        if (typeof next !== "string" || !next.startsWith(uri + "/") || next.length > 1024) continue;
        const path = next.replace(/\/$/, "");
        if (seen.has(path) || /[%\\?#\x00-\x1f\x7f]|\/(?:\.|repo-map(?:\/|$))/i.test(path)) continue;
        seen.add(path);
        if (child.isDir || child.is_dir || child.type === "directory" || child.type === "dir") {
          if (depth < 6 && queue.length < 128 && this.bridge.canAccessRemoteUri(path)) queue.push({ uri: path, depth: depth + 1 });
        } else if (identity(path)) files.push({ ...child, uri: path });
      }
    }
    return files;
  }

  async list(input: Filters, query: string, scores: Map<string, number>) {
    const revision = this.current();
    const change = this.change;
    const state = new OpenVikingEntryState(this.bridge);
    const paths = roots(input, this.bridge.userNamespace ?? "default");
    let hits: OpenVikingDirectoryEntry[];
    if (query) {
      const found = await this.bridge.client.find({ query, targetUri: paths.map(p => p + "/"), limit: 80 });
      hits = [...(found.memories ?? []).slice(0, 80), ...(found.resources ?? []).slice(0, 80), ...(found.skills ?? []).slice(0, 80)];
    } else {
      hits = await this.browse(paths, revision);
    }
    const entries: MemoryEntryIndexRecord[] = [];
    for (const hit of hits) {
      if (typeof hit?.uri !== "string" || hit.isDir || hit.is_dir) continue;
      const uri = hit.uri.replace(/\/\.(abstract|overview)\.md$/, "");
      const scope = identity(uri);
      if (!scope || !paths.some(p => uri.startsWith(p + "/")) || !this.bridge.canAccessRemoteUri(uri)) continue;
      if (input.scope && input.scope !== "all" && scope.scope !== input.scope) continue;
      if (input.projectId && input.projectId !== scope.projectId || input.botId && input.botId !== scope.botId ||
          input.groupId && input.groupId !== scope.groupId) continue;
      if (Array.isArray(hit.tags) && hit.tags.some(tag => /^status=(?!active$)/.test(tag))) continue;
      const score = Number.isFinite(hit.score) ? hit.score! : 0.5;
      if (scores.has(uri)) {
        scores.set(uri, Math.max(score, scores.get(uri)!));
        continue;
      }
      const local = await this.bridge.governanceStore.getEntryByUri(uri);
      const metadata = await state.read(uri);
      if (metadata?.hidden) continue;
      if (change !== this.change || revision !== this.current()) throw new Error("memory_config_changed");
      if (local?.status === "forgotten" || local?.status === "superseded") continue;
      const pinned = local?.status === "active" && local.pinned;
      const ts = Date.parse(hit.updated_at ?? hit.modTime ?? "");
      const updatedAt = Number.isFinite(ts) ? new Date(ts).toISOString() : local?.updatedAt ?? "";
      const title = uri.split("/").pop()!.replace(/\.md$/, "");
      const entry: MemoryEntryIndexRecord = {
        ...scope, uri, id: this.id(uri), version: local?.version ?? 1,
        title: (pinned ? local.title : title).slice(0, 120),
        abstract: (hit.abstract || hit.overview || hit.content || "").slice(0, 280),
        kind: inferKindFromUri(uri), tier: "L2_EXPERIENCE", status: "active", pinned: !!pinned,
        relatedPaths: [], hitCount: 0, readCount: 0, updatedAt, createdAt: updatedAt,
      };
      if (metadata) {
        Object.assign(entry, metadata.fields);
        entry.version = Math.max(entry.version, local?.version ?? 1);
      }
      if (pinned) {
        entry.title = local.title;
        entry.applicability = local.applicability;
      }
      scores.set(uri, score);
      entries.push(this.remember(entry));
      if (entries.length === 80) break;
    }
    if (change !== this.change || revision !== this.current() || !this.bridge.remoteReady()) throw new Error("memory_config_changed");
    return entries;
  }
}
