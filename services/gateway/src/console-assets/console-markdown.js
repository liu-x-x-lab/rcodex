import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  MAX_MARKDOWN_DATA_IMAGE_BYTES,
  safeMarkdownDataImage,
  sessionMarkdownImageProxyPath,
} from "./console-markdown-image.js?v=console-provider-usage-20260812-schedule-recovery-20261020-console-file-preview-20261020";
import { renderReplyTokens } from "./console-reply-markdown.js";
import { closedHtmlFence, completeHtmlDocument, openReplyPreview, startsHtmlDocument } from "./console-reply-preview.js";
import { languageDescriptorForFence } from "./console-code-language.js?v=console-session-toolbar-20260923-schedule-recovery-20261020";
import { loadCodeReaderModule } from "./console-code-reader.js?v=console-session-toolbar-20260923-schedule-recovery-20261020";
import {
  MarkdownLinkIconBudget,
  markdownExternalLinkView,
} from "./console-markdown-link.js?v=console-rich-links-20260929-schedule-recovery-20261020";
import {
  classifyMarkdownImageSource,
  rebaseMarkdownRelativeHref,
  safeMarkdownUrl,
} from "./console-markdown-url.js?v=console-safe-url-20261014-image-source-20261014-file-markdown-20261015-schedule-recovery-20261020-console-file-preview-20261020";
import { el } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";
import { sessionLocalFileHref } from "./console-file-link.js?v=console-file-preview-20261020";

const SESSION_MARKDOWN_IMAGE_CONCURRENCY = 3;
const MAX_SESSION_MARKDOWN_IMAGE_CACHE_ENTRIES = 128;
const MAX_HIGHLIGHT_BLOCKS_PER_MESSAGE = 12;
const MAX_HIGHLIGHT_CHARACTERS = 16_384;
const sessionMarkdownImageResolveCache = new Map();
const MAX_SESSION_MARKDOWN_IMAGE_BLOB_ENTRIES = 48;
const MAX_SESSION_MARKDOWN_IMAGE_BLOB_BYTES = 48 * 1024 * 1024;
// 会话图片读取后保留一份 Object URL：流式输出和实时刷新反复重建消息时直接复用，
// 不再每次都显示“正在加载图片”再请求一遍，避免占位与图片来回切换造成的闪动。
const sessionMarkdownImageBlobCache = new Map();
const sessionMarkdownImageHrefPaths = new Map();
let sessionMarkdownImageBlobBytes = 0;

function sessionMarkdownImageBlobKey(sessionId, relativePath, worktreePath = "") {
  return JSON.stringify([sessionId, worktreePath, relativePath]);
}

function cachedSessionMarkdownImage(sessionId, relativePath, worktreePath = "") {
  const key = sessionMarkdownImageBlobKey(sessionId, relativePath, worktreePath);
  const entry = sessionMarkdownImageBlobCache.get(key);
  if (!entry) return null;
  sessionMarkdownImageBlobCache.delete(key);
  sessionMarkdownImageBlobCache.set(key, entry);
  return entry;
}

function forgetSessionMarkdownImage(sessionId, relativePath, worktreePath = "") {
  const key = sessionMarkdownImageBlobKey(sessionId, relativePath, worktreePath);
  const entry = sessionMarkdownImageBlobCache.get(key);
  if (!entry) return;
  sessionMarkdownImageBlobCache.delete(key);
  sessionMarkdownImageBlobBytes -= entry.size;
  URL.revokeObjectURL(entry.url);
}

