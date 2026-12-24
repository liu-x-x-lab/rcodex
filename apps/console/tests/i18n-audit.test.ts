import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { usageProviderLabel } from "../src/lib/usage-labels.ts"
import { EN_EXACT_MESSAGES, EN_PATTERN_RULES, translateConsoleText } from "../src/lib/i18n-en.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")
const CJK_RE = /[\u4e00-\u9fff]/

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "delete",
  "void",
  "typeof",
  "in",
  "instanceof",
  "new",
  "await",
  "yield",
  "else",
  "do",
])

/** 仅允许保留中文的语言切换标识文案（不随界面语言切换被翻译掉）。 */
const ALLOWED_LOCALE_TOGGLE_STRINGS = new Set(["中文", "Switch to 中文", "切换为 English"])

/** 动态模板中嵌套可选文本片段的白名单（其自身为空或由外层条件拼接，外层模板已覆盖翻译）。 */
const ALLOWED_INNER_FRAGMENTS: Record<string, string[]> = {
  "components/entity-files-sheet.tsx": ["${...} 项${...}"],
  "components/provider-account-panels.tsx": ["官方账号已登录${...}"],
  "components/session-subagents-panel.tsx": [
    "运行中 ${...} / ",
    "协作子 Agent（${...}共${...}${...}）",
    "执行步骤（${...}） ${...}",
  ],
  "components/system-components-panel.tsx": ["已连接${...}"],
  "components/system-extras-panels.tsx": ["正在下载更新…${...}"],
  "components/target-schedules-panel.tsx": [
    "为${...}「${...}」新建定时任务",
    "到达计划时间后自动触发执行，结果会写入${...}并按需推送通知。",
  ],
  "lib/sessions-api.ts": ["审批结果（${...}）：${...}"],
  "views/memory-view.tsx": ["待审${...}", "异常${...}", "回收站${...}", "历史累计${...}"],
  "views/providers-view.tsx": [
    "当前仍有${...}可继续会话正在使用「${...}」。强制删除后历史记录仍会保留，但继续对话前需切换其他模型源。",
  ],
  "components/usage-charts.tsx": ["一", "二", "三", "四", "五", "六", "日"],
  "views/sessions-view.tsx": [
    "任务清单${...}",
    "加载更多（已显示 ${...} /${...}${...} ）",
    "${...}– ${...}/ ${...} 行",
  ],
  "views/taskbots-view.tsx": ["技能卡片${...}"],
  "components/taskbot-model-groups-panel.tsx": [
    "，其中 ${...} 个运行中，当前输出不会中断，将在下一轮生效。",
    "保存后将同步更新组内 ${...}${...} 个智能体 ${...}",
  ],
  "components/workspace-git-sheet.tsx": ["${...}– ${...} /${...} 行"],
}

interface ExtractedItem {
  kind: "string" | "template" | "jsxAttr" | "jsxText" | "jsxMerged" | "jsxMixedText"
  line: number
  text: string
  inEnglishBranch: boolean
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full))
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".test.tsx")
    ) {
      out.push(full)
    }
  }
  return out.sort()
}

function isIdentifierStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$"
}

function isIdentifierPart(ch: string): boolean {
  return isIdentifierStart(ch) || (ch >= "0" && ch <= "9")
}

/**
 * 精准扫描 TS/TSX 源码中的中文文本节点、属性、字符串字面量与模板字符串。
 * 模拟 `i18n.tsx` DOM 翻译桥规则：无子元素的 2~8 段文本节点合并匹配，其余逐段匹配。
 */
