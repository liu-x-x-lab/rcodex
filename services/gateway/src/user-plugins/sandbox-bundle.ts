import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { UserPluginActionError } from "./manager.js";
import {
  USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES,
  UserPluginManifestError,
  resolveContainedPath,
} from "./manifest.js";

export const OFFLINE_VIEWER_META_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none';";

export const OFFLINE_VIEWER_HEADER_CSP =
  `${OFFLINE_VIEWER_META_CSP} frame-ancestors 'none';`;

export const SANDBOX_BUNDLE_CACHE_MAX_ENTRIES = 16;
export const SANDBOX_BUNDLE_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const BOOTSTRAP_VERSION = "rcodex-host-bridge/v1:5";

export interface BuiltViewerBundle {
  html: string;
  etag: string;
  contentSecurityPolicy: string;
}

export type SandboxSlotType = "file-viewer" | "panel";

/**
 * 注入沙箱 HTML 首部的轻量 Host Bridge Bootstrap，自动挂载只读不可变的 `window.rcodex` API。
 */
export const HOST_BRIDGE_BOOTSTRAP_JS = `(function(){
if(window.rcodex)return;
var P="rcodex-host-bridge/v1",N=null,C={pluginId:"",slotId:"",grantedCapabilities:[],theme:"dark",locale:"zh-CN",activeWorkspaceId:null,initialPayload:undefined},Q=0,M=Object.create(null),B=[],W=[],L=Object.create(null);
function pm(o){window.parent.postMessage(o,"*");}
function fl(){if(!N)return;while(B.length){var t=B.shift();pm({protocol:P,sessionNonce:N,type:"bridge:req",reqId:t.id,method:t.m,params:t.p});}}
function ca(m,p){return new Promise(function(res,rej){var id="r"+(++Q),tm=setTimeout(function(){if(M[id]){delete M[id];var e=new Error("Host Bridge request timeout");e.code="TIMEOUT";rej(e);}},35000);M[id]={r:res,j:rej,t:tm};if(!N)B.push({id:id,m:m,p:p||{}});else pm({protocol:P,sessionNonce:N,type:"bridge:req",reqId:id,method:m,params:p||{}});});}
window.addEventListener("message",function(ev){
if(ev.source!==window.parent)return;var d=ev.data;if(!d||typeof d!=="object"||d.protocol!==P)return;
if(d.type==="bridge:init"&&typeof d.sessionNonce==="string"&&d.sessionNonce){N=d.sessionNonce;if(d.context&&typeof d.context==="object")C=Object.assign({},C,d.context);fl();while(W.length)W.shift()();return;}
if(!N||d.sessionNonce!==N)return;
if(d.type==="bridge:res"&&typeof d.reqId==="string"){var x=M[d.reqId];if(!x)return;delete M[d.reqId];clearTimeout(x.t);if(d.ok)x.r(d.data);else{var e=new Error((d.error&&d.error.message)||"Bridge RPC error");e.code=(d.error&&d.error.code)||"INTERNAL_ERROR";if(d.error&&d.error.retryAfterMs!==undefined)e.retryAfterMs=d.error.retryAfterMs;x.j(e);}return;}
if(d.type==="bridge:event"&&typeof d.event==="string"){if(d.event==="theme.changed"&&d.payload&&d.payload.theme)C.theme=d.payload.theme;var a=L[d.event];if(Array.isArray(a))a.slice().forEach(function(fn){try{fn(d.payload);}catch(_e){}});}
});
function wr(){return N?Promise.resolve():new Promise(function(r){W.push(r);});}
function ob(o){return Object.freeze(o);}
function mg(a,b){return Object.assign({},a,b||{});}
var api=ob({
apiVersion:1,
get pluginId(){return C.pluginId||"";},
get slotId(){return C.slotId||"";},
get grantedCapabilities(){return ob((C.grantedCapabilities||[]).slice());},
workspace:ob({getActive:function(){return ca("workspace.getActive");},listDir:function(r){return ca("workspace.listDir",{relPath:r});},readFile:function(r,o){return ca("workspace.readFile",mg({relPath:r},o));},writeFile:function(r,c,o){return ca("workspace.writeFile",mg({relPath:r,content:c},o));},gitStatus:function(){return ca("workspace.gitStatus");},gitDiff:function(o){return ca("workspace.gitDiff",o);},gitLog:function(o){return ca("workspace.gitLog",o);}}),
sessions:ob({list:function(o){return ca("sessions.list",o);},getMessages:function(s,o){return ca("sessions.getMessages",mg({sessionId:s},o));},create:function(i){return ca("sessions.create",i);},sendMessage:function(s,i){return ca("sessions.sendMessage",mg({sessionId:s},i));}}),
botgroups:ob({list:function(){return ca("botgroups.list");},listBots:function(o){return ca("botgroups.listBots",o);},getMessages:function(g,o){return ca("botgroups.getMessages",mg({groupId:g},o));},postMessage:function(g,i){return ca("botgroups.postMessage",mg({groupId:g},i));},listDeliverables:function(g){return ca("botgroups.listDeliverables",{groupId:g});},exportTemplate:function(g){return ca("botgroups.exportTemplate",{groupId:g});},getCloneResources:function(){return ca("botgroups.getCloneResources");},previewImport:function(i){return ca("botgroups.previewImport",i);},importTemplate:function(i){return ca("botgroups.importTemplate",i);}}),
agents:ob({listModels:function(){return ca("agents.listModels");},invoke:function(i){return ca("agents.invoke",i);}}),
telemetry:ob({getRecentRequests:function(o){return ca("telemetry.getRecentRequests",o);},getLive:function(o){return ca("telemetry.getLive",o);},getSummary:function(o){return ca("telemetry.getSummary",o);},getQuotas:function(o){return ca("telemetry.getQuotas",o);}}),
ui:ob({getContext:function(){return wr().then(function(){return {theme:C.theme||"dark",locale:C.locale||"zh-CN",initialPayload:C.initialPayload};});},notify:function(i){return ca("ui.notify",i);},confirm:function(i){return ca("ui.confirm",i);},copyText:function(t){return ca("ui.copyText",{text:t});},downloadFile:function(i){return ca("ui.downloadFile",i);},openFile:function(r,o){return ca("ui.openFile",mg({relPath:r},o));},openPanel:function(p,a){return ca("ui.openPanel",{panelId:p,payload:a});},runCommand:function(c,a){return ca("ui.runCommand",{commandId:c,args:a});}}),
storage:ob({get:function(k){return ca("storage.get",{key:k});},set:function(k,v){return ca("storage.set",{key:k,value:v});},delete:function(k){return ca("storage.delete",{key:k});},listKeys:function(){return ca("storage.listKeys");},getPublicSettings:function(){return ca("storage.getPublicSettings");}}),
network:ob({fetch:function(i){return ca("network.fetch",i);}}),
events:ob({on:function(ev,fn){if(typeof fn!=="function")return function(){};if(!L[ev])L[ev]=[];L[ev].push(fn);return function(){var a=L[ev];if(!a)return;var i=a.indexOf(fn);if(i>=0)a.splice(i,1);};}})
});
try{Object.defineProperty(window,"rcodex",{value:api,writable:false,configurable:false,enumerable:true});}catch(_e){window.rcodex=api;}
try{pm({protocol:P,type:"bridge:hello",apiVersion:1});}catch(_e){}
})();`;

