import { BundleError, guard, utf8, type Files } from "./ustar-bundle.js";
const secret =
  /(?:sk-|ghp_|github_pat_|npm_|AIza|AKIA)[\w-]{12,}|Bearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|api[_-]?key|secret|token)["']?\s*[:=]\s*["']?[\w./+-]{8,}/i;
const privacy =
  /https?:\/\/(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|[\w.-]+\.(?:internal|local|lan))[^\s]*|\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}\b|(?:\/(?:home|root|Users|data|var|etc|opt|tmp|mnt)\/|[A-Za-z]:\\)\S+|(?<![\w.+-])[\w.+-]{1,128}@[\w.-]+\.[a-z]{2,}/gi;
const rules: [string, RegExp, string][] = [
  [
    "remote_pipe_exec",
    /\b(?:curl|wget)\b[^|]{0,1024}\|\s*(?:sudo\s+)?(?:ba)?sh\b|\b(?:iex|Invoke-Expression)\b/i,
    "下载并执行外部命令",
  ],
  [
    "destructive_fs",
    /\brm\s+-[\w-]*r[\w-]*\s+[/~]|chmod\s+777/i,
    "可能破坏文件或放宽权限",
  ],
  [
    "sensitive_path_access",
    /\.(?:ssh|aws)\b|\.env\b|secret-store/i,
    "访问敏感路径",
  ],
  [
    "dynamic_code_exec",
    /\beval\s*\(|new\s+Function\s*\(|os\.system|subprocess/i,
    "动态执行代码",
  ],
  [
    "child_process_spawn",
    /child_process|\b(?:spawn|execFile|execSync)\s*\(/i,
    "创建子进程",
  ],
  ["svg_active_script", /<script|\bon\w+\s*=|javascript:/i, "SVG 含活动内容"],
];
const images: Record<string, RegExp> = {
  png: /^89504e470d0a1a0a/,
  jpg: /^ffd8ff/,
  jpeg: /^ffd8ff/,
  webp: /^52494646.{8}57454250/,
  ico: /^00000100/,
  woff2: /^774f4632/,
};
export function scan(files: Files, redact = false) {
  const fileTree: { path: string; bytes: number; isText: boolean }[] = [];
  const riskFlags: {
    code: string;
    level: string;
    file: string;
    line: number;
    snippet: string;
    reason: string;
  }[] = [];
  const warnings: { file: string; line: number; redacted: boolean }[] = [];
  for (const [file, data] of files) {
    const ext = file.split(".").pop()!.toLowerCase(),
      magic = data.subarray(0, 12).toString("hex");
    guard(!secret.test(file), "market_secret_detected");
    guard(
      !/\.(?:exe|dll|so(?:\.\d+)*|dylib|bin|wasm|node|jar|pyc|apk|ipa|msi|dmg|zip|class|com|scr|o|a|tar|gz)$/i.test(
        file,
      ) &&
        !/^(7f454c46|4d5a|feedfa(?:ce|cf)|(?:ce|cf)faedfe|cafebabe|bebafeca|0061736d|504b0304)/.test(
          magic,
        ),
      "market_bundle_binary_forbidden",
    );
    const image = Object.hasOwn(images, ext);
    if (image || ext === "svg") guard(data.length <= 524288);
    if (image) {
      guard(images[ext].test(magic), "market_bundle_binary_forbidden");
      guard(!secret.test(data.toString("latin1")), "market_secret_detected");
    } else {
      guard(!data.includes(0), "market_bundle_binary_forbidden");
      const source = utf8(data);
      if (/\.(sh|bash|py|js|mjs|cjs|ts|ps1|bat|cmd)$/i.test(file))
        riskFlags.push({
          file,
          line: 1,
          level: "medium",
          code: "executable_script",
          snippet: "",
          reason: "含脚本文件",
        });
      let line = 0;
      // 避免极端换行密度导致 replace 为每个空行分配独立结果。
      const cleaned = source.replace(/[^\n]+|\n+/g, (s) => {
        if (s[0] === "\n") {
          line += s.length;
          return s;
        }
        if (secret.test(s))
          throw new BundleError("market_secret_detected", {
            file,
            line: line + 1,
            rule: "secret_token",
          });
        const safe = s.replace(privacy, "[已脱敏]");
        const mask = redact && /\.(md|txt)$/i.test(file);
        if (safe !== s) warnings.push({ file, line: line + 1, redacted: mask });
        for (const [code, pattern, reason] of rules)
          if (
            (code !== "svg_active_script" || ext === "svg") &&
            pattern.test(s)
          )
            riskFlags.push({
              file,
              line: line + 1,
              code,
              reason,
              level: "high",
              snippet: safe.slice(0, 80),
            });
        guard(riskFlags.length + warnings.length <= 512);
        return mask ? safe : s;
      });
      if (cleaned !== source) files.set(file, Buffer.from(cleaned));
    }
    fileTree.push({
      path: file,
      bytes: files.get(file)!.length,
      isText: !image,
    });
  }
  return { fileTree, riskFlags, warnings };
}
export function skillInfo(files: Files) {
  const text = utf8(files.get("SKILL.md") ?? Buffer.alloc(0)).replace(
    /^\uFEFF/,
    "",
  );
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] ?? "";
  const name = /^name:[ \t]*(.+)$/m
    .exec(front)?.[1]
    .trim()
    .replace(/^['"]|['"]$/g, "");
  const description = /^description:[ \t]*(.+)$/m
    .exec(front)?.[1]
    .trim()
    .replace(/^['"]|['"]$/g, "");
  guard(
    name && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && description,
    "market_manifest_invalid",
  );
  return { name, description: description.slice(0, 300) };
}
