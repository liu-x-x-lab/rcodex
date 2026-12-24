import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const defaults = { keepPluginVersions: 2, compressColdArchives: true, autoReclaimWorktrees: false, worktreeIdleDays: 7 };
export type Policy = typeof defaults;
const policyFile = (dir: string) => path.join(dir, "storage-governance-policy.json");
export class StorageError extends Error {
  constructor(
    readonly code = "invalid_storage_request",
    readonly status = 400,
    message = "存储管理参数无效",
  ) {
    super(message);
  }
}
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validatePolicy(value: unknown, override = false): asserts value is Partial<Policy> {
  if (
    !record(value) ||
    Object.keys(value).some(
      (k) => k !== "keepPluginVersions" && (override || !Object.hasOwn(defaults, k)),
    ) ||
    ("keepPluginVersions" in value && ![1, 2, 3, 4, 5].includes(value.keepPluginVersions as number)) ||
    ("autoReclaimWorktrees" in value && typeof value.autoReclaimWorktrees !== "boolean") ||
    ("worktreeIdleDays" in value && (!Number.isInteger(value.worktreeIdleDays) ||
      Number(value.worktreeIdleDays) < 1 || Number(value.worktreeIdleDays) > 365)) ||
    ("compressColdArchives" in value && typeof value.compressColdArchives !== "boolean")
  )
    throw new StorageError();
}
export async function readPolicy(dir: string): Promise<Policy> {
  try {
    const data: unknown = JSON.parse(await fs.readFile(policyFile(dir), "utf8"));
    validatePolicy(data);
    return { ...defaults, ...data };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ...defaults };
    throw error;
  }
}
export async function savePolicy(dir: string, policy: Policy) {
  const file = policyFile(dir);
  const temp = file + "." + randomUUID();
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.writeFile(temp, JSON.stringify(policy), { flag: "wx", mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}