const SCRIPT_TAG_RE = /<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))([^>]*)>\s*<\/script>/gi;
const LINK_STYLESHEET_RE = /<link\b([^>]*?)\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))([^>]*)>/gi;
const REL_STYLESHEET_RE = /\brel\s*=\s*(?:"stylesheet"|'stylesheet'|stylesheet\b)/i;

function isRemoteOrSpecialAssetRef(ref: string): boolean {
  const trimmed = ref.trim();
  return /^(https?:|\/\/|data:|blob:|javascript:|mailto:)/i.test(trimmed);
}

function escapeInlineScript(code: string): string {
  return code.replace(/(?<!\\)<\/script/gi, "<\\/script");
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

function injectMetaCspAndBootstrap(html: string, csp: string): string {
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const bootstrapTag = `<script data-rcodex-bridge="v1">\n${escapeInlineScript(HOST_BRIDGE_BOOTSTRAP_JS)}\n</script>`;
  const stripped = html.replace(/^\uFEFF/, "");
  const doctypeMatch = /^\s*(<!doctype\b[^>]*>)\s*/i.exec(stripped);
  const doctype = doctypeMatch ? doctypeMatch[1] : "<!doctype html>";
  const rest = doctypeMatch ? stripped.slice(doctypeMatch[0].length) : stripped.trimStart();
  return `${doctype}\n${metaTag}\n${bootstrapTag}\n${rest}`;
}

async function resolveAssetRelativeToEntry(
  pluginRealRoot: string,
  entryRealPath: string,
  assetRef: string,
  label: string,
): Promise<string> {
  const trimmed = assetRef.trim();
  if (!trimmed || isRemoteOrSpecialAssetRef(trimmed)) {
    throw new UserPluginActionError(
      400,
      "viewer_asset_forbidden",
      `${label} 仅支持插件目录内相对静态资源: ${assetRef}`,
    );
  }
  const entryDir = path.dirname(entryRealPath);
  const candidateRelFromRoot = trimmed.startsWith("/")
    ? trimmed.slice(1)
    : path.relative(pluginRealRoot, path.resolve(entryDir, trimmed));
  try {
    return await resolveContainedPath(pluginRealRoot, candidateRelFromRoot, label);
  } catch (error) {
    throw new UserPluginActionError(
      403,
      "viewer_asset_escape",
      error instanceof UserPluginManifestError ? error.message : "插件静态资源路径越界或不存在",
    );
  }
}

interface CachedBundleEntry {
  bundle: BuiltViewerBundle;
  byteLength: number;
}

/**
 * 统一沙箱 HTML Bundle 服务（支持 fileViewers 与 panels，内置 16 项 / 32MB 有界 LRU 缓存与 window.rcodex Bootstrap 自动注入）。
 */
export class SandboxBundleService {
  private readonly cache = new Map<string, CachedBundleEntry>();
  private totalCachedBytes = 0;

  constructor(
    private readonly maxEntries = SANDBOX_BUNDLE_CACHE_MAX_ENTRIES,
    private readonly maxBytes = SANDBOX_BUNDLE_CACHE_MAX_BYTES,
  ) {}

  get cacheStats(): { entries: number; totalBytes: number } {
    return {
      entries: this.cache.size,
      totalBytes: this.totalCachedBytes,
    };
  }

  invalidatePlugin(pluginId: string): void {
    const prefix = `${pluginId}:`;
    for (const [key, entry] of this.cache.entries()) {
      if (key.startsWith(prefix)) {
        this.totalCachedBytes -= entry.byteLength;
        this.cache.delete(key);
      }
    }
  }

  clear(): void {
    this.cache.clear();
    this.totalCachedBytes = 0;
  }

  async getSlotBundle(input: {
    pluginId: string;
    slotType: SandboxSlotType;
    slotId: string;
    pluginRealRoot: string;
    entryPath: string;
  }): Promise<BuiltViewerBundle> {
    const realRoot = await fs.realpath(input.pluginRealRoot);
    const realEntry = await fs.realpath(input.entryPath);
    if (realEntry !== realRoot && !realEntry.startsWith(realRoot + path.sep)) {
      throw new UserPluginActionError(403, "viewer_entry_escape", "入口文件越出插件根目录");
    }

    const entryStat = await fs.stat(realEntry);
    if (!entryStat.isFile()) {
      throw new UserPluginActionError(404, "viewer_entry_not_found", "沙箱入口文件不存在");
    }
    let totalBytes = entryStat.size;
    if (totalBytes > USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES) {
      throw new UserPluginActionError(
        413,
        "viewer_bundle_too_large",
        `插件沙箱资源包超过 ${Math.round(USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES / (1024 * 1024))} MB 上限`,
      );
    }

    let html = await fs.readFile(realEntry, "utf8");
    const fingerprintParts: string[] = [
      OFFLINE_VIEWER_HEADER_CSP,
      BOOTSTRAP_VERSION,
      `${realEntry}:${entryStat.size}:${entryStat.mtimeMs}`,
    ];

    // 先解析样式与脚本 stat 列表以计算稳定 ETag
    const linkMatches = Array.from(html.matchAll(LINK_STYLESHEET_RE)).filter((m) =>
      REL_STYLESHEET_RE.test(`${m[1] ?? ""} ${m[5] ?? ""}`),
    );
    const resolvedStyles: Array<{ start: number; length: number; assetPath: string }> = [];
    for (const match of linkMatches) {
      const href = match[2] ?? match[3] ?? match[4] ?? "";
      const assetPath = await resolveAssetRelativeToEntry(realRoot, realEntry, href, `stylesheet(${href})`);
      const assetStat = await fs.stat(assetPath);
      if (!assetStat.isFile()) {
        throw new UserPluginActionError(400, "viewer_asset_invalid", `样式资源不是文件: ${href}`);
      }
      totalBytes += assetStat.size;
      if (totalBytes > USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES) {
        throw new UserPluginActionError(413, "viewer_bundle_too_large", "插件沙箱资源包超过 8 MB 上限");
      }
      fingerprintParts.push(`${assetPath}:${assetStat.size}:${assetStat.mtimeMs}`);
      resolvedStyles.push({
        start: match.index ?? 0,
        length: match[0].length,
        assetPath,
      });
    }

    const scriptMatches = Array.from(html.matchAll(SCRIPT_TAG_RE));
    const resolvedScripts: Array<{
      start: number;
      length: number;
      assetPath: string;
      openTag: string;
    }> = [];
    for (const match of scriptMatches) {
      const attrsBefore = (match[1] ?? "").trim();
      const src = match[2] ?? match[3] ?? match[4] ?? "";
      const attrsAfter = (match[5] ?? "").trim();
      const assetPath = await resolveAssetRelativeToEntry(realRoot, realEntry, src, `script(${src})`);
      const assetStat = await fs.stat(assetPath);
      if (!assetStat.isFile()) {
        throw new UserPluginActionError(400, "viewer_asset_invalid", `脚本资源不是文件: ${src}`);
      }
      totalBytes += assetStat.size;
      if (totalBytes > USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES) {
        throw new UserPluginActionError(413, "viewer_bundle_too_large", "插件沙箱资源包超过 8 MB 上限");
      }
      fingerprintParts.push(`${assetPath}:${assetStat.size}:${assetStat.mtimeMs}`);
      const mergedAttrs = [attrsBefore, attrsAfter].filter(Boolean).join(" ");
      resolvedScripts.push({
        start: match.index ?? 0,
        length: match[0].length,
        assetPath,
        openTag: mergedAttrs ? `<script ${mergedAttrs}>` : "<script>",
      });
    }

    const etag = `"${createHash("sha256").update(fingerprintParts.join("|")).digest("hex")}"`;
    const cacheKey = `${input.pluginId}:${input.slotType}:${input.slotId}:${etag}`;

    // 若命中 LRU 缓存（Etag 完全一致），先清理该插槽旧版本条目并将本条目移至尾部
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return cached.bundle;
    }

    // 清除同一 pluginId:slotType:slotId 的过期旧 ETag 条目
    const slotPrefix = `${input.pluginId}:${input.slotType}:${input.slotId}:`;
    for (const [k, v] of this.cache.entries()) {
      if (k.startsWith(slotPrefix)) {
        this.totalCachedBytes -= v.byteLength;
        this.cache.delete(k);
      }
    }

    // 逆序内联样式与脚本（注意位置计算，先统计全部文本替换区间再统一重建最安全）
    const styleContents = await Promise.all(resolvedStyles.map((item) => fs.readFile(item.assetPath, "utf8")));
    const scriptContents = await Promise.all(resolvedScripts.map((item) => fs.readFile(item.assetPath, "utf8")));

    const splices: Array<{ start: number; end: number; replacement: string }> = [
      ...resolvedStyles.map((item, idx) => ({
        start: item.start,
        end: item.start + item.length,
        replacement: `<style>\n${escapeInlineStyle(styleContents[idx]!)}\n</style>`,
      })),
      ...resolvedScripts.map((item, idx) => ({
        start: item.start,
        end: item.start + item.length,
        replacement: `${item.openTag}\n${escapeInlineScript(scriptContents[idx]!)}\n</script>`,
      })),
    ].sort((a, b) => b.start - a.start);

    for (const s of splices) {
      html = `${html.slice(0, s.start)}${s.replacement}${html.slice(s.end)}`;
    }

    const finalHtml = injectMetaCspAndBootstrap(html, OFFLINE_VIEWER_META_CSP);
    const htmlByteLength = Buffer.byteLength(finalHtml, "utf8");
    if (htmlByteLength > USER_PLUGIN_MAX_VIEWER_BUNDLE_BYTES) {
      throw new UserPluginActionError(413, "viewer_bundle_too_large", "组装后的沙箱 HTML 超过 8 MB 上限");
    }

    const bundle: BuiltViewerBundle = {
      html: finalHtml,
      etag,
      contentSecurityPolicy: OFFLINE_VIEWER_HEADER_CSP,
    };

    if (htmlByteLength <= this.maxBytes) {
      this.cache.set(cacheKey, { bundle, byteLength: htmlByteLength });
      this.totalCachedBytes += htmlByteLength;
      while (
        this.cache.size > this.maxEntries
        || (this.totalCachedBytes > this.maxBytes && this.cache.size > 0)
      ) {
        const oldestKey = this.cache.keys().next().value;
        if (!oldestKey) break;
        const oldest = this.cache.get(oldestKey)!;
        this.totalCachedBytes -= oldest.byteLength;
        this.cache.delete(oldestKey);
      }
    }

    return bundle;
  }
}

const sharedDefaultBundleService = new SandboxBundleService();

export async function buildFileViewerBundle(
  pluginRealRoot: string,
  entryPath: string,
): Promise<BuiltViewerBundle> {
  return sharedDefaultBundleService.getSlotBundle({
    pluginId: "_direct",
    slotType: "file-viewer",
    slotId: "_default",
    pluginRealRoot,
    entryPath,
  });
}
