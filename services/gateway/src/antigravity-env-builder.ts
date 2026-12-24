import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ANTIGRAVITY_PROFILES_MARKER = "antigravity-profiles";

export interface BuildDefaultSlotEnvOptions {
  baseEnv?: NodeJS.ProcessEnv;
  /** 测试等场景显式传入非隔离 env 时优先尊重其 HOME；生产环境默认以 os.userInfo().homedir 为准。 */
  explicitEnvProvided?: boolean;
  profilesDir?: string;
  isolatedRuntimeDir?: boolean;
  defaultRunDir?: string;
  platform?: NodeJS.Platform;
  /** 仅用于测试覆盖系统宿主目录探测。 */
  systemHomeOverride?: string;
}

/** 判断路径是否落在 antigravity-profiles 隔离目录或指定 profilesDir 内。 */
export function isAntigravityProfilePath(
  candidatePath: string | undefined,
  profilesDir?: string,
): boolean {
  const raw = typeof candidatePath === "string" ? candidatePath.trim() : "";
  if (!raw) return false;
  const normalized = path.resolve(raw);
  const sep = path.sep;
  if (
    normalized.includes(`${sep}${ANTIGRAVITY_PROFILES_MARKER}${sep}`)
    || normalized.endsWith(`${sep}${ANTIGRAVITY_PROFILES_MARKER}`)
    || raw.includes(`/${ANTIGRAVITY_PROFILES_MARKER}/`)
    || raw.includes(`\\${ANTIGRAVITY_PROFILES_MARKER}\\`)
  ) {
    return true;
  }
  if (profilesDir) {
    const resolvedRoot = path.resolve(profilesDir);
    if (normalized === resolvedRoot || normalized.startsWith(`${resolvedRoot}${sep}`)) {
      return true;
    }
  }
  return false;
}

/**
 * 解析真实宿主机用户主目录：
 * - 优先使用 `os.userInfo().homedir`（不受启动脚本/父进程隔离 HOME 漂移影响）；
 * - 若显式传入了测试用干净 env（非隔离目录），优先使用其中的 HOME；
 * - 兜底跳过任何指向 antigravity-profiles 的漂移 HOME。
 */
export function resolveRealHostHome(options: {
  baseEnv?: NodeJS.ProcessEnv;
  explicitEnvProvided?: boolean;
  profilesDir?: string;
  systemHomeOverride?: string;
} = {}): string {
  const envHome = options.baseEnv?.HOME?.trim() || options.baseEnv?.USERPROFILE?.trim();
  if (
    options.explicitEnvProvided
    && envHome
    && !isAntigravityProfilePath(envHome, options.profilesDir)
  ) {
    return envHome;
  }

  const override = options.systemHomeOverride?.trim();
  if (override) {
    return override;
  }

  try {
    const infoHome = os.userInfo().homedir?.trim();
    if (infoHome) return infoHome;
  } catch {
    // 某些容器环境无 passwd 记录时继续回退。
  }

  if (envHome && !isAntigravityProfilePath(envHome, options.profilesDir)) {
    return envHome;
  }

  try {
    const osHome = os.homedir()?.trim();
    if (osHome && !isAntigravityProfilePath(osHome, options.profilesDir)) {
      return osHome;
    }
  } catch {
    // ignore
  }

  return process.cwd();
}

