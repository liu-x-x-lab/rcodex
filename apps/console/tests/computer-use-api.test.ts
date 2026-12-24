import assert from "node:assert/strict"
import test from "node:test"
import {
  createComputerUseApi,
  computerUseErrorMessage,
  parseComputerUseInitialUrl,
  parseComputerUseTakeoverResponse,
} from "../src/lib/computer-use-api.ts"
import {
  formatApprovalResolvedLabel,
  formatPendingApprovalDisplay,
  isComputerUseHumanInputApproval,
} from "../src/lib/session-approval-display.ts"
import {
  GatewayApiError,
  type RequestJsonOptions,
} from "../src/lib/gateway-api.ts"
const expiresAt = () => new Date(Date.now() + 30 * 60_000).toISOString()
const snapshot = (extra = {}) => ({
  sessionId: "session-1",
  gatewaySessionId: "gateway-session-1",
  status: "agent_running",
  control: "agent",
  expiresAt: expiresAt(),
  sensitiveInput: false,
  ...extra,
})
const lease = () => ({
  leaseId: "lease-1",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
})
test("控制 API 使用完整任务快照、编码ID、no-store与取消信号", async () => {
  const calls: Array<{ path: string; options?: RequestJsonOptions }> = []
  const api = createComputerUseApi(
    async <T>(path: string, options?: RequestJsonOptions): Promise<T> => {
      calls.push({ path, options })
      return (
        path.endsWith("/lease/renew")
          ? lease()
          : path.endsWith("/takeover")
            ? snapshot({
                status: "user_control",
                control: "user",
                sensitiveInput: true,
                lease: lease(),
              })
            : snapshot()
      ) as T
    }
  )
  const controller = new AbortController()
  await api.getSession("session-1", controller.signal)
  await api.start("session-1", controller.signal)
  await api.takeover("session-1", controller.signal)
  await api.release("session-1", "lease-1", controller.signal)
  await api.renew("session-1", "lease-1", controller.signal)
  await api.stop("session-1", controller.signal)
  assert.equal(calls[2].path, "/computer-use/sessions/session-1/takeover")
  assert.deepEqual(JSON.parse(String(calls[3].options?.body)), {
    leaseId: "lease-1",
  })
  for (const call of calls) {
    assert.equal(call.options?.signal, controller.signal)
    assert.equal(call.options?.cache, "no-store")
  }
  await assert.rejects(api.getSession("one/two"))
  assert.equal(calls.at(-1)!.path, "/computer-use/sessions/one%2Ftwo")
})
test("创建请求必须带普通会话ID，响应绑定相同gatewaySessionId", async () => {
  let body: unknown
  const api = createComputerUseApi(
    async <T>(_path: string, options?: RequestJsonOptions) => {
      body = JSON.parse(String(options?.body))
      return snapshot() as T
    }
  )
  const input = {
    gatewaySessionId: "gateway-session-1",
    prompt: "test",
    providerId: "provider-1",
    model: "model-1",
    networkPolicy: { allowedHosts: ["example.com"] },
    persistentBrowserSpaceId: null,
  }
  await api.create(input)
  assert.deepEqual(body, input)
  await assert.rejects(
    api.create({ ...input, gatewaySessionId: "another-session" })
  )
  const manualInput = {
    gatewaySessionId: "gateway-session-1",
    mode: "manual" as const,
    initialUrl: "https://example.com/app",
    networkPolicy: { allowedHosts: [] },
    persistentBrowserSpaceId: null,
  }
  await api.create(manualInput)
  assert.deepEqual(body, manualInput)
})
test("parseComputerUseInitialUrl 支持裸域名自动补全并拦截非法协议", () => {
  assert.deepEqual(parseComputerUseInitialUrl(undefined), { valid: true })
  assert.deepEqual(parseComputerUseInitialUrl("   "), { valid: true })
  assert.deepEqual(parseComputerUseInitialUrl("  https://example.com/path?a=1 "), {
    valid: true,
    initialUrl: "https://example.com/path?a=1",
  })
  assert.deepEqual(parseComputerUseInitialUrl("http://localhost:8080/login"), {
    valid: true,
    initialUrl: "http://localhost:8080/login",
  })
  assert.deepEqual(parseComputerUseInitialUrl("github.com/org/repo"), {
    valid: true,
    initialUrl: "https://github.com/org/repo",
  })
  assert.deepEqual(parseComputerUseInitialUrl("192.168.1.1:8080"), {
    valid: true,
    initialUrl: "https://192.168.1.1:8080",
  })
  assert.deepEqual(parseComputerUseInitialUrl("localhost:3000"), {
    valid: true,
    initialUrl: "https://localhost:3000",
  })
  assert.equal(parseComputerUseInitialUrl("javascript:alert(1)").valid, false)
  assert.equal(parseComputerUseInitialUrl("file:///etc/passwd").valid, false)
  assert.equal(parseComputerUseInitialUrl("ftp://example.com").valid, false)
  assert.equal(parseComputerUseInitialUrl("hello").valid, false)
  assert.equal(parseComputerUseInitialUrl(".example.com").valid, false)
  assert.equal(
    parseComputerUseInitialUrl("https://user:pass@example.com").valid,
    false
  )
  assert.equal(
    parseComputerUseInitialUrl(`https://example.com/${"a".repeat(2040)}`).valid,
    false
  )
})
test("capabilities 透传 vncAvailable/persistentProfile；bindVncLease 与 clearTaskBotBrowserState 走 no-store", async () => {
  const calls: Array<{ path: string; options?: RequestJsonOptions }> = []
  const api = createComputerUseApi(
    async <T>(path: string, options?: RequestJsonOptions): Promise<T> => {
      calls.push({ path, options })
      if (path.endsWith("/capabilities")) {
        return {
          available: true,
          enabled: true,
          streamTransport: "vnc",
          vncAvailable: true,
          persistentProfile: true,
        } as T
      }
      if (path.endsWith("/browser-state")) {
        return { cleared: true } as T
      }
      return {} as T
    }
  )
  assert.deepEqual(await api.capabilities(), {
    available: true,
    enabled: true,
    streamTransport: "vnc",
    vncAvailable: true,
    persistentProfile: true,
  })
  await api.bindVncLease!("session-1", {
    leaseId: "lease-1",
    vncConnectionId: "vnc-conn-1",
  })
  assert.equal(calls[1].path, "/computer-use/sessions/session-1/vnc/bind-lease")
  assert.equal(calls[1].options?.method, "POST")
  assert.equal(calls[1].options?.cache, "no-store")
  assert.deepEqual(JSON.parse(String(calls[1].options?.body)), {
    leaseId: "lease-1",
    vncConnectionId: "vnc-conn-1",
  })
  assert.deepEqual(await api.clearTaskBotBrowserState!("bot/1"), { cleared: true })
  assert.equal(calls[2].path, "/computer-use/taskbots/bot%2F1/browser-state")
  assert.equal(calls[2].options?.method, "DELETE")
  assert.equal(calls[2].options?.cache, "no-store")
})
test("普通查询、创建、开始、交还、停止不接受泄漏租约的快照", async () => {
  const api = createComputerUseApi(
    async <T>() => snapshot({ lease: lease() }) as T
  )
  await assert.rejects(api.getSession("session-1"))
  await assert.rejects(api.start("session-1"))
  await assert.rejects(api.stop("session-1"))
  await assert.rejects(api.release("session-1", "lease-1"))
})
test("租约仅在有效接管快照中授予，期限不超过任务，续租不换ID", async () => {
  for (const extra of [
    { lease: undefined },
    { lease: { leaseId: "lease-1", expiresAt: 123 } },
    { lease: { leaseId: "lease-1", expiresAt: new Date(0).toISOString() } },
    {
      lease: {
        leaseId: "lease-1",
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      },
    },
    { lease: lease(), sensitiveInput: false },
    { lease: lease(), control: "agent" },
  ]) {
    const api = createComputerUseApi(
      async <T>() =>
        snapshot({
          status: "user_control",
          control: "user",
          sensitiveInput: true,
          ...extra,
        }) as T
    )
    await assert.rejects(api.takeover("session-1"))
  }
  const api = createComputerUseApi(
    async <T>() => ({ ...lease(), leaseId: "lease-other" }) as T
  )
  await assert.rejects(api.renew("session-1", "lease-1"))
})
test("错误状态、缺失关联、非UTC时间与矛盾控制权拒绝展示", async () => {
  for (const extra of [
    { status: "unknown" },
    { gatewaySessionId: undefined },
    { sensitiveInput: undefined },
    { expiresAt: 123 },
    { expiresAt: "2026-12-12T12:00:00+08:00" },
    { control: "none" },
  ]) {
    const api = createComputerUseApi(async <T>() => snapshot(extra) as T)
    await assert.rejects(api.getSession("session-1"))
  }
})
test("旧Gateway缺失能力隐藏；鉴权错误不伪装不可用", async () => {
  const missing = createComputerUseApi(async () => {
    throw new GatewayApiError("private", 404)
  })
  assert.deepEqual(await missing.capabilities(), { available: false })
  const unauthorized = createComputerUseApi(async () => {
    throw new GatewayApiError("private", 401)
  })
  await assert.rejects(unauthorized.capabilities(), { status: 401 })
})
test("错误仅映射代码，不回显敏感载荷", () => {
  assert.equal(
    computerUseErrorMessage(new Error("test-only-private")),
    "浏览器操作失败，请重新连接后重试"
  )
  assert.equal(
    computerUseErrorMessage(
      new GatewayApiError(
        "test-only-private",
        409,
        "COMPUTER_USE_LEASE_INVALID"
      )
    ),
    "接管已失效，请重新接管"
  )
})

