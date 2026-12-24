import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const GATEWAY_DATA_IN_USE_EXIT_CODE = 75;

export class GatewayDataInUseError extends Error {
  constructor() {
    super("Another Gateway owns this data directory.");
  }
}

export async function acquireGatewayDataLease(directory: string): Promise<DatabaseSync> {
  await mkdir(directory, { recursive: true });
  const lease = new DatabaseSync(path.join(directory, ".rcodex-data-owner.sqlite"));
  try {
    // 独立库上的 SQLite 系统锁随进程回收，不依赖 PID、监听端口或清理陈旧文件。
    lease.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE");
    return lease;
  } catch (error) {
    lease.close();
    const sqliteCode = (error as { errcode?: number }).errcode;
    const primaryCode = typeof sqliteCode === "number" ? sqliteCode & 0xff : 0;
    if (primaryCode === 5 || primaryCode === 6) throw new GatewayDataInUseError();
    throw error;
  }
}
