import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { discoverTestFiles } from "../scripts/run-tests.mjs"

const CONSOLE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const TESTS_DIR = path.join(CONSOLE_ROOT, "tests")

function collectTestFilesOnDisk(dir: string, relPrefix = "tests"): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      // e2e/ 下的浏览器烟测由独立命令执行，不混入快速单测自动发现。
      if (entry.name === "e2e") continue
      results.push(...collectTestFilesOnDisk(path.join(dir, entry.name), path.posix.join(relPrefix, entry.name)))
      continue
    }
    if (/\.test\.tsx?$/.test(entry.name)) {
      results.push(path.posix.join(relPrefix, entry.name))
    }
  }
  return results.sort()
}

test("run-tests.mjs 完整覆盖 tests/ 下所有非 e2e *.test.{ts,tsx} 文件且支持 --filter", () => {
  const onDisk = collectTestFilesOnDisk(TESTS_DIR)
  const discovered = discoverTestFiles()
  assert.deepEqual(discovered, onDisk)
  assert.ok(discovered.length >= 90)
  const filtered = discoverTestFiles("test-autodiscovery")
  assert.deepEqual(filtered, ["tests/test-autodiscovery.test.ts"])
})