function rememberSessionMarkdownImageBlob(sessionId, relativePath, blob, worktreePath = "") {
  forgetSessionMarkdownImage(sessionId, relativePath, worktreePath);
  const entry = { url: URL.createObjectURL(blob), blob, size: Number(blob.size || 0) };
  sessionMarkdownImageBlobCache.set(sessionMarkdownImageBlobKey(sessionId, relativePath, worktreePath), entry);
  sessionMarkdownImageBlobBytes += entry.size;
  while (
    sessionMarkdownImageBlobCache.size > MAX_SESSION_MARKDOWN_IMAGE_BLOB_ENTRIES
    || (sessionMarkdownImageBlobBytes > MAX_SESSION_MARKDOWN_IMAGE_BLOB_BYTES && sessionMarkdownImageBlobCache.size > 1)
  ) {
    const [oldestKey, oldest] = sessionMarkdownImageBlobCache.entries().next().value;
    sessionMarkdownImageBlobCache.delete(oldestKey);
    sessionMarkdownImageBlobBytes -= oldest.size;
    // 仍在页面上的旧图已解码完成，撤销地址不影响显示；之后的重建会重新读取。
    URL.revokeObjectURL(oldest.url);
  }
  return entry;
}

// 消息重建时，把新渲染结果里与旧 DOM 源码完全一致的块换回旧节点：
// 已加载的图片、已高亮的代码和展开状态都保持原样，只有真正变化的块（通常是流式末尾）被替换。
export function adoptUnchangedMarkdownBlocks(previous, next) {
  if (!previous || !next || typeof previous.querySelectorAll !== "function") return;
  const previousRoots = Array.from(previous.querySelectorAll(".markdown-content"));
  const nextRoots = Array.from(next.querySelectorAll(".markdown-content"));
  const count = Math.min(previousRoots.length, nextRoots.length);
  for (let rootIndex = 0; rootIndex < count; rootIndex += 1) {
    const oldBlocks = Array.from(previousRoots[rootIndex].children);
    const newBlocks = Array.from(nextRoots[rootIndex].children);
    const blockCount = Math.min(oldBlocks.length, newBlocks.length);
    for (let index = 0; index < blockCount; index += 1) {
      const oldBlock = oldBlocks[index];
      const newBlock = newBlocks[index];
      if (!oldBlock.rcodexMarkdownSource || oldBlock.rcodexMarkdownSource !== newBlock.rcodexMarkdownSource) {
        continue;
      }
      newBlock.replaceWith(oldBlock);
    }
  }
}

