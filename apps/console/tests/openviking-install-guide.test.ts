import test from "node:test"
import assert from "node:assert/strict"
import {
  buildInstallGuide,
  generateAccessKey,
  type InstallOptions,
} from "../src/lib/openviking-install-guide.ts"

const chat = {
  baseUrl: "http://localhost:8800/v1",
  model: "chat",
  apiKey: "secret-value",
}
const defaults: InstallOptions = {
  method: "run",
  port: "4021",
  key: generateAccessKey(),
  image: "registry.example/ov:v1",
  chat,
  embedding: { baseUrl: "https://example.com/v1", model: "embed" },
}

test("访问密钥独立且不复用", () => {
  assert.match(defaults.key, /^[a-f0-9]{64}$/)
  assert.notEqual(defaults.key, generateAccessKey())
})
for (const method of ["run", "compose", "uv", "pip"] as const) {
  test(method + " 本机监听与密钥隔离", () => {
    const result = buildInstallGuide({ ...defaults, method })
    assert.ok(!("error" in result))
    const config = JSON.parse(result.config)
    assert.equal(result.baseUrl, "http://127.0.0.1:4021")
    assert.equal(config.server.root_api_key, defaults.key)
    assert.ok(!result.command.includes(defaults.key))
    assert.ok(!result.config.includes(chat.apiKey))
    for (const model of [config.vlm, config.embedding.dense])
      assert.equal(model.api_key, "<替换为你的模型 API Key>")
    assert.equal(config.embedding.dense.api_base, defaults.embedding.baseUrl)
    if (method === "run" || method === "compose") {
      assert.equal(config.vlm.api_base, "http://host.docker.internal:8800/v1")
      assert.equal(config.server.port, 1933)
      for (const part of [
        "127.0.0.1:4021:1933",
        "host.docker.internal:host-gateway",
        ...(method === "run"
          ? ['-v "$PWD/ov.conf:/app/ov.conf:ro"', '-v "$PWD/ov-data:/app/data"']
          : ["- ./ov.conf:/app/ov.conf:ro", "- ./ov-data:/app/data"]),
        defaults.image,
      ])
        assert.ok(result.command.includes(part))
    } else {
      assert.equal(config.vlm.api_base, chat.baseUrl)
      assert.equal(config.server.host, "127.0.0.1")
      assert.equal(config.server.port, 4021)
      assert.match(
        result.command,
        /OPENVIKING_CONFIG_FILE=.\/ov.conf .* --host 127.0.0.1 --port 4021/
      )
    }
  })
}
test("参数边界及地址校验", () => {
  for (const port of ["1023", "65536", "1e4", "5000;id", ""])
    assert.ok("error" in buildInstallGuide({ ...defaults, port }))
  for (const port of ["1024", "65535"])
    assert.ok("config" in buildInstallGuide({ ...defaults, port }))
  for (const image of ["--privileged", "image;id", "a\nb", "a b", "$(id)"])
    assert.ok("error" in buildInstallGuide({ ...defaults, image }))
  for (const baseUrl of [
    "https://a:b@test.org",
    "file:///etc",
    "https://example.com?key=secret",
  ])
    assert.ok(
      "error" in buildInstallGuide({ ...defaults, chat: { ...chat, baseUrl } })
    )
})
