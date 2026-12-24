/**
 * DevEco Code CLI 本地凭据存储读写。
 *
 * DevEco Code（`deveco` CLI）把登录态拆成两份文件：
 * 1. `<config>/token.enc`：JWT（华为账号会话票），用 DEK 加密；
 * 2. `<data>/auth.json`：provider 凭据表，其中 `deveco` 条目的 access/refresh 字段同样用 DEK 加密。
 *
 * DEK 本身存放在 `<config>/token.dek`，由 `<config>/keys/kek-v*.bin` 里的 KEK 包裹。
 * Gateway 侧完成授权后按同一套格式落盘，`deveco acp` 启动时就能直接读到登录态，
 * 不需要再让用户去终端里手动登录。
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import os, { homedir } from "node:os";
import path from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const KEK_IDS = ["kek-v1", "kek-v2", "kek-v3"] as const;
const ENCRYPTED_FIELDS = new Set(["access", "refresh", "key", "token"]);
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const DEVECO_PROVIDER_ID = "deveco";

export interface DevecoPaths {
  /** `~/.config/deveco`（或 `DEVECO_CONFIG_DIR`） */
  configDir: string;
  /** `~/.local/share/deveco`（或 `XDG_DATA_HOME/deveco`） */
  dataDir: string;
  keysDir: string;
  dekFile: string;
  tokenFile: string;
  authFile: string;
}

interface EncryptedValue {
  version: 1;
  algorithm: typeof ALGORITHM;
  ciphertext: string;
  iv: string;
  authTag: string;
  timeStamp: number;
}

interface WrappedDek extends EncryptedValue {
  kekId: string;
  encryptedDek: string;
}

export interface DevecoStoredCredential {
  accessToken?: string;
  refreshToken?: string;
  /** 毫秒时间戳；CLI 记录的是 access token 的过期时刻（默认 30 分钟）。 */
  expiresAt?: number;
  realName?: boolean;
  accountId?: string;
}

/**
 * 解析 DevEco Code 的目录布局。
 * 与 CLI 保持一致：`DEVECO_CONFIG_DIR` 优先，其次 XDG 变量，最后回落到 `~/.config`、`~/.local/share`。
 */
export function resolveDevecoPaths(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir() || os.homedir(),
): DevecoPaths {
  // 鸿蒙应用沙箱目录会通过 XDG_* 泄进子进程；CLI 自己会把这类路径重置回 HOME，
  // 这里必须保持同样规则，否则凭据会写到沙箱目录、和 CLI 实际读取的 HOME 目录错位。
  const sandboxRoot = "/data/storage/el2/base";
  const inSandbox = (value: string): boolean => {
    const trimmed = value.trim();
    return trimmed.length > 0 && (trimmed.startsWith(`${sandboxRoot}/`) || trimmed === sandboxRoot);
  };
  const explicitConfigRaw = (env.DEVECO_CONFIG_DIR ?? "").trim();
  const explicitConfig = inSandbox(explicitConfigRaw) ? "" : explicitConfigRaw;
  const xdgConfig = inSandbox(env.XDG_CONFIG_HOME ?? "") ? "" : (env.XDG_CONFIG_HOME ?? "").trim();
  const xdgData = inSandbox(env.XDG_DATA_HOME ?? "") ? "" : (env.XDG_DATA_HOME ?? "").trim();
  const configDir = explicitConfig || path.join(xdgConfig || path.join(home, ".config"), "deveco");
  const dataDir = path.join(xdgData || path.join(home, ".local", "share"), "deveco");
  const keysDir = path.join(configDir, "keys");
  return {
    configDir,
    dataDir,
    keysDir,
    dekFile: path.join(configDir, "token.dek"),
    tokenFile: path.join(configDir, "token.enc"),
    authFile: path.join(dataDir, "auth.json"),
  };
}

function ensurePrivateDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  }
}

function isEncryptedValue(value: unknown): value is EncryptedValue {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.algorithm === ALGORITHM
    && typeof record.version === "number"
    && typeof record.ciphertext === "string"
    && typeof record.iv === "string"
    && typeof record.authTag === "string"
    && typeof record.timeStamp === "number";
}

function kekFile(paths: DevecoPaths, kekId: string): string {
  return path.join(paths.keysDir, `${kekId}.bin`);
}

function ensureKeyFiles(paths: DevecoPaths): void {
  ensurePrivateDir(paths.configDir);
  ensurePrivateDir(paths.keysDir);
  for (const kekId of KEK_IDS) {
    const file = kekFile(paths, kekId);
    if (fs.existsSync(file)) continue;
    fs.writeFileSync(file, randomBytes(KEY_BYTES), { mode: FILE_MODE });
  }
}

