import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";

type LocalSearchView = Pick<MemoryEntryIndexRecord, "relatedPaths" | "title" | "abstract">;
const LOCAL_ENTRY_TEXT_CACHE = new WeakMap<MemoryEntryIndexRecord, LocalSearchView>();

export function getCachedEntrySearchView(entry: MemoryEntryIndexRecord): LocalSearchView {
  const hit = LOCAL_ENTRY_TEXT_CACHE.get(entry);
  if (hit) return hit;
  // 已规范的相对路径可直接复用，只有遇到变化才复制前缀，减少冷扫描分配。
  let normalized: string[] | undefined;
  for (let i = 0; i < entry.relatedPaths.length; i += 1) {
    const raw = entry.relatedPaths[i]!.trim();
    const norm = raw.includes("\\") || raw.startsWith("/")
      ? raw.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()
      : raw.toLowerCase();
    if (!normalized && (!norm || norm !== entry.relatedPaths[i])) {
      normalized = entry.relatedPaths.slice(0, i);
    }
    if (normalized && norm) normalized.push(norm);
  }
  const title = entry.title.toLowerCase();
  const abstract = entry.abstract.toLowerCase();
  // 原始记录已满足检索格式时复用只读视图，不为每条记录创建新对象。
  const view = !normalized && title === entry.title && abstract === entry.abstract
    ? entry
    : { relatedPaths: normalized ?? entry.relatedPaths, title, abstract };
  LOCAL_ENTRY_TEXT_CACHE.set(entry, view);
  return view;
}
