import {
  AcpRuntimeSettingsError,
  type AcpRuntimeSettingsStore,
} from "./acp-runtime-settings-store.js";
import { JsonBodyReadError } from "./http-json-body.js";

/**
 * 处理系统运行参数接口：
 * - GET /console-api/system/runtime-settings
 * - PUT /console-api/system/runtime-settings
 */
export async function handleAcpRuntimeSettingsRoute(
  request: {
    method: string;
    pathname: string;
    authorized: boolean;
    readBody: () => Promise<unknown>;
  },
  store: AcpRuntimeSettingsStore,
): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  if (request.pathname !== "/console-api/system/runtime-settings") {
    return undefined;
  }
  if (!request.authorized) {
    return {
      statusCode: 401,
      body: { error: "unauthorized", message: "缺少有效认证信息" },
    };
  }
  if (request.method === "GET") {
    return {
      statusCode: 200,
      body: { ...store.snapshot() },
    };
  }
  if (request.method !== "PUT") {
    return {
      statusCode: 405,
      body: { error: "method_not_allowed" },
    };
  }

  try {
    const body = await request.readBody();
    const patch =
      body && typeof body === "object" && !Array.isArray(body)
        ? body as Record<string, unknown>
        : {};
    const next = store.update(patch);
    return {
      statusCode: 200,
      body: { ok: true, ...next },
    };
  } catch (error) {
    if (error instanceof AcpRuntimeSettingsError) {
      return {
        statusCode: error.statusCode,
        body: { error: error.code, message: error.message },
      };
    }
    if (error instanceof JsonBodyReadError) {
      return {
        statusCode: error.code === "request_body_too_large" ? 413 : 400,
        body: {
          error: error.code,
          message:
            error.code === "request_body_too_large"
              ? "请求体过大。"
              : "请求体不是合法 JSON。",
        },
      };
    }
    return {
      statusCode: 500,
      body: {
        error: "acp_runtime_settings_storage_failed",
        message: "保存运行设置失败，请稍后重试。",
      },
    };
  }
}