// 启动既有真实 VM 可能等待远端执行器就绪，查询能力和输入控制仍保持短超时。
test("创建与启动使用60秒超时，默认提交临时空间与空白网络策略", async () => {
  const calls: Array<{ path: string; options?: RequestJsonOptions }> = []
  const api = createComputerUseApi(
    async <T>(path: string, options?: RequestJsonOptions) => {
      calls.push({ path, options })
      return (
        path.endsWith("capabilities")
          ? { available: true, enabled: true }
          : snapshot()
      ) as T
    }
  )
  const controller = new AbortController()
  await api.capabilities(controller.signal)
  await api.create(
    {
      gatewaySessionId: "gateway-session-1",
      prompt: "打开网页",
      providerId: "provider-1",
      model: "model-1",
      networkPolicy: { allowedHosts: [] },
    },
    controller.signal
  )
  await api.start("session-1", controller.signal)
  assert.equal(calls[0].options?.timeoutMs, 8_000)
  assert.equal(calls[1].path, "/computer-use/sessions")
  assert.equal(calls[2].path, "/computer-use/sessions/session-1/start")
  assert.deepEqual(JSON.parse(String(calls[1].options?.body)), {
    gatewaySessionId: "gateway-session-1",
    prompt: "打开网页",
    providerId: "provider-1",
    model: "model-1",
    networkPolicy: { allowedHosts: [] },
    persistentBrowserSpaceId: null,
  })
  for (const call of calls.slice(1)) {
    assert.equal(call.options?.method, "POST")
    assert.equal(call.options?.timeoutMs, 60_000)
    assert.equal(call.options?.signal, controller.signal)
    assert.equal(call.options?.cache, "no-store")
  }
})

