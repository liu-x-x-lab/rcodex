import { resolveGroupFileAction, resolveGroupFileFallbackAction } from "../src/lib/botgroup-file-action.ts"
import assert from "node:assert/strict"
import test from "node:test"
import {
  DESKTOP_SYSTEM_APP,
  extractMatchingExtension,
  extractPluginFileLinks,
  getDefaultViewerPreference,
  getNormalizedFileExtension,
  isLikelyTextFile,
  matchFileViewers,
  resolvePreferredViewer,
  resolvePreferredFileAction,
  setDefaultViewerPreference,
  verifyViewerBridgeMessage,
} from "../src/lib/file-viewer-matcher.ts"
import { canWriteViewerFile, resolveViewerForFileAccess } from "../src/lib/file-viewer-access.ts"
import {
  buildDrawioExportMessage,
  buildDrawioLoadMessage,
  handleDrawioEmbedMessage,
} from "../src/components/file-viewer/drawio-embed-bridge.ts"
import type { PluginView } from "../src/lib/plugins-api.ts"
import { readFileSync } from "node:fs"

function makeViewerPlugin(params: {
  id: string
  name: string
  enabled: boolean
  viewerId: string
  title: string
  extensions: string[]
  effectiveMode?: "offline" | "self-hosted" | "public"
  effectiveOrigin?: string
}): PluginView {
  return {
    id: params.id,
    name: params.name,
    source: "local",
    enabled: params.enabled,
    needsPermissionConfirm: false,
    missingRequiredSettings: [],
    settings: {},
    configuredSecrets: [],
    circuitOpen: false,
    capabilities: {
      fileViewers: [
        {
          id: params.viewerId,
          title: params.title,
          extensions: params.extensions,
          effectiveMode: params.effectiveMode ?? "offline",
          effectiveOrigin: params.effectiveOrigin,
          embedProtocol: "rcodex-v1",
          contentFormat: "text",
          maxFileSizeBytes: 5 * 1024 * 1024,
          exports: ["png", "svg"],
          capabilities: { paperThemes: true, multiPage: true },
        },
      ],
    },
  }
}

test("复合后缀最长优先匹配：.drawio.xml 优先于 .xml，区分已启用与未启用插件", () => {
  const xmlViewer = makeViewerPlugin({
    id: "xml-viewer",
    name: "XML Viewer",
    enabled: true,
    viewerId: "xml",
    title: "通用 XML",
    extensions: [".xml"],
  })
  const drawioViewer = makeViewerPlugin({
    id: "drawio-viewer",
    name: "Draw.io",
    enabled: true,
    viewerId: "drawio",
    title: "Draw.io 架构图",
    extensions: [".drawio", ".drawio.xml", ".drawio.svg"],
  })
  const disabledAlt = makeViewerPlugin({
    id: "drawio-alt",
    name: "Alt Draw.io",
    enabled: false,
    viewerId: "alt",
    title: "备用 Draw.io",
    extensions: [".drawio"],
  })

  assert.equal(extractMatchingExtension("arch.drawio.xml", [".xml", ".drawio.xml"]), ".drawio.xml")

  const res = matchFileViewers("system/arch.drawio.xml", [xmlViewer, drawioViewer, disabledAlt])
  assert.equal(res.matchedExtension, ".drawio.xml")
  assert.equal(res.enabledMatches.length, 2)
  assert.equal(res.enabledMatches[0]?.pluginId, "drawio-viewer")
  assert.equal(res.enabledMatches[1]?.pluginId, "xml-viewer")

  const drawioRes = matchFileViewers("diagram.DRAWIO", [drawioViewer, disabledAlt])
  assert.equal(drawioRes.enabledMatches.length, 1)
  assert.equal(drawioRes.disabledMatches.length, 1)
  assert.equal(drawioRes.disabledMatches[0]?.pluginId, "drawio-alt")
})

test("第三方复合后缀无需内置规则，按规范化后的长度择优", () => {
  const schemaViewer = makeViewerPlugin({
    id: "schema-viewer",
    name: "Schema Viewer",
    enabled: true,
    viewerId: "schema",
    title: "Schema",
    extensions: ["   .json        ", ".SCHEMA.JSON", ".schema", " "],
  })
  const fileName = "schemas\\event.Schema.JSON"
  assert.equal(matchFileViewers(fileName, [schemaViewer]).matchedExtension, ".schema.json")
  assert.equal(matchFileViewers(fileName, []).matchedExtension, ".json")
  assert.equal(extractMatchingExtension("schemas/event.yaml", [" ", ".json"]), null)
  assert.equal(isLikelyTextFile("archive.drawio.xml"), true)
  assert.equal(isLikelyTextFile("archive.drawio.svg"), true)
})