function resolveCleanXdgRuntimeDir(options: {
  baseEnv: NodeJS.ProcessEnv;
  profilesDir?: string;
  isolatedRuntimeDir?: boolean;
  defaultRunDir?: string;
  platform: NodeJS.Platform;
}): string | undefined {
  if (options.isolatedRuntimeDir && options.defaultRunDir) {
    return options.defaultRunDir;
  }
  const current = options.baseEnv.XDG_RUNTIME_DIR?.trim();
  if (current && !isAntigravityProfilePath(current, options.profilesDir)) {
    return current;
  }
  if (options.platform === "linux" && typeof process.getuid === "function") {
    const candidate = `/run/user/${process.getuid()}`;
    try {
      if (fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // 无宿主机 systemd user runtime dir 时返回 undefined 以清理漂移值。
    }
  }
  return undefined;
}

/**
 * 为 `default` 槽位构造完全确定性的宿主机环境变量集，彻底消除对启动脚本与父进程漂移 XDG_* 的依赖：
 * - 显式输出 HOME、USERPROFILE、XDG_CONFIG_HOME、XDG_DATA_HOME、XDG_CACHE_HOME、XDG_STATE_HOME、XDG_RUNTIME_DIR；
 * - 若未启用 isolatedRuntimeDir，清理任何指向 antigravity-profiles 的 XDG_RUNTIME_DIR 残留。
 */
export function buildDefaultSlotEnv(options: BuildDefaultSlotEnvOptions = {}): NodeJS.ProcessEnv {
  const baseEnv = options.baseEnv ?? process.env;
  const platform = options.platform ?? process.platform;
  const hostHome = resolveRealHostHome({
    baseEnv,
    explicitEnvProvided: options.explicitEnvProvided,
    profilesDir: options.profilesDir,
    systemHomeOverride: options.systemHomeOverride,
  });
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const xdgRuntimeDir = resolveCleanXdgRuntimeDir({
    baseEnv,
    profilesDir: options.profilesDir,
    isolatedRuntimeDir: options.isolatedRuntimeDir,
    defaultRunDir: options.defaultRunDir,
    platform,
  });

  return {
    HOME: hostHome,
    USERPROFILE: hostHome,
    XDG_CONFIG_HOME: pathApi.join(hostHome, ".config"),
    XDG_DATA_HOME: pathApi.join(hostHome, ".local", "share"),
    XDG_CACHE_HOME: pathApi.join(hostHome, ".cache"),
    XDG_STATE_HOME: pathApi.join(hostHome, ".local", "state"),
    XDG_RUNTIME_DIR: xdgRuntimeDir,
    ...(platform === "win32"
      ? {
          APPDATA:
            baseEnv.APPDATA && !isAntigravityProfilePath(baseEnv.APPDATA, options.profilesDir)
              ? baseEnv.APPDATA
              : path.win32.join(hostHome, "AppData", "Roaming"),
          LOCALAPPDATA:
            baseEnv.LOCALAPPDATA && !isAntigravityProfilePath(baseEnv.LOCALAPPDATA, options.profilesDir)
              ? baseEnv.LOCALAPPDATA
              : path.win32.join(hostHome, "AppData", "Local"),
        }
      : {}),
  };
}

/** 为非 default 隔离账号槽位构造确定性环境变量覆写。 */
export function buildIsolatedSlotEnv(
  profileRoot: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  return {
    HOME: profileRoot,
    npm_config_cache: pathApi.join(pathApi.dirname(pathApi.dirname(profileRoot)), "shared-caches", "npm"),
    USERPROFILE: profileRoot,
    XDG_CONFIG_HOME: pathApi.join(profileRoot, ".config"),
    XDG_DATA_HOME: pathApi.join(profileRoot, ".local", "share"),
    XDG_CACHE_HOME: pathApi.join(profileRoot, ".cache"),
    XDG_STATE_HOME: pathApi.join(profileRoot, ".local", "state"),
    // 必须同步隔离 XDG_RUNTIME_DIR：否则 Linux 下 godbus 在 DBUS_SESSION_BUS_ADDRESS 缺省时
    // 会自动连接 $XDG_RUNTIME_DIR/bus（如 /run/user/1000/bus），导致所有槽位读写同一宿主机 GNOME Keyring。
    XDG_RUNTIME_DIR: pathApi.join(profileRoot, "run"),
    ...(platform === "win32"
      ? {
          APPDATA: path.win32.join(profileRoot, "AppData", "Roaming"),
          LOCALAPPDATA: path.win32.join(profileRoot, "AppData", "Local"),
        }
      : {}),
  };
}

/** 大小写无关地将 envOverrides 合并/删除到目标环境对象（供探针、登录与 ACP 子进程复用）。 */
export function applyEnvOverridesCaseInsensitive(
  target: NodeJS.ProcessEnv,
  envOverrides?: NodeJS.ProcessEnv,
  allowedUpperKeys?: ReadonlySet<string>,
): NodeJS.ProcessEnv {
  if (!envOverrides) return target;
  for (const [key, value] of Object.entries(envOverrides)) {
    const upper = key.toUpperCase();
    if (allowedUpperKeys && !allowedUpperKeys.has(upper)) continue;
    for (const existingKey of Object.keys(target)) {
      if (existingKey.toUpperCase() === upper) {
        delete target[existingKey];
      }
    }
    if (value !== undefined) {
      target[key] = value;
    }
  }
  return target;
}