function scanSourceFile(code: string, isTsx: boolean): ExtractedItem[] {
  const items: ExtractedItem[] = []
  let i = 0
  let line = 1
  const n = code.length

  interface StackFrame {
    mode: "js" | "jsxTag" | "jsxChildren" | "jsxExpr"
    braceDepth: number
    parts?: Array<{ isExpr: boolean; line: number; text: string }>
    hasChildTag?: boolean
    inEnglishBranch?: boolean
  }

  const stack: StackFrame[] = [{ mode: "js", braceDepth: 0 }]
  let canStartRegex = true

  const top = () => stack[stack.length - 1]!
  const advance = (cnt = 1) => {
    for (let k = 0; k < cnt; k += 1) {
      if (code[i] === "\n") line += 1
      i += 1
    }
  }

  /** 向前回溯窗口检测是否处于 `isEnglish ? <en> : <zh>` 的 else 分支内（确保英文分支出现中文仍会被拦截）。 */
  const isInsideEnglishTernary = (pos: number): boolean => {
    const snippet = code.slice(Math.max(0, pos - 1600), pos)
    const idx = snippet.lastIndexOf("isEnglish")
    if (idx < 0) return false
    const tail = snippet.slice(idx)
    const qIdx = tail.indexOf("?")
    if (!/\bisEnglish\b/.test(tail) || qIdx < 0) return false
    let parens = 0
    let braces = 0
    let brackets = 0
    let seenColon = false
    for (let k = qIdx + 1; k < tail.length; k += 1) {
      const ch = tail[k]
      if (ch === "(") parens += 1
      else if (ch === ")" && parens > 0) parens -= 1
      else if (ch === "{") braces += 1
      else if (ch === "}") {
        if (braces === 0) return false
        braces -= 1
      } else if (ch === "[") brackets += 1
      else if (ch === "]" && brackets > 0) brackets -= 1
      else if (ch === ":" && parens === 0 && braces === 0 && brackets === 0) {
        seenColon = true
      }
    }
    return seenColon
  }

  const readQuoted = (quote: string): { val: string; line: number; startPos: number } => {
    const startLine = line
    const startPos = i
    advance()
    let val = ""
    while (i < n && code[i] !== quote) {
      if (code[i] === "\\") {
        const esc = code[i + 1]
        if (esc === "n") val += "\n"
        else if (esc === "t") val += "\t"
        else if (esc === "r") val += "\r"
        else val += esc ?? ""
        advance(2)
      } else {
        val += code[i]
        advance()
      }
    }
    if (i < n) advance()
    return { val, line: startLine, startPos }
  }

  const readRegex = () => {
    advance()
    let inClass = false
    while (i < n) {
      const ch = code[i]
      if (ch === "\\") {
        advance(2)
        continue
      }
      if (ch === "[") inClass = true
      else if (ch === "]") inClass = false
      else if (ch === "/" && !inClass) {
        advance()
        while (i < n && /[a-zA-Z]/.test(code[i] ?? "")) advance()
        return
      } else if (ch === "\n") {
        return
      }
      advance()
    }
  }

  const readTemplateLiteral = () => {
    const startLine = line
    const startPos = i
    advance()
    let raw = ""
    let hasExpr = false
    while (i < n && code[i] !== "`") {
      if (code[i] === "\\") {
        const esc = code[i + 1]
        raw += esc === "n" ? "\n" : esc === "t" ? "\t" : (esc ?? "")
        advance(2)
        continue
      }
      if (code[i] === "$" && code[i + 1] === "{") {
        hasExpr = true
        raw += "${...}"
        advance(2)
        let depth = 1
        let innerRegexOk = true
        while (i < n && depth > 0) {
          const ch = code[i]!
          const next = code[i + 1]
          if (ch === "/" && next === "/") {
            while (i < n && code[i] !== "\n") advance()
            continue
          }
          if (ch === "/" && next === "*") {
            advance(2)
            while (i < n && !(code[i] === "*" && code[i + 1] === "/")) advance()
            if (i < n) advance(2)
            continue
          }
          if (ch === "'" || ch === '"') {
            const q = readQuoted(ch)
            if (CJK_RE.test(q.val)) {
              items.push({
                kind: "string",
                line: q.line,
                text: q.val,
                inEnglishBranch: isInsideEnglishTernary(q.startPos),
              })
            }
            innerRegexOk = false
            continue
          }
          if (ch === "`") {
            readTemplateLiteral()
            innerRegexOk = false
            continue
          }
          if (ch === "/" && innerRegexOk) {
            readRegex()
            innerRegexOk = false
            continue
          }
          if (ch === "{") {
            depth += 1
            innerRegexOk = true
            advance()
            continue
          }
          if (ch === "}") {
            depth -= 1
            innerRegexOk = false
            advance()
            continue
          }
          if (isIdentifierStart(ch)) {
            let w = ""
            while (i < n && isIdentifierPart(code[i] ?? "")) {
              w += code[i]
              advance()
            }
            innerRegexOk = REGEX_PREV_KEYWORDS.has(w)
            continue
          }
          if (/\s/.test(ch)) {
            advance()
            continue
          }
          innerRegexOk = "=([,:;!?+-*%&|^~<>".includes(ch)
          advance()
        }
        continue
      }
      raw += code[i]
      advance()
    }
    if (i < n) advance()
    if (CJK_RE.test(raw)) {
      items.push({
        kind: hasExpr ? "template" : "string",
        line: startLine,
        text: raw,
        inEnglishBranch: isInsideEnglishTernary(startPos),
      })
    }
  }

  const looksLikeJsxStart = () => {
    if (!isTsx) return false
    const next = code[i + 1]
    if (next === ">" || next === "/") return true
    if (!next || !/[A-Za-z_$]/.test(next)) return false
    return canStartRegex
  }

  const flushJsxChildren = (ctx: StackFrame) => {
    if (!ctx.parts || ctx.parts.length === 0) return
    if (!ctx.hasChildTag && ctx.parts.length >= 2 && ctx.parts.length <= 8) {
      const merged = ctx.parts
        .map((p) => (p.isExpr ? "${...}" : p.text))
        .join("")
        .replace(/\s+/g, " ")
        .trim()
      if (CJK_RE.test(merged)) {
        items.push({
          kind: "jsxMerged",
          line: ctx.parts[0]!.line,
          text: merged,
          inEnglishBranch: Boolean(ctx.inEnglishBranch),
        })
        return
      }
    }
    for (const p of ctx.parts) {
      if (!p.isExpr) {
        const trimmed = p.text.replace(/\s+/g, " ").trim()
        if (trimmed && CJK_RE.test(trimmed)) {
          items.push({
            kind: ctx.hasChildTag ? "jsxMixedText" : "jsxText",
            line: p.line,
            text: trimmed,
            inEnglishBranch: Boolean(ctx.inEnglishBranch),
          })
        }
      }
    }
  }

  while (i < n) {
    const ctx = top()

    if (ctx.mode === "jsxChildren") {
      if (code[i] === "<") {
        if (code[i + 1] === "/") {
          flushJsxChildren(ctx)
          advance(2)
          while (i < n && code[i] !== ">") advance()
          if (i < n) advance()
          stack.pop()
          canStartRegex = false
          continue
        }
        ctx.hasChildTag = true
        const tagPos = i
        advance()
        if (code[i] === ">") {
          advance()
          stack.push({
            mode: "jsxChildren",
            braceDepth: 0,
            parts: [],
            hasChildTag: false,
            inEnglishBranch: ctx.inEnglishBranch || isInsideEnglishTernary(tagPos),
          })
        } else {
          while (i < n && /[A-Za-z0-9_$.]/.test(code[i] ?? "")) advance()
          stack.push({
            mode: "jsxTag",
            braceDepth: 0,
            inEnglishBranch: ctx.inEnglishBranch || isInsideEnglishTernary(tagPos),
          })
        }
        continue
      }
      if (code[i] === "{") {
        advance()
        if (code[i] === "/" && code[i + 1] === "*") {
          advance(2)
          while (i < n && !(code[i] === "*" && code[i + 1] === "/")) advance()
          if (i < n) advance(2)
          while (i < n && /\s/.test(code[i] ?? "")) advance()
          if (code[i] === "}") advance()
          continue
        }
        ctx.parts?.push({ isExpr: true, line, text: "" })
        stack.push({ mode: "jsxExpr", braceDepth: 1, inEnglishBranch: ctx.inEnglishBranch })
        canStartRegex = true
        continue
      }
      const startLine = line
      let txt = ""
      while (i < n && code[i] !== "<" && code[i] !== "{") {
        txt += code[i]
        advance()
      }
      if (txt.trim()) {
        ctx.parts?.push({ isExpr: false, line: startLine, text: txt })
      }
      continue
    }

    if (ctx.mode === "jsxTag") {
      const ch = code[i]!
      if (ch === "/" && code[i + 1] === ">") {
        advance(2)
        stack.pop()
        canStartRegex = false
        continue
      }
      if (ch === ">") {
        advance()
        ctx.mode = "jsxChildren"
        ctx.parts = []
        ctx.hasChildTag = false
        continue
      }
      if (ch === "'" || ch === '"') {
        const q = readQuoted(ch)
        if (CJK_RE.test(q.val)) {
          items.push({
            kind: "jsxAttr",
            line: q.line,
            text: q.val,
            inEnglishBranch: Boolean(ctx.inEnglishBranch) || isInsideEnglishTernary(q.startPos),
          })
        }
        continue
      }
      if (ch === "{") {
        advance()
        stack.push({ mode: "jsxExpr", braceDepth: 1, inEnglishBranch: ctx.inEnglishBranch })
        canStartRegex = true
        continue
      }
      if (ch === "/" && code[i + 1] === "/") {
        while (i < n && code[i] !== "\n") advance()
        continue
      }
      if (ch === "/" && code[i + 1] === "*") {
        advance(2)
        while (i < n && !(code[i] === "*" && code[i + 1] === "/")) advance()
        if (i < n) advance(2)
        continue
      }
      advance()
      continue
    }

    const ch = code[i]!
    const next = code[i + 1]

    if (ch === "/" && next === "/") {
      while (i < n && code[i] !== "\n") advance()
      continue
    }
    if (ch === "/" && next === "*") {
      advance(2)
      while (i < n && !(code[i] === "*" && code[i + 1] === "/")) advance()
      if (i < n) advance(2)
      continue
    }
    if (ch === "'" || ch === '"') {
      const q = readQuoted(ch)
      if (CJK_RE.test(q.val)) {
        items.push({
          kind: "string",
          line: q.line,
          text: q.val,
          inEnglishBranch: Boolean(ctx.inEnglishBranch) || isInsideEnglishTernary(q.startPos),
        })
      }
      canStartRegex = false
      continue
    }
    if (ch === "`") {
      readTemplateLiteral()
      canStartRegex = false
      continue
    }
    if (ch === "/" && canStartRegex) {
      readRegex()
      canStartRegex = false
      continue
    }
    if (ch === "<" && looksLikeJsxStart()) {
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s]!.mode === "jsxChildren") {
          stack[s]!.hasChildTag = true
          break
        }
        if (stack[s]!.mode !== "jsxExpr") break
      }
      const tagPos = i
      advance()
      if (code[i] === ">") {
        advance()
        stack.push({
          mode: "jsxChildren",
          braceDepth: 0,
          parts: [],
          hasChildTag: false,
          inEnglishBranch: Boolean(ctx.inEnglishBranch) || isInsideEnglishTernary(tagPos),
        })
      } else {
        while (i < n && /[A-Za-z0-9_$.]/.test(code[i] ?? "")) advance()
        stack.push({
          mode: "jsxTag",
          braceDepth: 0,
          inEnglishBranch: Boolean(ctx.inEnglishBranch) || isInsideEnglishTernary(tagPos),
        })
      }
      continue
    }
    if (ch === "{") {
      if (ctx.mode === "jsxExpr") ctx.braceDepth += 1
      canStartRegex = true
      advance()
      continue
    }
    if (ch === "}") {
      if (ctx.mode === "jsxExpr") {
        ctx.braceDepth -= 1
        if (ctx.braceDepth === 0) {
          stack.pop()
          advance()
          continue
        }
      }
      canStartRegex = false
      advance()
      continue
    }
    if (isIdentifierStart(ch)) {
      let w = ""
      while (i < n && isIdentifierPart(code[i] ?? "")) {
        w += code[i]
        advance()
      }
      canStartRegex = REGEX_PREV_KEYWORDS.has(w)
      continue
    }
    if (ch >= "0" && ch <= "9") {
      while (i < n && /[0-9._xXbBoOn]/.test(code[i] ?? "")) advance()
      canStartRegex = false
      continue
    }
    if (/\s/.test(ch)) {
      advance()
      continue
    }
    if (ch === ")" || ch === "]") {
      canStartRegex = false
    } else if (ch === "+" && next === "+") {
      advance(2)
      canStartRegex = false
      continue
    } else if (ch === "-" && next === "-") {
      advance(2)
      canStartRegex = false
      continue
    } else if (ch === "=" && next === ">") {
      advance(2)
      canStartRegex = true
      continue
    } else {
      canStartRegex = "=([,:;!?+-*%&|^~<>".includes(ch)
    }
    advance()
  }

  return items
}

