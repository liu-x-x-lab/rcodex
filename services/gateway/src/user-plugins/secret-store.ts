import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { USER_PLUGIN_ID_RE } from "./manifest.js";

const MASTER_KEY_FILENAME = ".master.key";
const SECRETS_DIRNAME = "secrets";

interface EncryptedSecretsEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

/**
 * 原子写入权限为 0600 的文件（临时文件 + rename）。
 */
async function writeFileAtomic0600(filePath: string, content: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, content, { mode: 0o600 });
    await fs.chmod(tempPath, 0o600).catch(() => undefined);
    await fs.rename(tempPath, filePath);
    await fs.chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 对文本中的敏感配置明文进行脱敏替换，按长度降序避免短子串截断残余。
 */
export function redactSecrets(text: string, secretValues: Iterable<string>): string {
  if (!text) return text;
  const uniqueValues = Array.from(
    new Set(
      Array.from(secretValues)
        .filter((value) => typeof value === "string" && value.length >= 2),
    ),
  ).sort((a, b) => b.length - a.length);
  if (uniqueValues.length === 0) return text;
  let redacted = text;
  for (const secret of uniqueValues) {
    if (redacted.includes(secret)) {
      redacted = redacted.split(secret).join("***");
    }
  }
  return redacted;
}

/**
 * 插件敏感配置加密存储（AES-256-GCM，独立存放在 ~/.rcodex/gateway/user-plugins/secrets/<id>.enc.json）。
 */
export class UserPluginSecretStore {
  private readonly masterKeyPath: string;
  private readonly secretsDir: string;
  private cachedMasterKey?: Buffer;
  private masterKeyPromise?: Promise<Buffer>;

  constructor(
    private readonly stateDir: string,
    private readonly idPattern: RegExp = USER_PLUGIN_ID_RE,
  ) {
    this.masterKeyPath = path.join(stateDir, MASTER_KEY_FILENAME);
    this.secretsDir = path.join(stateDir, SECRETS_DIRNAME);
  }

  private secretFilePath(pluginId: string): string {
    if (!this.idPattern.test(pluginId)) {
      throw new Error(`非法 ID: ${pluginId}`);
    }
    return path.join(this.secretsDir, `${pluginId}.enc.json`);
  }

  private async getOrCreateMasterKey(): Promise<Buffer> {
    if (this.cachedMasterKey) return this.cachedMasterKey;
    if (this.masterKeyPromise) return this.masterKeyPromise;

    this.masterKeyPromise = (async () => {
      await fs.mkdir(this.stateDir, { recursive: true, mode: 0o700 });
      try {
        const existing = await fs.readFile(this.masterKeyPath);
        if (existing.length === 32) {
          await fs.chmod(this.masterKeyPath, 0o600).catch(() => undefined);
          this.cachedMasterKey = existing;
          return existing;
        }
      } catch {
        // 未创建主密钥，生成新密钥
      }

      const generated = randomBytes(32);
      try {
        await fs.writeFile(this.masterKeyPath, generated, { flag: "wx", mode: 0o600 });
        await fs.chmod(this.masterKeyPath, 0o600).catch(() => undefined);
        this.cachedMasterKey = generated;
        return generated;
      } catch {
        const raced = await fs.readFile(this.masterKeyPath);
        if (raced.length !== 32) {
          throw new Error("用户插件主密钥文件损坏");
        }
        this.cachedMasterKey = raced;
        return raced;
      }
    })();

    try {
      return await this.masterKeyPromise;
    } finally {
      this.masterKeyPromise = undefined;
    }
  }

  async getSecrets(pluginId: string): Promise<Record<string, string>> {
    const filePath = this.secretFilePath(pluginId);
    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf8");
    } catch {
      return {};
    }

    let envelope: EncryptedSecretsEnvelope;
    try {
      envelope = JSON.parse(raw) as EncryptedSecretsEnvelope;
      if (
        envelope?.v !== 1
        || typeof envelope.iv !== "string"
        || typeof envelope.tag !== "string"
        || typeof envelope.data !== "string"
      ) {
        return {};
      }
    } catch {
      return {};
    }

    try {
      const key = await this.getOrCreateMasterKey();
      const iv = Buffer.from(envelope.iv, "base64");
      const tag = Buffer.from(envelope.tag, "base64");
      const ciphertext = Buffer.from(envelope.data, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      const parsed = JSON.parse(plaintext) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {};
      }
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string" && v.length > 0) {
          clean[k] = v;
        }
      }
      return clean;
    } catch {
      return {};
    }
  }

  async getConfiguredSecretKeys(pluginId: string): Promise<string[]> {
    const secrets = await this.getSecrets(pluginId);
    return Object.keys(secrets).sort();
  }

  async updateSecrets(
    pluginId: string,
    patch: Record<string, string | null | undefined>,
    clearKeys: string[] = [],
  ): Promise<string[]> {
    const current = await this.getSecrets(pluginId);
    const next: Record<string, string> = { ...current };

    for (const key of clearKeys) {
      delete next[key];
    }
    for (const [key, value] of Object.entries(patch)) {
      if (value === "" || value === null) {
        delete next[key];
      } else if (typeof value === "string") {
        next[key] = value;
      }
    }

    const filePath = this.secretFilePath(pluginId);
    const keys = Object.keys(next).sort();
    if (keys.length === 0) {
      await fs.rm(filePath, { force: true }).catch(() => undefined);
      return [];
    }

    const key = await this.getOrCreateMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plaintext = Buffer.from(JSON.stringify(next), "utf8");
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const envelope: EncryptedSecretsEnvelope = {
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: encrypted.toString("base64"),
    };
    await writeFileAtomic0600(filePath, JSON.stringify(envelope));
    return keys;
  }

  async deleteSecrets(pluginId: string): Promise<void> {
    const filePath = this.secretFilePath(pluginId);
    await fs.rm(filePath, { force: true }).catch(() => undefined);
  }
}
