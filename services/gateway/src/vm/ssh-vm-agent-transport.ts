import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { ComputerUseError } from '../computer-use/computer-use-errors.js';
import { parseComputerAction, validComputerId, record, type ComputerAction } from '../computer-use/computer-action.js';
import { VM_AGENT_MAX_MESSAGE_BYTES } from './agent-protocol.js';
import type { VmAgentTransport } from './vm-agent-client.js';

export interface SshVmAgentOptions {
  host: string; user: string; port: number; identityFile: string; knownHostsFile: string;
  vmId: string; sessionId: string; initialUrl?: string; persistentBrowserSpaceId?: string; incognito?: boolean;
}
export type SshVmHostOptions = Omit<SshVmAgentOptions, 'vmId' | 'sessionId' | 'initialUrl' | 'persistentBrowserSpaceId' | 'incognito'>;

const PERSISTENT_SPACE_ID_RE = /^bot-[A-Za-z0-9][A-Za-z0-9_-]{1,96}$/;
const failed = () => new ComputerUseError('COMPUTER_USE_VM_FAILED');

export function validSshEndpoint(host: string, user: string, port: number): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host)
    && /^[a-zA-Z_][a-zA-Z0-9_-]{0,31}$/.test(user)
    && Number.isInteger(port) && port >= 1 && port <= 65535;
}

export async function assertValidSshFiles(identityFile: string, knownHostsFile: string): Promise<void> {
  for (const file of [identityFile, knownHostsFile]) {
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(file) || await realpath(file) !== file) throw failed();
    const stat = await lstat(file);
    if (!stat.isFile() || (stat.mode & 0o077) || !stat.size) throw failed();
  }
}

export function buildHardenedSshArgs(
  options: SshVmHostOptions & { connectTimeoutSeconds: number; serverAliveCountMax: number },
  remoteArgs: string[],
): string[] {
  return [
    '-F', '/dev/null', '-T', '-a', '-x', '-oBatchMode=yes', '-oIdentitiesOnly=yes',
    '-oIdentityAgent=none', '-oClearAllForwardings=yes', '-oStrictHostKeyChecking=yes',
    '-oGlobalKnownHostsFile=/dev/null', '-oUpdateHostKeys=no',
    `-oConnectTimeout=${options.connectTimeoutSeconds}`,
    '-oServerAliveInterval=5', `-oServerAliveCountMax=${options.serverAliveCountMax}`,
    `-oUserKnownHostsFile=${options.knownHostsFile}`,
    '-i', options.identityFile, '-p', String(options.port),
    `${options.user}@${options.host}`, ...remoteArgs,
  ];
}

export interface RemoteVmHostProbeResult {
  available: boolean;
  vnc: boolean;
  persistentProfile: boolean;
}

/** 通过受限 SSH 强制作业探测远端宿主能力（是否就绪、是否支持 VNC 与智能体持久化目录）。 */
export async function probeRemoteVmHostCapabilities(
  options: SshVmHostOptions,
  timeoutMs = 5000,
): Promise<RemoteVmHostProbeResult> {
  if (!validSshEndpoint(options.host, options.user, options.port)) {
    return { available: false, vnc: false, persistentProfile: false };
  }
  try {
    await assertValidSshFiles(options.identityFile, options.knownHostsFile);
  } catch {
    return { available: false, vnc: false, persistentProfile: false };
  }
  return await new Promise<RemoteVmHostProbeResult>((resolve) => {
    let settled = false;
    let output = '';
    const child = spawn(
      '/usr/bin/ssh',
      buildHardenedSshArgs({ ...options, connectTimeoutSeconds: 5, serverAliveCountMax: 1 }, ['/usr/local/libexec/rcodex-vm-agent', '--probe']),
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const finish = (res: RemoteVmHostProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ available: false, vnc: false, persistentProfile: false });
    }, timeoutMs);
    timer.unref();
    child.stdout.on('data', (chunk: Buffer) => {
      if (output.length < 512) output += chunk.toString('utf8', 0, Math.min(chunk.length, 512 - output.length));
    });
    child.once('error', () => finish({ available: false, vnc: false, persistentProfile: false }));
    child.once('close', (code) => {
      if (code !== 0) return finish({ available: false, vnc: false, persistentProfile: false });
      try {
        const parsed = JSON.parse(output.trim()) as { ok?: unknown; vnc?: unknown; persistentProfile?: unknown };
        const available = parsed?.ok === true;
        finish({
          available,
          vnc: available && parsed?.vnc === true,
          persistentProfile: available && parsed?.persistentProfile === true,
        });
      } catch {
        finish({ available: false, vnc: false, persistentProfile: false });
      }
    });
  });
}

