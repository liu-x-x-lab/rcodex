import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import type { AccountProfileStore } from "./account-profile-store.js";
import { writeJson } from "./routes/gateway-http-utils.js";
import { RelayBoardError } from "./leaderboard-transport.js";
import type { TokenTelemetryScheduler } from "./token-telemetry-scheduler.js";

export interface AccountSource {
  store: AccountProfileStore;
  username: string;
  dir: string;
}
export interface Thumb {
  ext: string;
  hash: string;
  version: number;
  owner: string;
}
const types = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["webp", "image/webp"],
]);
export const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");

export function inspectAvatar(bytes: Buffer, type: string) {
  if (bytes.length > 32768) throw new RelayBoardError(413, "avatar_too_large");
  const magic = bytes.subarray(0, 12).toString("hex");
  const ext = magic.startsWith("89504e470d0a1a0a")
    ? "png"
    : magic.startsWith("ffd8ff")
      ? "jpg"
      : /^52494646.{8}57454250$/.test(magic)
        ? "webp"
        : "";
  const mime = type.split(";")[0].trim().toLowerCase();
  if (types.get(ext) !== mime) throw new RelayBoardError(400, "invalid_avatar");
  return { bytes, mime, ext, hash: digest(bytes) };
}

export async function boundedAvatar(stream: AsyncIterable<Uint8Array>, type: string) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    if ((size += chunk.byteLength) > 32768) throw new RelayBoardError(413, "avatar_too_large");
    chunks.push(Buffer.from(chunk));
  }
  return inspectAvatar(Buffer.concat(chunks, size), type);
}

export function cacheThumb(source: AccountSource, image: ReturnType<typeof inspectAvatar>): Thumb {
  const dest = path.join(source.dir, "leaderboard-avatar-thumb." + image.ext);
  const tmp = dest + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, image.bytes, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return {
    ext: image.ext,
    version: source.store.getProfile(source.username).avatarVersion,
    owner: digest(source.username),
    hash: image.hash,
  };
}

// 缩略图仅供对应账号和头像版本重试；旧文件、符号链接与超限原图均不外发。
export async function accountAvatar(source: AccountSource, thumb?: Thumb) {
  const { store, username, dir } = source;
  const current = store.getProfile(username);
  if (current.avatarMode !== "custom") return;
  const cached =
    thumb &&
    thumb.owner === digest(username) &&
    current.avatarVersion === thumb.version &&
    types.has(thumb.ext);
  const file = cached
    ? { filePath: path.join(dir, "leaderboard-avatar-thumb." + thumb.ext), mimeType: types.get(thumb.ext)! }
    : await store.readAvatarFile(username);
  if (!file) return;
  if (!(await fs.promises.lstat(file.filePath)).isFile()) return;
  const handle = await fs.promises.open(
    file.filePath,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 32768) return;
    const buf = Buffer.alloc(32769);
    const { bytesRead } = await handle.read(buf);
    const image = inspectAvatar(buf.subarray(0, bytesRead), file.mimeType);
    if (cached && thumb.hash !== image.hash) return;
    return store.getProfile(username).avatarVersion === current.avatarVersion ? image : undefined;
  } finally {
    await handle.close();
  }
}

const base = "/console-api/leaderboard/avatar";
export async function avatarRoute(
  ctx: {
    req: http.IncomingMessage;
    res: http.ServerResponse;
    pathname: string;
    method: string;
    authorizedAsUser: boolean;
  },
  service?: TokenTelemetryScheduler,
) {
  const { req, res, pathname, method } = ctx;
  if (pathname !== base && !pathname.startsWith(base + "s/")) return false;
  try {
    if (!ctx.authorizedAsUser) throw new RelayBoardError(401, "unauthorized");
    if (!service) throw new RelayBoardError(503, "relay_unavailable");
    if (pathname === base) {
      if (method !== "PUT") throw new RelayBoardError(405, "method_not_allowed");
      if (Number(req.headers["content-length"]) > 32768) throw new RelayBoardError(413, "avatar_too_large");
      const image = await boundedAvatar(
        req.iterator({ destroyOnReturn: false }),
        req.headers["content-type"] ?? "",
      );
      await service.uploadAvatar(image);
      writeJson(res, 200, { ok: true, avatarHash: image.hash }, { "Cache-Control": "no-store" });
    } else {
      if (method !== "GET") throw new RelayBoardError(405, "method_not_allowed");
      const hash = pathname.slice(base.length + 2);
      if (!/^[a-f0-9]{64}$/.test(hash)) throw new RelayBoardError(404, "avatar_not_found");
      const image = await service.getAvatar(hash);
      res.writeHead(200, {
        "Content-Type": image.mime,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      });
      res.end(image.bytes);
    }
  } catch (error) {
    req.resume();
    const failure = error instanceof RelayBoardError ? error : new RelayBoardError(503, "relay_unavailable");
    writeJson(res, failure.status, { error: failure.message }, { "Cache-Control": "no-store" });
  }
  return true;
}
