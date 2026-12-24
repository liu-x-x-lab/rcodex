import path from "node:path";

const EXECUTABLE_SUFFIXES = new Set((
  "app command tool pkg dmg mpkg action workflow applescript scpt scptd terminal "
  + "webloc inetloc fileloc mobileconfig prefpane kext dylib so osax bundle "
  + "exe msi msp msu bat cmd com scr pif vbs vbe js jse wsf wsh ps1 psm1 psd1 ps1xml "
  + "hta lnk url reg inf scf cpl dll jar msc sct appref-ms application msix msixbundle "
  + "sh bash zsh fish csh ksh py pyw rb pl php tcl lua mjs cjs desktop run elf appimage bin "
  + "xlam xlsm xltm docm dotm potm ppam ppsm pptm xll udf mdb accdb chm gadget ws"
).split(" "));
const WEB_SUFFIXES = new Set("html htm xhtml xht shtml mhtml mht svg svgz".split(" "));
const CONTROL = /[\u0000-\u001f\u007f]/;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;
export const FILE_HEADER_BYTES = 4096;
const MAX_DOWNLOAD_PATH_LENGTH = 32_768;
const MAX_FILE_NAME_BYTES = 240;
const DOWNLOAD_ROUTE = /^(?:\/(botgroups|sessions)\/([^/]+)|\/workspace)\/files\/download$/;
const REMOTE_NODE_PREFIX = /^\/nodes\/((?!local\/)[a-z0-9][a-z0-9_-]{1,63})\/api(?=\/)/;
const ALLOWED_QUERY = {
  botgroups: new Set(["path", "scope", "fileToken", "inline"]),
  sessions: new Set(["path", "worktreePath"]),
  workspace: new Set(["path", "workspacePath"]),
};
const MESSAGES = {
  forbidden: "只有当前空间的主窗口可以打开文件。",
  unavailable: "当前无法使用本机应用打开文件。",
  invalid_request: "文件打开参数无效。",
  invalid_download_path: "文件下载地址无效。",
  unsafe_type: "此文件类型不能通过此方式打开。",
  too_large: "文件超出本机打开的大小限制（100 MB）。",
  changed: "文件已变化，请重新打开。",
  download_failed: "下载文件失败，请检查连接和登录状态后重试。",
  cache_failed: "无法保存文件，请检查本机磁盘空间或权限。",
  open_failed: "本机应用未能打开此文件。",
  busy: "正在处理另一个文件，请稍后重试。",
  stale: "当前空间已变化，请重新打开文件。",
};

export class DesktopFileOpenError extends Error {
  constructor(code) {
    super(MESSAGES[code]);
    this.code = `desktop_file_${code}`;
  }
}

export function fileOpenFailure(error) {
  const failure = error instanceof DesktopFileOpenError ? error : new DesktopFileOpenError("unavailable");
  return { ok: false, code: failure.code, message: failure.message };
}