export function createMarkdownController({
  state,
  requestJson,
  requestBlob,
  selectedSession,
  openSessionMarkdownFileLink,
  openImagePreview = null,
}) {
  const pendingImages = new Map();
  const imageQueue = [];
  let activeImageLoads = 0;
  function scheduleImageLoad(task) {
    return new Promise((resolve, reject) => {
      if (imageQueue.length >= 48) { reject(new Error(t("图片加载繁忙，请稍后重试"))); return; }
      imageQueue.push({ task, resolve, reject });
      drainImageLoads();
    });
  }
  function drainImageLoads() {
    while (activeImageLoads < SESSION_MARKDOWN_IMAGE_CONCURRENCY && imageQueue.length) {
      const job = imageQueue.shift();
      activeImageLoads += 1;
      Promise.resolve().then(job.task).then(job.resolve, job.reject).finally(() => {
        activeImageLoads -= 1; drainImageLoads();
      });
    }
  }
  async function loadSessionImage(sessionId, source, signal) {
    if (signal?.aborted || sessionId !== selectedSession()?.id) throw new DOMException("Session changed", "AbortError");
    const file = source.path ? { relativePath: source.path, worktreePath: source.worktreePath || "" }
      : await resolveSessionMarkdownImageFile(sessionId, source.href);
    if (signal?.aborted || sessionId !== selectedSession()?.id) throw new DOMException("Session changed", "AbortError");
    const cached = cachedSessionMarkdownImage(sessionId, file.relativePath, file.worktreePath);
    if (cached) return cached.blob;
    const key = sessionMarkdownImageBlobKey(sessionId, file.relativePath, file.worktreePath);
    // 多个入口共用一次有界图片请求，单个入口取消不影响其他正在查看的入口。
    if (!pendingImages.has(key)) {
      const promise = scheduleImageLoad(() => {
        if (sessionId !== selectedSession()?.id) throw new DOMException("Session changed", "AbortError");
        return requestBlob(sessionMarkdownImageProxyPath(sessionId, file.relativePath, file.worktreePath), { accept: "image/*" });
      })
        .then((blob) => {
          if (blob.size > MAX_MARKDOWN_DATA_IMAGE_BYTES) throw new Error(t("图片超过 10 MiB，无法直接预览。"));
          if (selectedSession()?.id === sessionId) rememberSessionMarkdownImageBlob(sessionId, file.relativePath, blob, file.worktreePath);
          return blob;
        }).finally(() => pendingImages.delete(key));
      pendingImages.set(key, promise);
    }
    const blob = await pendingImages.get(key);
    if (signal?.aborted || sessionId !== selectedSession()?.id) throw new DOMException("Session changed", "AbortError");
    return blob;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  // 缓存命中与异步加载完成使用同一份标记，块源码一致，流式重建时才能沿用同一个图片节点。
  function sessionImageMarkup(url, label, relativePath, worktreePath = "") {
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(label)}" tabindex="0" data-image-preview data-preview-path="${escapeHtml(relativePath)}" data-preview-worktree="${escapeHtml(worktreePath)}">`;
  }

  function safeUrl(value) {
    return safeMarkdownUrl(value, window.location.origin);
  }

  // 文件阅读器渲染工作区里的 .md 时，相对图片和链接要以该文件所在目录为基准；
  // 消息气泡不传基准目录，保持原来按工作区根目录解析的行为。
  let markdownBaseDirectory = "";
  function rebaseMarkdownHref(value) {
    return rebaseMarkdownRelativeHref(value, markdownBaseDirectory);
  }

  function externalLinkMarkup(view, label) {
    const favicon = view.faviconUrl
      ? `<img class="markdown-link-favicon" src="${escapeHtml(view.faviconUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-markdown-link-favicon>`
      : "";
    return `<a class="markdown-external-link tone-${view.tone}" href="${escapeHtml(view.href)}" data-markdown-href="${escapeHtml(view.href)}" data-link-host="${escapeHtml(view.host)}" data-link-tone="${view.tone}" title="${escapeHtml(view.host)}" target="_blank" rel="noopener noreferrer"><span class="markdown-link-logo" aria-hidden="true"><svg class="markdown-link-fallback" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"></circle><path d="M4 12h16M12 4a13 13 0 0 1 0 16M12 4a13 13 0 0 0 0 16"></path></svg>${favicon}</span><span class="markdown-link-label">${label}</span></a>`;
  }

  function imageMarkup(href, labelText) {
      const alt = escapeHtml(labelText);
      const imageHref = rebaseMarkdownHref(href);
      const rawHref = sessionLocalFileHref(imageHref, selectedSession()?.workspacePath, window.location.origin) || imageHref;
      const label = alt || t("图片");
      const dataImage = safeMarkdownDataImage(rawHref);
      if (dataImage) return `<img src="${escapeHtml(dataImage)}" alt="${alt}" tabindex="0" data-image-preview>`;
      const source = classifyMarkdownImageSource(rawHref, window.location.origin);
      if (source.kind === "external") {
        // 外链图片不带 Referer、延迟加载，减少向第三方泄露查看者信息；加载失败时换成占位提示。
        return `<img class="markdown-external-image" src="${escapeHtml(source.value)}" alt="${alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer" tabindex="0" data-image-preview>`;
      }
      // 定时任务结果等页面没有当前会话，无法认证读取会话图片，只保留替代文字，避免一直显示加载中。
      if ((source.kind === "session-path" || source.kind === "session-href") && !selectedSession()?.id) {
        return alt;
      }
      if (source.kind === "session-path" || source.kind === "session-href") {
        const sessionId = selectedSession()?.id || "";
        const cachedFile = source.kind === "session-path"
          ? { relativePath: source.value }
          : sessionMarkdownImageHrefPaths.get(markdownImageCacheKey(sessionId, source.value));
        const cached = cachedFile ? cachedSessionMarkdownImage(sessionId, cachedFile.relativePath, cachedFile.worktreePath) : null;
        if (cached) {
          return sessionImageMarkup(cached.url, labelText || t("图片"), cachedFile.relativePath, cachedFile.worktreePath);
        }
        // 会话内图片一律带认证读取：相对路径直接走图片代理，绝对路径先由服务端换算成工作区路径。
        const attribute = source.kind === "session-path" ? "data-markdown-image-path" : "data-markdown-image-href";
        return `<span class="markdown-local-image is-loading" role="img" aria-label="${label}" ${attribute}="${escapeHtml(source.value)}">${alt || t("正在加载图片")}</span>`;
      }
      return alt;
  }
  function linkMarkup(originalHref, label, iconBudget) {
      const rebasedHref = rebaseMarkdownHref(originalHref);
      const localFile = sessionLocalFileHref(rebasedHref, selectedSession()?.workspacePath, window.location.origin);
      if (localFile) {
        return `<button type="button" class="markdown-file-link" data-markdown-file-href="${escapeHtml(localFile)}">${label}</button>`;
      }
      const rawHref = originalHref;
      const url = safeUrl(rawHref);
      const view = markdownExternalLinkView(rawHref, iconBudget);
      if (view) return externalLinkMarkup(view, label);
      return url
        ? `<a href="${escapeHtml(url || "#")}" data-markdown-href="${escapeHtml(rawHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label;
  }

  const COPY_CODE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg>';
  const COPIED_CODE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5"></path></svg>';

  function codeLanguageTone(langId) {
    if (!langId || langId === "plain-text") return "plain";
    if (["bash", "sh", "shell", "zsh", "powershell", "cmd"].includes(langId)) return "shell";
    if (["json", "yaml", "yml", "toml", "ini", "sql"].includes(langId)) return "data";
    if (["html", "xml", "css", "scss", "markdown", "md"].includes(langId)) return "markup";
    if (langId === "diff") return "diff";
    return "code";
  }

  function appendCodeBlock(root, language, text, position, preview = false) {
    const descriptor = languageDescriptorForFence(language);
    const wrapper = el("div", "markdown-code-block");
    const header = el("div", "markdown-code-header");
    const langLabel = el("span", "markdown-code-language", descriptor.label);
    langLabel.dataset.langTone = codeLanguageTone(descriptor.id);
    header.append(langLabel);
    if (preview) {
      const open = el("button", "markdown-code-copy reply-preview-button");
      open.type = "button";
      open.title = t("网页预览");
      open.setAttribute("aria-label", open.title);
      open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>';
      open.addEventListener("click", () => openReplyPreview(text, open, t));
      header.append(open);
    }
    const copy = el("button", "markdown-code-copy");
    copy.type = "button";
    copy.title = t("复制代码");
    copy.setAttribute("aria-label", t("复制代码"));
    copy.innerHTML = COPY_CODE_SVG;
    let copiedTimer = null;
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.title = t("已复制");
        copy.setAttribute("aria-label", t("已复制"));
        copy.innerHTML = COPIED_CODE_SVG;
        copy.classList.add("is-copied");
        if (copiedTimer !== null) clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
          copiedTimer = null;
          copy.classList.remove("is-copied");
          copy.innerHTML = COPY_CODE_SVG;
          copy.title = t("复制代码");
          copy.setAttribute("aria-label", t("复制代码"));
        }, 1600);
      } catch {
        copy.title = t("复制失败，请手动选择文本。");
        copy.setAttribute("aria-label", t("复制失败，请手动选择文本。"));
      }
    });
    header.append(copy);
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = text;
    pre.append(code);
    wrapper.append(header, pre);
    root.append(wrapper);
    if (descriptor.id === "plain-text" || text.length > MAX_HIGHLIGHT_CHARACTERS
      || position >= MAX_HIGHLIGHT_BLOCKS_PER_MESSAGE) return;
    queueMicrotask(async () => {
      try {
        const { highlightCodeTokens } = await loadCodeReaderModule();
        if (!code.isConnected) return;
        const tokens = highlightCodeTokens(text, descriptor.id);
        if (!tokens) return;
        const fragment = document.createDocumentFragment();
        for (const token of tokens) {
          if (!token.className) {
            fragment.append(document.createTextNode(token.text));
          } else {
            const span = document.createElement("span");
            span.className = token.className;
            span.textContent = token.text;
            fragment.append(span);
          }
        }
        code.replaceChildren(fragment);
      } catch {
        // 高亮失败不影响代码原文与复制。
      }
    });
  }

  function renderMarkdown(textValue, options = {}) {
    const previousBaseDirectory = markdownBaseDirectory;
    markdownBaseDirectory = String(options.baseDirectory || "").replaceAll("\\", "/").replace(/\/+$/g, "");
    try {
      return renderMarkdownBlocks(textValue, options);
    } finally {
      markdownBaseDirectory = previousBaseDirectory;
    }
  }

  function renderMarkdownBlocks(textValue, options) {
    const renderedSessionId = selectedSession()?.id || "";
    const root = el("div", "markdown-content");
    const iconBudget = new MarkdownLinkIconBudget();
    const updateFaviconState = (event) => {
      if (event.type === "error" && event.target instanceof Element && event.target.matches("img.markdown-external-image")) {
        const failed = document.createElement("span");
        failed.className = "markdown-local-image is-broken";
        failed.setAttribute("role", "img");
        failed.setAttribute("aria-label", event.target.getAttribute("alt") || t("图片"));
        failed.textContent = t("图片加载失败");
        failed.title = event.target.getAttribute("src") || "";
        event.target.replaceWith(failed);
        return;
      }
      const favicon = event.target instanceof Element
        ? event.target.closest("[data-markdown-link-favicon]")
        : null;
      if (!favicon) return;
      const logo = favicon.closest(".markdown-link-logo");
      if (event.type === "load") {
        logo?.classList.add("is-loaded");
        return;
      }
      favicon.removeAttribute("src");
      logo?.classList.remove("is-loaded");
    };
    root.addEventListener("load", updateFaviconState, true);
    root.addEventListener("error", updateFaviconState, true);
    root.addEventListener("click", (event) => {
      const imagePlaceholder = event.target instanceof Element
        ? event.target.closest("[data-markdown-image-href], [data-markdown-image-path]")
        : null;
      if (imagePlaceholder?.classList.contains("is-error") && renderedSessionId) {
        void hydrateSessionMarkdownImage(imagePlaceholder, renderedSessionId, true);
        return;
      }
      if (openMarkdownImagePreview(event.target, renderedSessionId)) {
        event.preventDefault();
        return;
      }
      const anchor = event.target instanceof Element ? event.target.closest("button[data-markdown-file-href]") : null;
      const href = anchor?.dataset.markdownFileHref || "";
      if (!href || renderedSessionId !== selectedSession()?.id) return;
      event.preventDefault();
      void openSessionMarkdownFileLink(href, { trigger: anchor });
    });
    root.addEventListener("keydown", (event) => {
      if ((event.key === "Enter" || event.key === " ") && openMarkdownImagePreview(event.target, renderedSessionId)) {
        event.preventDefault();
      }
    });
    // 模板仅承载本地生成且已转义的链接、图片。模型正文不进入 innerHTML。
    const template = document.createElement("template");
    const source = String(textValue || "");
    const htmlCode = (parent, text, index) =>
      appendCodeBlock(parent, "html", text, index, options.allowHtmlPreview === true && completeHtmlDocument(text));
    if (startsHtmlDocument(source)) {
      htmlCode(root, source, 0);
    } else renderReplyTokens(root, source, {
      translate: t,
      code(parent, language, text, index, raw) {
        const preview = options.allowHtmlPreview === true && language.toLowerCase() === "html"
          && closedHtmlFence(raw) && completeHtmlDocument(text);
        appendCodeBlock(parent, language, text, index, preview);
      },
      html(parent, text, index) {
        if (!startsHtmlDocument(text)) return false;
        htmlCode(parent, text, index);
        return true;
      },
      image(href, alt) {template.innerHTML = imageMarkup(href, alt); return template.content.cloneNode(true);},
      link(href, children) {
        template.innerHTML = linkMarkup(href, '<span data-reply-label></span>', iconBudget);
        const fragment = template.content.cloneNode(true);
        fragment.querySelector("[data-reply-label]")?.replaceWith(children);
        return fragment;
      },
    });
    for (const block of Array.from(root.children || [])) block.rcodexMarkdownSource = block.outerHTML;
    queueMicrotask(() => { void resolveSessionMarkdownImages(root, renderedSessionId); });
    return root;
  }

  function isPreviewableMarkdownImagePath(value) {
    return /\.(?:png|jpe?g|gif|webp|avif|bmp)(?:[?#].*)?$/i.test(String(value || "").trim());
  }

  // 点击或回车打开大图；会话图片优先用缓存的 Blob，被淘汰后按路径重新读取。
  function openMarkdownImagePreview(target, sessionId) {
    const image = target instanceof Element ? target.closest("img[data-image-preview]") : null;
    if (!image || typeof openImagePreview !== "function") return false;
    const previewPath = image.dataset.previewPath || "";
    const worktreePath = image.dataset.previewWorktree || "";
    const title = image.getAttribute("alt") || "";
    if (previewPath && sessionId) {
      openImagePreview({
        title,
        trigger: image,
        feedback: { sessionId, source: { path: previewPath, worktreePath } },
        load: (signal) => {
          const cached = cachedSessionMarkdownImage(sessionId, previewPath, worktreePath);
          return cached
            ? Promise.resolve(cached.blob)
            : requestBlob(sessionMarkdownImageProxyPath(sessionId, previewPath, worktreePath), { accept: "image/*", signal });
        },
      });
      return true;
    }
    const src = image.currentSrc || image.getAttribute("src") || "";
    if (!src || src.startsWith("blob:")) return false;
    openImagePreview({ src, title, trigger: image });
    return true;
  }

  function markdownImageCacheKey(sessionId, href) {
    return `${sessionId}\n${href}`;
  }

  function rememberSessionMarkdownImage(key, promise) {
    sessionMarkdownImageResolveCache.delete(key);
    sessionMarkdownImageResolveCache.set(key, promise);
    while (sessionMarkdownImageResolveCache.size > MAX_SESSION_MARKDOWN_IMAGE_CACHE_ENTRIES) {
      sessionMarkdownImageResolveCache.delete(sessionMarkdownImageResolveCache.keys().next().value);
    }
  }

  function resolveSessionMarkdownImageFile(sessionId, href, refresh = false) {
    const key = markdownImageCacheKey(sessionId, href);
    if (!refresh && sessionMarkdownImageResolveCache.has(key)) {
      const cached = sessionMarkdownImageResolveCache.get(key);
      sessionMarkdownImageResolveCache.delete(key);
      sessionMarkdownImageResolveCache.set(key, cached);
      return cached;
    }
    const params = new URLSearchParams({ href });
    const promise = requestJson(
      `/sessions/${encodeURIComponent(sessionId)}/files/resolve?${params.toString()}`,
    ).then((payload) => {
      const file = payload?.file;
      if (!file?.relativePath || !isPreviewableMarkdownImagePath(file.relativePath)) throw new Error(t("该文件不是支持的图片格式。"));
      if (Number(file.size || 0) > MAX_MARKDOWN_DATA_IMAGE_BYTES) throw new Error(t("图片超过 10 MiB，无法直接预览。"));
      sessionMarkdownImageHrefPaths.delete(key);
      sessionMarkdownImageHrefPaths.set(key, file);
      while (sessionMarkdownImageHrefPaths.size > MAX_SESSION_MARKDOWN_IMAGE_CACHE_ENTRIES) {
        sessionMarkdownImageHrefPaths.delete(sessionMarkdownImageHrefPaths.keys().next().value);
      }
      return file;
    }).catch((error) => {
      if (sessionMarkdownImageResolveCache.get(key) === promise) sessionMarkdownImageResolveCache.delete(key);
      throw error;
    });
    rememberSessionMarkdownImage(key, promise);
    return promise;
  }

  async function hydrateSessionMarkdownImage(placeholder, sessionId, refresh = false) {
    const href = placeholder?.dataset.markdownImageHref || "";
    const directPath = placeholder?.dataset.markdownImagePath || "";
    if ((!href && !directPath) || !sessionId) return;
    // 复用的旧块可能仍在读取中，新一轮渲染不再重复发起请求。
    // 已失败的旧块等待用户点击重试，避免流式输出时每次重建都重新请求。
    if (!refresh && (placeholder.dataset.hydrating === "true" || placeholder.classList.contains("is-error"))) return;
    placeholder.dataset.hydrating = "true";
    placeholder.classList.remove("is-error");
    placeholder.classList.add("is-loading");
    placeholder.textContent = t("正在加载图片");
    try {
      if (directPath && !isPreviewableMarkdownImagePath(directPath)) throw new Error(t("该文件不是支持的图片格式。"));
      const file = directPath
        ? { relativePath: directPath, displayName: "" }
        : await resolveSessionMarkdownImageFile(sessionId, href, refresh);
      if (!placeholder.isConnected || state.selectedSessionId !== sessionId) return;
      const blob = await loadSessionImage(sessionId, { path: file.relativePath, worktreePath: file.worktreePath });
      if (!placeholder.isConnected || state.selectedSessionId !== sessionId) return;
      if (blob.size > MAX_MARKDOWN_DATA_IMAGE_BYTES) throw new Error(t("图片超过 10 MiB，无法直接预览。"));
      const { url: objectUrl } = cachedSessionMarkdownImage(sessionId, file.relativePath, file.worktreePath)
        || rememberSessionMarkdownImageBlob(sessionId, file.relativePath, blob, file.worktreePath);
      const template = document.createElement("template");
      template.innerHTML = sessionImageMarkup(objectUrl, placeholder.getAttribute("aria-label") || file.displayName || t("图片"), file.relativePath, file.worktreePath);
      const image = template.content.firstElementChild;
      image.addEventListener("error", () => forgetSessionMarkdownImage(sessionId, file.relativePath, file.worktreePath), { once: true });
      const block = placeholder.closest(".markdown-content > *");
      placeholder.replaceWith(image);
      // 绝对路径图片的块源码里是 href 占位，下一次渲染才会命中缓存输出 <img>，此时不刷新源码以免误判相同。
      if (block?.rcodexMarkdownSource && directPath) block.rcodexMarkdownSource = block.outerHTML;
    } catch {
      delete placeholder.dataset.hydrating;
      if (!placeholder.isConnected || state.selectedSessionId !== sessionId) return;
      placeholder.classList.remove("is-loading");
      placeholder.classList.add("is-error");
      placeholder.textContent = t("图片加载失败，点击重试");
    }
  }

  async function resolveSessionMarkdownImages(root, sessionId) {
    if (!root || !sessionId) return;
    const placeholders = Array.from(root.querySelectorAll("[data-markdown-image-href], [data-markdown-image-path]"));
    for (let index = 0; index < placeholders.length; index += SESSION_MARKDOWN_IMAGE_CONCURRENCY) {
      await Promise.all(
        placeholders.slice(index, index + SESSION_MARKDOWN_IMAGE_CONCURRENCY)
          .map((placeholder) => hydrateSessionMarkdownImage(placeholder, sessionId)),
      );
    }
  }

  return { renderMarkdown, loadSessionImage };
}
