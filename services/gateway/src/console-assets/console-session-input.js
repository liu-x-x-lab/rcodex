export const MAX_PENDING_SESSION_FILES = 5;
export const MAX_PENDING_WORKSPACE_REFERENCES = 5;
export const MAX_WORKSPACE_REFERENCE_FILE_BYTES = 1_048_576;
export const MAX_WORKSPACE_REFERENCE_TOTAL_BYTES = 2 * 1_048_576;
export const SESSION_SEND_SHORTCUT_MODES = Object.freeze(["ctrl-enter", "enter"]);
export const DEFAULT_SESSION_SEND_SHORTCUT = "ctrl-enter";

export function normalizeSessionSendShortcut(value) {
  return value === "enter" ? "enter" : DEFAULT_SESSION_SEND_SHORTCUT;
}

export function nextSessionSendShortcut(value) {
  return normalizeSessionSendShortcut(value) === "enter" ? "ctrl-enter" : "enter";
}

export function shouldSubmitPromptOnKeydown(event, mode = DEFAULT_SESSION_SEND_SHORTCUT) {
  // 忽略中文等输入法组合态（含旧浏览器 keyCode 229），防止选词回车误发送。
  if (!event || event.key !== "Enter" || event.isComposing || event.keyCode === 229) {
    return false;
  }
  if (normalizeSessionSendShortcut(mode) === "enter") {
    return !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
  }
  return Boolean((event.ctrlKey || event.metaKey) && !event.altKey);
}

export function isMacPlatform(navigatorLike = globalThis?.navigator) {
  const platform = String(navigatorLike?.userAgentData?.platform || navigatorLike?.platform || "");
  if (/mac/i.test(platform)) {
    return true;
  }
  return /macintosh|mac os x/i.test(String(navigatorLike?.userAgent || ""));
}

export function sessionSendShortcutPresentation(
  mode = DEFAULT_SESSION_SEND_SHORTCUT,
  { isMac = false } = {},
) {
  const normalized = normalizeSessionSendShortcut(mode);
  const modifierOptionLabel = isMac ? "⌘ + ↵" : "Ctrl + ↵";
  const enterOptionLabel = "↵";
  if (normalized === "enter") {
    return {
      mode: "enter",
      isEnterSend: true,
      isMac: Boolean(isMac),
      modifierOptionLabel,
      enterOptionLabel,
      promptPlaceholderKey: "继续输入需求，Enter 发送，Shift+Enter 换行",
    };
  }
  return {
    mode: "ctrl-enter",
    isEnterSend: false,
    isMac: Boolean(isMac),
    modifierOptionLabel,
    enterOptionLabel,
    promptPlaceholderKey: isMac
      ? "继续输入需求，⌘+Enter 发送"
      : "继续输入需求，Ctrl+Enter 发送",
  };
}

function fileIdentity(file) {
  return [file?.name || "", Number(file?.size || 0), Number(file?.lastModified || 0)].join(":");
}

export function addPendingSessionFiles(currentFiles, incomingFiles) {
  // 这里只检查浏览器提供的元数据，不读取或解码文件，避免选择大附件时占用额外内存。
  const files = Array.isArray(currentFiles)
    ? currentFiles.slice(0, MAX_PENDING_SESSION_FILES)
    : [];
  const seen = new Set(files.map(fileIdentity));
  let rejectedCount = 0;

  for (const file of Array.from(incomingFiles || [])) {
    if (!file || typeof file.name !== "string") {
      continue;
    }
    const identity = fileIdentity(file);
    if (seen.has(identity)) {
      continue;
    }
    if (files.length >= MAX_PENDING_SESSION_FILES) {
      rejectedCount += 1;
      continue;
    }
    seen.add(identity);
    files.push(file);
  }

  return { files, rejectedCount };
}

export function clipboardImageFiles(clipboardData) {
  const directFiles = Array.from(clipboardData?.files || []);
  const itemFiles = Array.from(clipboardData?.items || [])
    .filter((item) => item?.kind === "file")
    .map((item) => item.getAsFile?.())
    .filter(Boolean);
  const files = directFiles.length > 0 ? directFiles : itemFiles;
  return files.filter((file) => String(file.type || "").toLowerCase().startsWith("image/"));
}

export function addPendingWorkspaceFileReference(currentReferences, reference) {
  const references = Array.isArray(currentReferences)
    ? currentReferences.slice(0, MAX_PENDING_WORKSPACE_REFERENCES)
    : [];
  if (!reference?.path || !reference?.name) {
    return { references, error: "invalid_reference" };
  }
  if (references.some((item) => item.path === reference.path)) {
    return { references, error: "" };
  }
  if (Number(reference.size || 0) > MAX_WORKSPACE_REFERENCE_FILE_BYTES) {
    return { references, error: "reference_too_large" };
  }
  if (references.length >= MAX_PENDING_WORKSPACE_REFERENCES) {
    return { references, error: "too_many_references" };
  }
  const totalBytes = references.reduce((total, item) => total + Number(item.size || 0), 0)
    + Number(reference.size || 0);
  if (totalBytes > MAX_WORKSPACE_REFERENCE_TOTAL_BYTES) {
    return { references, error: "references_too_large" };
  }
  return {
    references: [...references, {
      name: String(reference.name),
      path: String(reference.path),
      size: Number(reference.size || 0),
      modifiedAt: String(reference.modifiedAt || ""),
    }],
    error: "",
  };
}

export async function uploadConsoleSessionAttachments({
  token,
  sessionId,
  files,
  fetchImpl = globalThis.fetch,
  onUnauthorized = () => {},
  resolvePath = (path) => path,
}) {
  if (!Array.isArray(files) || files.length === 0) {
    return [];
  }
  const body = new FormData();
  for (const file of files) {
    body.append("files", file, file.name);
  }
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetchImpl(
    resolvePath(`/sessions/${encodeURIComponent(sessionId)}/attachments`),
    { method: "POST", headers, body },
  );
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    onUnauthorized();
    throw new Error("unauthorized");
  }
  if (!response.ok) {
    throw new Error(payload.message || `附件上传失败：HTTP ${response.status}`);
  }
  return Array.isArray(payload.attachments) ? payload.attachments : [];
}