function loadKek(paths: DevecoPaths, kekId: string): Buffer {
  ensureKeyFiles(paths);
  const file = kekFile(paths, kekId);
  const key = fs.readFileSync(file);
  if (key.length === KEY_BYTES) return key;
  // 与 CLI 一致：KEK 长度异常时直接重建，避免后续解密全部失败。
  const regenerated = randomBytes(KEY_BYTES);
  fs.writeFileSync(file, regenerated, { mode: FILE_MODE });
  return regenerated;
}

function encryptWithKey(key: Buffer, plain: string | Buffer): EncryptedValue {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const input = typeof plain === "string" ? Buffer.from(plain, "utf8") : plain;
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  return {
    version: 1,
    algorithm: ALGORITHM,
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    timeStamp: Date.now(),
  };
}

function decryptWithKey(key: Buffer, value: EncryptedValue): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64")), decipher.final()]);
}

/** 写入 DEK 文件（DEK 由 kek-v1 包裹），返回包裹后的对象。 */
function writeFreshDek(paths: DevecoPaths, dek: Buffer): WrappedDek {
  const kekId = KEK_IDS[0];
  const wrapped = encryptWithKey(loadKek(paths, kekId), dek) as WrappedDek;
  wrapped.kekId = kekId;
  wrapped.encryptedDek = wrapped.ciphertext;
  fs.writeFileSync(paths.dekFile, JSON.stringify(wrapped, null, 2), { mode: FILE_MODE });
  return wrapped;
}

/** 取出数据密钥；`token.dek` 缺失或损坏时按 CLI 的做法重新生成。 */
function ensureDek(paths: DevecoPaths): Buffer {
  ensureKeyFiles(paths);
  if (!fs.existsSync(paths.dekFile)) {
    return decryptDek(paths, writeFreshDek(paths, randomBytes(KEY_BYTES)));
  }
  try {
    const wrapped = JSON.parse(fs.readFileSync(paths.dekFile, "utf8")) as WrappedDek;
    const dek = decryptDek(paths, wrapped);
    if (dek.length === KEY_BYTES) return dek;
  } catch {
    // 落到下面的重建逻辑
  }
  return decryptDek(paths, writeFreshDek(paths, randomBytes(KEY_BYTES)));
}

function decryptDek(paths: DevecoPaths, wrapped: WrappedDek): Buffer {
  const kekId = typeof wrapped.kekId === "string" && wrapped.kekId ? wrapped.kekId : KEK_IDS[0];
  const key = loadKek(paths, kekId);
  const value: EncryptedValue = {
    version: 1,
    algorithm: ALGORITHM,
    ciphertext: wrapped.encryptedDek ?? wrapped.ciphertext,
    iv: wrapped.iv,
    authTag: wrapped.authTag,
    timeStamp: wrapped.timeStamp,
  };
  return decryptWithKey(key, value);
}

function encryptField(paths: DevecoPaths, plain: string): EncryptedValue {
  return encryptWithKey(ensureDek(paths), plain);
}

function decryptField(paths: DevecoPaths, value: EncryptedValue): string {
  return decryptWithKey(ensureDek(paths), value).toString("utf8");
}

