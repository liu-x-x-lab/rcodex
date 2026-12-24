import { constants } from "node:fs";
import { open, opendir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isSshHost, type SshCandidateHost } from "./types.js";

const MAX_CONFIG_BYTES = 128 * 1024;
const MAX_INCLUDED_CONFIGS = 16;
const MAX_CANDIDATES = 128;
const MAX_DIRECTORY_ENTRIES = 256;
const MAX_INCLUDE_PATTERNS = 32;

function entries(source: string): Array<{ key: string; values: string[] }> {
  return source.split(/\r?\n/).flatMap((line) => {
    const directive = line.match(/^\s*([a-z]+)(?:\s*=\s*|\s+)(.*)$/i);
    if (!directive) return [];
    const values: string[] = [];
    for (const match of directive[2].matchAll(/"((?:[^"\\]|\\.)*)"|((?:\\.|[^\s#"\\])+)|(#.*)/g)) {
      if (match[3]) break;
      values.push((match[1] ?? match[2]).replace(/\\([\s"#\\])/g, "$1"));
    }
    return values.length ? [{ key: directive[1].toLowerCase(), values }] : [];
  });
}

async function readConfig(file: string): Promise<string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) return "";
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return bytesRead > MAX_CONFIG_BYTES ? "" : buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

function configPath(pattern: string, sshDir: string, home: string): string | undefined {
  if (pattern.startsWith("~/")) return path.join(home, pattern.slice(2));
  if (pattern.startsWith("~") || /[\x00-\x1f\x7f]/.test(pattern)) return undefined;
  return path.resolve(sshDir, pattern);
}

function isIdentityFile(file: string): boolean {
  return /^(?:id_|identity$)|\.(?:pem|key|pub|ppk)$/i.test(path.basename(file));
}

async function expandInclude(absolute: string): Promise<string[]> {
  if (!/[*?\[]/.test(absolute)) return isIdentityFile(absolute) ? [] : [absolute];
  const directory = path.dirname(absolute);
  if (/[*?\[]/.test(directory)) return [];
  const pattern = path.basename(absolute);
  const matches: string[] = [];
  let scanned = 0;
  const handle = await opendir(directory);
  for await (const entry of handle) {
    if (scanned++ >= MAX_DIRECTORY_ENTRIES) break;
    if (!entry.name.startsWith(".") && !isIdentityFile(entry.name) && path.matchesGlob(entry.name, pattern)) {
      matches.push(path.join(directory, entry.name));
    }
  }
  return matches.sort().slice(0, MAX_INCLUDED_CONFIGS);
}

function applyHostOption(host: SshCandidateHost, key: string, value: string): void {
  if (value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) return;
  if (key === "hostname" && host.hostname === undefined) host.hostname = value;
  if (key === "user" && host.user === undefined) host.user = value;
  if (key === "port" && host.port === undefined && /^\d+$/.test(value)) {
    const port = Number(value);
    if (port >= 1 && port <= 65535) host.port = port;
  }
  if (key === "identityfile" && host.identityFile === undefined) host.identityFile = value;
  if (key === "proxyjump" && host.proxyJump === undefined) host.proxyJump = value;
}

export async function readSshCandidateHosts(
  config = path.join(homedir(), ".ssh", "config"),
  imported: ReadonlySet<string> = new Set(),
  home = homedir(),
): Promise<SshCandidateHost[]> {
  const sshDir = path.dirname(config);
  const seen = new Set<string>();
  const hosts = new Map<string, SshCandidateHost>();
  const identities = new Set<string>();
  let includeCount = 0;
  let includePatterns = 0;

  async function parse(file: string, depth: number): Promise<void> {
    let directives: ReturnType<typeof entries>;
    try {
      const canonical = await realpath(file);
      if (seen.has(canonical) || (depth > 0 && (identities.has(canonical) || isIdentityFile(canonical)))) return;
      seen.add(canonical);
      directives = entries(await readConfig(canonical));
    } catch (error) {
      if (depth > 0 || (error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const { key, values } of directives) {
      if (key !== "identityfile") continue;
      const identity = configPath(values[0], sshDir, home);
      if (identity) identities.add(identity);
    }

    let active: SshCandidateHost[] = [];
    for (const { key, values } of directives) {
      if (key === "host") {
        active = [];
        for (const alias of values) {
          if (!isSshHost(alias) || /[*?!\[\]]/.test(alias)) continue;
          const matchKey = alias.toLowerCase();
          let host = hosts.get(matchKey);
          if (!host && hosts.size < MAX_CANDIDATES) {
            host = { alias, alreadyImported: imported.has(matchKey) };
            hosts.set(matchKey, host);
          }
          if (host) active.push(host);
        }
      } else if (key === "match") {
        active = [];
      } else if (key === "include" && depth === 0) {
        // Include 只展开一层；IdentityFile 只作为配置元数据，不打开其文件。
        for (const pattern of values) {
          if (includePatterns++ >= MAX_INCLUDE_PATTERNS || includeCount >= MAX_INCLUDED_CONFIGS) break;
          const absolute = configPath(pattern, sshDir, home);
          if (!absolute) continue;
          const included = await expandInclude(absolute).catch(() => []);
          for (const candidate of included) {
            if (includeCount++ >= MAX_INCLUDED_CONFIGS) break;
            if (!identities.has(candidate)) await parse(candidate, depth + 1);
          }
        }
      } else {
        for (const host of active) applyHostOption(host, key, values[0]);
      }
    }
  }

  await parse(config, 0);
  return [...hosts.values()];
}
