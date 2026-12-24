import * as React from "react"
import { translateConsoleText, type ConsoleLocale } from "@/lib/i18n-en"

export type { ConsoleLocale }

const LOCALE_STORAGE_PREFIX = "rcodexConsoleLocale"
const TRANSLATABLE_ATTRS = ["placeholder", "title", "aria-label", "alt"] as const
const SKIP_TEXT_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "CODE",
  "PRE",
  "TEXTAREA",
  "SVG",
])

function getLocaleStorageKey(): string {
  const origin = typeof window !== "undefined" ? String(window.location?.origin || "").trim() : ""
  const serviceOrigin = origin && origin !== "null" ? origin : "unknown-origin"
  return `${LOCALE_STORAGE_PREFIX}:${serviceOrigin}`
}

export function normalizeConsoleLocale(value: unknown): ConsoleLocale {
  const normalized = String(value || "").trim().toLowerCase()
  if (normalized === "en" || normalized.startsWith("en-")) {
    return "en"
  }
  return "zh"
}

function readStoredLocale(): ConsoleLocale {
  try {
    return normalizeConsoleLocale(window.localStorage.getItem(getLocaleStorageKey()))
  } catch {
    return "zh"
  }
}

let activeConsoleLocale: ConsoleLocale = typeof window !== "undefined" ? readStoredLocale() : "zh"

export function getConsoleLocale(): ConsoleLocale {
  return activeConsoleLocale
}

export function getConsoleDateLocale(): string {
  return activeConsoleLocale === "en" ? "en-US" : "zh-CN"
}

export function translateText(source: string): string {
  return translateConsoleText(source, activeConsoleLocale)
}

function applyDocumentLocale(locale: ConsoleLocale) {
  if (typeof document === "undefined") return
  document.documentElement.lang = locale === "en" ? "en" : "zh-CN"
  document.documentElement.dataset.locale = locale
}

// ===== 安全 DOM 翻译桥（仅英文模式激活；中文模式零开销且无损还原） =====

const originalTextByNode = new WeakMap<Text, string>()
const translatedTextNodes = new Set<Text>()

const originalAttrsByElement = new WeakMap<Element, Map<string, string>>()
const translatedAttrElements = new Set<Element>()

const mergedGroupContainers = new Set<Element>()
const mergedGroupSnapshots = new WeakMap<Element, { nodes: Text[]; originals: string[] }>()

function isIgnoredForText(node: Node | null): boolean {
  let cur: Node | null = node
  while (cur) {
    if (cur instanceof Element) {
      if (cur.getAttribute("data-i18n-ignore") === "true") return true
      if (SKIP_TEXT_TAGS.has(cur.tagName)) return true
    }
    cur = cur.parentNode
  }
  return false
}

function isIgnoredForAttr(el: Element): boolean {
  let cur: Element | null = el
  while (cur) {
    if (cur.getAttribute("data-i18n-ignore") === "true") return true
    cur = cur.parentElement
  }
  return false
}

function translateElementAttrs(el: Element) {
  if (isIgnoredForAttr(el)) return
  for (const attr of TRANSLATABLE_ATTRS) {
    const currentVal = el.getAttribute(attr)
    if (!currentVal) continue
    let map = originalAttrsByElement.get(el)
    const knownOrig = map?.get(attr)
    const source = knownOrig && translateConsoleText(knownOrig, "en") === currentVal ? knownOrig : currentVal
    const translated = translateConsoleText(source, "en")
    if (translated !== source) {
      if (!map) {
        map = new Map()
        originalAttrsByElement.set(el, map)
      }
      map.set(attr, source)
      translatedAttrElements.add(el)
      if (currentVal !== translated) {
        el.setAttribute(attr, translated)
      }
    }
  }
}