test("默认打开器偏好按后缀持久化并优先命中", () => {
  const store = new Map<string, string>()
  ;(globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  }

  const a = makeViewerPlugin({
    id: "alpha-viewer",
    name: "Alpha",
    enabled: true,
    viewerId: "v",
    title: "Alpha",
    extensions: [".drawio"],
  })
  const b = makeViewerPlugin({
    id: "beta-viewer",
    name: "Beta",
    enabled: true,
    viewerId: "v",
    title: "Beta",
    extensions: [".drawio"],
  })

  const matched = matchFileViewers("flow.drawio", [a, b])
  assert.equal(resolvePreferredViewer("flow.drawio", matched.enabledMatches)?.pluginId, "alpha-viewer")

  setDefaultViewerPreference(".drawio", "beta-viewer:v")
  assert.equal(getDefaultViewerPreference(".drawio"), "beta-viewer:v")
  assert.equal(resolvePreferredViewer("flow.drawio", matched.enabledMatches)?.pluginId, "beta-viewer")
})

test("复合后缀独立记忆系统应用偏好，Web 回退到已启用预览", (t) => {
  const localStorage = new Map<string, string>()
  const original = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { getItem: localStorage.get.bind(localStorage), setItem: localStorage.set.bind(localStorage) },
  } })
  t.after(() => original ? Object.defineProperty(globalThis, "window", original) : Reflect.deleteProperty(globalThis, "window"))
  const drawio = makeViewerPlugin({
    id: "drawio-viewer", name: "Draw.io", enabled: true, viewerId: "drawio", title: "Draw.io",
    extensions: [".drawio", ".drawio.xml", ".drawio.svg"],
  })
  assert.equal(getNormalizedFileExtension("./架构.DRAWIO.XML"), ".drawio.xml")
  assert.equal(getNormalizedFileExtension("./架构.DRAWIO.SVG"), ".drawio.svg")
  const fileName = "arch.drawio.xml"
  const { enabledMatches } = matchFileViewers(fileName, [drawio])
  setDefaultViewerPreference(".drawio.xml", DESKTOP_SYSTEM_APP)
  assert.equal(localStorage.get("rcodex:default-file-viewer:.drawio.xml"), DESKTOP_SYSTEM_APP)
  assert.equal(getDefaultViewerPreference(".xml"), null)
  assert.deepEqual(resolvePreferredFileAction(fileName, enabledMatches, true), { kind: "desktop" })
  assert.deepEqual(resolvePreferredFileAction(fileName, enabledMatches, false), { kind: "viewer", match: enabledMatches[0] })
  setDefaultViewerPreference(".html", DESKTOP_SYSTEM_APP)
  const html = { fileName: "page.html", sourceKey: "page", readContent: async () => "", downloadOriginal: async () => {} }
  assert.equal(resolveGroupFileAction(html, [], true, true)?.kind, "desktop")
  assert.equal(resolveGroupFileAction(html, [], true, false)?.kind, "html")
  assert.equal(resolvePreferredFileAction("arch.drawio.svg", [], true), null)
})

test("Draw.io 离线和群外引用不可写，已归档文件可恢复配置的外部编辑引擎", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../../plugins/drawio-viewer/rcodex-plugin.json", import.meta.url), "utf8"))
  assert.equal(manifest.schemaVersion, 2)
  assert.equal(manifest.contributes.fileViewers[0].editable, false)
  const drawio = makeViewerPlugin({
    id: "drawio-viewer", name: "Draw.io", enabled: true, viewerId: "drawio", title: "Draw.io",
    extensions: [".drawio"],
  })
  drawio.approvedCapabilities = ["workspace:write"]
  const match = matchFileViewers("arch.drawio", [drawio]).enabledMatches[0]!
  const source = { fileName: "arch.drawio", sourceKey: "fixture", readContent: async () => "", downloadOriginal: async () => {} }
  const legacyOffline = { ...match, viewer: { ...match.viewer, editable: true } }
  assert.equal(canWriteViewerFile(source, resolveViewerForFileAccess(legacyOffline, undefined)), false)
  const external = { ...match, viewer: {
    ...match.viewer, effectiveMode: "self-hosted" as const, embedProtocol: "drawio-embed-json" as const,
    embedUrl: "https://drawio.example.test/?embed=1", effectiveOrigin: "https://drawio.example.test",
  } }
  const readonly = resolveViewerForFileAccess(external, "referenced-readonly")
  assert.equal(readonly?.viewer.effectiveMode, "offline")
  assert.equal(readonly?.viewer.embedUrl, undefined)
  assert.equal(canWriteViewerFile({ ...source, accessMode: "referenced-readonly" }, external), false)
  const editable = resolveViewerForFileAccess(external, undefined)
  assert.equal(editable?.viewer.effectiveMode, "self-hosted")
  assert.equal(editable?.viewer.editable, true)
  assert.equal(canWriteViewerFile(source, editable), true)
  assert.equal(canWriteViewerFile({ ...source, allowWorkspaceWriteback: false }, editable), false)
})

