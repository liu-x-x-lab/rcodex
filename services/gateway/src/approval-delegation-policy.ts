import type { RemoteSession, SessionApprovalDelegationPolicy } from "./session.js";

/** 参与策略分类的文本长度上限，保证单次判定严格 O(N) 有界且无 ReDoS 风险。 */
const MAX_INSPECT_CHARS = 8_192;

export interface ApprovalDelegationInput {
  requestMethod?: string;
  toolKind?: string;
  summary?: string;
  command?: string;
}

export interface ApprovalDelegationDecision {
  /**
   * - `none`：未启用托管策略，沿用默认人工审批逻辑；
   * - `auto-approve`：判定为常规安全操作，由 Gateway 自动代答放行；
   * - `auto-reject`：巡检/只读阶段命中写入或敏感操作，直接拒绝并由模型转上报，避免挂死在 waiting-approval；
   * - `require-approval`：命中敏感操作边界，必须暂停并向用户发出审批提醒。
   */
  action: "none" | "auto-approve" | "auto-reject" | "require-approval";
  decisionNote?: string;
  /** 仅在 `require-approval` 或 `auto-reject` 时返回，用于向用户说明拦截原因。 */
  reason?: string;
  /** 命中敏感分类时的标签，便于排查和日志统计。 */
  matchedCategory?: string;
}

interface RiskPattern {
  category: string;
  label: string;
  pattern: RegExp;
}