function isTranslatedItem(relFile: string, item: ExtractedItem): boolean {
  if (ALLOWED_LOCALE_TOGGLE_STRINGS.has(item.text)) return true
  if (item.inEnglishBranch) return true
  if (ALLOWED_INNER_FRAGMENTS[relFile]?.includes(item.text)) return true

  const isTpl = item.kind === "template" || item.kind === "jsxMerged"
  if (!isTpl || !item.text.includes("${...}")) {
    const translated = translateConsoleText(item.text, "en")
    return translated !== item.text && !CJK_RE.test(translated)
  }

  const probeVariants = [
    item.text.replace(/\$\{\.\.\.\}/g, "12"),
    item.text.replace(/\$\{\.\.\.\}/g, "sample"),
    item.text.replace(/\$\{\.\.\.\}/g, ""),
  ]
  for (const probe of probeVariants) {
    const trimmed = probe.trim()
    if (!trimmed) continue
    const translated = translateConsoleText(trimmed, "en")
    if (translated !== trimmed && !CJK_RE.test(translated)) {
      return true
    }
  }
  return false
}

test("i18n-en exact dictionary keys have no leading/trailing whitespace and produce clean English", () => {
  for (const [key, value] of Object.entries(EN_EXACT_MESSAGES)) {
    assert.equal(key.trim(), key, `Exact dictionary key must not have leading/trailing whitespace: ${JSON.stringify(key)}`)
    assert.ok(value.trim().length > 0, `Translation value for ${JSON.stringify(key)} must be non-empty`)
    assert.equal(CJK_RE.test(value), false, `Translation value for ${JSON.stringify(key)} still contains CJK: ${value}`)
  }
  assert.ok(EN_PATTERN_RULES.length >= 100, "Expected comprehensive dynamic pattern rules")
})

