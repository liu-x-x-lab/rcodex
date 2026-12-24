import { createFileDrawerTree, isDownloadOnlyFile } from "./console-file-drawer.js?v=file-drawer-20261029-wide-reader-20261029";
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { acquireSaveFileWritable, downloadFileInChunks } from "./console-file-download.js?v=console-file-download-writable-guard-20261130";
import { sessionFileParams } from "./console-file-link.js?v=console-file-preview-20261020";
import { isHtmlFilePreview, openReplyPreview } from "./console-reply-preview.js";

const SESSION_PREVIEW_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

export function createFilePaneController({
  state, elements, requestJson, requestBlob, requestText, requestFileResponse,
  selectedSession, showSessionNotice, formatBytes, renderSessionToolWindows,
  el, clearNode, emptyState, formatDateTime, languageDescriptorForFile,
  loadCodeReaderModule,
  sessionFileTreeRows, storeSessionDirectoryListing, toggleSessionFileDirectory,
  sessionFileDirectoryAncestors, limitSessionFileSearchResults,
  createSessionFileTreeState, isAssistantSession,
  renderMarkdown = null,
  openImagePreview = null,
  beforeOpen = () => {},
}) {
  let sessionFileGeneration = 0;
  let sessionFileSearchTimer = 0;
  let sessionFileSearchController = null;
  let sessionFilePreviewController = null;
  let sessionFileDownloadController = null;
  let sessionFileDirectoryControllers = new Map();
  let sessionCodeReader = null;
  let sessionFileRenderToken = 0;
  let sessionFileLinkController = null;
  let lastDownloadProgressRenderAt = 0;
  const saveFilePickerState = { writeBlocked: false };
  const fileTree = createFileDrawerTree({
    tree: elements.sessionFileTree, renderEntry: renderSessionFileEntry, emptyState,
  });

  function isMarkdownFilePreview(preview) {
    return preview?.previewType === "text" && preview.languageId === "markdown"
      && typeof renderMarkdown === "function";
  }

  function showsMarkdownRendering(preview) {
    return isMarkdownFilePreview(preview) && state.sessionFileMarkdownView !== "source";
  }

  function fileExtension(filePath = "") {
    const name = String(filePath || "").toLowerCase();
    const index = name.lastIndexOf(".");
    return index >= 0 ? name.slice(index) : "";
  }

  function isPreviewableImageFile(entry) {
    return SESSION_PREVIEW_IMAGE_EXTENSIONS.has(fileExtension(entry?.path || entry?.name || ""));
  }

  function revokeSessionFilePreviewUrl() {
    if (state.sessionFilePreviewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(state.sessionFilePreviewUrl);
    }
    state.sessionFilePreviewUrl = "";
  }

  function disposeSessionFilePreviewContent() {
    sessionFilePreviewController?.abort();
    sessionFilePreviewController = null;
    sessionFileRenderToken += 1;
    sessionCodeReader?.destroy();
    sessionCodeReader = null;
    revokeSessionFilePreviewUrl();
    clearNode(elements.sessionFilePreviewBody);
  }

  function disposeSessionFileRequests() {
    sessionFileLinkController?.abort();
    sessionFileLinkController = null;
    window.clearTimeout(sessionFileSearchTimer);
    sessionFileSearchTimer = 0;
    sessionFileSearchController?.abort();
    sessionFileSearchController = null;
    sessionFileDownloadController?.abort();
    sessionFileDownloadController = null;
    for (const controller of sessionFileDirectoryControllers.values()) {
      controller.abort();
    }
    sessionFileDirectoryControllers = new Map();
    disposeSessionFilePreviewContent();
  }

  function showSessionFilePreviewStatus(message) {
    clearNode(elements.sessionFilePreviewBody);
    elements.sessionFilePreviewBody.append(emptyState(message));
  }

  function resetSessionFilePreview() {
    disposeSessionFilePreviewContent();
    state.sessionFilePreview = null;
    state.sessionFilePreviewLoading = false;
    state.sessionFilePreviewError = "";
    state.sessionFilePreviewRequestId += 1;
    showSessionFilePreviewStatus(t("选择一个文件查看内容"));
  }

  function resetSessionFilePane(options = {}) {
    sessionFileGeneration += 1;
    disposeSessionFileRequests();
    // 切换会话也会清理文件资源，不能顺手关闭新会话选中的其他工具。
    if (options.open) state.sessionSidePanel = "files";
    else if (state.sessionSidePanel === "files") state.sessionSidePanel = null;
    state.sessionFileWorktreePath = options.worktreePath || "";
    state.sessionFileBrowserOpen = true;
    state.sessionFileTree = createSessionFileTreeState();
    state.sessionFileSearch = "";
    state.sessionFileSearchResults = [];
    state.sessionFileSearchLoading = false;
    state.sessionFileSearchError = "";
    state.sessionFileLineWrapping = false;
    state.sessionFileDownloadLoading = false;
    state.sessionFileDownloadProgress = null;
    state.sessionFileLoading = false;
    state.sessionFileError = "";
    state.sessionFileRequestId += 1;
    state.sessionFilePreview = null;
    state.sessionFilePreviewLoading = false;
    state.sessionFilePreviewError = "";
    state.sessionFilePreviewRequestId += 1;
    showSessionFilePreviewStatus(t("选择一个文件查看内容"));
  }

  function closeSessionFilePane({ restoreFocus = true } = {}) {
    resetSessionFilePane();
    renderSessionToolWindows();
    if (restoreFocus) elements.sessionFilesToggle?.focus({ preventScroll: true });
  }

  function closeSessionFileReader() {
    const path = state.sessionFilePreview?.path;
    resetSessionFilePreview();
    renderSessionFilePane();
    // 关闭阅读区保留目录展开和列表滚动，回到刚才打开的文件。
    const row = [...elements.sessionFileTree.querySelectorAll("[data-file-path]")]
      .find(node => node.dataset.filePath === path);
    (row || elements.sessionFileSearchInput)?.focus({ preventScroll: true });
  }

  async function openSessionMarkdownFileLink(href, options = {}) {
    const session = selectedSession();
    if (!session) {
      return;
    }
    const sessionId = session.id;
    sessionFileLinkController?.abort();
    const controller = new AbortController();
    sessionFileLinkController = controller;
    try {
      const params = new URLSearchParams({ href });
      const payload = await requestJson(
        `/sessions/${encodeURIComponent(sessionId)}/files/resolve?${params.toString()}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted || state.selectedSessionId !== sessionId) {
        return;
      }
      const file = payload?.file;
      if (!file?.relativePath) {
        throw new Error(t("文件链接无效，无法打开。"));
      }
      sessionFileLinkController = null;
      const opening = openSessionFilePane({ worktreePath: file.worktreePath });
      // openSessionFilePane 会清理旧请求；重新登记本次链接，让后续点击或关闭能取消尚未完成的目录展开。
      sessionFileLinkController = controller;
      const generation = sessionFileGeneration;
      await opening;
      if (controller.signal.aborted || generation !== sessionFileGeneration || state.selectedSessionId !== sessionId) return;
      await expandSessionFilePath(file.relativePath);
      if (controller.signal.aborted || generation !== sessionFileGeneration || state.selectedSessionId !== sessionId) {
        return;
      }
      await loadSessionFilePreview({
        type: "file",
        name: file.displayName || file.relativePath,
        path: file.relativePath,
        size: file.size,
        modifiedAt: file.modifiedAt,
      }, {
        line: file.line,
        column: file.column,
      });
    } catch (error) {
      if (!controller.signal.aborted && state.selectedSessionId === sessionId) {
        showSessionNotice(error instanceof Error ? error.message : t("无法打开文件链接"), "risk");
      }
    } finally {
      if (sessionFileLinkController === controller) sessionFileLinkController = null;
    }
  }

  async function openSessionFilePane(options = {}) {
    if (!selectedSession() || isAssistantSession(selectedSession())) {
      return;
    }
    beforeOpen();
    resetSessionFilePane({ open: true, worktreePath: options.worktreePath });
    state.sessionListCompactOpen = false;
    renderSessionToolWindows();
    elements.sessionFileSearchInput?.focus({ preventScroll: true });
    await loadSessionFiles("");
  }

  function renderSessionFileReaderToolbar() {
    const preview = state.sessionFilePreview;
    const textReady = preview?.previewType === "text"
      && typeof preview.content === "string"
      && !state.sessionFilePreviewLoading
      && !state.sessionFilePreviewError;
    const markdownFile = isMarkdownFilePreview(preview);
    const htmlFile = preview?.previewType === "text" && isHtmlFilePreview(preview.path, preview.content);
    const markdownRendered = markdownFile && showsMarkdownRendering(preview);
    elements.sessionFileReader.classList.toggle("is-rendered-preview", markdownRendered
      || preview?.previewType === "image" || preview?.previewType === "download");
    const alreadyReferenced = Boolean(preview?.path) && state.sessionPendingWorkspaceFileRefs.some(
      (reference) => reference.path === preview.path,
    );
    elements.sessionFilePreviewTitle.textContent = preview?.name || t("选择文件");
    elements.sessionFilePreviewTitle.title = preview?.path || "";
    elements.sessionFilePreviewMeta.textContent = preview
      ? [preview.path, typeof preview.size === "number" ? formatBytes(preview.size) : ""]
        .filter(Boolean)
        .join(" · ")
      : t("选择一个文件查看内容");
    elements.sessionFilePreviewMeta.title = preview?.path || "";
    elements.sessionFileLanguage.textContent = preview?.previewType === "image"
      ? t("图片")
      : preview?.previewType === "download" ? t("文件") : preview?.languageLabel || t("纯文本");
    // 代码搜索和自动换行只作用于源码阅读器，渲染预览时不可用。
    elements.sessionFileSearchCode.disabled = !textReady || markdownRendered;
    elements.sessionFileWrapToggle.disabled = !textReady || markdownRendered;
    if (elements.sessionFileMarkdownToggle) {
      elements.sessionFileMarkdownToggle.classList.toggle("hidden", !markdownFile && !htmlFile);
      elements.sessionFileMarkdownToggle.disabled = !textReady;
      elements.sessionFileMarkdownToggle.textContent = t(markdownRendered ? "源码" : "预览");
      const toggleLabel = t(htmlFile ? "网页预览" : markdownRendered ? "查看源码" : "查看渲染效果");
      elements.sessionFileMarkdownToggle.title = toggleLabel;
      elements.sessionFileMarkdownToggle.setAttribute("aria-label", toggleLabel);
    }
    elements.sessionFileWrapToggle.setAttribute(
      "aria-pressed",
      state.sessionFileLineWrapping ? "true" : "false",
    );
    elements.sessionFileCopy.disabled = !textReady;
    elements.sessionFilePreviewReference.textContent = t(alreadyReferenced ? "已引用" : "引用");
    elements.sessionFilePreviewReference.disabled = !preview?.path
      || Boolean(state.sessionFileWorktreePath)
      || alreadyReferenced
      || state.sessionActionLoading;
    elements.sessionFileDownload.disabled = !preview?.path || state.sessionFileDownloadLoading;
    elements.sessionFileDownload.textContent = t(state.sessionFileDownloadLoading ? "下载中" : "下载");
    const downloadProgress = state.sessionFileDownloadProgress;
    const hasDownloadProgress = state.sessionFileDownloadLoading && downloadProgress;
    elements.sessionFileDownloadProgress.hidden = !hasDownloadProgress;
    if (hasDownloadProgress) {
      const receivedBytes = Math.max(0, Number(downloadProgress.receivedBytes) || 0);
      const totalBytes = Number.isSafeInteger(downloadProgress.totalBytes) && downloadProgress.totalBytes >= 0
        ? downloadProgress.totalBytes : null;
      const percent = totalBytes === null
        ? null
        : totalBytes === 0 ? 100 : Math.min(100, Math.max(0, Number(downloadProgress.percent) || 0));
      if (percent === null) {
        elements.sessionFileDownloadProgressBar.removeAttribute("value");
        elements.sessionFileDownloadProgressStatus.textContent = formatBytes(receivedBytes);
      } else {
        elements.sessionFileDownloadProgressBar.value = percent;
        elements.sessionFileDownloadProgressStatus.textContent = `${Math.round(percent)}% · ${formatBytes(receivedBytes)} / ${formatBytes(totalBytes)}`;
      }
      elements.sessionFileDownloadProgressBar.setAttribute("aria-valuetext", elements.sessionFileDownloadProgressStatus.textContent);
    }
  }

  function renderSessionFileEntry(entry, options = {}) {
    if (entry.type === "notice") {
      const notice = el("div", "session-file-tree-notice", t(entry.name));
      notice.style.paddingLeft = `${10 + Math.max(0, Number(entry.depth || 0)) * 14}px`;
      return notice;
    }
    const isDirectory = entry.type === "directory";
    const row = el("button", `session-file-row ${isDirectory ? "directory" : "file"}`);
    row.type = "button";
    row.setAttribute("role", "treeitem");
    row.dataset.filePath = entry.path || "";
    row.setAttribute("aria-level", String(1 + Math.max(0, Number(entry.depth || 0))));
    row.style.paddingLeft = `${8 + Math.max(0, Number(entry.depth || 0)) * 14}px`;
    row.title = entry.path || entry.name || "";
    if (isDirectory) {
      const expanded = state.sessionFileTree.expandedPaths.has(entry.path);
      row.setAttribute("aria-expanded", expanded ? "true" : "false");
      row.addEventListener("click", () => {
        const result = toggleSessionFileDirectory(state.sessionFileTree, entry.path || "");
        if (!state.sessionFileReaderTreeOpen && !result.expanded && state.sessionFilePreview?.path.startsWith(`${entry.path}/`)) resetSessionFilePreview();
        renderSessionFilePane();
        if (result.shouldLoad) {
          void loadSessionDirectory(entry.path || "");
        }
      });
    } else {
      const expanded = state.sessionFilePreview?.path === entry.path;
      row.setAttribute("aria-expanded", String(expanded));
      if (expanded) row.setAttribute("aria-controls", "sessionFileReader");
      row.addEventListener("click", () => {
        if (state.sessionFilePreview?.path === entry.path) {
          if (state.sessionFileReaderTreeOpen) return;
          resetSessionFilePreview();
          renderSessionFilePane();
        } else {
          // 搜索结果可直接阅读，不等待逐层目录请求，避免快点后旧路径覆盖新选择。
          void loadSessionFilePreview(entry);
        }
      });
    }
    row.classList.toggle("active", !isDirectory && state.sessionFilePreview?.path === entry.path);
    const meta = isDirectory
      ? state.sessionFileTree.loadingPaths.has(entry.path) ? t("正在加载") : ""
      : `${formatBytes(entry.size || 0)} · ${formatDateTime(entry.modifiedAt)}`;
    row.append(
      el("span", "session-file-icon"),
      el("span", "session-file-name", entry.name || entry.path || "--"),
    );
    if (meta) row.append(el("span", "session-file-meta", meta));
    return row;
  }

  function renderSessionFileTree() {
    const query = state.sessionFileSearch.trim();
    const rows = query
      ? state.sessionFileSearchResults.map(entry => ({ ...entry, type: "file", depth: 0 }))
      : sessionFileTreeRows(state.sessionFileTree);
    elements.sessionFileSearchStatus.textContent = query
      ? state.sessionFileSearchLoading ? t("正在搜索") : state.sessionFileSearchError
        || tf("{count} 个结果", { count: rows.length })
      : state.sessionFileLoading ? t("正在加载") : "";
    const emptyMessage = query
      ? state.sessionFileSearchLoading ? t("正在搜索") : t("没有匹配的文件")
      : state.sessionFileLoading ? t("正在加载文件树")
        : state.sessionFileError ? t("无法读取工作区") : t("当前工作区没有文件");
    fileTree.render(rows, state.sessionFilePreview?.path, {
      query, emptyMessage, searchResult: Boolean(query),
      expanded: [...state.sessionFileTree.expandedPaths],
      loading: [...state.sessionFileTree.loadingPaths],
      sessionId: state.selectedSessionId,
    });
  }

  function renderSessionFilePane() {
    const session = selectedSession();
    const open = state.sessionSidePanel === "files" && Boolean(session);
    const browsing = open && !state.sessionFilePreview;
    const sidebarOpen = open && !browsing && Boolean(state.sessionFileReaderTreeOpen);
    const browser = elements.sessionFileBrowser;
    const slot = elements.sessionFileReaderSidebarSlot;
    const home = elements.sessionFilePane?.querySelector(".session-file-layout");
    if (browser && slot && home) {
      const targetParent = sidebarOpen ? slot : home;
      if (browser.parentElement !== targetParent) targetParent.append(browser);
      slot.hidden = !sidebarOpen;
    }
    elements.sessionFileReader.classList.toggle("has-tree-sidebar", sidebarOpen);
    elements.sessionFileReaderTreeToggle?.setAttribute("aria-pressed", String(sidebarOpen));
    elements.sessionFileReaderTreeToggle?.classList.toggle("active", sidebarOpen);
    elements.sessionFileReader.hidden = !open || browsing;
    elements.sessionFilePane?.classList.toggle("hidden", !browsing);
    elements.sessionFilePane?.setAttribute("aria-hidden", String(!browsing));
    elements.sessionFilesToggle?.setAttribute("aria-expanded", open ? "true" : "false");
    elements.sessionFilesToggle?.classList.toggle("active", open);
    if (!open) return;
    elements.sessionFilePath.textContent = state.sessionFileWorktreePath
      ? `${state.sessionFileWorktreePath.replaceAll("\\", "/").split("/").at(-1)}/${state.sessionFilePreview?.path || ""}`
      : state.sessionFilePreview?.path
      ? `/${state.sessionFilePreview.path}`
      : t("工作区根目录");
    elements.sessionFilePath.title = state.sessionFileWorktreePath || session?.workspacePath || "";
    elements.sessionFileError.textContent = state.sessionFileError || "";
    elements.sessionFileRefresh.disabled = state.sessionFileLoading;
    elements.sessionFileSearchInput.value = state.sessionFileSearch;
    if (browsing || sidebarOpen) renderSessionFileTree();
    renderSessionFileReaderToolbar();
  }

  async function loadSessionDirectory(relativePath = "", options = {}) {
    const session = selectedSession();
    if (!session || state.sessionSidePanel !== "files") {
      return;
    }
    const path = String(relativePath || "");
    if (!options.refresh && state.sessionFileTree.directories[path]) {
      return;
    }
    sessionFileDirectoryControllers.get(path)?.abort();
    const controller = new AbortController();
    sessionFileDirectoryControllers.set(path, controller);
    const generation = sessionFileGeneration;
    const sessionId = session.id;
    state.sessionFileTree.loadingPaths.add(path);
    state.sessionFileLoading = path === "";
    state.sessionFileError = "";
    state.sessionFileRequestId += 1;
    renderSessionFilePane();
    try {
      const params = sessionFileParams({ path }, state.sessionFileWorktreePath);
      const payload = await requestJson(
        `/sessions/${encodeURIComponent(session.id)}/files?${params.toString()}`,
        { signal: controller.signal },
      );
      if (generation !== sessionFileGeneration || state.selectedSessionId !== sessionId) {
        return;
      }
      storeSessionDirectoryListing(state.sessionFileTree, payload.listing);
    } catch (error) {
      if (controller.signal.aborted || generation !== sessionFileGeneration) {
        return;
      }
      state.sessionFileTree.loadingPaths.delete(path);
      state.sessionFileError = error instanceof Error ? error.message : t("加载文件树失败");
    } finally {
      if (sessionFileDirectoryControllers.get(path) === controller) {
        sessionFileDirectoryControllers.delete(path);
      }
      if (generation === sessionFileGeneration && state.selectedSessionId === sessionId) {
        state.sessionFileLoading = false;
        renderSessionFilePane();
      }
    }
  }

  async function loadSessionFiles(relativePath = "") {
    await loadSessionDirectory(relativePath, { refresh: true });
  }

  async function refreshSessionFileTree() {
    for (const controller of sessionFileDirectoryControllers.values()) {
      controller.abort();
    }
    sessionFileDirectoryControllers = new Map();
    resetSessionFilePreview();
    state.sessionFileTree = createSessionFileTreeState();
    state.sessionFileError = "";
    await loadSessionDirectory("", { refresh: true });
  }

  async function expandSessionFilePath(filePath) {
    for (const directory of sessionFileDirectoryAncestors(filePath)) {
      state.sessionFileTree.expandedPaths.add(directory);
      if (!state.sessionFileTree.directories[directory]) {
        await loadSessionDirectory(directory);
      }
    }
    renderSessionFilePane();
  }

  async function searchSessionFiles() {
    const session = selectedSession();
    const query = state.sessionFileSearch.trim();
    if (!session || state.sessionSidePanel !== "files" || !query) {
      return;
    }
    sessionFileSearchController?.abort();
    const controller = new AbortController();
    sessionFileSearchController = controller;
    const generation = sessionFileGeneration;
    const sessionId = session.id;
    state.sessionFileSearchLoading = true;
    state.sessionFileSearchError = "";
    renderSessionFilePane();
    try {
      const params = new URLSearchParams({ workspacePath: state.sessionFileWorktreePath || session.workspacePath, query });
      const payload = await requestJson(`/filesystem/workspace/search?${params.toString()}`, {
        signal: controller.signal,
      });
      if (
        controller.signal.aborted
        || generation !== sessionFileGeneration
        || state.selectedSessionId !== sessionId
        || state.sessionFileSearch.trim() !== query
      ) {
        return;
      }
      state.sessionFileSearchResults = limitSessionFileSearchResults(payload.results);
    } catch (error) {
      if (!controller.signal.aborted && generation === sessionFileGeneration) {
        state.sessionFileSearchError = error instanceof Error ? error.message : t("搜索文件失败");
        state.sessionFileSearchResults = [];
      }
    } finally {
      if (sessionFileSearchController === controller) {
        sessionFileSearchController = null;
        if (generation === sessionFileGeneration && state.selectedSessionId === sessionId) {
          state.sessionFileSearchLoading = false;
          renderSessionFilePane();
        }
      }
    }
  }

  async function loadSessionFilePreview(entry, options = {}) {
    const session = selectedSession();
    if (!session || state.sessionSidePanel !== "files" || entry?.type !== "file") {
      return;
    }
    disposeSessionFilePreviewContent();
    // 阅读器在同一个浮层替代目录；返回时复用已有文件树和滚动位置。
    const previewType = isPreviewableImageFile(entry) ? "image" : "text";
    const descriptor = languageDescriptorForFile(entry.path || entry.name || "");
    const basePreview = {
      name: entry.name || entry.path || t("文件"),
      path: entry.path || "",
      size: entry.size,
      modifiedAt: entry.modifiedAt || "",
      worktreePath: state.sessionFileWorktreePath || "",
      previewType,
      languageId: descriptor.id,
      languageLabel: descriptor.label,
    };
    const controller = new AbortController();
    sessionFilePreviewController = controller;
    const requestId = state.sessionFilePreviewRequestId + 1;
    const generation = sessionFileGeneration;
    const sessionId = session.id;
    state.sessionFilePreviewRequestId = requestId;
    state.sessionFilePreview = basePreview;
    state.sessionFilePreviewError = "";
    state.sessionFilePreviewLoading = true;
    showSessionFilePreviewStatus(t("正在加载预览"));
    renderSessionFilePane();

    elements.sessionFilePreviewTitle.focus({ preventScroll: true });
    try {
      if (isDownloadOnlyFile(entry)) {
        state.sessionFilePreview = { ...basePreview, previewType: "download" };
        showSessionFilePreviewStatus(t("此文件不提供预览，可直接下载。"));
        return;
      }
      if (previewType === "image") {
        if (Number(entry.size || 0) > 10 * 1_048_576) {
          throw new Error(t("图片超过 10 MiB，不在浏览器内预览。可直接下载该文件。"));
        }
        const params = sessionFileParams({ path: basePreview.path, preview: "1" }, basePreview.worktreePath);
        const blob = await requestBlob(
          `/sessions/${encodeURIComponent(session.id)}/images?${params.toString()}`,
          { accept: "image/*", signal: controller.signal },
        );
        if (
          controller.signal.aborted
          || generation !== sessionFileGeneration
          || state.selectedSessionId !== sessionId
          || state.sessionFilePreviewRequestId !== requestId
        ) {
          return;
        }
        const url = URL.createObjectURL(blob);
        state.sessionFilePreviewUrl = url;
        state.sessionFilePreview = { ...basePreview, url };
        clearNode(elements.sessionFilePreviewBody);
        const image = document.createElement("img");
        image.className = "session-file-preview-image";
        image.alt = basePreview.name;
        image.src = url;
        if (openImagePreview) {
          image.tabIndex = 0;
          image.style.cursor = "zoom-in";
          const open = () => openImagePreview({ title: basePreview.name, trigger: image, load: () => Promise.resolve(blob),
            feedback: { sessionId, source: { path: basePreview.path, worktreePath: basePreview.worktreePath } } });
          image.addEventListener("click", open);
          image.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
          });
        }
        elements.sessionFilePreviewBody.append(image);
        return;
      }

      const params = sessionFileParams({ path: basePreview.path }, basePreview.worktreePath);
      const result = await requestText(
        `/sessions/${encodeURIComponent(session.id)}/files/content?${params.toString()}`,
        { signal: controller.signal },
      );
      if (
        controller.signal.aborted
        || generation !== sessionFileGeneration
        || state.selectedSessionId !== sessionId
        || state.sessionFilePreviewRequestId !== requestId
      ) {
        return;
      }
      if (result.text.includes("\0")) {
        state.sessionFilePreview = { ...basePreview, previewType: "download" };
        showSessionFilePreviewStatus(t("此文件不提供预览，可直接下载。"));
        return;
      }
      state.sessionFilePreview = { ...basePreview, content: result.text };
      // 从带行号的链接打开 Markdown 时需要定位到具体行，先显示源码。
      if (options.line && isMarkdownFilePreview(state.sessionFilePreview)) {
        state.sessionFileMarkdownView = "source";
      }
      await renderSessionTextPreview(options);
    } catch (error) {
      if (controller.signal.aborted || generation !== sessionFileGeneration
        || state.selectedSessionId !== sessionId || state.sessionFilePreviewRequestId !== requestId) {
        return;
      }
      state.sessionFilePreviewError = error instanceof Error ? error.message : t("无法读取文件内容");
      showSessionFilePreviewStatus(state.sessionFilePreviewError);
    } finally {
      if (sessionFilePreviewController === controller) {
        sessionFilePreviewController = null;
      }
      if (
        generation === sessionFileGeneration
        && state.selectedSessionId === sessionId
        && state.sessionFilePreviewRequestId === requestId
      ) {
        state.sessionFilePreviewLoading = false;
        renderSessionFilePane();
      }
    }
  }

  // 按当前视图渲染已读取的文本：Markdown 默认显示渲染效果，可切回源码阅读器；
  // 切换只重绘预览区，不重新请求文件内容。
  async function renderSessionTextPreview(options = {}) {
    const preview = state.sessionFilePreview;
    if (typeof preview?.content !== "string") {
      return;
    }
    const renderToken = ++sessionFileRenderToken;
    sessionCodeReader?.destroy();
    sessionCodeReader = null;
    if (showsMarkdownRendering(preview)) {
      clearNode(elements.sessionFilePreviewBody);
      const page = el("article", "session-file-markdown");
      const slashIndex = preview.path.lastIndexOf("/");
      const directory = slashIndex >= 0 ? preview.path.slice(0, slashIndex) : "";
      page.append(renderMarkdown(preview.content, {
        // 外部 worktree 的 Markdown 相对资源必须继续指向该 worktree，不能串读主工作区同名文件。
        baseDirectory: preview.worktreePath ? `${preview.worktreePath}/${directory}` : directory,
      }));
      elements.sessionFilePreviewBody.append(page);
      return;
    }
    const readerModule = await loadCodeReaderModule();
    if (renderToken !== sessionFileRenderToken || state.sessionFilePreview !== preview) {
      return;
    }
    clearNode(elements.sessionFilePreviewBody);
    sessionCodeReader = readerModule.createReadOnlyCodeReader({
      parent: elements.sessionFilePreviewBody,
      content: preview.content,
      fileName: preview.path,
      lineWrapping: state.sessionFileLineWrapping,
    });
    if (options.line) {
      sessionCodeReader.revealLine(options.line, options.column);
    }
  }

  async function toggleSessionFileMarkdownView() {
    const preview = state.sessionFilePreview;
    if (preview?.previewType === "text" && isHtmlFilePreview(preview.path, preview.content)) {
      openReplyPreview(preview.content, elements.sessionFileMarkdownToggle, t);
      return;
    }
    if (!isMarkdownFilePreview(preview) || typeof preview.content !== "string") {
      return;
    }
    state.sessionFileMarkdownView = state.sessionFileMarkdownView === "source" ? "rendered" : "source";
    renderSessionFileReaderToolbar();
    try {
      await renderSessionTextPreview();
    } catch (error) {
      showSessionFilePreviewStatus(error instanceof Error ? error.message : t("无法读取文件内容"));
    }
    renderSessionFileReaderToolbar();
  }

  function copySessionFileContent() {
    const content = state.sessionFilePreview?.content;
    if (typeof content !== "string") {
      return;
    }
    if (!navigator.clipboard) {
      showSessionNotice(t("当前浏览器不支持剪贴板。"), "risk");
      return;
    }
    navigator.clipboard.writeText(content).then(
      () => showSessionNotice(t("已复制文件内容。")),
      () => showSessionNotice(t("复制失败，请在代码区域手动选择。"), "risk"),
    );
  }

  async function downloadSelectedSessionFile() {
    const session = selectedSession();
    const preview = state.sessionFilePreview;
    if (!session || !preview?.path || state.sessionFileDownloadLoading) {
      return;
    }
    sessionFileDownloadController?.abort();
    const controller = new AbortController();
    sessionFileDownloadController = controller;
    state.sessionFileDownloadLoading = true;
    state.sessionFileDownloadProgress = null;
    lastDownloadProgressRenderAt = 0;
    renderSessionFileReaderToolbar();
    try {
      const writable = await acquireSaveFileWritable({
        suggestedName: preview.name || "download",
        state: saveFilePickerState,
      });
      const params = sessionFileParams({ path: preview.path }, preview.worktreePath);
      const blob = await downloadFileInChunks(requestFileResponse,
        `/sessions/${encodeURIComponent(session.id)}/files/download?${params.toString()}`,
        {
          signal: controller.signal,
          writable,
          onProgress: (progress) => {
            if (sessionFileDownloadController !== controller || state.sessionFilePreview?.path !== preview.path) return;
            state.sessionFileDownloadProgress = progress;
            const now = Date.now();
            const completed = progress.percent === 100;
            if (!completed && lastDownloadProgressRenderAt && now - lastDownloadProgressRenderAt < 100) return;
            lastDownloadProgressRenderAt = now;
            renderSessionFileReaderToolbar();
          },
        },
      );
      if (controller.signal.aborted || !blob) {
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = preview.name || "download";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== "AbortError") {
        showSessionNotice(t(error instanceof Error ? error.message : "下载文件失败"), "risk");
      }
    } finally {
      if (sessionFileDownloadController === controller) {
        sessionFileDownloadController = null;
        state.sessionFileDownloadLoading = false;
        state.sessionFileDownloadProgress = null;
        lastDownloadProgressRenderAt = 0;
        renderSessionFileReaderToolbar();
      }
    }
  }

  return {
    updateFileSearch(value) {
      sessionFileSearchController?.abort();
      window.clearTimeout(sessionFileSearchTimer);
      if (!(state.sessionFileReaderTreeOpen && state.sessionFilePreview)) resetSessionFilePreview();
      state.sessionFileSearch = value;
      state.sessionFileSearchResults = [];
      state.sessionFileSearchError = "";
      state.sessionFileSearchLoading = Boolean(value.trim());
      renderSessionFilePane();
      if (value.trim()) sessionFileSearchTimer = window.setTimeout(() => void searchSessionFiles(), 200);
    },
    toggleSessionFileReaderTree(force) {
      state.sessionFileReaderTreeOpen = typeof force === "boolean" ? force : !state.sessionFileReaderTreeOpen;
      if (state.sessionFileReaderTreeOpen && !state.sessionFileTree.directories[""] && !state.sessionFileLoading) {
        void loadSessionDirectory("").then(() => { if (state.sessionFilePreview?.path) void expandSessionFilePath(state.sessionFilePreview.path); });
      }
      renderSessionFilePane();
    },
    fileExtension,
    resetSessionFilePane,
    closeSessionFilePane,
    closeSessionFileReader,
    openSessionFilePane,
    openSessionMarkdownFileLink,
    renderSessionFilePane,
    renderSessionFileTree,
    renderSessionFileReaderToolbar,
    loadSessionFiles,
    refreshSessionFileTree,
    loadSessionFilePreview,
    copySessionFileContent,
    downloadSelectedSessionFile,
    disposeSessionFileRequests,
    revokeSessionFilePreviewUrl,
    disposeSessionFilePreviewContent,
    expandSessionFilePath,
    searchSessionFiles,
    // Event-listener helpers for internal state
    abortFileSearchController() { sessionFileSearchController?.abort(); },
    clearFileSearchTimer() { window.clearTimeout(sessionFileSearchTimer); sessionFileSearchTimer = 0; },
    scheduleFileSearch(delay) { sessionFileSearchTimer = window.setTimeout(() => void searchSessionFiles(), delay); },
    toggleSessionFileMarkdownView,
    openFileCodeSearch() { sessionCodeReader?.openSearch(); },
    setFileCodeLineWrapping(value) { sessionCodeReader?.setLineWrapping(value); },
  };
}
