import { BundleError, digest, utf8, type Files } from "./ustar-bundle.js";
const allowed = new Set(
  "workspace:read workspace:write session:read session:write botgroup:read botgroup:write agent:read agent:invoke telemetry:read storage:plugin network:egress network:private ui:notify hooks:execute".split(
    " ",
  ),
);
function valid(value: unknown): asserts value {
  if (!value) throw new BundleError("market_manifest_invalid");
}
function record(value: unknown): asserts value is Record<string, unknown> {
  valid(value && typeof value === "object" && !Array.isArray(value));
}
function fields(value: Record<string, unknown>, names: string) {
  valid(Object.keys(value).every((k) => names.split(" ").includes(k)));
}
function canonical(value: unknown, depth = 0): string {
  valid(depth < 20);
  if (Array.isArray(value))
    return "[" + value.map((v) => canonical(v, depth + 1)).join(",") + "]";
  if (value && typeof value === "object") {
    record(value);
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(value[k], depth + 1))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}
export function pluginInfo(files: Files) {
  const bytes = files.get("manifest.json");
  valid(
    bytes &&
      bytes.length <= 262144 &&
      ![...files.keys()].some((p) => p.toLowerCase() === "rcodex-plugin.json"),
  );
  let m: unknown;
  try {
    m = JSON.parse(utf8(bytes));
  } catch {
    throw new BundleError("market_manifest_invalid");
  }
  record(m);
  const { schemaVersion, id, name, version, description = "" } = m;
  valid(schemaVersion === 1 || schemaVersion === 2);
  valid(
    typeof id === "string" &&
      /^(?:[a-z0-9][a-z0-9-]{1,31}\.)?[a-z0-9][a-z0-9-]{1,47}$/.test(id) &&
      id !== "constructor",
  );
  valid(
    typeof name === "string" &&
      name.trim() &&
      name.length <= 80 &&
      typeof description === "string" &&
      description.length <= 300,
  );
  valid(typeof version === "string" && version.trim() && version.length <= 32);
  valid(!JSON.stringify([name, description, version]).includes("\\u0000"));
  const v2 = schemaVersion === 2;
  fields(
    m,
    "schemaVersion id name version description defaultEnabled settingsSchema " +
      (v2
        ? "author homepage pluginApi engines profile capabilities networkEgressAllowlist recommendedSkills contributes"
        : "skills hooks mcpServers fileViewers"),
  );
  if (v2) {
    record(m.engines);
    valid(
      m.pluginApi === 1 &&
        typeof m.engines.gateway === "string" &&
        m.engines.gateway.trim() &&
        /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version),
    );
    valid(m.profile === "data-only" || m.profile === "sandboxed-ui");
  }
  const caps = v2 ? m.capabilities : [];
  valid(
    Array.isArray(caps) &&
      caps.length <= 32 &&
      caps.every((c) => allowed.has(c)),
  );
  const capabilities = [...new Set<string>(caps)].sort();
  const urls = m.networkEgressAllowlist ?? [];
  valid(
    Array.isArray(urls) &&
      urls.length <= 32 &&
      (!capabilities.includes("network:egress") || urls.length),
  );
  const egressDomains = [
    ...new Set(
      urls.map((s) => {
        valid(typeof s === "string" && s.length <= 512 && URL.canParse(s));
        const u = new URL(s);
        valid(
          ["http:", "https:"].includes(u.protocol) &&
            !u.username &&
            !u.password,
        );
        return u.origin;
      }),
    ),
  ].sort();
  const contributes = v2 ? (m.contributes ?? {}) : m;
  record(contributes);
  if (v2)
    fields(
      contributes,
      "hooks panels widgets commands messageActions fileViewers",
    );
  const hooks = contributes.hooks ?? [],
    servers = m.mcpServers ?? {};
  valid(Array.isArray(hooks) && hooks.length <= 16);
  for (const hook of hooks) {
    record(hook);
    valid(
      typeof hook.id === "string" &&
        Array.isArray(hook.events) &&
        hook.events.length,
    );
    valid(
      hook.mode === "script"
        ? typeof hook.script === "string" &&
            files.has(hook.script.replace(/^\.\//, ""))
        : hook.mode === "webhook" && typeof hook.url === "string",
    );
  }
  record(servers);
  let hasStdioMcp = false;
  for (const def of Object.values(servers)) {
    record(def);
    const transport = def.transport ?? "stdio";
    if (transport === "stdio") {
      valid(typeof def.command === "string" && def.command.trim());
      hasStdioMcp = true;
    } else
      valid(
        (transport === "http" || transport === "sse") &&
          typeof def.url === "string",
      );
  }
  const hasScriptHooks = hooks.some((h) => h.mode === "script");
  const executionProfile =
    hasScriptHooks || hasStdioMcp
      ? "worker"
      : v2
        ? m.profile
        : Array.isArray(m.fileViewers) && m.fileViewers.length
          ? "sandboxed-ui"
          : "data-only";
  const summary = {
    executionProfile,
    capabilities,
    egressDomains,
    hasScriptHooks,
    hasStdioMcp,
  };
  // 绑定实际命令、网络目的地和界面声明，避免同一权限名掩盖目标变化。
  const fingerprint = digest(
    Buffer.from(
      canonical({
        ...summary,
        profile: m.profile ?? null,
        id,
        hooks,
        mcpServers: servers,
        fileViewers: contributes.fileViewers ?? [],
        panels: contributes.panels ?? [],
        settings: m.settingsSchema ?? [],
        skills: m.skills ?? [],
      }),
    ),
  ).slice(0, 16);
  return {
    id,
    name,
    version,
    description,
    permissions: { ...summary, fingerprint },
  };
}
