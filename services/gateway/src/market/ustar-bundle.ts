import { createHash } from "node:crypto";
import { createGunzip, gzip } from "node:zlib";
import { promisify } from "node:util";
export type BundleKind = "skill" | "plugin";
export type Files = Map<string, Buffer>;
export const limits = {
  skill: { compressed: 2097152, total: 8388608, file: 524288, count: 32 },
  plugin: { compressed: 5242880, total: 20971520, file: 1048576, count: 120 },
};
export const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
export class BundleError extends Error {
  constructor(
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}
export function guard(
  ok: unknown,
  code = "market_bundle_limit_exceeded",
): asserts ok {
  if (!ok) throw new BundleError(code);
}
export const privateName =
  /^(?:\.git|\.env.*|node_modules|secret-store.*|secrets\.json)$/i;
export function validatePath(name: string) {
  const parts = name.split("/");
  guard(parts.length <= 8 && name.length <= 200);
  guard(
    !/[\\:\x00-\x1f\x7f]/.test(name) &&
      parts.every(
        (p) =>
          p &&
          p !== "." &&
          !p.includes("..") &&
          !privateName.test(p) &&
          !/[. ]$/.test(p) &&
          !/^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(p),
      ),
    "market_bundle_invalid_path",
  );
}
export function utf8(bytes: Buffer, code = "market_bundle_binary_forbidden") {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new BundleError(code);
  }
}
function oct(bytes: Buffer) {
  const raw = bytes
    .toString("latin1")
    .replace(/[\0 ]+$/, "")
    .trim();
  guard(/^[0-7]+$/.test(raw), "market_bundle_invalid_header");
  return parseInt(raw, 8);
}
function sum(block: Buffer) {
  return block.reduce((n, b, i) => n + (i >= 148 && i < 156 ? 32 : b), 0);
}
function field(bytes: Buffer) {
  const end = bytes.indexOf(0);
  guard(
    end < 0 || !bytes.subarray(end).some(Boolean),
    "market_bundle_invalid_path",
  );
  return utf8(
    end < 0 ? bytes : bytes.subarray(0, end),
    "market_bundle_invalid_path",
  );
}
const round = (size: number) => Math.ceil(size / 512) * 512;
export async function unpack(bytes: Buffer, kind: BundleKind) {
  const max = limits[kind];
  guard(bytes.length <= max.compressed, "market_bundle_too_large");
  const gunzip = createGunzip(),
    chunks: Buffer[] = [];
  gunzip.end(bytes);
  let length = 0;
  // 在收取解压块时断流，不根据不可信头部预分配空间。
  try {
    for await (const chunk of gunzip) {
      length += chunk.length;
      guard(length <= max.total + max.count * 1536 + 1024);
      chunks.push(chunk);
    }
  } catch (e) {
    if (e instanceof BundleError) throw e;
    throw new BundleError("market_bundle_invalid_header");
  } finally {
    gunzip.destroy();
  }
  const raw = Buffer.concat(chunks, length),
    files: Files = new Map(),
    paths = new Map<string, boolean>();
  let pos = 0,
    total = 0;
  while (pos + 512 <= length) {
    const h = raw.subarray(pos, pos + 512);
    if (!h.some(Boolean)) break;
    guard(
      h.toString("latin1", 257, 263) === "ustar\0" &&
        oct(h.subarray(148, 156)) === sum(h),
      "market_bundle_invalid_header",
    );
    const dir = h[156] === 53;
    guard(
      dir || h[156] === 48 || h[156] === 0,
      "market_bundle_forbidden_entry_type",
    );
    const prefix = field(h.subarray(345, 500));
    const path = (prefix ? prefix + "/" : "") + field(h.subarray(0, 100));
    const name = dir ? path.replace(/\/$/, "") : path;
    validatePath(name);
    const key = name.normalize("NFC").toLowerCase();
    guard(
      !paths.has(key) &&
        ![...paths].some(
          ([p, d]) =>
            (!d && key.startsWith(p + "/")) ||
            (!dir && p.startsWith(key + "/")),
        ),
      "market_bundle_invalid_path",
    );
    paths.set(key, dir);
    const size = oct(h.subarray(124, 136));
    pos += 512;
    total += size;
    guard(
      paths.size <= max.count * 8 &&
        total <= max.total &&
        size <= max.file &&
        pos + round(size) <= length,
    );
    if (!dir) {
      guard(files.size < max.count);
      files.set(name, raw.subarray(pos, pos + size));
    } else guard(size === 0);
    guard(
      !raw.subarray(pos + size, pos + round(size)).some(Boolean),
      "market_bundle_invalid_header",
    );
    pos += round(size);
  }
  guard(
    length % 512 === 0 &&
      pos + 1024 <= length &&
      !raw.subarray(pos).some(Boolean),
    "market_bundle_invalid_header",
  );
  guard(
    files.has(kind === "skill" ? "SKILL.md" : "manifest.json"),
    "market_manifest_invalid",
  );
  return files;
}
export async function pack(files: Files, kind: BundleKind) {
  const parts: Buffer[] = [];
  const max = limits[kind];
  let total = 0;
  guard(files.size <= max.count);
  for (const name of [...files.keys()].sort()) {
    validatePath(name);
    const data = files.get(name)!,
      h = Buffer.alloc(512);
    total += data.length;
    guard(total <= max.total && data.length <= max.file);
    let split = -1;
    if (Buffer.byteLength(name) > 100) {
      for (let i = 0; i < name.length; i++)
        if (
          name[i] === "/" &&
          Buffer.byteLength(name.slice(0, i)) <= 155 &&
          Buffer.byteLength(name.slice(i + 1)) <= 100
        )
          split = i;
      guard(split > 0, "market_bundle_invalid_path");
      h.write(name.slice(0, split), 345);
    }
    h.write(name.slice(split + 1));
    h.write("0000600\0" + "0000000\0" + "0000000\0", 100);
    h.write(
      data.length.toString(8).padStart(11, "0") + "\0" + "00000000000\0",
      124,
    );
    h[156] = 48;
    h.write("ustar\0" + "00", 257);
    h.write(sum(h).toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h, data, Buffer.alloc(round(data.length) - data.length));
  }
  const result = await promisify(gzip)(
    Buffer.concat([...parts, Buffer.alloc(1024)]),
  );
  guard(result.length <= max.compressed, "market_bundle_too_large");
  return result;
}