test("extractPluginFileLinks 提取 Markdown 中命中插件的交付链接并跳过代码块与 HTML", () => {
  const drawio = makeViewerPlugin({
    id: "drawio-viewer",
    name: "Draw.io",
    enabled: true,
    viewerId: "drawio",
    title: "Draw.io",
    extensions: [".drawio", ".drawio.svg"],
  })
  const md = [
    "```md",
    "[ignored](ignored.drawio)",
    "```",
    "请查看 [系统架构图](deliverables/arch.drawio) 与 [静态稿](deliverables/ui.html) 以及 [外链](https://example.com/a.drawio)。",
    "补充图：[时序图](deliverables/seq.drawio.svg#L10)",
  ].join("\n")

  const links = extractPluginFileLinks(md, [drawio])
  assert.deepEqual(
    links.map((l) => l.fileName),
    ["arch.drawio", "seq.drawio.svg"]
  )
})

test("verifyViewerBridgeMessage 严格校验 source、nonce 与外部 origin", () => {
  const winA = {} as Window
  const winB = {} as Window

  assert.equal(
    verifyViewerBridgeMessage({
      source: winB,
      expectedWindow: winA,
      origin: "null",
      mode: "offline",
      data: { protocol: "rcodex-file-viewer/v1", type: "viewer:boot" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "n1",
    }).valid,
    false
  )

  assert.equal(
    verifyViewerBridgeMessage({
      source: winA,
      expectedWindow: winA,
      origin: "null",
      mode: "offline",
      data: { protocol: "rcodex-file-viewer/v1", type: "viewer:boot" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "n1",
    }).valid,
    true
  )

  // 非 boot 消息 nonce 不匹配必须拦截
  assert.equal(
    verifyViewerBridgeMessage({
      source: winA,
      expectedWindow: winA,
      origin: "null",
      mode: "offline",
      data: { protocol: "rcodex-file-viewer/v1", nonce: "wrong", type: "viewer:rendered" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "n1",
    }).valid,
    false
  )

  // public 模式 origin 不匹配必须拦截
  assert.equal(
    verifyViewerBridgeMessage({
      source: winA,
      expectedWindow: winA,
      origin: "https://evil.example",
      mode: "public",
      expectedOrigin: "https://embed.diagrams.net",
      data: { protocol: "rcodex-file-viewer/v1", nonce: "n1", type: "viewer:rendered" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "n1",
    }).valid,
    false
  )

  // 非离线模式缺少 expectedOrigin 时必须拦截（禁止回退放行）
  assert.equal(
    verifyViewerBridgeMessage({
      source: winA,
      expectedWindow: winA,
      origin: "https://embed.diagrams.net",
      mode: "public",
      expectedOrigin: "",
      data: { protocol: "rcodex-file-viewer/v1", nonce: "n1", type: "viewer:rendered" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "n1",
    }).valid,
    false
  )

  // sessionNonce 为空时，非 boot 消息即使携带空 nonce 也必须拦截
  assert.equal(
    verifyViewerBridgeMessage({
      source: winA,
      expectedWindow: winA,
      origin: "null",
      mode: "offline",
      data: { protocol: "rcodex-file-viewer/v1", nonce: "", type: "viewer:rendered" },
      expectedProtocol: "rcodex-file-viewer/v1",
      sessionNonce: "",
    }).valid,
    false
  )
})

test("drawio-embed-bridge 正确构造与解析官方 JSON 协议消息", () => {
  const loadJson = JSON.parse(buildDrawioLoadMessage("<mxfile/>", "arch.drawio")) as Record<string, unknown>
  assert.equal(loadJson.action, "load")
  assert.equal(loadJson.xml, "<mxfile/>")
  assert.equal(loadJson.autosave, 0)
  assert.equal(JSON.parse(buildDrawioLoadMessage("<mxfile/>", "arch.drawio", true)).autosave, 1)

  const exportJson = JSON.parse(buildDrawioExportMessage("svg")) as Record<string, unknown>
  assert.equal(exportJson.action, "export")
  assert.equal(exportJson.format, "xmlsvg")

  let exportedSvg = ""
  const handled = handleDrawioEmbedMessage(
    JSON.stringify({
      event: "export",
      format: "xmlsvg",
      data: `data:image/svg+xml;base64,${Buffer.from("<svg/>", "utf8").toString("base64")}`,
    }),
    {
      onInit: () => {},
      onLoaded: () => {},
      onExported: (res) => {
        exportedSvg = res.svgText ?? ""
      },
      onError: () => {},
    }
  )
  assert.equal(handled, true)
  assert.equal(exportedSvg, "<svg/>")
  let draft = ""
  assert.equal(handleDrawioEmbedMessage({ event: "autosave", xml: "<mxfile edited='1'/>" }, {
    onInit: () => {}, onLoaded: () => {}, onExported: () => {}, onError: () => {},
    onDraftChanged: (xml) => { draft = xml },
  }), true)
  assert.equal(draft, "<mxfile edited='1'/>")
})

test("本机和远程 HTML 跳过联网插件，引用的离线编辑器只读且不改变原配置", () => {
  const source = { fileName: "page.HTML", sourceKey: "p", accessMode: "referenced-readonly" as const,
    readContent: async () => "", downloadOriginal: async () => {} }
  const plugins = (["public", "self-hosted", "offline"] as const).map(effectiveMode => makeViewerPlugin({
    id: effectiveMode, name: effectiveMode, enabled: true, viewerId: "v", title: "HTML", extensions: [".html"], effectiveMode,
  }))
  const matches = matchFileViewers(source.fileName, plugins).enabledMatches
  const offline = matches.find(m => m.pluginId === "offline")!
  offline.viewer.editable = true
  const online = matches.filter(m => m !== offline)
  for (const item of online) assert.equal(resolveViewerForFileAccess(item, source.accessMode), null)
  assert.equal(resolveViewerForFileAccess(offline, source.accessMode)?.viewer.editable, false)
  assert.equal(offline.viewer.editable, true)
  assert.equal(canWriteViewerFile(source, offline), false)
  assert.equal(resolveGroupFileAction(source, online, true, false)?.kind, "html")
  assert.deepEqual(resolveGroupFileAction(source, [], true, false), { kind: "html" })
  const selected = resolveGroupFileAction(source, [...online, offline], true, false)
  assert.equal(selected?.kind === "viewer" && selected.match.key, offline.key)
  assert.equal(resolveGroupFileAction({ ...source, accessMode: undefined }, matches, true, false)?.kind, "viewer")
})

test("群外非 HTML 引用跳过排在首位的联网插件", () => {
  const source = { fileName: "data.csv", sourceKey: "csv", accessMode: "referenced-readonly" as const,
    readContent: async () => "", downloadOriginal: async () => {} }
  const matches = (["public", "offline"] as const).map(effectiveMode =>
    matchFileViewers(source.fileName, [makeViewerPlugin({
      id: effectiveMode, name: effectiveMode, enabled: true, viewerId: "csv", title: "CSV", extensions: [".csv"], effectiveMode,
    })]).enabledMatches[0]!)
  const action = resolveGroupFileAction(source, matches, true, false)
  assert.equal(action?.kind === "viewer" && action.match.pluginId, "offline")
  assert.equal(resolveGroupFileAction(source, matches.slice(0, 1), true, false), null)
})

test("下载兜底优先桌面壳、本机应用，保留只读源码与群内抽屉", () => {
  const binary = { previewKind: "binary" }
  assert.equal(resolveGroupFileFallbackAction(binary, true, true), "desktop")
  assert.equal(resolveGroupFileFallbackAction(binary, false, true), "local")
  assert.equal(resolveGroupFileFallbackAction(binary, false, false), "download")
  assert.equal(resolveGroupFileFallbackAction({ readonly: true, previewKind: "image" }, false, true), "local")
  assert.equal(resolveGroupFileFallbackAction({ readonly: true, previewKind: "text" }, true, true), "source")
  for (const previewKind of ["image", "text"]) assert.equal(resolveGroupFileFallbackAction({ previewKind }, true, true), "locate")
})
