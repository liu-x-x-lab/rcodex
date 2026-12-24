import test from "node:test"
import assert from "node:assert/strict"
import { mediaBlocks, limited } from "../src/lib/inline-media.ts"
test("原位合并、句内底聚、去重和上限", () => {
  assert.deepEqual(
    mediaBlocks(
      "![图](a.jpg)\n[b](b.gif)\n对比 [A](./a.jpg) 和 [C](file:///x/c.png?size=2)"
    ),
    [
      ["a.jpg", "b.gif"],
      "对比 [a.jpg](<./a.jpg>) 和 [c.png](<file:///x/c.png>)",
      ["file:///x/c.png"],
    ]
  )
  assert.equal(
    mediaBlocks(
      Array.from({ length: 15 }, (_, i) => "[x](" + i + ".png)").join("\n")
    )[0].length,
    12
  )
})
test("保护代码、流式半截、外链、SVG", () => {
  const s =
    "`[a](b.png)`\n~~~\n![a](b.jpg)\n~~~\n[a](a.svg) [a](https://a/b.png) [a](data:a.png) ![a](b.jpg"
  assert.deepEqual(mediaBlocks(s), [s])
})
test("最多四个任务，取消不抢占名额", async () => {
  let peak = 0,
    count = 0
  const jobs = Array.from({ length: 10 }, (_, i) => {
    const c = new AbortController()
    const job = limited(c.signal, async () => {
      peak = Math.max(++count, peak)
      await new Promise((r) => setTimeout(r, 5))
      count--
    })
    if (i === 6) c.abort()
    return job
  })
  const results = await Promise.allSettled(jobs)
  assert.equal(peak, 4)
  assert.equal(results.filter((x) => x.status === "rejected").length, 1)
})

import { loadPicture } from "../src/lib/inline-image-loader.ts"
import { saveStoredToken } from "../src/lib/gateway-api.ts"
import {
  selectRemoteNode,
  LOCAL_NODE_ID,
} from "../src/lib/remote-node-selection.ts"
test("群外引用只带票据，缩略图与原图隔离，认证与节点变更淘汰缓存", async (t) => {
  const calls: URL[] = []
  t.mock.method(globalThis, "fetch", async (path: string) => {
    const url = new URL(path, "http://localhost")
    calls.push(url)
    if (url.pathname.endsWith("/resolve"))
      return Response.json({ file: { fileToken: "test-reference" } })
    return new Response(new Blob(["test"], { type: "image/webp" }), {
      headers: {
        "X-Image-Original-Bytes": "600000",
        "X-Image-Original-Mime": "image/gif",
        "X-Image-Variant": url.searchParams.has("variant")
          ? "thumb"
          : "original",
      },
    })
  })
  const read = (w: number) =>
    loadPicture(
      { group: "g" },
      "file:///a.gif",
      w,
      new AbortController().signal
    )
  const img = await read(360)
  assert.ok(img.gif && img.thumb)
  assert.equal(calls[1].searchParams.get("fileToken"), "test-reference")
  assert.equal(calls[1].searchParams.get("path"), null)
  assert.equal(calls[1].searchParams.get("w"), "360")
  await read(360)
  assert.equal(calls.length, 2)
  assert.equal((await read(0)).thumb, false)
  saveStoredToken("")
  await read(360)
  selectRemoteNode("other")
  selectRemoteNode(LOCAL_NODE_ID)
  await read(360)
  assert.equal(calls.length, 8)
  await assert.rejects(
    loadPicture(
      { group: "g", session: "s" },
      ".rcodex/generated-images/other/a.png",
      720,
      new AbortController().signal
    )
  )
  assert.equal(calls.length, 8)
})