/** 兼容旧布尔探测签名：通过受限 SSH 强制作业探测远端宿主是否就绪。 */
export async function probeRemoteVmHost(options: SshVmHostOptions, timeoutMs = 5000): Promise<boolean> {
  return (await probeRemoteVmHostCapabilities(options, timeoutMs)).available;
}

/** 经受限 SSH 复用现有 --stdio 通道清理指定智能体持久化目录（严格正则校验 bot-<safeId>，无需改动宿主机桥接命令白名单）。 */
export async function clearRemoteVmProfile(
  options: SshVmHostOptions,
  spaceId: string,
  timeoutMs = 15000,
  spawnImpl: typeof spawn = spawn,
): Promise<void> {
  if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) {
    throw new ComputerUseError('COMPUTER_USE_CONTROL_REQUIRED');
  }
  if (!validSshEndpoint(options.host, options.user, options.port)) {
    throw new ComputerUseError('COMPUTER_USE_UNAVAILABLE');
  }
  await assertValidSshFiles(options.identityFile, options.knownHostsFile);
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let output = '';
    let acknowledged = false;
    const child = spawnImpl(
      '/usr/bin/ssh',
      buildHardenedSshArgs(
        { ...options, connectTimeoutSeconds: 10, serverAliveCountMax: 2 },
        ['/usr/local/libexec/rcodex-vm-agent', '--stdio'],
      ),
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try { child.kill('SIGKILL'); } catch { /* 忽略已退出错误 */ }
        reject(err);
      } else {
        resolve();
      }
    };
    const timer = setTimeout(() => done(failed()), timeoutMs);
    timer.unref();
    child.stderr?.resume();
    child.stdin?.on('error', () => {
      if (!acknowledged) done(failed());
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      if (acknowledged || settled) return;
      if (output.length < 4096) {
        output += chunk.toString('utf8', 0, Math.min(chunk.length, 4096 - output.length));
      }
      const nl = output.indexOf('\n');
      if (nl < 0) return;
      const line = output.slice(0, nl).trim();
      try {
        const parsed = JSON.parse(line) as { ok?: unknown };
        if (parsed?.ok !== true) {
          done(failed());
          return;
        }
        acknowledged = true;
        try { child.stdin?.end(); } catch { /* 忽略半关闭异常 */ }
      } catch {
        done(failed());
      }
    });
    child.once('error', () => done(failed()));
    child.once('close', (code) => done(acknowledged && code === 0 ? undefined : failed()));
    try {
      child.stdin?.write(`${JSON.stringify({ version: 1, type: 'clear-profile', persistentBrowserSpaceId: spaceId })}\n`);
    } catch {
      done(failed());
    }
  });
}

export class SshVmAgentTransport implements VmAgentTransport {
  readonly kind = 'ssh-stdio';
  private readonly loss = new AbortController();
  readonly disconnected = this.loss.signal;
  private readonly token = randomBytes(32).toString('base64url');
  private readonly expiresAt = Date.now() + 1800000;
  private child?: ChildProcessWithoutNullStreams;
  private pending?: (value: unknown) => void;
  private busy = false;
  private closed = false;
  private seq = 0;
  private chunks: Buffer[] = [];
  private size = 0;