test("computer-use-human-input 审批文案收敛为中文且解析人工接管租约", () => {
  const humanApproval = {
    id: "ap-1",
    itemId: "session-1",
    requestMethod: "computer-use-human-input",
    summary: "浏览器任务需要人工接管",
    reason: "需要登录",
    permissionMetadata: { allowedDecisions: ["approved", "rejected"] },
  }
  assert.equal(isComputerUseHumanInputApproval(humanApproval), true)
  assert.deepEqual(formatPendingApprovalDisplay(humanApproval), {
    isHumanBrowserInput: true,
    title: "浏览器任务需要人工接管",
    reasonText: "需要登录",
    commandText: "",
    approveLabel: "同意并接管",
  })

  const fallbackHuman = formatPendingApprovalDisplay({
    id: "ap-2",
    requestMethod: "computer-use-human-input",
  })
  assert.equal(fallbackHuman.title, "浏览器任务需要人工接管")
  assert.equal(fallbackHuman.reasonText, "浏览器已暂停，请接管后完成当前操作")
  assert.equal(fallbackHuman.approveLabel, "同意并接管")
  assert.equal(JSON.stringify(fallbackHuman).includes("computer-use-human-input"), false)

  const readStr = (v: unknown) => (typeof v === "string" ? v.trim() : "")
  assert.equal(
    formatApprovalResolvedLabel({ requestMethod: "computer-use-human-input" }, readStr),
    "浏览器任务需要人工接管"
  )
  assert.equal(
    formatApprovalResolvedLabel(
      { summary: "浏览器任务需要人工接管", requestMethod: "computer-use-human-input" },
      readStr
    ),
    "浏览器任务需要人工接管"
  )

  const normalDisplay = formatPendingApprovalDisplay({
    id: "ap-3",
    requestMethod: "item/commandExecution/requestApproval",
    summary: "执行终端命令",
    command: "npm test",
  })
  assert.equal(normalDisplay.isHumanBrowserInput, false)
  assert.equal(normalDisplay.title, "执行终端命令")
  assert.equal(normalDisplay.commandText, "npm test")
  assert.equal(normalDisplay.approveLabel, "允许本次")

  const parsed = parseComputerUseTakeoverResponse(
    snapshot({
      status: "user_control",
      control: "user",
      sensitiveInput: true,
      lease: lease(),
    }),
    "session-1",
    "gateway-session-1"
  )
  assert.equal(parsed.lease.leaseId, "lease-1")
  assert.throws(() =>
    parseComputerUseTakeoverResponse(snapshot(), "session-1", "gateway-session-1")
  )
})

