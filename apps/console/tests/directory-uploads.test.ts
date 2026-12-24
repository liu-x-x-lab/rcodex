import { strict as assert } from "node:assert"
import test from "node:test"
import { DirectoryUploads, copyName } from "../src/lib/directory-uploads.ts"
import { GatewayApiError, uploadDirectoryFile } from "../src/lib/gateway-api.ts"

test("同名只按明确冲突改名，断线仅人工重试失败项，保留原目录及成功项", async () => {
  const sent: string[] = []
  const q = new DirectoryUploads(
    [new File([], "报告.txt"), new File([], ".env")],
    "资料",
    "workspace",
    "工作区",
    async (item) => {
      sent.push(item.path + "/" + item.name)
      item.onProgress(1)
      if (sent.length === 1)
        throw new GatewayApiError("同名", 409, "file_exists")
      if (sent.length === 3) throw new TypeError("连接断开")
      return { name: item.name, relativePath: sent.at(-1)! }
    }
  )
  await q.run(() => {})
  assert.equal(q.items[0].result, "资料/报告 (1).txt")
  assert.equal(q.items[1].error, "连接断开")
  await q.run(() => {}, true)
  assert.deepEqual(sent, [
    "资料/报告.txt",
    "资料/报告 (1).txt",
    "资料/.env",
    "资料/.env",
  ])
  assert.equal(copyName(".env", 1), ".env (1)")
})

test("单项取消、剩余取消及重复点击不并发重发", async () => {
  let count = 0
  const q = new DirectoryUploads(
    ["a", "b", "c"].map((n) => new File([], n)),
    "",
    "workspace",
    "",
    ({ signal }) => {
      count++
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason))
      )
    }
  )
  const started = q.run(() => {})
  await q.run(() => {})
  q.items[0].controller.abort()
  await Promise.resolve()
  assert.equal(count, 2)
  q.cancel()
  await started
  assert.ok(q.items.every((i) => !i.pending && !i.result && !i.error))
  assert.equal(count, 2)
})

test("超限文件在网络请求前拒绝", async () => {
  const file = new File([new Uint8Array(16 * 1024 * 1024 + 1)], "large")
  await assert.rejects(
    uploadDirectoryFile(
      "/filesystem/workspace/upload",
      {},
      {
        name: file.name,
        file,
        path: "",
        signal: new AbortController().signal,
        onProgress: () => {},
      }
    ),
    /16 MiB/
  )
})
