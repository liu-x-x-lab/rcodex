import { isConsoleEnglish, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (!Number.isFinite(value) || value <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) {
    return tf("{days} 天 {hours} 小时", { days, hours });
  }
  if (hours > 0) {
    return tf("{hours} 小时 {minutes} 分钟", { hours, minutes });
  }
  return tf("{minutes} 分钟", { minutes });
}

function memoryRiskTone(risks) {
  let tone = "";
  for (const risk of Array.isArray(risks) ? risks : []) {
    if (typeof risk?.id !== "string" || !risk.id.startsWith("memory-")) continue;
    if (risk.tone === "risk") return "risk";
    if (risk.tone === "attention") tone = "attention";
  }
  return tone;
}

export function createHealthController({
  elements,
  state,
  formatNumber,
  formatDateTime,
  el,
  clearNode,
  emptyState,
  tag,
}) {
  function metricCard(title, value, detail, tone = "") {
    const card = el("article", `item-card server-health-card${tone ? ` ${tone}` : ""}`);
    const titleRow = el("div", "row-between");
    titleRow.append(el("p", "item-title", title), tag(value, tone));
    card.append(titleRow, el("div", "item-meta", detail || "--"));
    return card;
  }

  function topbarHealthItem(label, value, detail = "", tone = "") {
    const item = el("span", `topbar-health-item${tone ? ` ${tone}` : ""}`);
    item.append(el("span", "topbar-health-label", label), el("strong", "", value || "--"));
    if (detail) {
      item.append(el("small", "", detail));
    }
    return item;
  }

  function formatClientSplit(clients) {
    const byType = clients?.byType || {};
    const parts = [
      Number(byType.app || 0) > 0 ? `App ${formatNumber(byType.app)}` : "",
      Number(byType.console || 0) > 0 ? `Console ${formatNumber(byType.console)}` : "",
      Number(byType.desktop || 0) > 0 ? `Desktop ${formatNumber(byType.desktop)}` : "",
      Number(byType.unknown || 0) > 0 ? tf("其他 {count}", { count: formatNumber(byType.unknown) }) : "",
    ].filter(Boolean);
    const connectionCount = Number(clients?.totalConnections || 0);
    if (connectionCount > 0) {
      parts.push(tf("连接 {count}", { count: formatNumber(connectionCount) }));
    }
    return parts.join(" · ") || t("暂无客户端");
  }

  function renderTopbarHealth(health = state.serverHealth) {
    if (!elements.topbarHealthStrip) {
      return;
    }
    clearNode(elements.topbarHealthStrip);
    if (elements.topbarHealthAlerts) {
      clearNode(elements.topbarHealthAlerts);
      elements.topbarHealthAlerts.hidden = true;
    }
    const clientItem = topbarHealthItem(
      t("客户端"),
      formatNumber(state.clients?.totalClients || 0),
      formatClientSplit(state.clients),
      state.clients?.totalClients ? "" : "muted",
    );
    if (!health) {
      elements.topbarHealthStrip.append(
        clientItem,
        topbarHealthItem("CPU", "--", t("等待探针"), "muted"),
        topbarHealthItem(t("内存"), "--", t("等待探针"), "muted"),
        topbarHealthItem(t("磁盘"), "--", t("等待探针"), "muted"),
        topbarHealthItem(t("运行"), "--", t("等待探针"), "muted"),
      );
      return;
    }

    const cpu = health.cpu || {};
    const memory = health.memory || {};
    const disks = Array.isArray(health.disks) ? health.disks : [];
    const maxDisk = disks.reduce((selected, item) => (
      Number(item?.usedPercent || 0) > Number(selected?.usedPercent || 0) ? item : selected
    ), disks[0] || null);
    const cpuTone = health.status === "risk" || Number(cpu.usagePercent || 0) >= 90 ? "risk" : Number(cpu.usagePercent || 0) >= 75 ? "attention" : "";
    const memoryTone = memoryRiskTone(health.risks);
    const diskTone = Number(maxDisk?.usedPercent || 0) >= 90 ? "risk" : Number(maxDisk?.usedPercent || 0) >= 80 ? "attention" : "";

    const runtime = health.runtime || {};
    const uptimeSeconds = Number(runtime.processUptimeSeconds || 0);
    const memoryItem = topbarHealthItem(t("内存"), `${formatNumber(memory.usedPercent)}%`, formatBytes(memory.process?.rssBytes), memoryTone);
    elements.topbarHealthStrip.append(
      clientItem,
      topbarHealthItem("CPU", `${formatNumber(cpu.usagePercent)}%`, tf("{count} 核", { count: cpu.coreCount || 0 }), cpuTone),
      memoryItem,
      topbarHealthItem(t("磁盘"), maxDisk ? `${formatNumber(maxDisk.usedPercent)}%` : "--", maxDisk?.label || maxDisk?.path || t("未返回"), diskTone),
      topbarHealthItem(t("运行"), uptimeSeconds > 0 ? formatDuration(uptimeSeconds) : "--", `PID ${runtime.pid || "--"}`, ""),
    );
    // 沿用同一批采样和风险判定，最多复制 CPU、内存、磁盘三项，不增加轮询。
    if (elements.topbarHealthAlerts) {
      for (const item of elements.topbarHealthStrip.querySelectorAll(".risk")) {
        const alert = item.cloneNode(true);
        const detailText = alert.querySelector("small")?.textContent?.trim() || "";
        alert.querySelector("small")?.remove();
        const alertLabel = alert.querySelector(".topbar-health-label");
        const labelText = alertLabel?.textContent?.trim() || "";
        const valueText = alert.querySelector("strong")?.textContent?.trim() || "";
        const summary = [labelText && valueText ? `${labelText} ${valueText}` : (item.textContent || "").trim(), detailText]
          .filter(Boolean)
          .join(" · ");
        alert.title = `${t("风险")} · ${summary}`;
        // 只缩短窄栏中的可见标签，悬停提示与状态浮窗继续使用完整文案。
        if (item === memoryItem && alertLabel && isConsoleEnglish()) alertLabel.textContent = "RAM";
        elements.topbarHealthAlerts.append(alert);
      }
      elements.topbarHealthAlerts.hidden = elements.topbarHealthAlerts.childElementCount === 0;
    }
  }

  function renderServerHealth(health = state.serverHealth) {
    renderTopbarHealth(health);
    if (!elements.serverHealthGrid || !elements.serverHealthRisks) {
      return;
    }
    clearNode(elements.serverHealthGrid);
    clearNode(elements.serverHealthRisks);
    if (!health) {
      elements.serverHealthGrid.append(emptyState(t("等待本机探针数据")));
      elements.serverHealthRisks.append(emptyState(t("暂无风险数据")));
      return;
    }

    const cpu = health.cpu || {};
    const memory = health.memory || {};
    const runtime = health.runtime || {};
    const network = health.network || {};
    const disks = Array.isArray(health.disks) ? health.disks : [];
    const firstDisk = disks[0];
    const diskDetail = firstDisk
      ? tf("{disk} · 已用 {used} / {total}", {
        disk: firstDisk.label || firstDisk.path,
        used: formatBytes(firstDisk.usedBytes),
        total: formatBytes(firstDisk.totalBytes),
      })
      : t("未返回磁盘数据");
    const addresses = (network.addresses || [])
      .filter((item) => !item.internal)
      .slice(0, 2)
      .map((item) => item.address)
      .join(" / ");
    const memoryDetail = tf("{used} / {total} · 进程 RSS {rss}", {
      used: formatBytes(memory.usedBytes),
      total: formatBytes(memory.totalBytes),
      rss: formatBytes(memory.process?.rssBytes),
    });

    elements.serverHealthGrid.append(
      metricCard("CPU", `${formatNumber(cpu.usagePercent)}%`, tf("{count} 核 · 1m Load {load} · {model}", {
        count: cpu.coreCount || 0,
        load: cpu.loadAverage?.oneMinute ?? "--",
        model: cpu.model || "unknown",
      }), health.status === "risk" ? "risk" : ""),
      metricCard(t("内存"), `${formatNumber(memory.usedPercent)}%`, memoryDetail, memoryRiskTone(health.risks)),
      metricCard(t("磁盘"), firstDisk ? `${formatNumber(firstDisk.usedPercent)}%` : "--", diskDetail, firstDisk?.usedPercent >= 90 ? "attention" : ""),
      metricCard(t("运行时"), `PID ${runtime.pid || "--"}`, `${runtime.nodeVersion || "Node"} · ${runtime.platform || "--"}/${runtime.arch || "--"} · ${formatDuration(runtime.processUptimeSeconds)}`),
      metricCard(t("监听"), `${network.host || "0.0.0.0"}:${network.port || "--"}`, addresses || t("仅本机或未返回地址")),
      metricCard(t("系统运行"), formatDuration(runtime.systemUptimeSeconds), tf("采样 {time}", { time: formatDateTime(health.sampledAt) })),
    );

    if (!health.risks?.length) {
      elements.serverHealthRisks.append(emptyState(t("暂无硬件风险")));
    } else {
      for (const risk of health.risks) {
        elements.serverHealthRisks.append(metricCard(risk.label, t(risk.tone === "risk" ? "风险" : "关注"), risk.detail, risk.tone));
      }
    }
  }

  function renderDiagnostics(summary) {
    clearNode(elements.diagnosticList);
    const rows = summary.diagnostics || [];
    if (rows.length === 0) {
      elements.diagnosticList.append(emptyState(t("暂无体检数据")));
      return;
    }
    for (const item of rows) {
      const card = el("article", `item-card ${item.tone}`);
      const titleRow = el("div", "row-between");
      titleRow.append(el("p", "item-title", item.label), tag(item.value, item.tone));
      card.append(titleRow, el("div", "item-meta", item.detail));
      elements.diagnosticList.append(card);
    }
  }

  return {
    metricCard,
    renderTopbarHealth,
    renderServerHealth,
    renderDiagnostics,
  };
}
