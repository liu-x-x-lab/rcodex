/**
 * 研发群内嵌项目目录浏览器：
 * 复用 Gateway /filesystem/roots 与 /filesystem/list?directoriesOnly=1 接口，
 * 支持浏览授权根目录、进入子目录、返回上一级与一键选定当前目录，且仅局部刷新容器不丢失表单草稿。
 */

function normalizedPath(value) {
  const path = String(value || "").replaceAll("\\", "/");
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return /^[A-Za-z]:\//.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

function isWithinRoot(candidatePath, rootPath) {
  const candidate = normalizedPath(candidatePath);
  const root = normalizedPath(rootPath);
  if (!candidate || !root) return false;
  if (candidate === root) return true;
  return root === "/" ? candidate.startsWith("/") : candidate.startsWith(`${root}/`);
}

function matchBestRoot(currentPath, roots = []) {
  return [...roots]
    .filter((root) => isWithinRoot(currentPath, root))
    .sort((a, b) => normalizedPath(b).length - normalizedPath(a).length)[0]
    || "";
}

export function createBotGroupDirPickerState() {
  return {
    open: false,
    loading: false,
    requestId: 0,
    roots: [],
    defaultRoot: "",
    path: "",
    parentPath: null,
    entries: [],
    truncated: false,
    error: "",
  };
}

export function renderBotGroupDirPickerHtml(picker, escapeHtml) {
  if (!picker?.open) return "";
  const currentRoot = matchBestRoot(picker.path, picker.roots);
  const rootOptionsHtml = picker.roots.length > 0
    ? picker.roots.map((root) => (
      `<option value="${escapeHtml(root)}"${root === currentRoot ? " selected" : ""}>${escapeHtml(root)}</option>`
    )).join("")
    : `<option value="">未配置授权根目录</option>`;

  let bodyHtml = "";
  if (picker.loading) {
    bodyHtml = `<div class="botgroup-dir-status">正在读取目录…</div>`;
  } else if (picker.error) {
    bodyHtml = `<div class="botgroup-dir-status is-error">${escapeHtml(picker.error)}</div>`;
  } else if (picker.entries.length === 0) {
    bodyHtml = `<div class="botgroup-dir-status">当前目录下没有子文件夹，可直接点击「使用当前目录」</div>`;
  } else {
    bodyHtml = `
      <div class="botgroup-dir-list">
        ${picker.entries.map((entry) => `
          <button type="button" class="botgroup-dir-entry" data-bg-action="dir-enter" data-dir-path="${escapeHtml(entry.path)}">
            <span class="botgroup-dir-icon" aria-hidden="true">📁</span>
            <span class="botgroup-dir-name">${escapeHtml(entry.name)}</span>
            <span class="botgroup-dir-chevron" aria-hidden="true">›</span>
          </button>
        `).join("")}
      </div>
    `;
  }

  return `
    <div class="botgroup-dir-picker">
      <div class="botgroup-dir-toolbar">
        <select class="botgroup-dir-root-select" data-bg-dir-root="1" aria-label="选择授权根目录"${picker.loading || picker.roots.length === 0 ? " disabled" : ""}>
          ${rootOptionsHtml}
        </select>
        <button type="button" class="botgroup-btn" data-bg-action="dir-up"${picker.loading || !picker.parentPath ? " disabled" : ""}>上一级</button>
        <button type="button" class="botgroup-btn primary" data-bg-action="dir-confirm"${picker.loading || !picker.path ? " disabled" : ""}>使用当前目录</button>
        <button type="button" class="botgroup-btn" data-bg-action="dir-close">收起</button>
      </div>
      <div class="botgroup-dir-current" title="${escapeHtml(picker.path || "")}">
        <span>当前路径：</span>
        <code>${escapeHtml(picker.path || "-")}</code>
      </div>
      ${bodyHtml}
      ${picker.truncated ? `<div class="botgroup-dir-status">仅展示前部分子目录，可继续进入下级目录或直接输入路径。</div>` : ""}
    </div>
  `;
}

export async function loadBotGroupDirListing({ picker, requestJson, targetPath, onUpdate }) {
  if (!picker.open || !targetPath) return;
  const reqId = picker.requestId + 1;
  picker.requestId = reqId;
  picker.loading = true;
  picker.error = "";
  picker.path = targetPath;
  picker.entries = [];
  picker.truncated = false;
  onUpdate();

  try {
    const listing = await requestJson(
      `/filesystem/list?path=${encodeURIComponent(targetPath)}&directoriesOnly=1`,
    );
    if (!picker.open || picker.requestId !== reqId) return;
    picker.path = listing?.path || targetPath;
    picker.parentPath = listing?.parentPath ?? null;
    picker.entries = Array.isArray(listing?.entries)
      ? listing.entries.filter((entry) => entry?.type === "directory")
      : [];
    picker.truncated = Boolean(listing?.truncated);
  } catch (error) {
    if (!picker.open || picker.requestId !== reqId) return;
    picker.parentPath = null;
    picker.entries = [];
    picker.error = error instanceof Error ? error.message : "加载目录失败";
  } finally {
    if (picker.open && picker.requestId === reqId) {
      picker.loading = false;
      onUpdate();
    }
  }
}

export async function openBotGroupDirPicker({ picker, requestJson, currentInputPath, onUpdate }) {
  picker.open = true;
  picker.loading = true;
  picker.error = "";
  picker.entries = [];
  picker.truncated = false;
  const reqId = picker.requestId + 1;
  picker.requestId = reqId;
  onUpdate();

  try {
    const result = await requestJson("/filesystem/roots");
    if (!picker.open || picker.requestId !== reqId) return;
    picker.roots = Array.isArray(result?.roots)
      ? [...new Set(result.roots.map((r) => String(r || "")).filter(Boolean))]
      : [];
    picker.defaultRoot = String(result?.defaultRoot || "");
    if (picker.roots.length === 0) {
      picker.loading = false;
      picker.error = "Gateway 尚未配置授权目录，请先在会话新建页添加授权根目录。";
      onUpdate();
      return;
    }
    const startPath = matchBestRoot(currentInputPath, picker.roots)
      ? String(currentInputPath)
      : (picker.roots.includes(picker.defaultRoot) ? picker.defaultRoot : picker.roots[0]);
    picker.loading = false;
    await loadBotGroupDirListing({ picker, requestJson, targetPath: startPath, onUpdate });
  } catch (error) {
    if (!picker.open || picker.requestId !== reqId) return;
    picker.loading = false;
    picker.error = error instanceof Error ? error.message : "加载授权目录失败";
    onUpdate();
  }
}