function translateSingleTextNode(node: Text) {
  if (isIgnoredForText(node)) return
  const current = node.nodeValue ?? ""
  if (!current.trim()) return
  const knownOrig = originalTextByNode.get(node)
  const source = knownOrig && translateConsoleText(knownOrig, "en") === current ? knownOrig : current
  const translated = translateConsoleText(source, "en")
  if (translated !== source) {
    originalTextByNode.set(node, source)
    translatedTextNodes.add(node)
    if (current !== translated) {
      node.nodeValue = translated
    }
  }
}

/**
 * 处理 React JSX 混合插值生成的纯文本多节点容器（如 `<span>执行流水（{n} 步）</span>`）：
 * 仅当容器内全为 Text 节点且数量在 2~8 之间时尝试合并匹配，未命中则回退逐节点翻译。
 */
function tryTranslateMergedTextContainer(el: Element): boolean {
  if (isIgnoredForText(el)) return false
  const children = el.childNodes
  if (children.length < 2 || children.length > 8) return false
  const textNodes: Text[] = []
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.nodeType !== Node.TEXT_NODE) return false
    textNodes.push(child as Text)
  }

  const prevSnap = mergedGroupSnapshots.get(el)
  const originals = textNodes.map((tn, idx) => {
    const cur = tn.nodeValue ?? ""
    if (prevSnap && prevSnap.nodes[idx] === tn) {
      // 如果 React 未改写该节点（首位仍是译文、其余仍为空串），保留其原始中文段；若 React 写入了新值则以新值为准
      if (idx === 0) {
        const prevCombined = prevSnap.originals.join("")
        if (cur === translateConsoleText(prevCombined, "en")) {
          return prevSnap.originals[0]
        }
      } else if (cur === "") {
        return prevSnap.originals[idx]
      }
    }
    return cur
  })

  const combined = originals.join("")
  if (!combined.trim()) return false
  const translated = translateConsoleText(combined, "en")
  if (translated === combined) return false

  mergedGroupSnapshots.set(el, { nodes: textNodes, originals })
  mergedGroupContainers.add(el)
  if (textNodes[0].nodeValue !== translated) {
    textNodes[0].nodeValue = translated
  }
  for (let i = 1; i < textNodes.length; i++) {
    if (textNodes[i].nodeValue !== "") {
      textNodes[i].nodeValue = ""
    }
  }
  return true
}

function translateSubtree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    const parent = root.parentElement
    if (parent && tryTranslateMergedTextContainer(parent)) return
    translateSingleTextNode(root as Text)
    return
  }
  if (!(root instanceof Element)) return

  translateElementAttrs(root)
  if (isIgnoredForText(root)) return

  if (tryTranslateMergedTextContainer(root)) return

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let current: Node | null = walker.nextNode()
  while (current) {
    if (current instanceof Element) {
      translateElementAttrs(current)
      if (!isIgnoredForText(current)) {
        tryTranslateMergedTextContainer(current)
      }
    } else if (current.nodeType === Node.TEXT_NODE) {
      const parent = current.parentElement
      if (!parent || !mergedGroupContainers.has(parent)) {
        translateSingleTextNode(current as Text)
      }
    }
    current = walker.nextNode()
  }
}

function pruneDisconnectedRefs() {
  if (translatedTextNodes.size > 400) {
    for (const node of translatedTextNodes) {
      if (!node.isConnected) translatedTextNodes.delete(node)
    }
  }
  if (translatedAttrElements.size > 400) {
    for (const el of translatedAttrElements) {
      if (!el.isConnected) translatedAttrElements.delete(el)
    }
  }
  if (mergedGroupContainers.size > 200) {
    for (const el of mergedGroupContainers) {
      if (!el.isConnected) mergedGroupContainers.delete(el)
    }
  }
}

