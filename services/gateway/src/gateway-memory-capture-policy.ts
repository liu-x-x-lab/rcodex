/**
 * 捕获窗口参考 OpenMausBot 的 CaptureBuffer / memory-upkeep（2 分钟、6 轮），
 * 并结合 OpenClaw 记忆分层理念增加前置低信号噪声过滤，避免一次性口令污染长期记忆。
 */
export const MEMORY_CAPTURE_QUIET_MS = 120_000;
export const MEMORY_CAPTURE_MAX_TURNS = 6;
export const MEMORY_CAPTURE_MAX_BYTES = 24_000;
export const MEMORY_DAILY_DISTILL_INTERVAL_MS = 24 * 60 * 60 * 1_000;

const DURABLE_SIGNAL = /(?:以后|一直|总是|默认|习惯|偏好|约定|规范|不要再|切勿|记住|服务器|地址|端口|路径|目录|账号|密码|令牌|构建机|prefer|always|never|default|convention|remember|https?:\/\/|\b\d{1,3}(?:\.\d{1,3}){3}\b)/iu;

const TRIVIAL_ACK = /^(?:好|好的|可以|行|嗯|收到|明白|继续|开干|执行|执行吧|是的|对|没错|谢谢|感谢|推送|推送吧|推送一下|提交|提交吧|提交一下|更新一下代码|拉一下代码|重启一下|ok|okay|yes|yep|sure|go|continue|lgtm|thanks|thx|push|commit|pull)[。！!?.，,\s]*$/iu;

const EPHEMERAL_COMMAND = /^(?:帮我|请你|请|麻烦)?(?:推送|提交|拉取|更新|重启|刷新|看下|看看|查一下|检查一下|改一下|修一下|删掉|取消|停止)(?:到\s*\S+|一下)?(?:代码|吧|这个|这里|报错|日志|图|截图|页面|gitea|github)?[。！!?.，,\s]*$/iu;

const TRIVIAL_RECALL_QUERY_RE =
  /^(?:好|好的|可以|行|嗯|收到|明白|继续|继续吧|推进|推进吧|开干|执行|执行吧|是的|对|没错|谢谢|感谢|推送|推送吧|推送一下|提交|提交吧|提交一下|更新一下代码|拉一下代码|重启一下|怎么停了|选择\s*方案\s*\d+|方案\s*\d+|按方案\s*\d+|确认执行|ok|okay|yes|yep|sure|go|continue|lgtm|thanks|thx|push|commit|pull)[。！!?.，,\s]*$/iu;

const SHORT_DECISION_CONFIRM_RE = /^(?:选择\s*方案\s*\d+|方案\s*\d+|按方案\s*\d+|确认执行|同意执行|就按这个|批准执行)/iu;

const EPHEMERAL_RECALL_CMD_RE =
  /^(?:帮我|请你|请|麻烦)?(?:推送|提交|拉取|更新|重启|刷新|看下|看看|查一下|检查一下|改一下|修一下|删掉|取消|停止)(?:到\s*\S+|一下)?(?:代码|吧|这个|这里|报错|日志|图|截图|页面|gitea|github)?[。！!?.，,\s]*$/iu;

/** 判断是否属于纯确认/选择/寒暄短口令，命中时跳过云端向量检索以省流。 */
export function isTrivialRecallQuery(query: string): boolean {
  const normalized = query.normalize("NFKC").trim();
  if (!normalized) return true;
  if (TRIVIAL_RECALL_QUERY_RE.test(normalized) || EPHEMERAL_RECALL_CMD_RE.test(normalized)) {
    return true;
  }
  // 如“选择方案 1：推荐方案：立即执行...”无任何代码符号、路径或上下文议题补充的纯指令拍板才跳过检索
  if (
    /^选择\s*方案\s*\d+/u.test(normalized)
    && !normalized.includes("相关议题：")
    && !/[/.]|services\/|apps\/|src\//i.test(normalized)
    && normalized.length <= 80
  ) {
    return true;
  }
  return false;
}

/** 判断是否属于短确认决策句（例如带相关议题拼接后的“选择方案 1 相关议题：...”），仍跳过冗余远端向量搜索但需保留上下文约束。 */
export function isDecisionConfirmationQuery(query: string): boolean {
  const normalized = query.normalize("NFKC").trim();
  if (!normalized) return false;
  return SHORT_DECISION_CONFIRM_RE.test(normalized);
}

const CODE_FILE_OR_EXT_RE =
  /(?:^|[\s`'“(（\[])[^\s`'”)）\]]*\.(?:ts|tsx|js|jsx|mjs|cjs|py|dart|sh|md|json|yaml|yml|css|html|sql|rs|go)\b/iu;
const CODE_DIR_PREFIX_RE =
  /(?:^|[\s`'“(（\[])(?:apps|services|packages|scripts|docs|deploy|clients|src)\/[a-zA-Z0-9._/-]*/iu;
const CODE_REL_PATH_RE = /[a-zA-Z]{2,}[a-zA-Z0-9._-]*\/[a-zA-Z0-9._-]+/u;
const CODE_SYMBOL_OR_TRACE_RE =
  /`[^`\s]{2,}`|\b[a-z]+(?:[A-Z][a-zA-Z0-9]+)+\b|\b[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+\b|(?:TypeError|ReferenceError|SyntaxError|Error:|at\s+[^\s]+:\d+)/u;
const CODE_INTENT_KEYWORD_RE =
  /(?:代码|模块|目录|文件|源码|重构|定位|排查|接口|路由|组件|函数|类|方法|符号|脚本|构建|编译|报错|堆栈|单测|测试文件|repo_map|endpoint|route|component|module|stack\s*trace)/iu;

/** 判断当前查询/目标路径是否具备代码定位意图；普通纯闲聊/政策确认无需注入 L0 Repo Map。 */
export function hasCodeLocationIntent(query: string, targetPaths?: readonly string[]): boolean {
  if (targetPaths && targetPaths.some((p) => p.trim().length > 0)) {
    return true;
  }
  const normalized = query.normalize("NFKC").trim();
  if (!normalized || isTrivialRecallQuery(normalized)) {
    return false;
  }
  if (CODE_FILE_OR_EXT_RE.test(normalized) || CODE_DIR_PREFIX_RE.test(normalized)) {
    return true;
  }
  const cleanedNoUrls = normalized.replace(/https?:\/\/\S+|viking:\/\/\S+|L0\/L1/gi, " ");
  if (CODE_REL_PATH_RE.test(cleanedNoUrls)) {
    return true;
  }
  return CODE_SYMBOL_OR_TRACE_RE.test(cleanedNoUrls) || CODE_INTENT_KEYWORD_RE.test(cleanedNoUrls);
}

/**
 * 判断一条用户发言或候选记忆是否属于明显无跨会话价值的低信号噪声：
 * 含明确持续性信号（偏好/约定/服务器地址等）时绝不误杀。
 */
export function isLowSignalMemoryText(raw: string): boolean {
  const text = raw.normalize("NFKC").trim();
  if (!text) return true;
  if (DURABLE_SIGNAL.test(text)) return false;
  if (TRIVIAL_ACK.test(text) || EPHEMERAL_COMMAND.test(text)) return true;
  const compact = text.replace(/[\s，。！？、,.!?:;'"()（）【】[\]]+/gu, "");
  return compact.length < 6;
}
