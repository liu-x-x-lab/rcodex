import assert from "node:assert/strict"
import test from "node:test"
import { marketApi, marketError, safeToPublish } from "../src/lib/market-api.ts"

test("缺少预检摘要、拦截项或矛盾的密钥扫描结果均不能推送", () => {
  const scan = {
    canPublish: true,
    previewPayload: { name: "Example" },
    payloadSha256: "abc",
    findings: [],
  }
  assert.ok(safeToPublish(scan))
  assert.ok(!safeToPublish())
  assert.ok(!safeToPublish({ ...scan, payloadSha256: "" }))
  assert.ok(!safeToPublish({ ...scan, canPublish: false }))
  const hit = {
    field: "identity",
    suggestion: "",
    severity: "warn" as const,
    ruleId: "email",
  }
  assert.ok(safeToPublish({ ...scan, findings: [hit] }))
  assert.ok(
    !safeToPublish({ ...scan, findings: [{ ...hit, severity: "block" }] })
  )
  assert.ok(
    !safeToPublish({ ...scan, findings: [{ ...hit, ruleId: "secret_token" }] })
  )
})

test("社区错误不暴露底层消息，区分配额、频率、旧版和驳回重提", () => {
  assert.match(marketError({ status: 429 }), /频繁/)
  assert.match(
    marketError({ status: 429, code: "market_quota_exceeded" }),
    /上限/
  )
  assert.match(marketError({ status: 422 }), /升级/)
  assert.match(
    marketError({ status: 409, code: "market_rejected_unchanged" }),
    /驳回/
  )
  assert.doesNotMatch(marketError(new Error("secret")), /secret/)
})

test("匿名发布不携带自定义署名，申请和保存绑定版本，404 通知移卡", async (t) => {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    return Response.json(
      { ok: true },
      { status: String(url).endsWith("/apply") ? 404 : 200 }
    )
  })
  await marketApi.publish(
    "role_template",
    "local",
    "anonymous",
    "private",
    "",
    "abc"
  )
  assert.deepEqual(calls[0].body, {
    kind: "role_template",
    localId: "local",
    authorMode: "anonymous",
    changelog: "",
    payloadSha256: "abc",
    confirmRedaction: true,
  })
  await marketApi.publish(
    "role_template",
    "local",
    "custom",
    " Name ",
    " note ",
    "abc"
  )
  assert.equal(calls[1].body.authorName, "Name")
  assert.equal(calls[1].body.changelog, "note")
  let gone = 0
  const ref = { id: "mkt_0123456789abcdef", version: 3, onGone: () => gone++ }
  await marketApi.save(ref)
  await assert.rejects(marketApi.role(ref, { version: 1 }), /已下架/)
  await assert.rejects(marketApi.team(ref, {}), /已下架/)
  assert.equal(gone, 2)
  assert.ok(calls.slice(2).every((c) => c.body.version === 3))
})
