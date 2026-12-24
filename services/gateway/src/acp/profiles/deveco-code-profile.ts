import { findDevecoCodeExecutable } from "../../deveco-code-runtime-installer.js";
import type { SessionRuntimeConfigInput } from "../../session/session-manager-types.js";
import { assertAcpTurnConfig, type AcpAgentProfile } from "../acp-profile.js";

const DEVECO_CODE_ERROR_MESSAGES = {
  missing: "Gateway 找不到 DevEco Code CLI（deveco），请确认本机已安装 DevEco Code。",
  startup: "无法启动 DevEco Code CLI 或协商 ACP 协议，请检查 DevEco Code 版本。",
  auth: "请先登录 DevEco Code，再使用该 Provider。",
  closed: "DevEco Code 连接已中断，无法确认本轮是否完成。",
  timeout: "DevEco Code 响应超时。",
  cancelled: "DevEco Code 任务已停止。",
  resume: "DevEco Code 无法恢复原会话；原历史仍可查看。",
  busy: "DevEco Code 当前会话或 CLI 容量已满，请稍后再试。",
  failed: "DevEco Code 未能完成请求。",
  max_tokens: "DevEco Code 本轮回复达到最大输出长度限制。",
  max_turn_requests: "DevEco Code 本轮工具调用次数达到上限。",
  // CLI 用 refusal 兜底各类失败（登录态、TLS、模型侧拒绝），具体原因由本轮最后输出回填
  refusal: "DevEco Code 本轮未能完成",
  limit: "DevEco Code 本轮输出超出 Gateway 限制。",
} as const;

/**
 * 构建 DevEco Code 的声明式 ACP Profile。
 * 每个客户端实例持有独立的可执行路径缓存，仅缓存已命中的真实路径，避免安装前永久锁定占位名。
 */
export function createDevecoCodeProfile(): AcpAgentProfile {
  let commandCache: string | undefined;
  return {
    provider: "deveco-code",
    providerType: "deveco-code",
    displayName: "DevEco Code",
    modelProvider: "DevEco Code",
    shortName: "DevEco Code",
    defaultCommand: "deveco",
    defaultArgs: ["acp"],
    resolveCommand(configuredCommand?: string): string {
      if (configuredCommand) return configuredCommand;
      if (commandCache) return commandCache;
      const found = findDevecoCodeExecutable()?.executable;
      if (found) {
        commandCache = found;
        return found;
      }
      return "deveco";
    },
    // deveco acp 默认走 stdio；--skip-agreement 避免 CLI 在协议流上等待交互确认。
    buildSpawnArgs: () => ["acp", "--skip-agreement"],
    // DEVECO_RUNTIME（如 deveco-studio）决定 CLI 的运行模式；缺失时 CLI 只返回降级模型目录。
    extraEnvKeys: ["DEVECO_RUNTIME"],
    // 必须显式声明 elicitation.form，否则 CLI 认为客户端不支持结构化提问，直接返回"用户已取消"。
    clientCapabilities: { session: {}, elicitation: { form: {} } },
    permissionStrategy: { mode: "gateway-proxy" },
    strictModelSelection: false,
    // DevEco CLI 会用 ACP elicitation/create 发起结构化提问（如"开发方式选择"），
    // 关闭会让 CLI 直接收到取消，表现为"the user dismissed the question"。
    supportsElicitation: true,
    reasoningSource: "deveco-code-acp",
    approvalMethodPrefix: "deveco-code/request_permission",
    noticeEventType: "deveco-code/notice",
    errorEventType: "error/deveco-code",
    testConfigSuccessMessage: "DevEco Code CLI 连接成功；登录状态将在首次会话时验证。",
    approvalReason: "DevEco Code 请求执行此操作",
    interruptedByRestartMessage: "Gateway 已重启，无法确认 DevEco Code 上一轮是否完成。",
    permissionExpiredMessage: "DevEco Code 授权请求已过期或取消。",
    unsupportedTurnConfigMessage: "DevEco Code 不支持 Skill 或速度档。",
    steerStartFailedMessage: "DevEco Code 插话启动失败",
    errorMessages: DEVECO_CODE_ERROR_MESSAGES,
  };
}

export const DEVECO_CODE_ACP_PROFILE: AcpAgentProfile = createDevecoCodeProfile();

/** DevEco Code（ACP）不支持 Skill 与速度档；显式拒绝其余配置避免被静默忽略。 */
export function assertDevecoCodeTurnConfig(input: {
  skillName?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
}): void {
  assertAcpTurnConfig(DEVECO_CODE_ACP_PROFILE, input);
}
