import { JsonBodyReadError } from "./http-json-body.js";
import {
  ManagedWorkspaceRootError,
  type ManagedWorkspaceRootStore,
} from "./managed-workspace-root-store.js";

/**
 * 处理全局默认托管工作空间根目录配置接口：
 * - GET /console-api/system/managed-workspace-root
 * - PUT /console-api/system/managed-workspace-root
 */
export async function handleManagedWorkspaceRootRoute(
  request: {
    method: string;
    pathname: string;
    authorized: boolean;
    readBody: () => Promise<unknown>;
  },
  store: ManagedWorkspaceRootStore,
): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  if (request.pathname !== "/console-api/system/managed-workspace-root") {
    return undefined;
  }
  if (!request.authorized) {
    return {
      statusCode: 401,
      body: { error: "unauthorized", message: "缺少有效认证信息" },
    };
  }
  if (request.method === "GET") {
    try {
      const snapshot = await store.snapshot();
      return {
        statusCode: 200,
        body: { ...snapshot },
      };
    } catch (error) {
      if (error instanceof ManagedWorkspaceRootError) {
        return {
          statusCode: error.statusCode,
          body: { error: error.code, message: error.message },
        };
      }
      return {
        statusCode: 500,
        body: {
          error: "managed_root_storage_failed",
          message: "读取默认工作空间根目录配置失败。",
        },
      };
    }
  }
  if (request.method !== "PUT") {
    return {
      statusCode: 405,
      body: { error: "method_not_allowed", message: "不支持的请求方法" },
    };
  }

  try {
    const body = await request.readBody();
    const updated = await store.update(body);
    return {
      statusCode: 200,
      body: { ...updated },
    };
  } catch (error) {
    if (error instanceof ManagedWorkspaceRootError) {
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
        error: "managed_root_storage_failed",
        message: "保存默认工作空间根目录失败，请稍后重试。",
      },
    };
  }
}