test("i18n-en pattern rules translate key dynamic templates cleanly", () => {
  const samples: Array<[string, string]> = [
    ["执行流水（3 步） · 已完成", "Trace (3 steps) · Completed"],
    ["代码改动审阅（4 个文件）", "Code changes (4 files)"],
    ["加载更多（已显示 20 / 50）", "Load more (20 / 50)"],
    ["5h · 剩余 80%", "5h · 80% left"],
    ["周额度 · 剩余 65%", "Weekly · 65% left"],
    ["2/5 已安装", "2/5 installed"],
    ["· 检查于 12:30", "· Checked at 12:30"],
    ["上次同步 5 分钟前", "Last synced 5m ago"],
    ["群 3 · 聊 1 · 任务 0 · 巡检 2", "Group 3 · DM 1 · Task 0 · Check 2"],
    ["语义检索 · 18 条", "Semantic search · 18 items"],
    ["异常 (4)", "Issues (4)"],
    ["待审 (2)", "Pending (2)"],
    ["回收站 (6)", "Trash (6)"],
    ["智能体", "Agents"],
    ["新建智能体", "New agent"],
    ["指定模型、推理强度与绑定项目目录，快速创建专属智能体。", "Pick a model, reasoning effort, and workspace to create a dedicated agent."],
    ["为智能体「Frontend」新建定时任务", 'New schedule for agent "Frontend"'],
    ["智能体标识 frontend 已存在", "Agent ID frontend already exists"],
    ["已同步 12 个模型到列表，点击底部「保存配置」生效。", 'Synced 12 models. Click "Save settings" below to apply.'],
  ]
  for (const [zh, expected] of samples) {
    assert.equal(translateConsoleText(zh, "en"), expected)
  }
})

