import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(SCRIPT_DIR, "..")
const TESTS_DIR = path.join(CONSOLE_ROOT, "tests")
const TEST_FILE_RE = /\.test\.tsx?$/

function parseFilter(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--filter" && argv[i + 1]) {
      return argv[i + 1].trim()
    }
    if (arg.startsWith("--filter=")) {
      return arg.slice("--filter=".length).trim()
    }
  }
  return ""
}

export function discoverTestFiles(filter = "") {
  const normalizedFilter = filter.toLowerCase()
  return readdirSync(TESTS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && TEST_FILE_RE.test(entry.name))
    .map((entry) => path.posix.join("tests", entry.name))
    .filter((file) => !normalizedFilter || file.toLowerCase().includes(normalizedFilter))
    .sort()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const filter = parseFilter(process.argv.slice(2))
  const files = discoverTestFiles(filter)
  if (files.length === 0) {
    console.error(filter ? `未匹配到测试文件: --filter=${filter}` : "tests/ 目录下未发现 *.test.{ts,tsx} 文件")
    process.exit(1)
  }
  const startedAt = Date.now()
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--test", ...files],
    {
      cwd: CONSOLE_ROOT,
      stdio: "inherit",
    }
  )
  const elapsedMs = Date.now() - startedAt
  console.log(`\n[run-tests] files=${files.length} elapsed=${(elapsedMs / 1000).toFixed(2)}s exit=${result.status ?? 1}`)
  process.exit(result.status ?? 1)
}
