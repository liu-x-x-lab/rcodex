import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface AtomicJsonFileDependencies {
  compact?: boolean;
  mkdirSync?: (directoryPath: string, options: { recursive: true }) => void;
  writeFileSync?: (
    filePath: string,
    payload: string,
    encoding: BufferEncoding,
  ) => void;
  renameSync?: (sourcePath: string, targetPath: string) => void;
  rmSync?: (filePath: string, options: { force: true }) => void;
}

export function writeJsonFileAtomic(
  filePath: string,
  payload: unknown,
  dependencies: AtomicJsonFileDependencies = {},
): void {
  const mkdirSync = dependencies.mkdirSync ?? fs.mkdirSync;
  const writeFileSync = dependencies.writeFileSync ?? fs.writeFileSync;
  const renameSync = dependencies.renameSync ?? fs.renameSync;
  const rmSync = dependencies.rmSync ?? fs.rmSync;
  const temporaryPath = `${filePath}.${process.pid}-${randomUUID()}.tmp`;

  mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    writeFileSync(temporaryPath, JSON.stringify(payload, null, dependencies.compact ? 0 : 2), "utf8");
    renameSync(temporaryPath, filePath);
  } finally {
    // ENOSPC 等失败不能留下半截正式文件，临时文件也要尽力清理。
    rmSync(temporaryPath, { force: true });
  }
}