function restoreAllTranslatedDom() {
  for (const el of mergedGroupContainers) {
    const snap = mergedGroupSnapshots.get(el)
    if (snap && el.isConnected) {
      for (let i = 0; i < snap.nodes.length; i++) {
        if (snap.nodes[i].isConnected) {
          snap.nodes[i].nodeValue = snap.originals[i]
        }
      }
    }
    mergedGroupSnapshots.delete(el)
  }
  mergedGroupContainers.clear()

  for (const node of translatedTextNodes) {
    const orig = originalTextByNode.get(node)
    if (orig !== undefined && node.isConnected) {
      node.nodeValue = orig
    }
    originalTextByNode.delete(node)
  }
  translatedTextNodes.clear()

  for (const el of translatedAttrElements) {
    const map = originalAttrsByElement.get(el)
    if (map && el.isConnected) {
      for (const [attr, orig] of map.entries()) {
        el.setAttribute(attr, orig)
      }
    }
    originalAttrsByElement.delete(el)
  }
  translatedAttrElements.clear()
}

interface I18nContextValue {
  locale: ConsoleLocale
  isEnglish: boolean
  dateLocale: string
  setLocale: (next: ConsoleLocale) => void
  toggleLocale: () => void
  t: (source: string) => string
}

const I18nContext = React.createContext<I18nContextValue>({
  locale: "zh",
  isEnglish: false,
  dateLocale: "zh-CN",
  setLocale: () => {},
  toggleLocale: () => {},
  t: (s) => s,
})

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<ConsoleLocale>(() => readStoredLocale())

  const setLocale = React.useCallback((next: ConsoleLocale) => {
    const normalized = normalizeConsoleLocale(next)
    activeConsoleLocale = normalized
    applyDocumentLocale(normalized)
    try {
      window.localStorage.setItem(getLocaleStorageKey(), normalized)
    } catch {
      // 忽略浏览器隐私模式存储限制
    }
    setLocaleState(normalized)
  }, [])

  const toggleLocale = React.useCallback(() => {
    setLocale(activeConsoleLocale === "en" ? "zh" : "en")
  }, [setLocale])

  React.useLayoutEffect(() => {
    activeConsoleLocale = locale
    applyDocumentLocale(locale)

    if (locale !== "en") {
      restoreAllTranslatedDom()
      return
    }

    const body = document.body
    if (!body) return

    let paused = false
    let rafId: number | null = null
    const pendingNodes = new Set<Node>()

    const runWithPause = (fn: () => void) => {
      paused = true
      try {
        fn()
      } finally {
        paused = false
      }
    }

    const flushPending = () => {
      rafId = null
      if (pendingNodes.size === 0) return
      const batch = Array.from(pendingNodes)
      pendingNodes.clear()
      runWithPause(() => {
        for (const node of batch) {
          if (node.isConnected) {
            translateSubtree(node)
          }
        }
        pruneDisconnectedRefs()
      })
    }

    const schedule = (node: Node) => {
      pendingNodes.add(node)
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushPending)
      }
    }

    // 首次切换立即同步翻译当前已渲染 DOM，避免首帧中英闪变
    runWithPause(() => {
      translateSubtree(body)
    })

    const observer = new MutationObserver((records) => {
      if (paused) return
      for (const rec of records) {
        if (rec.type === "characterData") {
          schedule(rec.target)
        } else if (rec.type === "attributes" && rec.target instanceof Element) {
          schedule(rec.target)
        } else if (rec.type === "childList") {
          for (const added of rec.addedNodes) {
            schedule(added)
          }
          if (rec.target instanceof Element && rec.target.childNodes.length >= 2) {
            schedule(rec.target)
          }
        }
      }
    })

    observer.observe(body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    })

    return () => {
      observer.disconnect()
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      pendingNodes.clear()
    }
  }, [locale])

  const value = React.useMemo<I18nContextValue>(
    () => ({
      locale,
      isEnglish: locale === "en",
      dateLocale: locale === "en" ? "en-US" : "zh-CN",
      setLocale,
      toggleLocale,
      t: (source: string) => translateConsoleText(source, locale),
    }),
    [locale, setLocale, toggleLocale]
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  return React.useContext(I18nContext)
}
