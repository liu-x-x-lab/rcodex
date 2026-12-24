import test from "node:test"
import assert from "node:assert/strict"
import { failedList, initialList, loadedList } from "../src/lib/list-snapshot.ts"
import { updateHost, updateMessage } from "../src/lib/update-diagnostic.ts"

for (const cause of ["请求超时", "HTTP 500"]) {
  test(cause + " 不误报空列表，不清空同范围缓存", () => {
    const error = new Error(cause)
    const first = failedList(initialList(), "", error)
    assert.equal(first.hasLoadedOnce, false)
    assert.match(first.loadError, /未能获取列表/)
    const data = ["原始结果"]
    const cached = failedList(loadedList("a", data), "a", error)
    assert.equal(cached.lastGoodData, data)
    assert.match(cached.loadError, /上次同步/)
    assert.equal(failedList(cached, "b", error).lastGoodData.length, 0)
    assert.match(failedList(loadedList("", []), "", error).loadError, /未能获取列表/)
    assert.equal(loadedList("b", []).loadError, "")
  })
}
test("更新诊断仅展示域名和可读原因", () => {
  assert.equal(updateHost("https://user:pass@example.org/path?token=secret"), "example.org")
  assert.equal(updateMessage("安全证书校验失败"), "安全证书校验失败")
  assert.match(updateMessage("TypeError: fetch failed"), /无法连接/)
  assert.match(updateMessage("UND_ERR_CONNECT_TIMEOUT"), /超时/)
})
