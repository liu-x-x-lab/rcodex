import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryBridgeService } from "./memory-bridge-service.js";
import { sha256Hex } from "./memory-fingerprint.js";
import type { MemoryEntryIndexRecord } from "./memory-governance-types.js";

// fs/ls 可能不返回标签和正文头。只保存目录需要的编辑字段或墓碑，不复制远端正文。
// 每个目标和 URI 独立原子替换，避免并发写不同条目时覆盖同一个索引。
export type RemoteEntryState = { hidden: true } | {
  hidden: false;
  fields: Pick<MemoryEntryIndexRecord, "version" | "title" | "relatedPaths" | "applicability" | "updatedAt" | "kind">;
};

export class OpenVikingEntryState {
  private readonly directory: string;

  constructor(bridge: MemoryBridgeService) {
    const { baseUrl, apiKey } = bridge.client.getConfig();
    const target = sha256Hex(JSON.stringify([baseUrl, apiKey]));
    this.directory = path.join(bridge.governanceStore.cacheRootDir, "ov-directory", target);
  }

  async read(uri: string): Promise<RemoteEntryState | undefined> {
    try {
      return JSON.parse(await fs.readFile(path.join(this.directory, sha256Hex(uri) + ".json"), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async write(uri: string, entry?: MemoryEntryIndexRecord) {
    const state: RemoteEntryState = entry ? { hidden: false, fields: {
      version: entry.version, title: entry.title, relatedPaths: entry.relatedPaths,
      applicability: entry.applicability, updatedAt: entry.updatedAt, kind: entry.kind,
    } } : { hidden: true };
    await fs.mkdir(this.directory, { mode: 0o700, recursive: true });
    const file = path.join(this.directory, sha256Hex(uri) + ".json");
    const tmp = file + "." + randomUUID();
    try {
      await fs.writeFile(tmp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }
}
