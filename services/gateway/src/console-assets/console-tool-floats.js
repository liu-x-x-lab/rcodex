import { isConsoleEnglish, t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export const TOOL_FLOAT_STORAGE_KEY = "rcodex_console_tool_float_sizes_v1";
const MAX_STORED_PANELS = 8;

const EXPAND_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6"></path><path d="M9 21H3v-6"></path><path d="m21 3-7 7"></path><path d="m3 21 7-7"></path></svg>';
const RESTORE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14h6v6"></path><path d="M20 10h-6V4"></path><path d="m14 10 7-7"></path><path d="m3 21 7-7"></path></svg>';

const FALLBACK_EN = {
  "放大窗口": "Expand window",
  "还原窗口": "Restore window",
  "拖拽调整大小，双击恢复默认": "Drag to resize, double-click to reset",
};

function labelText(zh, translate = t, english = isConsoleEnglish()) {
  const value = translate(zh);
  return english && value === zh && FALLBACK_EN[zh] ? FALLBACK_EN[zh] : value;
}

export function clampToolFloatSize(size, bounds = {}) {
  const minWidth = Math.max(200, Number(bounds.minWidth) || 280);
  const minHeight = Math.max(180, Number(bounds.minHeight) || 240);
  const maxWidth = Math.max(minWidth, Math.floor(Number(bounds.maxWidth) || 1600));
  const maxHeight = Math.max(minHeight, Math.floor(Number(bounds.maxHeight) || 1200));
  const out = {};
  if (Number.isFinite(size?.width)) {
    out.width = Math.round(Math.max(minWidth, Math.min(maxWidth, size.width)));
  }
  if (Number.isFinite(size?.height)) {
    out.height = Math.round(Math.max(minHeight, Math.min(maxHeight, size.height)));
  }
  return out;
}

export function loadToolFloatSizes(storage) {
  if (!storage || typeof storage.getItem !== "function") return {};
  try {
    const raw = storage.getItem(TOOL_FLOAT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result = {};
    for (const [key, value] of Object.entries(parsed).slice(0, MAX_STORED_PANELS)) {
      if (!value || typeof value !== "object") continue;
      const width = Number(value.width);
      const height = Number(value.height);
      const entry = {};
      if (Number.isFinite(width) && width >= 200 && width <= 4000) entry.width = Math.round(width);
      if (Number.isFinite(height) && height >= 180 && height <= 3000) entry.height = Math.round(height);
      if (entry.width || entry.height) result[key] = entry;
    }
    return result;
  } catch {
    return {};
  }
}

export function saveToolFloatSizes(storage, sizes) {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    const trimmed = Object.fromEntries(Object.entries(sizes || {}).slice(-MAX_STORED_PANELS));
    storage.setItem(TOOL_FLOAT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 浏览器禁用或配额满时忽略持久化错误，不影响当前会话缩放。
  }
}

function isPanelVisible(panel) {
  if (!panel || panel.hidden) return false;
  if (panel.classList?.contains("hidden")) return false;
  if (panel.getAttribute?.("aria-hidden") === "true") return false;
  return true;
}

/**
 * 统一管理会话区右上角悬浮工具窗的三向拖拽缩放、尺寸持久化与一键放大/还原。
 */
export function createSessionToolFloatController({
  layer,
  document = globalThis.document,
  storage = globalThis.localStorage,
  onExpandChange = null,
  translate = t,
  isEnglish = isConsoleEnglish,
} = {}) {
  const attached = new Map();
  const sizes = loadToolFloatSizes(storage);
  let observer = null;

  function applyStoredSize(panel, key) {
    const stored = sizes[key];
    if (stored?.width) panel.style.setProperty("--tool-float-w", `${stored.width}px`);
    else panel.style.removeProperty("--tool-float-w");
    if (stored?.height) panel.style.setProperty("--tool-float-h", `${stored.height}px`);
    else panel.style.removeProperty("--tool-float-h");
  }

  function syncExpandedState() {
    if (!layer) return;
    let anyExpanded = false;
    for (const record of attached.values()) {
      if (record.panel.classList.contains("is-expanded") && isPanelVisible(record.panel)) {
        anyExpanded = true;
        break;
      }
    }
    layer.classList.toggle("has-expanded-float", anyExpanded);
  }

  function updateExpandButton(record) {
    if (!record.expandBtn) return;
    const expanded = record.panel.classList.contains("is-expanded");
    const label = labelText(expanded ? "还原窗口" : "放大窗口", translate, isEnglish());
    record.expandBtn.innerHTML = expanded ? RESTORE_SVG : EXPAND_SVG;
    record.expandBtn.title = label;
    record.expandBtn.setAttribute("aria-label", label);
    record.expandBtn.setAttribute("aria-pressed", String(expanded));
    record.expandBtn.classList.toggle("active", expanded);
  }

  function setExpanded(key, nextExpanded) {
    const record = attached.get(key);
    if (!record) return false;
    const expanded = Boolean(nextExpanded);
    const changed = record.panel.classList.contains("is-expanded") !== expanded;
    record.panel.classList.toggle("is-expanded", expanded);
    updateExpandButton(record);
    syncExpandedState();
    if (changed && typeof onExpandChange === "function") {
      onExpandChange({ key, panel: record.panel, expanded });
    }
    return expanded;
  }

  function resetSize(key) {
    const record = attached.get(key);
    if (!record) return;
    delete sizes[key];
    applyStoredSize(record.panel, key);
    saveToolFloatSizes(storage, sizes);
  }

  function resolveStorageKey(record) {
    return typeof record.resolveKey === "function" ? record.resolveKey(record.panel) : record.key;
  }

  function bindResizeHandles(record) {
    const { panel, minWidth, minHeight } = record;
    const tip = labelText("拖拽调整大小，双击恢复默认", translate, isEnglish());
    for (const edge of ["left", "bottom", "corner"]) {
      const handle = document.createElement("div");
      handle.className = `session-float-resize-handle is-${edge}`;
      handle.dataset.resizeEdge = edge;
      handle.setAttribute("aria-hidden", "true");
      handle.title = tip;

      handle.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const activeKey = resolveStorageKey(record);
        delete sizes[activeKey];
        applyStoredSize(panel, activeKey);
        saveToolFloatSizes(storage, sizes);
      });

      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || panel.classList.contains("is-expanded")) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = panel.getBoundingClientRect();
        const layerRect = layer?.getBoundingClientRect?.() || { width: 1400, height: 900 };
        const startX = event.clientX;
        const startY = event.clientY;
        const startWidth = rect.width;
        const startHeight = rect.height;
        const activeKey = resolveStorageKey(record);
        let latest = null;
        let rafId = 0;

        panel.classList.add("is-resizing");
        layer?.classList.add("is-resizing-float");
        handle.setPointerCapture?.(event.pointerId);

        const flush = () => {
          rafId = 0;
          if (!latest) return;
          if (latest.width !== undefined) panel.style.setProperty("--tool-float-w", `${latest.width}px`);
          if (latest.height !== undefined) panel.style.setProperty("--tool-float-h", `${latest.height}px`);
        };

        const onMove = (moveEvent) => {
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;
          const next = {};
          // 悬浮窗锚定在右上角：向左拖增宽、向下拖增高。
          if (edge === "left" || edge === "corner") next.width = startWidth - dx;
          if (edge === "bottom" || edge === "corner") next.height = startHeight + dy;
          latest = clampToolFloatSize(next, {
            minWidth,
            minHeight,
            maxWidth: layerRect.width,
            maxHeight: layerRect.height,
          });
          if (!rafId && typeof globalThis.requestAnimationFrame === "function") {
            rafId = globalThis.requestAnimationFrame(flush);
          } else if (!rafId) {
            flush();
          }
        };

        const finish = () => {
          if (rafId && typeof globalThis.cancelAnimationFrame === "function") {
            globalThis.cancelAnimationFrame(rafId);
            rafId = 0;
          }
          flush();
          panel.classList.remove("is-resizing");
          layer?.classList.remove("is-resizing-float");
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", finish);
          handle.removeEventListener("pointercancel", finish);
          if (latest && (latest.width || latest.height)) {
            sizes[activeKey] = { ...(sizes[activeKey] || {}), ...latest };
            saveToolFloatSizes(storage, sizes);
          }
        };

        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
      });

      panel.append(handle);
    }
  }

  function attachPanel(panel, options = {}) {
    if (!panel || !options.key || attached.has(options.key)) return null;
    const record = {
      key: options.key,
      panel,
      minWidth: options.minWidth || 280,
      minHeight: options.minHeight || 240,
      resolveKey: options.resolveKey || null,
      expandBtn: null,
    };
    attached.set(options.key, record);
    panel.classList.add("is-resizable-float");
    applyStoredSize(panel, resolveStorageKey(record));
    bindResizeHandles(record);

    if (options.supportsExpand !== false) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "icon-button session-float-expand-btn";
      btn.dataset.floatExpandKey = options.key;
      btn.addEventListener("click", () => {
        setExpanded(options.key, !panel.classList.contains("is-expanded"));
      });
      const anchor = options.insertBeforeSelector
        ? panel.querySelector(options.insertBeforeSelector)
        : null;
      if (anchor?.parentElement) {
        anchor.parentElement.insertBefore(btn, anchor);
      } else {
        const header = options.headerSelector ? panel.querySelector(options.headerSelector) : null;
        header?.append(btn);
      }
      record.expandBtn = btn;
      updateExpandButton(record);
    }

    if (observer) {
      observer.observe(panel, { attributes: true, attributeFilter: ["hidden", "class", "aria-hidden"] });
    }
    syncExpandedState();
    return record;
  }

  function refreshLocale() {
    const tip = labelText("拖拽调整大小，双击恢复默认", translate, isEnglish());
    for (const record of attached.values()) {
      updateExpandButton(record);
      for (const handle of record.panel.querySelectorAll(".session-float-resize-handle")) {
        handle.title = tip;
      }
    }
  }

  if (layer && typeof globalThis.MutationObserver === "function") {
    observer = new globalThis.MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "childList") {
          for (const node of mutation.addedNodes) {
            if (node.classList?.contains("workspace-git-diff")) {
              attachPanel(node, {
                key: "git-diff",
                minWidth: 460,
                minHeight: 320,
                headerSelector: ".workspace-git-diff-actions",
                insertBeforeSelector: ".workspace-git-diff-actions > :last-child",
              });
            }
          }
        }
        if (mutation.type === "attributes" && mutation.target?.classList?.contains("session-drawer")) {
          const record = attached.get("drawer");
          if (record) applyStoredSize(record.panel, resolveStorageKey(record));
        }
      }
      syncExpandedState();
    });
    observer.observe(layer, { childList: true });
  }

  return {
    attachPanel,
    setExpanded,
    isExpanded: (key) => Boolean(attached.get(key)?.panel.classList.contains("is-expanded")),
    resetSize,
    syncExpandedState,
    refreshLocale,
    destroy() {
      observer?.disconnect();
      observer = null;
    },
  };
}
