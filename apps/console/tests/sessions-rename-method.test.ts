import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const SESSIONS_API_PATH = path.resolve(
  import.meta.dirname,
  "../src/lib/sessions-api.ts",
)

test("sessionsApi.rename 使用 PATCH /sessions/:id/display-name 对齐后端路由", () => {
  const source = fs.readFileSync(SESSIONS_API_PATH, "utf8")
  const renameBlock = source.match(
    /rename:\s*\(sessionId:\s*string,\s*displayName:\s*string\)\s*=>[\s\S]*?body:\s*JSON\.stringify\(\{\s*displayName\s*\}\),[\s\S]*?\)/,
  )
  assert.ok(renameBlock, "未找到 sessionsApi.rename 定义")
  assert.match(renameBlock[0], /\/sessions\/\$\{encodeURIComponent\(sessionId\)\}\/display-name/)
  assert.match(renameBlock[0], /method:\s*"PATCH"/)
})
