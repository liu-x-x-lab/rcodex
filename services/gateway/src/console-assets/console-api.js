function isFetchNetworkError(error) {
  if (!error || error.name === "AbortError") {
    return false;
  }
  const message = String(error.message || "").toLowerCase();
  return error instanceof TypeError
    || message.includes("failed to fetch")
    || message.includes("networkerror")
    || message.includes("load failed");
}

function createConsoleNetworkError(cause) {
  // 把浏览器原始的英文 TypeError（如 Failed to fetch）转为可读中文并打标，
  // 方便上层区分瞬态网络波动与业务错误，避免后台静默刷新把英文异常钉在右上角。
  const error = new Error("网络连接暂时中断，请检查 Gateway 或网络后重试");
  Object.defineProperties(error, {
    code: {
      value: "NETWORK_ERROR",
      enumerable: true,
      writable: false,
    },
    isNetworkError: {
      value: true,
      enumerable: true,
      writable: false,
    },
    cause: {
      value: cause,
      enumerable: false,
      writable: false,
    },
  });
  return error;
}

function createConsoleHttpError(response, body, message = "") {
  const error = new Error(
    message || body.message || body.error || `请求失败：HTTP ${response.status}`,
  );
  Object.defineProperties(error, {
    status: {
      value: response.status,
      enumerable: true,
      writable: false,
    },
    code: {
      value: String(body.error || ""),
      enumerable: true,
      writable: false,
    },
    referenceCount: {
      value: typeof body.referenceCount === "number" ? body.referenceCount : undefined,
      enumerable: true,
      writable: false,
    },
    lastTurnId: { value: typeof body.lastTurnId === "string" ? body.lastTurnId : undefined },
  });
  return error;
}

export function createConsoleApi({
  fetchImpl = globalThis.fetch,
  getToken = () => "",
  getAuthGeneration = getToken,
  onUnauthorized = () => {},
  resolvePath = (path) => path,
} = {}) {
  function unauthorizedError(response, body, authGeneration) {
    // 迟到的 401 仍是原请求的错误，但无权清掉当前登录会话。
    if (authGeneration === getAuthGeneration()) onUnauthorized();
    return createConsoleHttpError(response, body, "unauthorized");
  }

  async function requestJson(path, options = {}) {
    const authGeneration = getAuthGeneration();
    const headers = {
      Accept: "application/json",
      ...(options.headers || {}),
    };
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetchImpl(resolvePath(path), {
        ...options,
        headers,
      });
    } catch (error) {
      if (isFetchNetworkError(error)) {
        throw createConsoleNetworkError(error);
      }
      throw error;
    }
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && path !== "/auth/login") {
      throw unauthorizedError(response, body, authGeneration);
    }
    if (!response.ok) {
      throw createConsoleHttpError(response, body);
    }
    return body;
  }

  async function requestText(path, options = {}) {
    const authGeneration = getAuthGeneration();
    const headers = {
      Accept: "text/plain",
      ...(options.headers || {}),
    };
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    let response;
    try {
      response = await fetchImpl(resolvePath(path), { ...options, headers });
    } catch (error) {
      if (isFetchNetworkError(error)) {
        throw createConsoleNetworkError(error);
      }
      throw error;
    }
    if (response.status === 401) {
      throw unauthorizedError(response, {}, authGeneration);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw createConsoleHttpError(response, body);
    }
    return { text: await response.text(), response };
  }

  return {
    requestJson,
    requestText,
  };
}
