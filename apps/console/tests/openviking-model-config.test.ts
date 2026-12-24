import test from "node:test"
import assert from "node:assert/strict"
import {
  draft,
  changes,
  applyPreset,
  errors,
  savedModel,
} from "../src/lib/openviking-model-config.ts"

const model = {
  model: "old",
  provider: "openai",
  apiBase: "https://a.test",
  hasApiKey: true,
  apiKeyMasked: "****",
  dimension: 1024,
}
const original = draft(model)
test("模型草稿忽略脱敏密钥，只提交有变化的字段", () => {
  assert.equal(changes(model, original, true).patch, undefined)
  assert.deepEqual(
    changes(model, { ...original, model: " new " }, false).patch,
    { model: "new", apiKeyMode: "keep" }
  )
  assert.deepEqual(
    changes(model, { ...original, apiKey: " new " }, true).patch,
    { apiKeyMode: "manual", apiKey: "new" }
  )
  assert.ok(changes(model, { ...original, apiKey: "****" }, false).invalid)
})
test("引用模型商清除手动密钥，回填模型和地址", () => {
  const next = applyPreset(
    { ...original, apiKey: "test" },
    {
      providerId: "a",
      baseUrl: "https://b.test",
      name: "provider",
      defaultModel: "new",
      models: [],
      hasApiKey: true,
    }
  )
  assert.equal(next.apiKey, "")
  assert.deepEqual(changes(model, next, false).patch, {
    model: "new",
    apiBase: "https://b.test",
    apiKeyMode: "provider",
    providerId: "a",
  })
  assert.equal(applyPreset(next).providerId, "")
})
test("向量核心字段变化才要求确认", () => {
  for (const edit of [
    { dimension: "512" },
    { provider: "b" },
    { model: "b" },
    { apiBase: "https://b.test" },
  ])
    assert.ok(changes(model, { ...original, ...edit }, true).risk)
  for (const edit of [
    { apiKey: "test" },
    { apiBase: "https://a.test/" },
    { dimension: "01024" },
  ])
    assert.equal(changes(model, { ...original, ...edit }, true).risk, false)
})
test("拒绝越界维度、温度及带凭据的地址", () => {
  for (const dimension of ["", "0", "65537", "1.5"])
    assert.ok(errors({ ...original, dimension }, true).dimension)
  for (const temperature of ["-1", "2.1"])
    assert.ok(errors({ ...original, temperature }, false).temperature)
  for (const apiBase of [
    "https://user@example.com",
    "https://example.com?key=test",
    "file:///tmp",
  ])
    assert.ok(errors({ ...original, apiBase }, false).apiBase)
})
test("重启期间展示已保存的模型，绝不保留手填密钥", () => {
  const result = savedModel(
    model,
    { ...original, apiKey: "sample", model: "next", dimension: "32" },
    true
  )
  assert.equal(result.model, "next")
  assert.equal(result.dimension, 32)
  assert.equal(JSON.stringify(result).includes("sample"), false)
  assert.equal("apiKey" in result, false)
})
