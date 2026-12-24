import assert from "node:assert/strict"
import test from "node:test"
import {
  authorizeWorkspaceSelection,
  isAbsoluteWorkspacePath,
  isPathCoveredByRoots,
} from "../src/lib/workspace-root-coverage.ts"

test("POSIX 根与子目录按路径段匹配，保留大小写及合法的反斜杠", () => {
  const roots = ["/projects/app/"]
  assert.equal(isPathCoveredByRoots("/projects/app", roots), true)
  assert.equal(isPathCoveredByRoots("/projects/app//src/", roots), true)
  assert.equal(isPathCoveredByRoots("/projects/application", roots), false)
  assert.equal(isPathCoveredByRoots("/projects/App", roots), false)
  assert.equal(isPathCoveredByRoots("/projects/app\\other", roots), false)
  assert.equal(isPathCoveredByRoots("/projects/app/../private", roots), false)
  assert.equal(isPathCoveredByRoots("/etc", ["/"]), true)
  assert.equal(isPathCoveredByRoots("/", []), false)
  assert.equal(isPathCoveredByRoots("/projects/app ", roots), false)
  assert.equal(
    isPathCoveredByRoots("/projects/app /src", ["/projects/app "]),
    true
  )
})

test("跨平台盘符与 UNC 共享均独立于 POSIX 根", () => {
  assert.equal(isPathCoveredByRoots("C:\\Src\\app", ["c:/SRC/"]), true)
  assert.equal(isPathCoveredByRoots("C:\\Src", ["C:\\"]), true)
  assert.equal(isPathCoveredByRoots("D:/Src", ["C:/", "/"]), false)
  assert.equal(
    isPathCoveredByRoots("\\\\Server\\Share\\Work", ["//server/share"]),
    true
  )
  assert.equal(
    isPathCoveredByRoots("//server/share2/work", ["//server/share", "/"]),
    false
  )
  assert.equal(
    isPathCoveredByRoots("//other/share/work", ["//server/share"]),
    false
  )
  assert.equal(isPathCoveredByRoots("C:/Src2", ["c:/src"]), false)
})

test("允许输入绝对路径，拒绝相对路径、盘符相对路径及空值", () => {
  for (const path of [
    "/",
    "/home/user",
    "C:\\",
    "//host/share",
    "\\\\host\\share\\dir",
  ]) {
    assert.equal(isAbsoluteWorkspacePath(path), true)
  }
  for (const path of ["", "project", "./src", "C:src", "\\src", "/a\0b"]) {
    assert.equal(isAbsoluteWorkspacePath(path), false)
    assert.equal(isPathCoveredByRoots(path, ["/"]), false)
  }
})

test("选中已授权当前目录、子目录或外部父目录下的授权根直接返回", async () => {
  const unexpectedPost = () => {
    throw new Error("unexpected POST")
  }
  for (const input of [
    { currentPath: "/a", target: "/a", isWithinAllowedRoots: true, roots: [] },
    {
      currentPath: "/a",
      target: "/a/b",
      isWithinAllowedRoots: true,
      roots: [],
    },
    {
      currentPath: "/a",
      target: "/a/b",
      isWithinAllowedRoots: false,
      roots: ["/a/b"],
    },
    { currentPath: "/a", target: "/a/b", roots: ["/a"] },
  ]) {
    const result = await authorizeWorkspaceSelection(input, unexpectedPost)
    assert.deepEqual(result, {
      path: input.target,
      roots: input.roots,
      added: false,
    })
  }
})

test("当前页的明确未授权状态和同前缀兄弟目录都触发一次 POST", async () => {
  for (const input of [
    { currentPath: "/a", target: "/a", roots: ["/a"] },
    { currentPath: "/a", target: "/a/b", roots: ["/a"] },
    { currentPath: "/", target: "/apps", roots: ["/app"] },
    { currentPath: "/", target: "/app ", roots: ["/app"] },
  ]) {
    const calls: string[] = []
    const result = await authorizeWorkspaceSelection(
      { ...input, isWithinAllowedRoots: false },
      async (path) => {
        calls.push(path)
        return { path: "/canonical", roots: ["/updated", "/canonical"] }
      }
    )
    assert.deepEqual(calls, [input.target])
    assert.deepEqual(result, {
      path: "/canonical",
      roots: ["/updated", "/canonical"],
      added: true,
    })
  }
})

test("老响应缺少根清单时保留原根，授权失败向上抛出并保留输入", async () => {
  const input = { currentPath: "/other", target: "/other", roots: ["/app"] }
  const result = await authorizeWorkspaceSelection(input, async () => ({
    path: "",
  }))
  assert.deepEqual(result, {
    path: "/other",
    roots: ["/app", "/other"],
    added: true,
  })
  await assert.rejects(
    authorizeWorkspaceSelection(input, async () => {
      throw new Error("denied")
    }),
    /denied/
  )
  assert.deepEqual(input.roots, ["/app"])
})
