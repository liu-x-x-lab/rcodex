import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { writeJsonFileAtomic } from "../atomic-json-file.js";
import {
  DEFAULT_REMOTE_PORT, MAX_REMOTE_NODES, RemoteNodeError, isRemoteNodeId, isSshHost,
  type RemoteNodeConfig,
} from "./types.js";

const MAX_STORE_BYTES = 256 * 1024;

function invalid(): never {
  throw new RemoteNodeError("remote_node_invalid_config", 400);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function optionalString(value: unknown, limit: number, pattern?: RegExp): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (pattern && !pattern.test(trimmed)) invalid();
  return trimmed;
}

function portNumber(value: unknown, min: number): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > 65535) invalid();
  return value;
}

function normalize(input: Record<string, unknown>, id: string, createdAt: string, updatedAt: string): RemoteNodeConfig {
  const sshHost = input.sshHost;
  const hostname = optionalString(input.hostname, 253);
  if (!isSshHost(sshHost) || (hostname !== undefined && !isSshHost(hostname))) invalid();
  const autoStart = input.autoStartRemoteGateway ?? true;
  if (typeof autoStart !== "boolean") invalid();
  return {
    id,
    name: optionalString(input.name, 80) ?? sshHost,
    sshHost,
    hostname,
    user: optionalString(input.user, 64, /^[a-z0-9_][a-z0-9_.-]*$/i),
    port: portNumber(input.port, 1),
    identityFile: optionalString(input.identityFile, 512),
    remotePort: portNumber(input.remotePort, 1024) ?? DEFAULT_REMOTE_PORT,
    autoStartRemoteGateway: autoStart,
    remoteGatewayBin: optionalString(input.remoteGatewayBin, 512, /^\/[^\r\n]+$/),
    remoteToken: optionalString(input.remoteToken, 1024, /^[\x21-\x7e]+$/) ?? randomBytes(32).toString("hex"),
    createdAt,
    updatedAt,
  };
}

function assertId(id: unknown): asserts id is string {
  if (!isRemoteNodeId(id)) throw new RemoteNodeError("remote_node_invalid_id", 400);
}

export class RemoteNodeStore {
  private readonly file: string;
  private nodes: RemoteNodeConfig[] | undefined;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "remote-nodes.json");
  }

  list(): readonly RemoteNodeConfig[] {
    if (this.nodes) return this.nodes;
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.size > MAX_STORE_BYTES) throw Error();
      const document = record(JSON.parse(readFileSync(this.file, "utf8")));
      if (document.version !== 1 || !Array.isArray(document.nodes) || document.nodes.length > MAX_REMOTE_NODES) throw Error();
      const ids = new Set<string>();
      const loaded = document.nodes.map((value) => {
        const node = record(value);
        assertId(node.id);
        if (ids.has(node.id) || typeof node.createdAt !== "string" || typeof node.updatedAt !== "string" || !node.remoteToken) throw Error();
        ids.add(node.id);
        return normalize(node, node.id, node.createdAt, node.updatedAt);
      });
      if (stat.mode & 0o077) chmodSync(this.file, 0o600);
      return this.nodes = loaded;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.nodes = [];
      throw new RemoteNodeError("remote_node_storage_failed", 500);
    }
  }

  get(id: string): RemoteNodeConfig {
    assertId(id);
    const node = this.list().find((entry) => entry.id === id);
    if (!node) throw new RemoteNodeError("remote_node_not_found", 404);
    return node;
  }

  create(input: unknown): RemoteNodeConfig {
    const values = record(input);
    const id = values.id ?? `node-${randomBytes(6).toString("hex")}`;
    assertId(id);
    const current = this.list();
    if (current.length >= MAX_REMOTE_NODES) throw new RemoteNodeError("remote_node_limit_reached", 409);
    if (current.some((node) => node.id === id)) throw new RemoteNodeError("remote_node_already_exists", 409);
    const now = new Date().toISOString();
    const node = normalize(values, id, now, now);
    this.save([...current, node]);
    return node;
  }

  prepareUpdate(id: string, input: unknown): RemoteNodeConfig {
    const current = this.get(id);
    const values = record(input);
    return normalize({ ...current, ...values, remoteToken: values.remoteToken === "" ? current.remoteToken : values.remoteToken ?? current.remoteToken },
      id, current.createdAt, new Date().toISOString());
  }

  update(id: string, input: unknown): RemoteNodeConfig {
    const node = this.prepareUpdate(id, input);
    this.save(this.list().map((entry) => entry.id === id ? node : entry));
    return node;
  }

  delete(id: string): void {
    this.get(id);
    this.save(this.list().filter((node) => node.id !== id));
  }

  private save(nodes: RemoteNodeConfig[]): void {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      writeJsonFileAtomic(this.file, { version: 1, nodes }, {
        writeFileSync: (file, body, encoding) => writeFileSync(file, body, { encoding, mode: 0o600, flag: "wx" }),
      });
      this.nodes = nodes;
    } catch {
      throw new RemoteNodeError("remote_node_storage_failed", 500);
    }
  }
}
