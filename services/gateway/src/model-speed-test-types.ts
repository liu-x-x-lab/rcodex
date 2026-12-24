import type { StoredProviderConfig, ProviderType } from "./provider-config.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";

export const SYSTEM = "你正在响应模型速度测试。请直接输出一段约 50 字的简体中文说明，介绍代码版本控制的作用，不要使用列表或多余前缀。";
export const USER = "请开始输出。";
export const MIN_GENERATION_MS = 50, MIN_STREAM_CHUNKS = 3, MAX_SANE_TPS = 2000;
export const errors = {
  auth_failed: "认证失败，请检查密钥和访问权限", model_unavailable: "模型不可用",
  rate_limited: "请求过于频繁，请稍后重试", timeout: "测速超时", cancelled: "已停止测速",
  runtime_not_installed: "请先安装对应运行时", not_logged_in: "请先登录对应账号",
  runtime_busy: "运行时繁忙，请稍后重试", unsupported: "暂不支持测速", upstream_error: "模型响应异常",
};
export class ProbeError extends Error {
  constructor(readonly code: keyof typeof errors) { super(errors[code]); }
}
export interface ModelSpeedTestResult {
  ok: boolean;
  status: "ok" | "error" | "timeout" | "cancelled" | "unsupported";
  providerId: string;
  providerName: string;
  model: string;
  mode: "api_stream" | "api_non_stream" | "cli_e2e" | "unsupported";
  testedAt: string;
  startupMs?: number;
  ttftMs?: number;
  generationMs?: number;
  totalMs: number;
  tokensPerSecond?: number;
  inputTokens?: number;
  outputTokens?: number;
  usageEstimated?: boolean;
  fakeStream?: boolean;
  accountLabel?: string;
  errorCode?: keyof typeof errors;
  errorMessage?: string;
}
export type SpeedEvent =
  | { event: "start"; data: { batchId: string; providerId: string; total: number; models: string[] } }
  | { event: "item"; data: { batchId: string; index: number; total: number; result: ModelSpeedTestResult } }
  | { event: "done"; data: { batchId: string; completed: number; succeeded: number; failed: number; cancelled: boolean } };

export interface Probe {
  provider: StoredProviderConfig;
  model: string;
  accountId?: string;
  modelApi?: string;
  signal: AbortSignal;
  deps: Pick<GatewayRouteDeps, "claudeRuntimeInstaller" | "appServerClient" | "piAgentSdkInstaller" | "antigravityClient" | "devecoCodeClient">;
  meter: SpeedMeter;
}
export type Tester = (probe: Probe) => Promise<void>;
export type TesterMap = Partial<Record<ProviderType, Tester>>;

// 使用单调时钟，只统计可见文本。结束事件、usage 和清理时间不计入解码时间。
export class SpeedMeter {
  private first?: number;
  private last = 0;
  private count = 0;
  private visibleFirst?: number;
  private hasText = false;
  private length = 0;
  private firstWeight = 0;
  private visibleWeight = 0;
  private thinkingWeight = 0;
  private reasoningTokens?: number;
  private ready: number;
  private start: number;
  constructor(readonly result: ModelSpeedTestResult, private now = () => performance.now()) {
    this.start = this.ready = now();
  }
  readyNow() {
    this.ready = this.now();
    this.result.startupMs = Math.round(this.ready - this.start);
  }
  delta(text: unknown) { this.chunk(text, false); }
  thinkingDelta(text: unknown) { this.chunk(text, true); }

  private chunk(text: unknown, thinking: boolean) {
    if (typeof text !== "string" || !text) return;
    this.length += text.length;
    if (this.length > 16384) throw new ProbeError("upstream_error");
    this.last = this.now();
    // 按原估算比例换成整数权重，逐片累加，不保存正文和思考内容。
    let weight = 0;
    for (const char of text)
      weight += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char) ? 8 : 3;
    if (!this.count++) {
      this.first = this.last;
      this.firstWeight = weight;
    }
    if (thinking) this.thinkingWeight += weight;
    else {
      this.visibleFirst ??= this.last;
      this.visibleWeight += weight;
      this.hasText ||= !!text.trim();
    }
  }
  usage(value: unknown) {
    if (!value || typeof value !== "object") return;
    const u = value as Record<string, unknown>;
    const input = u.input_tokens ?? u.prompt_tokens ?? u.inputTokens ?? u.input;
    const output = u.output_tokens ?? u.completion_tokens ?? u.outputTokens ?? u.output;
    const details = (u.completion_tokens_details ?? u.output_tokens_details) as { reasoning_tokens?: unknown } | undefined;
    const reasoning = details?.reasoning_tokens ?? u.reasoning_tokens ?? u.reasoningOutputTokens ?? u.reasoningTokens;
    if (typeof reasoning === "number" && Number.isSafeInteger(reasoning) && reasoning >= 0)
      this.reasoningTokens = reasoning;
    if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0) this.result.inputTokens = input;
    if (typeof output === "number" && Number.isSafeInteger(output) && output > 0) this.result.outputTokens = output;
  }
  finish() {
    if (!this.hasText || this.visibleFirst === undefined || this.first === undefined)
      throw new ProbeError("upstream_error");
    const r = this.result;
    const totalWeight = this.visibleWeight + this.thinkingWeight;
    const estimatedVisible = Math.ceil(this.visibleWeight / 12);
    if (!r.outputTokens) {
      r.outputTokens = Math.ceil(totalWeight / 12);
      r.usageEstimated = true;
    }
    if (r.mode !== "api_non_stream") {
      // 首片已在计时前生成。计费仍保留整次用量，只有速率分子按窗口折算。
      const ratio = (totalWeight - this.firstWeight) / totalWeight;
      let ms = this.last - this.first;
      let tokens = r.outputTokens * ratio;
      if (!this.thinkingWeight && !r.usageEstimated) {
        if (this.reasoningTokens !== undefined) {
          tokens = (r.outputTokens - this.reasoningTokens) * ratio;
        } else if (r.outputTokens > Math.max(estimatedVisible * 1.5, estimatedVisible + 16)) {
          // 隐藏推理无法拆分，使用启动完成到正文结束的平均速度，排除尾包。
          ms = this.last - this.ready;
          tokens = r.outputTokens;
        }
      }
      if (this.count < MIN_STREAM_CHUNKS || ratio < 0.25 || ms < MIN_GENERATION_MS
        || tokens <= 0 || tokens * 1000 > MAX_SANE_TPS * ms) r.fakeStream = true;
      else {
        r.ttftMs = Math.round(this.visibleFirst - this.ready);
        r.generationMs = Math.round(ms);
        r.tokensPerSecond = Math.round(tokens * 10000 / ms) / 10;
      }
    }
    r.ok = true;
    r.status = "ok";
  }
}