test("Console V2 UI source has zero untranslated Chinese strings (>= 98% coverage)", () => {
  const files = listSourceFiles(SRC_ROOT).filter(
    (f) => !f.endsWith("/i18n-en.ts") && !f.endsWith("/i18n.tsx")
  )
  let total = 0
  const missed: Array<{ file: string; line: number; kind: string; text: string }> = []

  for (const file of files) {
    const rel = path.relative(SRC_ROOT, file)
    const code = fs.readFileSync(file, "utf8")
    const extracted = scanSourceFile(code, file.endsWith(".tsx"))
    for (const item of extracted) {
      total += 1
      if (!isTranslatedItem(rel, item)) {
        missed.push({ file: rel, line: item.line, kind: item.kind, text: item.text })
      }
    }
  }

  const coverage = total > 0 ? ((total - missed.length) / total) * 100 : 100
  assert.ok(coverage >= 98, `Expected Console V2 English coverage >= 98%, got ${coverage.toFixed(2)}%`)
  assert.deepEqual(
    missed,
    [],
    `Found ${missed.length} untranslated Chinese UI item(s):\n${missed
      .slice(0, 30)
      .map((m) => `  - ${m.file}:${m.line} [${m.kind}] ${JSON.stringify(m.text)}`)
      .join("\n")}`
  )
})

