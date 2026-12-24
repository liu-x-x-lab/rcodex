import { buildScopeBucketKey, computeMemorySemanticSimilarity, normalizeMemoryTextForFingerprint } from "./memory-fingerprint.js";
import type { MemoryConflict } from "./memory-governance-types.js";

function key(c: MemoryConflict): string {
  return JSON.stringify([buildScopeBucketKey(c.scope,c), c.existingEntryId]);
}

export function sameDraft(a: MemoryConflict, b: MemoryConflict): boolean {
  if (a.status !== "open" || b.status !== "open" || key(a) !== key(b)) return false;
  const text = (c: MemoryConflict) => c.incomingDraft.title + "\n" + c.incomingDraft.content;
  const left = text(a), right = text(b);
  return normalizeMemoryTextForFingerprint(left) === normalizeMemoryTextForFingerprint(right)
    || computeMemorySemanticSimilarity(left,right) >= 0.78;
}

// 最新草稿优先，同一时间按追加顺序倒序。只与仍保留的代表项比较，避免相似度传递误合并。
export function duplicateConflicts(open: MemoryConflict[]): MemoryConflict[] {
  const groups = new Map<string,MemoryConflict[]>();
  const duplicates: MemoryConflict[] = [];
  const time = (c: MemoryConflict) => Date.parse(c.updatedAt ?? c.incomingDraft.createdAt ?? c.createdAt) || 0;
  for (const c of [...open].reverse().sort((a,b) => time(b)-time(a))) {
    const bucket = groups.get(key(c)) ?? [];
    if (bucket.some(other => sameDraft(c,other))) duplicates.push(c);
    else {
      bucket.push(c);
      groups.set(key(c),bucket);
    }
  }
  return duplicates;
}

// 裁决跨越条目写入与队列写入，单独串行化提交段，避免占用底层文件写锁或等待模型。
const commits = new WeakMap<object, Promise<void>>();
export function commitConflict<T>(store: object, apply: () => Promise<T>): Promise<T> {
  const run = (commits.get(store) ?? Promise.resolve()).then(apply);
  const done = run.then(() => undefined, () => undefined);
  commits.set(store,done);
  return run;
}
