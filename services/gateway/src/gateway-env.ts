import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

let gatewayEnvWriteQueue = Promise.resolve();

export async function readGatewayEnvFileValues(
  envPath: string,
): Promise<Record<string, string>> {
  let content: string;
  try {
    content = await readFile(envPath, "utf8");
  } catch (error) {
    if (isNodeErrorWithCode(error, "ENOENT")) {
      return {};
    }
    throw error;
  }

  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    values[key] = value;
  }
  return values;
}

export async function loadGatewayEnvFile(
  envPath: string,
  targetEnv: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const values = await readGatewayEnvFileValues(envPath);
  for (const [key, value] of Object.entries(values)) {
    if (!targetEnv[key]) {
      targetEnv[key] = value;
    }
  }
  // 后续启动横幅、子进程和诊断命令都使用同一个真实来源，禁止重新猜默认路径。
  targetEnv.RCODEX_GATEWAY_ENV = envPath;
}

function isNodeErrorWithCode(
  error: unknown,
  code: string,
): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === code;
}

/** 更新单个受支持的环境配置，保留用户注释与其他配置，并通过替换临时文件避免半写入。 */
export async function writeGatewayEnvValue(envPath: string, key: string, value: string): Promise<void> {
  const write = gatewayEnvWriteQueue.then(async () => {
    let content = ""
    try { content = await readFile(envPath, "utf8") } catch (error) {
      if (!isNodeErrorWithCode(error, "ENOENT")) throw error
    }
    const lines = content ? content.split(/\r?\n/) : []
    let replaced = false
    const next = lines.map((line) => {
      const match = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/)
      if (match?.[1] === key) { replaced = true; return `${key}=${value}` }
      return line
    })
    if (!replaced) next.push(`${key}=${value}`)
    await mkdir(path.dirname(envPath), { recursive: true })
    const temporary = `${envPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`
    try {
      await writeFile(temporary, next.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 })
      await rename(temporary, envPath)
    } finally {
      await unlink(temporary).catch(() => undefined)
    }
  })
  gatewayEnvWriteQueue = write.catch(() => undefined)
  return write
}
