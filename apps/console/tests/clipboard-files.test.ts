import assert from "node:assert/strict"
import test from "node:test"
import {
  copyTextToClipboard,
  extractClipboardFiles,
  isPendingImageFile,
  shouldPreventDefaultOnFilePaste,
} from "../src/lib/clipboard-files.ts"

test("extractClipboardFiles does not duplicate screenshot when Chromium files and items expose different lastModified", () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const fromFiles = new File([bytes], "image.png", { type: "image/png", lastModified: 1_765_248_000_100 })
  const fromItems = new File([bytes], "image.png", { type: "image/png", lastModified: 1_765_248_000_102 })

  const clipboardData = {
    files: [fromFiles],
    items: [{ kind: "file", getAsFile: () => fromItems }],
    getData: () => "",
  } as unknown as DataTransfer

  const extracted = extractClipboardFiles(clipboardData)
  assert.equal(extracted.length, 1)
  assert.equal(extracted[0].name, "image.png")
  assert.equal(extracted[0].type, "image/png")
  assert.equal(isPendingImageFile(extracted[0]), true)
})

test("extractClipboardFiles deduplicates identical entries within same channel and falls back to items/HTML", () => {
  const bytes = new Uint8Array([1, 2, 3, 4])
  const dupA = new File([bytes], "blob", { type: "image/png", lastModified: 100 })
  const dupB = new File([bytes], "blob", { type: "image/png", lastModified: 105 })
  const fromItemsOnly = {
    files: [],
    items: [
      { kind: "file", getAsFile: () => dupA },
      { kind: "file", getAsFile: () => dupB },
    ],
    getData: () => "",
  } as unknown as DataTransfer

  const extractedItems = extractClipboardFiles(fromItemsOnly)
  assert.equal(extractedItems.length, 1)
  assert.match(extractedItems[0].name, /^pasted-image-\d+-1\.png$/)

  const fromHtmlOnly = {
    files: [],
    items: [{ kind: "string", getAsFile: () => null }],
    getData: (type: string) =>
      type === "text/html"
        ? '<img src="data:image/png;base64,AQIDBA==" alt="screenshot">'
        : "",
  } as unknown as DataTransfer

  const extractedHtml = extractClipboardFiles(fromHtmlOnly)
  assert.equal(extractedHtml.length, 1)
  assert.equal(extractedHtml[0].type, "image/png")
  assert.equal(shouldPreventDefaultOnFilePaste(fromHtmlOnly, extractedHtml), true)
})

test("extractClipboardFiles preserves multiple distinct pasted files", () => {
  const f1 = new File(["aaa"], "a.png", { type: "image/png" })
  const f2 = new File(["bbb"], "b.png", { type: "image/png" })
  const clipboardData = {
    files: [f1, f2],
    items: [],
    getData: () => "",
  } as unknown as DataTransfer

  const extracted = extractClipboardFiles(clipboardData)
  assert.deepEqual(
    extracted.map((f) => f.name),
    ["a.png", "b.png"],
  )
})

function withBrowserGlobals(
  overrides: {
    window?: unknown
    navigator?: unknown
    document?: unknown
  },
  fn: () => Promise<void>,
): Promise<void> {
  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  }
  for (const [key, val] of Object.entries(overrides)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: val,
    })
  }
  return fn().finally(() => {
    for (const key of ["window", "navigator", "document"] as const) {
      const desc = saved[key]
      if (desc) {
        Object.defineProperty(globalThis, key, desc)
      } else {
        delete (globalThis as Record<string, unknown>)[key]
      }
    }
  })
}

function createFakeTextarea() {
  const attrs = new Map<string, string>()
  return {
    value: "",
    tabIndex: 0,
    style: {} as Record<string, string>,
    focused: false,
    selected: false,
    selectionRange: null as [number, number] | null,
    removed: false,
    setAttribute(k: string, v: string) {
      attrs.set(k, v)
    },
    getAttribute(k: string) {
      return attrs.get(k)
    },
    focus() {
      this.focused = true
    },
    select() {
      this.selected = true
    },
    setSelectionRange(start: number, end: number) {
      this.selectionRange = [start, end]
    },
    remove() {
      this.removed = true
    },
  }
}

test("copyTextToClipboard uses navigator.clipboard.writeText in secure context", async () => {
  let written = ""
  await withBrowserGlobals(
    {
      window: { isSecureContext: true },
      navigator: {
        clipboard: {
          writeText: async (text: string) => {
            written = text
          },
        },
      },
      document: undefined,
    },
    async () => {
      await copyTextToClipboard("spec-text")
      assert.equal(written, "spec-text")
    },
  )
})

test("copyTextToClipboard falls back to execCommand inside dialog on LAN HTTP or Clipboard API rejection", async () => {
  const mountedInDialog: unknown[] = []
  const mountedInBody: unknown[] = []
  let activeRestored = false
  let execResult = true

  const dialogEl = {
    appendChild(node: unknown) {
      mountedInDialog.push(node)
    },
  }
  const activeButton = {
    closest(selector: string) {
      return selector.includes('[role="dialog"]') ? dialogEl : null
    },
    focus() {
      activeRestored = true
    },
  }
  const textarea = createFakeTextarea()

  await withBrowserGlobals(
    {
      window: { isSecureContext: false },
      navigator: {
        clipboard: {
          writeText: async () => {
            throw new Error("should not be awaited on insecure context")
          },
        },
      },
      document: {
        activeElement: activeButton,
        body: {
          appendChild(node: unknown) {
            mountedInBody.push(node)
          },
        },
        createElement(tag: string) {
          assert.equal(tag, "textarea")
          return textarea
        },
        execCommand(cmd: string) {
          assert.equal(cmd, "copy")
          return execResult
        },
      },
    },
    async () => {
      await copyTextToClipboard("ai-dev-spec")
      assert.equal(mountedInDialog.length, 1)
      assert.equal(mountedInBody.length, 0)
      assert.equal(textarea.value, "ai-dev-spec")
      assert.equal(textarea.focused, true)
      assert.equal(textarea.selected, true)
      assert.deepEqual(textarea.selectionRange, [0, "ai-dev-spec".length])
      assert.equal(textarea.removed, true)
      assert.equal(activeRestored, true)

      execResult = false
      await assert.rejects(() => copyTextToClipboard("ai-dev-spec"), /clipboard_copy_failed/)
    },
  )

  // Also test secure context where Clipboard API throws permission error -> fallback succeeds
  execResult = true
  await withBrowserGlobals(
    {
      window: { isSecureContext: true },
      navigator: {
        clipboard: {
          writeText: async () => {
            throw new Error("NotAllowedError")
          },
        },
      },
      document: {
        activeElement: activeButton,
        createElement: () => createFakeTextarea(),
        execCommand: () => true,
      },
    },
    async () => {
      await copyTextToClipboard("fallback-after-rejection")
    },
  )
})