test("支持按 taskBotId/threadId 创建与 getActive 查询活跃浏览器任务", async () => {
  const calls: Array<{ path: string; options?: RequestJsonOptions }> = []
  let activeBody: unknown = { session: null }
  const api = createComputerUseApi(
    async <T>(path: string, options?: RequestJsonOptions) => {
      calls.push({ path, options })
      if (path.startsWith("/computer-use/sessions/active")) {
        return activeBody as T
      }
      return snapshot({ gatewaySessionId: "tb-session-1" }) as T
    }
  )

  const created = await api.create({
    taskBotId: "bot-1",
    threadId: "thread-1",
    prompt: "打开智能体任务网页",
    providerId: "provider-1",
    model: "model-1",
    networkPolicy: { allowedHosts: [] },
  })
  assert.equal(created.gatewaySessionId, "tb-session-1")
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)), {
    taskBotId: "bot-1",
    threadId: "thread-1",
    prompt: "打开智能体任务网页",
    providerId: "provider-1",
    model: "model-1",
    networkPolicy: { allowedHosts: [] },
    persistentBrowserSpaceId: null,
  })

  assert.equal(await api.getActive({ taskBotId: "bot-1", threadId: "thread-1" }), null)
  assert.equal(
    calls[1].path,
    "/computer-use/sessions/active?taskBotId=bot-1&threadId=thread-1"
  )

  activeBody = { session: snapshot({ gatewaySessionId: "tb-session-1" }) }
  const found = await api.getActive({ gatewaySessionId: "tb-session-1" })
  assert.equal(found?.sessionId, "session-1")
  assert.equal(
    calls[2].path,
    "/computer-use/sessions/active?gatewaySessionId=tb-session-1"
  )

  const missingApi = createComputerUseApi(async () => {
    throw new GatewayApiError("not found", 404)
  })
  assert.equal(await missingApi.getActive({ taskBotId: "bot-1" }), null)
})
