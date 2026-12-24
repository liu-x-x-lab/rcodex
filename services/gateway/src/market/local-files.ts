import * as fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import {
  guard,
  limits,
  privateName,
  validatePath,
  type Files,
  type BundleKind,
} from "./ustar-bundle.js";

export async function collect(root: string, kind: BundleKind) {
  const files: Files = new Map(),
    max = limits[kind];
  let total = 0,
    entries = 0;
  async function visit(dir: string, prefix: string) {
    guard(
      (await fs.lstat(dir)).isDirectory(),
      "market_bundle_forbidden_entry_type",
    );
    for await (const entry of await fs.opendir(dir)) {
      guard(++entries <= 2048);
      if (privateName.test(entry.name)) continue;
      const name = prefix + entry.name,
        file = path.join(dir, entry.name);
      validatePath(name);
      if (entry.isDirectory()) {
        await visit(file, name + "/");
        continue;
      }
      guard(entry.isFile(), "market_bundle_forbidden_entry_type");
      guard(files.size < max.count);
      const handle = await fs.open(
        file,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const stat = await handle.stat();
        guard(
          stat.isFile() && stat.nlink === 1,
          "market_bundle_forbidden_entry_type",
        );
        total += stat.size;
        guard(stat.size <= max.file && total <= max.total);
        const bytes = Buffer.alloc(stat.size + 1);
        let off = 0;
        while (off < bytes.length) {
          const n = (await handle.read(bytes, off, bytes.length - off, off))
            .bytesRead;
          if (!n) break;
          off += n;
        }
        guard(off === stat.size, "market_version_conflict");
        files.set(name, bytes.subarray(0, off));
      } finally {
        await handle.close();
      }
    }
  }
  await visit(root, "");
  return files;
}
// 调用方创建独占暂存目录，禁止覆盖任何已有文件。
export async function materialize(root: string, files: Files) {
  for (const [name, bytes] of files) {
    validatePath(name);
    const dest = path.join(root, name);
    await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
    await fs.writeFile(dest, bytes, { flag: "wx", mode: 0o600 });
  }
}