  constructor(private readonly options: SshVmAgentOptions) {
    const { host, user, port, sessionId, vmId, initialUrl, persistentBrowserSpaceId, incognito } = options;
    if (!validSshEndpoint(host, user, port) || !validComputerId(vmId) || !validComputerId(sessionId)
      || (initialUrl !== undefined && (initialUrl.length > 2048 || !/^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/.test(initialUrl)))
      || (persistentBrowserSpaceId !== undefined && !PERSISTENT_SPACE_ID_RE.test(persistentBrowserSpaceId))
      || (incognito !== undefined && typeof incognito !== 'boolean'))
      throw new ComputerUseError('COMPUTER_USE_UNAVAILABLE');
  }
  async health(signal: AbortSignal) {
    const result = await this.call(signal);
    return record(result) && result.ready === true && result.transport === this.kind;
  }
  request(action: ComputerAction, signal: AbortSignal) {
    return this.call(signal, parseComputerAction(action, { width: 1280, height: 900 }));
  }
  private async connect(signal: AbortSignal) {
    const { identityFile, knownHostsFile, user, host, port, initialUrl, sessionId, persistentBrowserSpaceId, incognito } = this.options;
    await assertValidSshFiles(identityFile, knownHostsFile);
    if (this.closed || signal.aborted) throw failed();
    // 仅连接运维提供的受限端点，不继承本机代理、转发或全局信任库。
    const child = spawn('/usr/bin/ssh', buildHardenedSshArgs(
      { host, user, port, identityFile, knownHostsFile, connectTimeoutSeconds: 10, serverAliveCountMax: 2 },
      ['/usr/local/libexec/rcodex-vm-agent', '--stdio'],
    ));
    this.child = child;
    child.stderr.resume();
    for (const stream of [child, child.stdin, child.stdout, child.stderr]) stream.on('error', this.fail);
    child.once('close', this.fail);
    child.stdout.once('end', this.fail);
    child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
    child.stdin.write(JSON.stringify({
      version: 1,
      type: 'bind',
      sessionId,
      token: this.token,
      expiresAt: this.expiresAt,
      initialUrl,
      ...(persistentBrowserSpaceId && !incognito ? { persistentBrowserSpaceId } : {}),
      ...(incognito ? { incognito: true } : {}),
    }) + '\n');
  }
  private async call(signal: AbortSignal, action?: ComputerAction) {
    if (this.busy || this.closed || signal.aborted || Date.now() >= this.expiresAt) throw failed();
    this.busy = true;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    limit.addEventListener('abort', this.fail, { once: true });
    try {
      if (!this.child) await this.connect(limit);
      if (!this.child || this.closed) throw failed();
      const line = JSON.stringify({ version: 1, sessionId: this.options.sessionId, token: this.token, seq: ++this.seq,
        operation: action ? 'action' : 'health', action }) + '\n';
      if (Buffer.byteLength(line) > 65536) throw failed();
      return await new Promise<unknown>((resolve, reject) => {
        this.pending = value => value === undefined ? reject(failed()) : resolve(value);
        this.child!.stdin.write(line);
      });
    } catch { this.fail(); throw failed(); }
    finally { limit.removeEventListener('abort', this.fail); this.busy = false; }
  }
  private receive(chunk: Buffer) {
    const end = chunk.indexOf(10);
    if (!this.pending || (this.size += chunk.length) > VM_AGENT_MAX_MESSAGE_BYTES || this.chunks.length >= 4096) return this.fail();
    this.chunks.push(chunk);
    if (end < 0) return;
    try {
      const res: unknown = JSON.parse(Buffer.concat(this.chunks).toString());
      this.chunks = []; this.size = 0;
      if (end !== chunk.length - 1 || !record(res) || res.version !== 1 || res.seq !== this.seq || res.ok !== true
        || res.sessionId !== this.options.sessionId || typeof res.token !== 'string'
        || !timingSafeEqual(Buffer.from(res.token), Buffer.from(this.token))) return this.fail();
      this.pending(res.result); this.pending = undefined;
    } catch { this.fail(); }
  }
  private fail = () => {
    if (this.closed) return;
    this.terminate(); this.loss.abort();
  };
  private terminate() {
    this.closed = true;
    this.pending?.(undefined); this.pending = undefined; this.chunks = [];
    this.child?.stdin.end(); this.child?.kill();
  }
  async close() { this.terminate(); }
}