test("用量来源动态标签切换中英文时保留接口原文", () => {
  const view = fs.readFileSync(path.join(SRC_ROOT, "views/usage-view.tsx"), "utf8")
  assert.match(view, /sourceBreakdown\.map\([\s\S]*?\{t\(row\.label\)\}/)
  // 来源由 Gateway 动态下发，静态文案扫描无法覆盖。
  for (const [label, expected] of [
    ["普通会话", "Sessions"],
    ["群协作", "Groups"],
    ["智能体", "Agents"],
    ["记忆蒸馏", "Memory distillation"],
    ["已删除历史会话", "Archived Sessions"],
    ["本机", "Local"],
  ]) {
    assert.equal(translateConsoleText(label, "en"), expected)
    assert.equal(translateConsoleText(label, "zh"), label)
  }
})

test("来源和模型源同时包含归档桶时双语往返，保留自定义模型源名", () => {
  const view = fs.readFileSync(path.join(SRC_ROOT, "views/usage-view.tsx"), "utf8")
  assert.match(view, /providerBreakdown\.map\([\s\S]*?\{usageProviderLabel\(row, t\)\}/)
  const archived = { id: "archived", label: "已删除历史会话" }
  const sourceBreakdown = [{ ...archived }]
  const providerBreakdown = [
    { ...archived },
    { id: "custom", label: "已删除历史会话" },
    { id: "custom-local", label: "本机" },
    { id: "fallback", label: "" },
  ]
  for (const locale of ["zh", "en", "zh"] as const) {
    const t = (label: string) => translateConsoleText(label, locale)
    const expected = locale === "en" ? "Archived Sessions" : archived.label
    assert.deepEqual([
      ...sourceBreakdown.map((row) => t(row.label)),
      ...providerBreakdown.map((row) => usageProviderLabel(row, t)),
    ], [expected, expected, archived.label, "本机", "fallback"])
    assert.deepEqual(sourceBreakdown[0], archived)
    assert.deepEqual(providerBreakdown[0], archived)
  }
})