export function safeOpenFileName(value, action) {
  if (typeof value !== "string" || Buffer.byteLength(value) > MAX_FILE_NAME_BYTES) {
    throw new DesktopFileOpenError("invalid_request");
  }
  const cleaned = value.replace(BIDI, "").trim().replace(/[. ]+$/, "");
  const folded = cleaned.normalize("NFKC");
  if (!folded.replace(/[. ]/g, "") || /[/\\]/.test(folded) || CONTROL.test(value)) {
    throw new DesktopFileOpenError("invalid_request");
  }
  const suffixes = folded.toLowerCase().split(/[.:]/).slice(1).map((part) => part.trim());
  if (suffixes.some((suffix) => EXECUTABLE_SUFFIXES.has(suffix))
      || (action === "default" && suffixes.some((suffix) => WEB_SUFFIXES.has(suffix)))) {
    throw new DesktopFileOpenError("unsafe_type");
  }
  const safeName = cleaned.replace(/[<>:"|?*]/g, "_");
  return /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(?:\s*\.|$)/i.test(safeName.normalize("NFKC"))
    ? `_${safeName}`
    : safeName;
}

function invalidDownloadPath() {
  return new DesktopFileOpenError("invalid_download_path");
}

function checkPathParameter(value, relative) {
  if (!value.trim() || CONTROL.test(value) || /%(?:25|2e|2f|5c|00)/i.test(value)
      || value.split(/[/\\]/).some((part) => /^(?:\.{1,2}) *$/.test(part))
      || (relative && (/^[/\\]/.test(value) || /^[a-z]:/i.test(value)))) {
    throw invalidDownloadPath();
  }
}

function parseDownloadPath(value, action) {
  if (typeof value !== "string" || value.length > MAX_DOWNLOAD_PATH_LENGTH
      || !value.startsWith("/") || /[\\#\s]/.test(value) || CONTROL.test(value)
      || /%(?![\da-f]{2})/i.test(value)) {
    throw invalidDownloadPath();
  }
  const queryAt = value.indexOf("?");
  const pathname = queryAt < 0 ? value : value.slice(0, queryAt);
  const nodePrefix = REMOTE_NODE_PREFIX.exec(pathname)?.[0] ?? "";
  const route = pathname.slice(nodePrefix.length).replace(/^\/api(?=\/)/, "");
  if (nodePrefix && nodePrefix + route !== pathname) throw invalidDownloadPath();
  const match = DOWNLOAD_ROUTE.exec(route);
  if (!match) throw invalidDownloadPath();
  if (match[2]) {
    const id = decodeURIComponent(match[2]);
    if (!/^[a-z\d._:@+-]{1,256}$/i.test(id) || id === "." || id === "..") throw invalidDownloadPath();
  }
  const family = match[1] ?? "workspace";
  const query = new URLSearchParams(queryAt < 0 ? "" : value.slice(queryAt + 1));
  const seen = new Set();
  for (const [key, entry] of query) {
    if (!ALLOWED_QUERY[family].has(key) || seen.has(key) || CONTROL.test(entry)) throw invalidDownloadPath();
    seen.add(key);
    if (key === "path" || key === "worktreePath" || key === "workspacePath") {
      checkPathParameter(entry, key === "path");
      if (key === "path") safeOpenFileName(path.win32.basename(entry), action);
    } else if ((key === "scope" && !["workspace", "deliverables", "attachments"].includes(entry))
        || (key === "inline" && entry !== "1")
        || (key === "fileToken" && (!/^[\w.-]+$/.test(entry) || query.has("path") || query.has("scope")))) {
      throw invalidDownloadPath();
    }
  }
  if ((!query.has("path") && !query.has("fileToken"))
      || (family === "workspace" && !query.has("workspacePath"))) throw invalidDownloadPath();
  query.delete("inline");
  const search = query.toString();
  // 节点前缀只负责选路；下游仍必须命中同一白名单。工作区逻辑地址映射到现有 Gateway 路由。
  const gatewayRoute = family === "workspace" ? "/filesystem/download" : route;
  return {
    path: `${nodePrefix}${gatewayRoute}${search ? `?${search}` : ""}`,
    remoteNode: Boolean(nodePrefix),
    referenced: query.has("fileToken"),
  };
}

export function validateFileOpenRequest(value) {
  if (!value || !["default", "reveal"].includes(value.action)
      || (value.readonly !== undefined && typeof value.readonly !== "boolean")
      || (value.revisionKey !== undefined
        && (typeof value.revisionKey !== "string" || value.revisionKey.length > 512))) {
    throw new DesktopFileOpenError("invalid_request");
  }
  safeOpenFileName(value.fileName, value.action);
  let download;
  try {
    download = parseDownloadPath(value.downloadPath, value.action);
  } catch (error) {
    throw error instanceof URIError ? invalidDownloadPath() : error;
  }
  return {
    action: value.action,
    download,
    localHintPath: value.localHintPath,
    readonly: value.readonly === true || download.referenced,
    revisionKey: value.revisionKey ?? "",
  };
}

export function downloadResponseFileName(headers, action) {
  const mime = headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
  if (/^(?:application\/(?:x-msdownload|x-executable|x-sh|x-shellscript|x-desktop|java-archive)|(?:text|application)\/(?:javascript|ecmascript))$/.test(mime)
      || (action === "default" && ["text/html", "application/xhtml+xml", "image/svg+xml"].includes(mime))) {
    throw new DesktopFileOpenError("unsafe_type");
  }
  const disposition = headers.get("content-disposition") ?? "";
  const match = /^(?:attachment|inline);\s*filename=(?:"([^"\\]+)"|([^;\s"]+))(?:;\s*filename\*=UTF-8''([^;\s]+))?$/i.exec(disposition);
  if (!match) throw new DesktopFileOpenError("download_failed");
  try {
    const fallbackName = safeOpenFileName(match[1] ?? match[2], action);
    return match[3] ? safeOpenFileName(decodeURIComponent(match[3]), action) : fallbackName;
  } catch (error) {
    throw error instanceof URIError ? new DesktopFileOpenError("download_failed") : error;
  }
}

export function assertSafeFileHeader(header, action) {
  if (action !== "default") return;
  const magic = header.subarray(0, 4).toString("hex");
  const text = (header[0] === 0xff && header[1] === 0xfe
    ? header.toString("utf16le")
    : header[0] === 0xfe && header[1] === 0xff
      ? new TextDecoder("utf-16be").decode(header)
      : header.toString("utf8")).trimStart();
  const markup = text.replace(/^(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*)+/i, "");
  if (magic.startsWith("4d5a") || ["7f454c46", "feedface", "cefaedfe", "feedfacf", "cffaedfe",
    "cafebabe", "bebafeca", "cafebabf", "bfbafeca"].includes(magic)
      || header.subarray(0, 20).toString("hex") === "4c0000000114020000000000c000000000000046"
      || /^(?:#!|\[Desktop Entry\]|\[InternetShortcut\])/i.test(text)
      || /^(?:<!doctype\s+(?:html|svg)\b|<(?:html|head|body|script|svg)(?:[\s/>]|$))/i.test(markup)) {
    throw new DesktopFileOpenError("unsafe_type");
  }
}
