import { AppUsageInputError } from "./app-usage-registry.js";
import {
  validReportInterval,
  type TokenReportIntervalMinutes,
  type UsageReportStatus,
} from "./usage-report-scheduler.js";

interface UsageReportRouteDeps {
  recordApp: (value: unknown) => Promise<void>;
  /** App 设置关闭时也不应再记录；Gateway 自身关闭上报时直接忽略 App 数据。 */
  isEnabled: () => boolean;
  getStatus: () => UsageReportStatus;
  setEnabled: (enabled?: boolean, interval?: TokenReportIntervalMinutes) => Promise<UsageReportStatus>;
}

export async function handleUsageReportRoute(input: {
  method: string;
  pathname: string;
  readBody: () => Promise<unknown>;
  deps: UsageReportRouteDeps;
}): Promise<{ statusCode: number; body: unknown } | undefined> {
  if (input.pathname === "/app/usage-report") {
    if (input.method !== "POST") {
      return { statusCode: 405, body: { error: "method_not_allowed" } };
    }
    if (!input.deps.isEnabled()) {
      return { statusCode: 202, body: { ok: true, accepted: false } };
    }
    try {
      await input.deps.recordApp(await input.readBody());
      return { statusCode: 202, body: { ok: true, accepted: true } };
    } catch (error) {
      if (error instanceof AppUsageInputError) {
        return { statusCode: 400, body: { error: "app_usage_invalid" } };
      }
      throw error;
    }
  }
  if (input.pathname === "/console-api/usage-report") {
    if (input.method === "GET") {
      return { statusCode: 200, body: input.deps.getStatus() };
    }
    if (input.method !== "POST") {
      return { statusCode: 405, body: { error: "method_not_allowed" } };
    }
    if (input.deps.getStatus().lockedByEnv) {
      return { statusCode: 409, body: { error: "usage_report_locked", message: "已由环境变量关闭。" } };
    }
    const body = await input.readBody();
    const { enabled, tokenReportIntervalMinutes: interval } =
      body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    if (interval !== undefined && !validReportInterval(interval)) {
      return {
        statusCode: 400,
        body: { error: "invalid_report_interval", message: "请选择有效的上报频率。" },
      };
    }
    if (
      (enabled === undefined && interval === undefined) ||
      (enabled !== undefined && typeof enabled !== "boolean")
    ) {
      return {
        statusCode: 400,
        body: { error: "usage_report_enabled_required", message: "需要选择开启或关闭。" },
      };
    }
    return { statusCode: 200, body: await input.deps.setEnabled(enabled, interval) };
  }
  return undefined;
}
