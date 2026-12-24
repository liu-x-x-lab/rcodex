import assert from "node:assert/strict"
import test from "node:test"
import { FirstTurnDraft } from "../src/lib/session-first-turn.ts"

const files = [new File(["1"], "a.png"), new File(["2"], "b.png")]
function fixture() {
  const calls: string[] = []
  const ids = new Set<string>()
  let fail = true
  const api = {
    async create(input) {
      calls.push("create")
      if (input.deferFirstTurn) {
        assert.equal(input.prompt, "")
        assert.ok(input.clientRequestId && input.hasAttachments)
        ids.add(input.clientRequestId)
      }
      return { session: { id: "s", pendingFirstTurn: input.deferFirstTurn } }
    },
    async uploadAttachments(id, [file]) {
      calls.push(file.name)
      if (fail && file === files[1]) {
        fail = false
        throw Error("upload")
      }
      return [file.name]
    },
    async sendTurn(id, prompt, steer, attachments) {
      calls.push("send:" + prompt)
      assert.deepEqual(
        attachments,
        files.slice(0, attachments.length).map((f) => f.name)
      )
    },
    async remove(id) {
      calls.push("remove:" + id)
    },
    async get() {
      return { session: { id: "s", pendingFirstTurn: false } }
    },
  }
  return { api, calls, ids }
}

test("纯图失败补传、单飞且首轮没有占位文字", async () => {
  const { api, calls, ids } = fixture()
  const d = new FirstTurnDraft()
  const submit = () => d.submit(api, { prompt: "" }, files, () => {})
  const first = submit()
  assert.equal(await submit(), undefined)
  await assert.rejects(first)
  assert.equal(await submit(), "s")
  d.abandon(api)
  assert.deepEqual(calls, [
    "create",
    "a.png",
    "b.png",
    "create",
    "b.png",
    "send:",
  ])
  assert.equal(ids.size, 1)
})
test("放弃只删除未激活草稿，纯文字仍只发一次", async () => {
  const { api, calls } = fixture()
  const d = new FirstTurnDraft()
  await assert.rejects(d.submit(api, { prompt: "正文" }, files, () => {}))
  d.abandon(api)
  assert.equal(calls.at(-1), "remove:s")
  calls.length = 0
  await new FirstTurnDraft().submit(api, { prompt: "正文" }, [], () => {})
  assert.deepEqual(calls, ["create"])
})
test("图文首轮回包丢失时确认已激活，不重发或误删", async () => {
  const { api, calls } = fixture()
  api.sendTurn = async (_, text) => {
    calls.push(text)
    throw Error("timeout")
  }
  const d = new FirstTurnDraft()
  const submit = () => d.submit(api, { prompt: "正文" }, [files[0]], () => {})
  await assert.rejects(submit())
  assert.equal(await submit(), "s")
  d.abandon(api)
  await Promise.resolve()
  assert.deepEqual(calls, ["create", "a.png", "正文"])
})
