// rail-compact-20261201
import { isConsoleEnglish, subscribeConsoleLocale, t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const FALLBACK_EN = {
  "当前没有有限额度的 Provider": "No providers with a limited quota",
  "当前没有可查询额度的已启用 Provider": "No enabled providers with quota data",
};

function quotaLabel(zh) {
  const value = t(zh);
  return isConsoleEnglish() && value === zh ? (FALLBACK_EN[zh] ?? value) : value;
}

export function filterVisibleQuotaItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => !(item.kind === "balance" && item.snapshot?.unlimited === true));
}

function formatResetTime(resetsAt) {
  let ms = Number.NaN;
  if (typeof resetsAt === "string" && resetsAt.trim()) {
    ms = Date.parse(resetsAt);
  } else if (Number.isFinite(resetsAt)) {
    ms = resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
  }
  if (!Number.isFinite(ms) || ms <= 86_400_000) return "";
  const diffMin = Math.max(0, Math.round((ms - Date.now()) / 60_000));
  if (diffMin < 60) return `${diffMin}m`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

function formatMoney(value, unit = "USD", symbol) {
  if (!Number.isFinite(value)) return "--";
  if (unit === "TOKENS") return `${Math.round(value).toLocaleString()} tokens`;
  const prefix = symbol || (unit === "CNY" ? "¥" : "$");
  return `${prefix}${Number(value).toFixed(2)}`;
}

/**
 * 左侧栏额度浮层：首次展开允许复用服务端缓存，显式刷新才强制查询。
 */
export function createTopbarQuotaController({
  document = globalThis.document,
  trigger,
  panel,
  list,
  refreshButton,
  requestJson,
  onOpen,
} = {}) {
  if (!trigger || !panel || !list) {
    return { close() {}, reset() {}, destroy() {} };
  }

  let open = false;
  let requestSeq = 0;
  let viewState = { kind: "idle" };

  const el = (tag, cls = "", text = "") => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== "") node.textContent = text;
    return node;
  };

  function sync() {
    panel.classList.toggle("is-open", open);
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    panel.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function renderItems(items) {
    const source = Array.isArray(items) ? items : [];
    const visible = filterVisibleQuotaItems(source);
    list.replaceChildren();
    if (visible.length === 0) {
      const message = source.length === 0
        ? "当前没有可查询额度的已启用 Provider"
        : "当前没有有限额度的 Provider";
      list.append(el("p", "topbar-quota-empty", quotaLabel(message)));
      return;
    }

    for (const item of visible) {
      const card = el("section", "topbar-quota-card");
      const head = el("div", "topbar-quota-card-head");
      head.append(el("strong", "", item.providerName || item.providerId));
      const badgeText = item.kind === "rate-limits"
        ? (item.snapshot?.planType || "Codex")
        : item.kind === "balance"
          ? t("余额")
          : item.kind === "antigravity"
            ? (item.antigravity?.tierName || (item.antigravity?.version ? `v${item.antigravity.version}` : "agy"))
            : t("未就绪");
      head.append(el("span", "topbar-quota-badge", badgeText));
      card.append(head);

      const accountMeta = item.kind === "rate-limits"
        ? (item.snapshot?.email || "")
        : item.kind === "antigravity" && item.antigravity
          ? [
              item.antigravity.accountLabel || "",
              item.antigravity.tierName && item.antigravity.version ? `v${item.antigravity.version}` : "",
            ].filter(Boolean).join(" · ")
          : "";
      if (accountMeta) {
        card.append(el("p", "topbar-quota-note", accountMeta));
      }

      if (item.error) {
        card.append(el("p", "topbar-quota-note is-error", t(item.error)));
      } else if (item.kind === "rate-limits" && item.snapshot) {
        const windows = Array.isArray(item.snapshot.windows) ? item.snapshot.windows : [];
        if (!windows.length) {
          card.append(el("p", "topbar-quota-note", t("已登录，暂无窗口限额数据")));
        }
        for (const win of windows) {
          const pct = Math.max(0, Math.min(100, Math.round(Number(win.usedPercent || 0))));
          const remaining = 100 - pct;
          const row = el("div", "topbar-quota-meter");
          const meta = el("div", "topbar-quota-meter-meta");
          const label = win.windowDurationMins
            ? (win.windowDurationMins >= 1440 ? `${Math.round(win.windowDurationMins / 1440)}d` : `${Math.round(win.windowDurationMins / 60)}h`)
            : (win.period === "primary" ? t("主窗口") : t("次窗口"));
          const reset = formatResetTime(win.resetsAt);
          meta.append(
            el("span", "", `${label} · ${t("剩余")} ${remaining}%`),
            el("span", "topbar-quota-reset", reset ? `${t("重置")} ${reset}` : `${pct}%`),
          );
          const bar = el("div", "topbar-quota-bar");
          const fill = el("div", `topbar-quota-bar-fill${pct >= 90 ? " is-risk" : pct >= 75 ? " is-warn" : ""}`);
          fill.style.width = `${pct}%`;
          bar.append(fill);
          row.append(meta, bar);
          card.append(row);
        }
      } else if (item.kind === "balance" && item.snapshot) {
        const snap = item.snapshot;
        const text = `${t("剩余")} ${formatMoney(snap.remaining, snap.unit, snap.unitSymbol)} / ${formatMoney(snap.limit, snap.unit, snap.unitSymbol)}`;
        card.append(el("p", "topbar-quota-value", text));
      } else if (item.kind === "antigravity" && item.antigravity) {
        const groups = Array.isArray(item.antigravity.groups) ? item.antigravity.groups : [];
        if (groups.length > 0) {
          for (const group of groups) {
            const groupBox = el("div", "topbar-quota-group");
            groupBox.append(el("div", "topbar-quota-group-title", group.name || ""));
            const buckets = Array.isArray(group.buckets) ? group.buckets : [];
            for (const bucket of buckets) {
              const remaining = Math.max(0, Math.min(100, Math.round(Number(bucket.remainingPercent ?? 0))));
              const used = Math.max(0, Math.min(100, Math.round(Number(bucket.usedPercent ?? (100 - remaining)))));
              const row = el("div", "topbar-quota-meter");
              const meta = el("div", "topbar-quota-meter-meta");
              const winLabel = bucket.window === "weekly"
                ? t("周额度")
                : bucket.window === "5h"
                  ? "5h"
                  : (bucket.window || bucket.name || "");
              const reset = formatResetTime(bucket.resetTime);
              meta.append(
                el("span", "", `${winLabel} · ${t("剩余")} ${remaining}%`),
                el("span", "topbar-quota-reset", reset ? `${t("重置")} ${reset}` : (remaining >= 100 ? t("满额") : `${used}%`)),
              );
              const bar = el("div", "topbar-quota-bar");
              const fill = el("div", `topbar-quota-bar-fill${used >= 90 ? " is-risk" : used >= 75 ? " is-warn" : ""}`);
              fill.style.width = `${used}%`;
              bar.append(fill);
              row.append(meta, bar);
              groupBox.append(row);
            }
            card.append(groupBox);
          }
        } else if (item.antigravity.note) {
          card.append(el("p", "topbar-quota-note", t(item.antigravity.note)));
        }
      } else {
        card.append(el("p", "topbar-quota-note", t("请先完成官方授权登录或配置额度查询")));
      }

      list.append(card);
    }
  }

  function renderState() {
    if (!open) return;
    if (viewState.kind === "ready") {
      // 重开时用缓存里的绝对时间重算倒计时，不再请求额度。
      renderItems(viewState.items);
    } else if (viewState.kind === "loading") {
      list.replaceChildren(el("p", "topbar-quota-empty", t("正在获取最新额度…")));
    } else if (viewState.kind === "error") {
      list.replaceChildren(el("p", "topbar-quota-note is-error", t("获取额度失败，请点击刷新重试")));
    }
  }

  async function load(forceRefresh = false) {
    if (typeof requestJson !== "function") return;
    const seq = ++requestSeq;
    viewState = { kind: "loading" };
    if (refreshButton) refreshButton.disabled = true;
    renderState();
    try {
      const payload = await requestJson(`/providers/usage-summary${forceRefresh ? "?refresh=1" : ""}`);
      if (seq !== requestSeq) return;
      viewState = { kind: "ready", items: payload?.items };
    } catch {
      if (seq !== requestSeq) return;
      viewState = { kind: "error" };
    } finally {
      if (seq === requestSeq && refreshButton) refreshButton.disabled = false;
    }
    renderState();
  }

  function setOpen(next, { restoreFocus = false } = {}) {
    open = Boolean(next);
    sync();
    if (open) {
      onOpen?.();
      if (viewState.kind === "idle") void load(false);
      else renderState();
    } else if (restoreFocus) {
      trigger.focus();
    }
  }

  function close(options) {
    setOpen(false, options);
  }

  function reset() {
    // 作废在途结果，避免登出后成功或失败响应回写旧会话的额度列表。
    requestSeq += 1;
    open = false;
    viewState = { kind: "idle" };
    sync();
    list.replaceChildren();
    if (refreshButton) refreshButton.disabled = false;
  }

  const onTriggerClick = (event) => { event.preventDefault(); setOpen(!open); };
  const onRefreshClick = (event) => { event.preventDefault(); if (viewState.kind !== "loading") void load(true); };
  const onPointerDown = (event) => {
    if (!open) return;
    try {
      if (!trigger.contains(event.target) && !panel.contains(event.target)) close();
    } catch { /* ignore */ }
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      close({ restoreFocus: true });
    }
  };

  trigger.addEventListener("click", onTriggerClick);
  refreshButton?.addEventListener("click", onRefreshClick);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKeyDown);
  const unsubscribeLocale = subscribeConsoleLocale(renderState);
  sync();

  return {
    close,
    reset,
    setOpen,
    refresh: () => load(true),
    destroy() {
      unsubscribeLocale();
      reset();
      trigger.removeEventListener("click", onTriggerClick);
      refreshButton?.removeEventListener("click", onRefreshClick);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    },
  };
}
