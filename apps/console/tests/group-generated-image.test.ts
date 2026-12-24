import test from "node:test"
import assert from "node:assert/strict"
import {
  groupGeneratedPath,
  loadGroupGeneratedImage,
} from "../src/lib/group-generated-image.ts"
import { gatewayApi, GatewayApiError } from "../src/lib/gateway-api.ts"
import {
  selectRemoteNode,
  LOCAL_NODE_ID,
} from "../src/lib/remote-node-selection.ts"

const hash = "a".repeat(64)
const path = `.rcodex/generated-images/s-1/${hash}.png`
test("消息元数据与生成图目录严格匹配，不接受任意路径或跨会话图片", () => {
  for (const value of [path, "./" + path])
    assert.equal(groupGeneratedPath(value, "s-1"), path)
  for (const name of ["run-1-frame.05-0123456789.jpeg", "a-b-abcdef0123.png"]) {
    const collected = path.replace(hash + ".png", name)
    assert.equal(groupGeneratedPath(collected, "s-1"), collected)
    assert.equal(groupGeneratedPath(collected, "s-2"), null)
  }
  for (const id of ["", null, "s-2", "../s-1", {}, "s-1/.."])
    assert.equal(groupGeneratedPath(path, id), null)
  for (const value of [
    "../" + path,
    "/" + path,
    "file:///" + path,
    path + "?x",
    path + "#a",
    path + ".html",
    path.replace(hash, "..%2Fa"),
    path.replace(hash, "../" + hash),
    path.replace(hash, "ab"),
    path.replace(hash, "a-b-00000"),
    path.replace(hash, "a/b-abc-0123456789"),
    path.replace(hash, "a".repeat(81) + "-b-0123456789"),
  ])
    assert.equal(groupGeneratedPath(value, "s-1"), null)
})
test("会话 404 仅回查本群工作区，缓存跨群隔离，403 不回退", async (t) => {
  const calls: string[] = []
  const signal = new AbortController().signal
  let status = 404
  t.mock.method(gatewayApi, "fetchBotGroupImage", async () => {
    throw new GatewayApiError("missing", status)
  })
  t.mock.method(
    gatewayApi,
    "downloadBotGroupFile",
    async (group: string, scope: string, file: string) => {
      assert.equal(scope, "workspace")
      assert.equal(file, path)
      calls.push(group)
      return new Blob(["image"], { type: "image/png" })
    }
  )
  for (const group of ["g1", "g1", "g2"])
    await loadGroupGeneratedImage(group, "s-1", path, signal)
  status = 403
  await assert.rejects(
    loadGroupGeneratedImage("g3", "s-1", path, signal),
    /missing/
  )
  assert.deepEqual(calls, ["g1", "g2"])
})
test("切节点和取消后丢弃旧回包，错误响应不缓存", async (t) => {
  t.after(() => selectRemoteNode(LOCAL_NODE_ID))
  const controller = new AbortController()
  const pending = Promise.withResolvers<Blob>()
  t.mock.method(gatewayApi, "fetchBotGroupImage", () => pending.promise)
  const request = loadGroupGeneratedImage(
    "late",
    "s-1",
    path,
    controller.signal
  )
  selectRemoteNode("other")
  pending.resolve(new Blob(["old"], { type: "image/png" }))
  await assert.rejects(request, { name: "AbortError" })
  controller.abort()
  await assert.rejects(
    loadGroupGeneratedImage("late", "s-1", path, controller.signal),
    { name: "AbortError" }
  )
})
