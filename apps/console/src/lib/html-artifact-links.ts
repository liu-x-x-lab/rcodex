export interface HtmlArtifactLink {
  href: string
  label: string
  fileName: string
  displayPath: string
}

const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
const MARKDOWN_LINK_RE = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const EXTERNAL_URL_RE = /^(https?:|mailto:|tel:|javascript:|vbscript:|data:|#)/i

const DELIVERABLE_SUBDIRS = new Set(["workspace", "deliverables", "attachments"])

const BUILD_OR_DEPENDENCY_SEGMENTS = new Set([
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "node_modules",
  ".next",
  ".nuxt",
  ".vite",
  ".turbo",
  ".cache",
  ".git",
  ".svelte-kit",
  ".astro",
  ".output",
  "playwright-report",
  "test-results",
  "vendor",
  "pods",
])

const REPO_OR_SOURCE_SEGMENTS = new Set([
  "_worktrees",
  "apps",
  "services",
  "clients",
  "packages",
  "src",
  "public",
  "static",
  "templates",
  "docs",
  "deploy",
  "scripts",
  "tests",
  "test",
  "e2e",
])

function stripLinkLocationSuffix(pathOrHref: string): string {
  return pathOrHref.trim().replace(/[#?].*$/, "").replace(/:\d+(?::\d+)?$/, "")
}

/** 判断文件名或路径是否为 HTML 视觉稿（自动忽略 #L 行号与 ? 查询参数）。 */
export function isHtmlFileName(nameOrPath: string): boolean {
  const clean = stripLinkLocationSuffix(nameOrPath).toLowerCase()
  return clean.endsWith(".html") || clean.endsWith(".htm")
}

function normalizeDisplayPath(rawHref: string): string {
  const clean = stripLinkLocationSuffix(rawHref).replace(/^file:\/\//i, "")
  const segments = clean.split(/[\\/]/).filter(Boolean)
  if (segments.length <= 2) return segments.join("/")
  return segments.slice(-2).join("/")
}

function hasAnySegment(segments: string[], targetSet: Set<string>): boolean {
  return segments.some((seg) => targetSet.has(seg))
}

/**
 * 判定 HTML 链接是否属于可渲染交互稿卡片的交付文件：
 * - 显式交付目录（`botgroups/<groupId>/workspace|deliverables|attachments/`、相对 `deliverables/`、`workspace/`）放行，但仍排除其中的构建/依赖目录；
 * - 非交付目录排除构建产物目录（`dist/`、`build/`、`node_modules/` 等）、源码/工作树目录（`_worktrees/`、`apps/`、`services/`、`src/` 等）以及孤立 `index.html`。
 */
export function isEligibleHtmlArtifactHref(rawHref: string): boolean {
  const clean = stripLinkLocationSuffix(rawHref)
  if (!clean || EXTERNAL_URL_RE.test(clean) || !isHtmlFileName(clean)) return false

  const normalized = clean
    .replace(/^file:\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .toLowerCase()
  const segments = normalized
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== ".")
  if (segments.length === 0) return false

  // 1. 协作群独立交付目录（注意跳过 _worktrees 代码工作树）
  for (let i = 0; i <= segments.length - 4; i += 1) {
    if (
      segments[i] === "botgroups" &&
      segments[i + 1] !== "_worktrees" &&
      DELIVERABLE_SUBDIRS.has(segments[i + 2]!)
    ) {
      const subSegments = segments.slice(i + 3)
      return !hasAnySegment(subSegments, BUILD_OR_DEPENDENCY_SEGMENTS)
    }
  }

  // 2. 相对交付路径（如 deliverables/...、workspace/...）或独立 deliverables/ 子树
  if (segments[0] === "deliverables" || segments[0] === "workspace") {
    return !hasAnySegment(segments.slice(1), BUILD_OR_DEPENDENCY_SEGMENTS)
  }
  const deliverablesIdx = segments.indexOf("deliverables")
  if (deliverablesIdx > 0) {
    const prefixSegments = segments.slice(0, deliverablesIdx)
    const subSegments = segments.slice(deliverablesIdx + 1)
    if (
      !hasAnySegment(prefixSegments, BUILD_OR_DEPENDENCY_SEGMENTS) &&
      !hasAnySegment(prefixSegments, REPO_OR_SOURCE_SEGMENTS)
    ) {
      return !hasAnySegment(subSegments, BUILD_OR_DEPENDENCY_SEGMENTS)
    }
  }

  // 3. 非交付目录：拦截构建/依赖/源码路径及通用入口 index.html
  if (
    hasAnySegment(segments, BUILD_OR_DEPENDENCY_SEGMENTS) ||
    hasAnySegment(segments, REPO_OR_SOURCE_SEGMENTS)
  ) {
    return false
  }
  const fileName = segments[segments.length - 1] ?? ""
  if (fileName === "index.html" || fileName === "index.htm") {
    return false
  }
  return true
}

/**
 * 从消息 Markdown 中提取指向本地单文件 .html / .htm 视觉稿的链接（去重、跳过代码块示例并过滤工程构建/源码 HTML）。
 */
export function extractHtmlArtifactLinks(markdown: string): HtmlArtifactLink[] {
  if (!markdown || !markdown.toLowerCase().includes(".htm")) return []
  const stripped = markdown.replace(FENCED_CODE_BLOCK_RE, " ")
  const results: HtmlArtifactLink[] = []
  const seen = new Set<string>()

  for (const match of stripped.matchAll(MARKDOWN_LINK_RE)) {
    const rawLabel = (match[1] ?? "").trim()
    const rawHref = (match[2] ?? "").trim().replace(/^<|>$/g, "")
    if (!isEligibleHtmlArtifactHref(rawHref)) continue

    const cleanHref = stripLinkLocationSuffix(rawHref)
    const dedupKey = cleanHref.toLowerCase()
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)

    const baseName = cleanHref.split(/[\\/]/).pop() || rawLabel || "preview.html"
    results.push({
      href: rawHref,
      label: rawLabel && !rawLabel.includes("/") && !rawLabel.includes("\\") ? rawLabel : baseName,
      fileName: baseName,
      displayPath: normalizeDisplayPath(rawHref),
    })
    if (results.length >= 4) break
  }

  return results
}