function readJsonFile(file: string): Record<string, unknown> | undefined {
  try {
    if (!fs.existsSync(file)) return undefined;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function writeJsonFile(file: string, value: unknown): void {
  ensurePrivateDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

/** 解密 auth.json 中单个 provider 条目的加密字段（非密文字段原样返回）。 */
function decodeAuthEntry(paths: DevecoPaths, entry: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(entry)) {
    if (ENCRYPTED_FIELDS.has(field) && isEncryptedValue(value)) {
      try {
        result[field] = decryptField(paths, value);
      } catch {
        // 解密失败时保留原始密文，避免读状态把整个文件判坏
        result[field] = value;
      }
    } else {
      result[field] = value;
    }
  }
  return result;
}

/** 加密 auth.json 中单个 provider 条目的明文字段。 */
function encodeAuthEntry(paths: DevecoPaths, entry: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(entry)) {
    if (ENCRYPTED_FIELDS.has(field) && typeof value === "string") {
      result[field] = encryptField(paths, value);
    } else {
      result[field] = value;
    }
  }
  return result;
}

/** 读取 `auth.json` 中 deveco provider 的明文凭据；不存在或已损坏时返回 undefined。 */
export function readDevecoCredential(paths: DevecoPaths): DevecoStoredCredential | undefined {
  const auth = readJsonFile(paths.authFile);
  const raw = auth?.[DEVECO_PROVIDER_ID];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entry = decodeAuthEntry(paths, raw as Record<string, unknown>);
  const accessToken = typeof entry.access === "string" ? entry.access : undefined;
  const refreshToken = typeof entry.refresh === "string" ? entry.refresh : undefined;
  if (!accessToken && !refreshToken) return undefined;
  return {
    ...(accessToken ? { accessToken } : {}),
    ...(refreshToken ? { refreshToken } : {}),
    ...(typeof entry.expires === "number" ? { expiresAt: entry.expires } : {}),
    ...(typeof entry.isRealName === "boolean" ? { realName: entry.isRealName } : {}),
    ...(typeof entry.accountId === "string" ? { accountId: entry.accountId } : {}),
  };
}

/**
 * 写入 deveco provider 凭据。
 * 其它 provider 条目原样保留，只替换 `deveco` 一项；明文字段在这里加密成与 CLI 同格式的密文。
 */
export function writeDevecoCredential(paths: DevecoPaths, credential: DevecoStoredCredential): void {
  ensureKeyFiles(paths);
  const auth = readJsonFile(paths.authFile) ?? {};
  const previous = auth[DEVECO_PROVIDER_ID];
  const merged: Record<string, unknown> = { type: "oauth" };
  if (previous && typeof previous === "object" && !Array.isArray(previous)) {
    // 只继承非密文字段：旧密文（例如换过 DEK 的 access/refresh）必须丢弃重写，
    // 否则残留字段会让 CLI 解密整条记录失败。
    for (const [key, value] of Object.entries(previous as Record<string, unknown>)) {
      if (ENCRYPTED_FIELDS.has(key)) continue;
      merged[key] = value;
    }
  }
  if (credential.accessToken !== undefined) merged.access = credential.accessToken;
  // OAuth 条目在 CLI 侧要求 refresh 字段存在，缺失时写空串而不是省略
  merged.refresh = credential.refreshToken ?? "";
  if (credential.expiresAt !== undefined) merged.expires = credential.expiresAt;
  if (credential.realName !== undefined) merged.isRealName = credential.realName;
  if (credential.accountId !== undefined) merged.accountId = credential.accountId;
  auth[DEVECO_PROVIDER_ID] = encodeAuthEntry(paths, merged);
  writeJsonFile(paths.authFile, auth);
}

/** 退出登录：删除 deveco provider 凭据（保留其它 provider）。 */
export function clearDevecoCredential(paths: DevecoPaths): void {
  const auth = readJsonFile(paths.authFile);
  if (!auth || !(DEVECO_PROVIDER_ID in auth)) return;
  delete auth[DEVECO_PROVIDER_ID];
  writeJsonFile(paths.authFile, auth);
}

/** 读取 token.enc 中的 JWT（华为账号会话票）。 */
export function readDevecoJwt(paths: DevecoPaths): string | undefined {
  const value = readJsonFile(paths.tokenFile);
  if (!value || !isEncryptedValue(value)) return undefined;
  try {
    const jwt = decryptField(paths, value).trim();
    return jwt.length > 0 ? jwt : undefined;
  } catch {
    return undefined;
  }
}

/** 写入 token.enc（JWT 加密后落盘）。 */
export function writeDevecoJwt(paths: DevecoPaths, jwt: string): void {
  ensurePrivateDir(paths.configDir);
  writeJsonFile(paths.tokenFile, encryptField(paths, jwt.trim()));
}

/** 删除 token.enc。 */
export function clearDevecoJwt(paths: DevecoPaths): void {
  try {
    if (fs.existsSync(paths.tokenFile)) fs.unlinkSync(paths.tokenFile);
  } catch {
    // 删除失败向上暴露由调用方决定，这里只避免 Unhandled
    throw new Error("deveco_token_clear_failed");
  }
}

export interface DevecoJwtClaims {
  userId?: string;
  userName?: string;
  exp?: number;
  iat?: number;
}

/**
 * 解析 JWT 载荷（不校验签名）。
 * 载荷字段与 CLI `parseJwt` 对齐：`userId`、`userName`、`exp`、`iat`。
 */
export function decodeDevecoJwtClaims(jwt: string): DevecoJwtClaims | undefined {
  const parts = jwt.trim().split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload.padEnd(payload.length + (4 - (payload.length % 4)) % 4, "=");
    const parsed = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
    return {
      ...(typeof parsed.userId === "string" ? { userId: parsed.userId } : {}),
      ...(typeof parsed.userName === "string" ? { userName: parsed.userName } : {}),
      ...(typeof parsed.exp === "number" ? { exp: parsed.exp } : {}),
      ...(typeof parsed.iat === "number" ? { iat: parsed.iat } : {}),
    };
  } catch {
    return undefined;
  }
}