/** 无论何种托管模式都绝不自动放行的敏感凭据/系统密钥路径。 */
const SENSITIVE_FILE_PATTERNS: RiskPattern[] = [
  {
    category: "credentials",
    label: "访问或修改本地密钥/环境文件",
    pattern:
      /(?:^|[\s"'`/:=])(?:AGENTS\.local\.env|\.local\/internal\.env|\.npmrc|\.pypirc|\.netrc|\.aws\/credentials|\.kube\/config|\.ssh\/(?:id_[^\s"'`]+|authorized_keys|config)|\/etc\/shadow)\b/i,
  },
  {
    category: "credentials",
    label: "访问或修改 .env 敏感环境文件",
    // 排除 .env.example / .env.sample / .env.template 等公开示例文件。
    pattern:
      /(?:^|[\s"'`/:=])\.env(?:\.(?!example\b|sample\b|template\b|dist\b)[a-zA-Z0-9_-]+)?(?=$|[\s"'`/:;,|&)])/i,
  },
];

/** 托管模式下必须提醒人工审批的高风险命令规则。 */
const SENSITIVE_COMMAND_PATTERNS: RiskPattern[] = [
  {
    category: "privilege",
    label: "系统提权或底层权限变更",
    pattern: /\b(?:sudo|doas)\b|(?:^|[;&|\n]\s*)su\s|\b(?:chmod|chown)\s+(?:-[a-zA-Z]*R|--recursive)\b/,
  },
  {
    category: "system-destructive",
    label: "系统级破坏或网络防火墙变更",
    pattern: /\b(?:mkfs(?:\.[a-z0-9]+)?|fdisk|parted|shutdown|reboot|poweroff|halt|iptables|ufw|nft)\b|\bdd\s+if=/i,
  },
  {
    category: "destructive-delete",
    label: "强制删除或清空数据",
    pattern:
      /\brm\s+[^\n;|&]*(?:-[a-zA-Z]*[rf]|--force|--recursive)\b|\bshred\b|\btruncate\s+-s\s*0\b|\b(?:DROP|TRUNCATE)\s+(?:TABLE|DATABASE|SCHEMA)\b|\bDELETE\s+FROM\b/i,
  },
  {
    category: "git-remote-or-rewrite",
    label: "Git 远端推送或不可逆历史重写",
    pattern:
      /\bgit\s+(?:push|reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s*\.|branch\s+-D|tag\s+-d)\b/,
  },
  {
    category: "release-publish",
    label: "正式发布、打包上传或推送镜像",
    pattern:
      /\b(?:npm|pnpm|yarn)\s+publish\b|\bdocker\s+push\b|release_(?:android|ios)_app\.sh|package_gateway_npm\.(?:sh|ps1)[^\n;|&]*(?:--publish|-Publish)/,
  },
  {
    category: "service-control",
    label: "正式服务启停、重启或终止进程",
    pattern:
      /\bsystemctl\s+(?:--user\s+)?(?:restart|stop|start|disable|enable|reload)\b|\bservice\s+\S+\s+(?:restart|stop|start|reload)\b|\bpm2\s+(?:restart|stop|delete|reload)\b|gateway_service\.sh[^\n;|&]*\b(?:stop|restart|start)\b|\b(?:kill|pkill|killall)\b|\bdocker\s+(?:rm|rmi|stop|kill|compose\s+down)\b/,
  },
  {
    category: "infra-mutation",
    label: "生产集群或基础设施变更",
    pattern:
      /\bkubectl\s+(?:apply|delete|patch|scale|rollout|exec)\b|\bterraform\s+(?:apply|destroy)\b|\bhelm\s+(?:install|upgrade|uninstall)\b/,
  },
  {
    category: "remote-exfil-or-exec",
    label: "外发写请求或远程脚本直接执行",
    pattern:
      /\b(?:curl|wget)\b[^\n]*\|\s*(?:ba|z|da)?sh\b|\bcurl\b[^\n;|&]*(?:-X\s*(?:POST|PUT|DELETE|PATCH)|--request\s+(?:POST|PUT|DELETE|PATCH)|--data(?:-(?:raw|binary|urlencode))?\b|-d\s|-F\s|--upload-file\b)/i,
  },
];

/** 巡检只读模式下禁止执行的普通写/变更命令。 */
const MUTATING_SHELL_PATTERNS: RegExp[] = [
  /\b(?:rm|mv|cp|mkdir|rmdir|touch|install|ln|chmod|chown)\s+/,
  /\bsed\s+[^\n;|&]*-i\b/,
  /\btee\s+/,
  /\bgit\s+(?:add|commit|checkout|switch|merge|rebase|cherry-pick|stash|apply|am|revert|reset|clean|pull|fetch\s+--prune)\b/,
  /\b(?:npm|pnpm|yarn)\s+(?:install|add|remove|uninstall|update|up|upgrade|link)\b/,
  /\b(?:apt|apt-get|yum|dnf|pacman|brew|pip|pip3)\s+(?:install|remove|purge|upgrade|uninstall)\b/,
];

const READ_ONLY_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "glob",
  "grep",
  "ls",
  "list",
  "list_dir",
  "search",
  "find",
  "fetch",
  "webfetch",
  "websearch",
  "view_file",
  "find_by_name",
  "grep_search",
]);

const WRITE_TOOL_NAMES = new Set([
  "edit",
  "write",
  "write_file",
  "edit_file",
  "multiedit",
  "notebookedit",
  "filechange",
  "apply_patch",
  "delete",
  "remove",
]);

function normalizeText(value: string | undefined): string {
  if (!value) return "";
  return value.length > MAX_INSPECT_CHARS ? value.slice(0, MAX_INSPECT_CHARS) : value;
}

function classifyToolKind(input: ApprovalDelegationInput): "read" | "write" | "execute" | "other" {
  const kind = input.toolKind?.trim().toLowerCase() ?? "";
  const method = input.requestMethod?.trim().toLowerCase() ?? "";
  const suffix = method.includes(":")
    ? method.slice(method.lastIndexOf(":") + 1)
    : method.includes("/")
      ? method.slice(method.lastIndexOf("/") + 1)
      : method;

  if (READ_ONLY_TOOL_NAMES.has(kind) || READ_ONLY_TOOL_NAMES.has(suffix)) {
    return "read";
  }
  if (
    WRITE_TOOL_NAMES.has(kind)
    || WRITE_TOOL_NAMES.has(suffix)
    || method.includes("filechange")
    || method.includes("edit")
    || method.includes("write")
  ) {
    return "write";
  }
  if (
    kind === "execute"
    || kind === "bash"
    || kind === "shell"
    || kind === "run_command"
    || suffix === "execute"
    || suffix === "bash"
    || suffix === "shell"
    || method.includes("commandexecution")
    || method.includes("requestapproval")
  ) {
    return "execute";
  }
  return "other";
}

function findSensitiveMatch(text: string, includeCommandRules: boolean): RiskPattern | undefined {
  if (!text) return undefined;
  for (const rule of SENSITIVE_FILE_PATTERNS) {
    if (rule.pattern.test(text)) return rule;
  }
  if (includeCommandRules) {
    for (const rule of SENSITIVE_COMMAND_PATTERNS) {
      if (rule.pattern.test(text)) return rule;
    }
  }
  return undefined;
}

/** 去掉引号内文本以及安全的 /dev/null / FD 重定向，用于检测巡检命令是否包含文件写入重定向。 */
function stripSafeRedirectionsAndQuotes(command: string): string {
  return command
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/(?:[012]?)>>?\s*\/dev\/null\b/g, " ")
    .replace(/(?:[012]?)>&[012]\b/g, " ")
    .replace(/&>\/dev\/null\b/g, " ")
    .replace(/=>|>=|->/g, " ");
}

function isMutatingShellCommand(command: string): boolean {
  if (!command.trim()) return false;
  for (const pattern of MUTATING_SHELL_PATTERNS) {
    if (pattern.test(command)) return true;
  }
  const stripped = stripSafeRedirectionsAndQuotes(command);
  return /(?:^|[\s;|&])[012]?>>?\s*[^\s;|&]/.test(stripped);
}

/**
 * 评估 Bot 托管会话（群聊/小助手/定时任务/主动巡检）的审批策略：
 * - 普通用户交互会话（未配置 `approvalDelegationPolicy`）返回 `none`，保持原有行为；
 * - `bot-delegated`（且 `permissionMode !== "ask"`）：常规读写、排查、构建、测试等操作自动托管放行，
 *   命中敏感规则时暂停并提醒用户确认；
 * - `patrol-readonly`：只读巡检与分析阶段自动放行非敏感读取与只读命令，
 *   写入或敏感操作直接按安全策略拒绝，让模型及时上报而不是卡死在 waiting-approval。
 */
export function evaluateDelegatedApproval(
  session:
    | Pick<RemoteSession, "sessionType" | "approvalDelegationPolicy" | "permissionMode">
    | undefined,
  input: ApprovalDelegationInput,
): ApprovalDelegationDecision {
  const commandText = normalizeText(input.command);
  const summaryText = normalizeText(input.summary);
  // Antigravity ACP 等运行时有时将命令放在 summary 中、command 为空，因此两者需同时检查。
  const inspectText = [commandText, summaryText].filter(Boolean).join("\n");
  const toolClass = classifyToolKind(input);

  // 日常助手（纯对话沙盒）对越权写入、执行命令及敏感路径访问一律自动拒绝，绝不卡死在 waiting-approval。
  if (session?.sessionType === "assistant" && !session.approvalDelegationPolicy) {
    const sensitive = findSensitiveMatch(inspectText, toolClass !== "read");
    if (sensitive || toolClass === "write" || toolClass === "execute" || Boolean(commandText)) {
      return {
        action: "auto-reject",
        matchedCategory: sensitive?.category ?? `assistant-${toolClass}`,
        decisionNote: "assistant-readonly-blocked",
        reason: "日常助手仅支持纯对话与只读信息查询，已自动拦截写文件或执行命令操作。",
      };
    }
    return { action: "none" };
  }

  const policy: SessionApprovalDelegationPolicy | undefined = session?.approvalDelegationPolicy;
  if (!policy) {
    return { action: "none" };
  }

  if (policy === "patrol-readonly") {
    const sensitive = findSensitiveMatch(inspectText, toolClass !== "read");
    if (sensitive) {
      return {
        action: "auto-reject",
        matchedCategory: sensitive.category,
        decisionNote: `patrol-readonly-blocked:${sensitive.category}`,
        reason: `巡检只读模式已拦截敏感操作（${sensitive.label}），请仅汇总现状并上报管理员确认`,
      };
    }
    if (toolClass === "write") {
      return {
        action: "auto-reject",
        matchedCategory: "patrol-write",
        decisionNote: "patrol-readonly-blocked:write",
        reason: "巡检/只读分析阶段禁止直接修改文件，请仅输出排查结论或建议方案",
      };
    }
    if (toolClass === "read") {
      return {
        action: "auto-approve",
        decisionNote: "auto-approved-by-patrol-readonly",
      };
    }
    if (toolClass === "execute" || commandText) {
      const shellText = commandText || summaryText;
      if (isMutatingShellCommand(shellText)) {
        return {
          action: "auto-reject",
          matchedCategory: "patrol-mutating-command",
          decisionNote: "patrol-readonly-blocked:mutating-command",
          reason: "巡检只读模式禁止执行写入或变更类命令，请改用只读核查命令并上报异常",
        };
      }
      return {
        action: "auto-approve",
        decisionNote: "auto-approved-by-patrol-readonly",
      };
    }
    return {
      action: "auto-reject",
      matchedCategory: "patrol-unknown-tool",
      decisionNote: "patrol-readonly-blocked:unknown-tool",
      reason: "巡检只读模式仅自动放行只读核查操作，该工具已按安全策略拦截",
    };
  }

  // bot-delegated：尊重显式配置为 ask 的 Bot，不绕过其逐次询问要求。
  if (session?.permissionMode === "ask") {
    return { action: "none" };
  }

  const sensitive = findSensitiveMatch(inspectText, toolClass !== "read");
  if (sensitive) {
    return {
      action: "require-approval",
      matchedCategory: sensitive.category,
      reason: `敏感操作提醒：${sensitive.label}`,
    };
  }

  return {
    action: "auto-approve",
    decisionNote: "auto-approved-by-bot-delegation",
  };
}
