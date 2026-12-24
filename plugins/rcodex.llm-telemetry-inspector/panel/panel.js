"use strict";
(() => {
  const sdk = window.rcodex;
  const $ = (selector) => document.querySelector(selector);
  const form = $("#filters"),
    list = $("main"),
    drawer = $("dialog"),
    message = $("#message");
  const statuses = { ok: "成功", cancelled: "已取消", error: "失败" };
  const providers = new Map(),
    models = new Map();
  let paused = false,
    pending = null,
    displayed = [],
    epoch = 0,
    busy = false,
    queued = false;
  const number = (n, suffix = "", digits = 0) =>
    Number.isFinite(n)
      ? n.toLocaleString("en-US", { maximumFractionDigits: digits }) + suffix
      : "—";
  const seconds = (n) => (Number.isFinite(n) ? number(n / 1000, "s", 2) : "—");
  function tokens(n) {
    if (!Number.isFinite(n)) return "—";
    if (n < 1000) return String(n);
    // 从原始整数计算，避免连续舍入；临界值进位到下一单位。
    for (const [scale, unit] of [
      [1000, "K"],
      [1e6, "M"],
      [1e9, "B"],
    ]) {
      const value = Math.round(n / (scale / 100)) / 100;
      if (value < 1000 || unit === "B") return value + unit;
    }
  }
  function money(n) {
    if (!Number.isFinite(n)) return "—";
    if (n > 0 && n < 0.0001) return "<$0.0001";
    return "$" + n.toFixed(n === 0 || n >= 1 ? 2 : 4);
  }
  function exactCost(n) {
    if (!Number.isFinite(n)) return "未匹配模型单价";
    if (n === 0) return money(n);
    return "$" + (n < 0.000001 ? String(n) : n.toFixed(n < 0.0001 ? 6 : 4));
  }
  const text = (v) => (v == null || v === "" ? "—" : String(v));
  const time = (v) =>
    new Date(v).toLocaleTimeString("zh-CN", { hour12: false });
  const tone = (n) => (n >= 6500 ? "red" : n >= 3000 ? "amber" : "green");
  const labels = Array.from(
    document.querySelectorAll("th"),
    (th) => th.textContent,
  );
  function node(tag, value, cls = "") {
    const el = document.createElement(tag);
    if (value != null) el.textContent = text(value);
    el.className = cls;
    return el;
  }
  function kpi(title, value, sub, cls = "", exact) {
    const box = node("div");
    box.append(title, node("strong", value, cls), node("small", sub));
    if (exact) box.title = exact;
    return box;
  }

  function billing(r) {
    const known = Number.isFinite(r.estimatedCostUsd);
    if (r.pricingMode === "subscription")
      return known ? "订阅估值" : "订阅 · 未定价";
    if (r.pricingMode === "api") return known ? "API 计费" : "API · 未定价";
    return known ? "等效估算" : "未定价";
  }
  function costSummary(rows) {
    // 仅汇总当前可见页，未匹配单价的请求不按零元计入。
    const groups = new Map();
    let missing = 0,
      total = 0;
    for (const r of rows) {
      const value = r.estimatedCostUsd;
      if (!Number.isFinite(value)) {
        missing++;
        continue;
      }
      const key = billing(r);
      groups.set(key, (groups.get(key) || 0) + value);
      total += value;
    }
    const note = missing ? "另含 " + missing + " 笔未匹配单价" : "";
    let sub = "未匹配模型单价";
    if (groups.size === 1)
      sub =
        groups.keys().next().value +
        " · " +
        (rows.length - missing) +
        " 笔" +
        (missing ? "（" + missing + " 笔未定价）" : "");
    if (groups.size > 1)
      sub = ["API 计费", "订阅估值", "等效估算"]
        .filter((k) => groups.has(k))
        .map((k) => (k === "API 计费" ? "API" : k) + " " + money(groups.get(k)))
        .join(" · ");
    return kpi(
      "累计消耗",
      groups.size ? money(total) : "—",
      sub,
      "",
      ["当前页", groups.size ? exactCost(total) : sub, note]
        .filter(Boolean)
        .join(" · "),
    );
  }
  function contextPercent(r) {
    return r.contextWindowTokens > 0 && Number.isFinite(r.contextUsedTokens)
      ? (100 * r.contextUsedTokens) / r.contextWindowTokens
      : NaN;
  }
  function contextMeter(pct) {
    const meter = node("meter");
    meter.max = 100;
    meter.value = pct;
    meter.setAttribute("aria-label", "上下文占用");
    return meter;
  }
  // 与来源筛选共用中文名称；旧快照没有服务端动作文案。
  const sources = new Map(
    Array.from(form.elements.sourceType.options, (option) => [
      option.value,
      option.textContent,
    ]).slice(1),
  );
  const operations = new Map(
    Object.entries({
      turn: "对话回合",
      assistant_api: "直连对话",
      group_route: "协作群路由",
      group_route_initial: "协作群路由",
      group_route_followup: "协作群路由",
      group_route_relay: "协作群路由",
      memory_govern: "记忆自动治理",
      memory_dream: "记忆夜间整理",
      memory_distill: "记忆批量蒸馏",
      memory_curate: "会话记忆提炼",
      bot_curate: "智能体记忆提炼",
      daily_report: "智能体工作日报",
      handoff: "会话交接摘要",
      computer_use: "电脑视觉操作",
      voucher_verify: "体验码验证",
      draft: "AI 草稿生成",
      plugin_llm: "插件模型调用",
    }),
  );
  function originInfo(r) {
    const source = sources.get(r.sourceType) || r.sourceType;
    const action =
      r.operationLabel || operations.get(r.operation) || r.operation;
    const location =
      r.locationDetail ||
      [r.sourceLabel, r.actorName]
        .filter((part) => part && part !== source)
        .join(" · ");
    const workspace = location.split(" · ").includes(r.workspaceName)
      ? null
      : r.workspaceName;
    const accounts = r.failoverChain?.join(" → ") || r.accountLabel;
    const secondary = [action, workspace, accounts].filter(Boolean).join(" · ");
    return { source, action, location, secondary };
  }
  function jumpButton(r, error) {
    const jump = node("button", "定位原处 ↗");
    jump.onclick = async (event) => {
      event.stopPropagation();
      jump.disabled = true;
      if (error !== message) error.textContent = "";
      try {
        await sdk.ui.runCommand("telemetry.openRequest", r.id);
      } catch {
        if (jump.isConnected)
          error.textContent = "暂时无法打开原位置，请刷新后重试";
      } finally {
        jump.disabled = false;
      }
    };
    return jump;
  }
  const EFFORT_LABELS = {
    low: "低推理",
    medium: "中推理",
    med: "中推理",
    high: "高推理",
  };
  const ERROR_HINTS = {
    RATE_LIMIT_EXCEEDED: "触发上游限流",
    TIMEOUT: "上游响应超时",
    AUTH_FAILED: "账号鉴权失败",
    QUOTA_EXCEEDED: "账号额度不足",
  };
  function localDateTime(iso) {
    const d = new Date(iso);
    return Number.isFinite(d.getTime())
      ? d.toLocaleString("sv-SE", { hour12: false }).slice(5)
      : "—";
  }

  const sheetHead = $("#sheetHead"),
    sheetAlert = $("#sheetAlert"),
    sheetBody = $("#sheetBody");
  let current = -1,
    trigger;
  function openDrawer(idx, button) {
    const r = displayed[idx];
    if (!r) return;
    if (button) trigger = button;
    const rows = $("tbody").rows;
    rows[current]?.removeAttribute("aria-current");
    current = idx;
    rows[idx].setAttribute("aria-current", "true");
    rows[idx].scrollIntoView({ block: "nearest", inline: "nearest" });
    // 直接读取当前展开状态，避免快速切换时异步 toggle 事件滞后。
    const traceOpen = drawer.open && !!$("details")?.open;
    const focused = document.activeElement?.getAttribute("aria-label");
    // 清空顶栏报错
    sheetAlert.textContent = "";

    // 1. 固定顶栏
    const row1 = node("div", null, "sheet-head-row1");
    row1.append(
      node("span", statuses[r.status] || "未知", "status-pill " + r.status),
      (() => {
        const h2 = node("h2", r.model || "—", "sheet-model");
        h2.id = "detail-title";
        h2.title = r.model || "";
        return h2;
      })(),
    );

    const nav = node("div", null, "sheet-nav");
    const prevBtn = node("button", "↑", "icon-btn");
    prevBtn.type = "button";
    prevBtn.title = "上一条 (↑)";
    prevBtn.setAttribute("aria-label", "上一条请求");
    prevBtn.disabled = idx <= 0;
    prevBtn.onclick = () => openDrawer(idx - 1);

    const nextBtn = node("button", "↓", "icon-btn");
    nextBtn.type = "button";
    nextBtn.title = "下一条 (↓)";
    nextBtn.setAttribute("aria-label", "下一条请求");
    nextBtn.disabled = idx >= rows.length - 1;
    nextBtn.onclick = () => openDrawer(idx + 1);

    const closeBtn = node("button", "×", "icon-btn close-btn");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭明细");
    closeBtn.onclick = closeDrawer;

    nav.append(prevBtn, nextBtn, closeBtn);
    row1.append(nav);

    const row2 = node("div", null, "sheet-head-row2");
    const metaLeft = node(
      "span",
      `${localDateTime(r.timestamp)} · ${billing(r)}`,
      "mono",
    );
    metaLeft.title = r.timestamp;
    row2.append(metaLeft);

    if (r.jumpTarget) {
      const jump = jumpButton(r, sheetAlert);
      jump.className = "jump-pill";
      row2.append(jump);
    }
    sheetHead.replaceChildren(row1, row2);

    // 2. 正文组装
    const nodes = [];

    // 条件告警条
    if (r.status !== "ok") {
      const banner = node("div", null, "error-banner " + r.status);
      const hint =
        ERROR_HINTS[r.errorCode?.toUpperCase()] ||
        (r.status === "cancelled" ? "请求已取消" : "请求执行失败");
      banner.append(node("strong", hint));
      if (r.errorCode)
        banner.append(
          document.createTextNode(" · "),
          node("code", r.errorCode),
        );
      nodes.push(banner);
    }

    nodes.push(
      snapshot(r),
      r.streaming === true && r.ttftMs == null
        ? node("div", "未产生分段文本首字", "soft")
        : null,
      usageCard(r),
      timingCard(r),
      routeCard(r),
      traceCard(r, traceOpen),
    );
    sheetBody.replaceChildren(...nodes.filter(Boolean));
    sheetBody.scrollTop = 0;

    if (!drawer.open) drawer.showModal();
    const target = [prevBtn, nextBtn].find(
      (b) => !b.disabled && b.getAttribute("aria-label") === focused,
    );
    (target || closeBtn).focus({ preventScroll: true });
  }

  function snapshot(r) {
    // 核心快照（3 格）
    const snap = node("div", null, "snapshot-grid");
    const unpriced = !Number.isFinite(r.estimatedCostUsd);
    const snap1 = node("div", null, "snap-tile");
    snap1.title = exactCost(r.estimatedCostUsd);
    snap1.append(
      node("span", "本次消耗", "snap-lbl"),
      node(
        "span",
        unpriced ? "未定价" : money(r.estimatedCostUsd),
        "snap-val" + (unpriced ? " muted-val" : ""),
      ),
      node("span", billing(r), "snap-sub"),
    );

    const snap2 = node("div", null, "snap-tile");
    const hitSub =
      Number.isFinite(r.cacheHitRate) && r.cacheHitRate > 0
        ? `缓存命中 ${r.cacheHitRate.toFixed(1)}%`
        : Number.isFinite(r.totalTokens)
          ? "无缓存命中"
          : "—";
    snap2.append(
      node("span", "总 Token", "snap-lbl"),
      node("span", tokens(r.totalTokens), "snap-val"),
      node("span", hitSub, "snap-sub " + (r.cacheHitRate > 0 ? "green" : "")),
    );

    const snap3 = node("div", null, "snap-tile");
    snap3.append(
      node("span", "总耗时", "snap-lbl"),
      node("span", seconds(r.totalDurationMs), "snap-val"),
      node(
        "span",
        Number.isFinite(r.tokensPerSecond)
          ? `${r.tokensPerSecond.toFixed(1)} t/s`
          : "—",
        "snap-sub",
      ),
    );
    snap.append(snap1, snap2, snap3);
    return snap;
  }
  function usageCard(r) {
    // 用量与上下文（全空时隐藏）
    const hasUsage = [
      r.inputTokens,
      r.outputTokens,
      r.cachedInputTokens,
      r.reasoningTokens,
      r.toolCallCount,
    ].some((n) => n > 0);
    const hasCtx =
      r.contextWindowTokens > 0 && Number.isFinite(r.contextUsedTokens);
    if (hasUsage || hasCtx) {
      const card = node("section", null, "detail-card");
      const heading = node("div", null, "card-hd");
      heading.append(node("h3", "用量与上下文"));
      card.append(heading);

      if (hasUsage) {
        const cached = Number.isFinite(r.cachedInputTokens)
          ? r.cachedInputTokens
          : 0;
        const newIn = Math.max(0, (r.inputTokens || 0) - cached);
        const outTok = r.outputTokens || 0;
        const reasonTok = r.reasoningTokens || 0;
        const bar = node("div", null, "stack-bar");
        bar.setAttribute("aria-hidden", "true");
        for (const [val, cls, title] of [
          [cached, "seg-cached", "缓存读取 " + tokens(cached)],
          [newIn, "seg-new-in", "新增输入 " + tokens(newIn)],
          [outTok, "seg-out", "输出用量 " + tokens(outTok)],
          [reasonTok, "seg-reason", "推理用量 " + tokens(reasonTok)],
        ]) {
          if (val > 0) {
            const seg = node("span", null, "stack-seg " + cls);
            seg.style.flexGrow = String(val);
            seg.title = title;
            bar.append(seg);
          }
        }
        if (bar.childElementCount) card.append(bar);

        const grid = node("div", null, "stat-pair-grid");
        function addStat(label, value, dotCls, valCls = "", tip = "") {
          const item = node("div", null, "stat-item");
          const k = node("span", null, "stat-k");
          if (dotCls) k.append(node("span", null, "swatch " + dotCls));
          k.append(document.createTextNode(label));
          const v = node("span", value, "stat-v " + valCls);
          if (tip) item.title = tip;
          item.append(k, v);
          grid.append(item);
        }
        addStat(
          "新增输入",
          tokens(newIn),
          "seg-new-in",
          "",
          `总输入 ${text(r.inputTokens)}`,
        );
        addStat(
          "缓存读取",
          tokens(cached),
          "seg-cached",
          cached > 0 ? "green" : "soft",
        );
        addStat("输出用量", tokens(outTok), "seg-out");
        if (reasonTok > 0)
          addStat("推理用量", tokens(reasonTok), "seg-reason", "violet");
        if (r.toolCallCount > 0)
          addStat("工具调用", `${r.toolCallCount} 次`, "");
        card.append(grid);
      }

      if (hasCtx) {
        const pct = (100 * r.contextUsedTokens) / r.contextWindowTokens;
        const pctCls = pct >= 95 ? "red" : pct >= 85 ? "amber" : "";
        const ctxWrap = node("div", null, hasUsage ? "card-divider" : "");
        const ctxRow = node("div", null, "ctx-row");
        ctxRow.append(
          node("span", "上下文窗口", "soft"),
          node(
            "span",
            `${pct.toFixed(1)}% (${tokens(r.contextUsedTokens)} / ${tokens(r.contextWindowTokens)})`,
            "mono " + pctCls,
          ),
        );
        const track = node("div", null, "ctx-track-lg");
        const fill = node(
          "div",
          null,
          "ctx-bar-fill" + (pct >= 95 ? " danger" : pct >= 85 ? " warn" : ""),
        );
        fill.style.width = Math.min(100, pct).toFixed(1) + "%";
        track.append(fill);
        ctxWrap.append(ctxRow, track);
        card.append(ctxWrap);
      }
      return card;
    }
  }
  function timingCard(r) {
    // 性能与耗时（三项耗时全缺时隐藏）
    const tParts = [
      [
        "首字等待",
        r.ttftMs,
        tone(r.ttftMs) === "red"
          ? "seg-ttft-red"
          : tone(r.ttftMs) === "amber"
            ? "seg-ttft-amber"
            : "seg-ttft-green",
        tone(r.ttftMs),
      ],
      ["内容生成", r.generationMs, "seg-gen", ""],
      ["非模型耗时", r.nonLlmMs, "seg-other", "soft"],
    ].filter(([, ms]) => Number.isFinite(ms) && ms > 0);

    if (tParts.length > 0) {
      const card = node("section", null, "detail-card");
      const heading = node("div", null, "card-hd");
      heading.append(node("h3", "性能与耗时"));
      card.append(heading);

      const totalPartMs = tParts.reduce((s, [, ms]) => s + ms, 0);
      const bar = node("div", null, "stack-bar");
      bar.setAttribute("aria-hidden", "true");
      for (const [name, ms, cls] of tParts) {
        const seg = node("span", null, "stack-seg " + cls);
        seg.style.flexGrow = String(ms);
        seg.title = `${name} ${seconds(ms)}`;
        bar.append(seg);
      }
      card.append(bar);

      const grid2 = node("div", null, "stat-pair-grid");
      for (const [name, ms, cls, txtCls] of tParts) {
        const pct = Math.round((100 * ms) / totalPartMs);
        const item = node("div", null, "stat-item");
        const k = node("span", null, "stat-k");
        k.append(
          node("span", null, "swatch " + cls),
          document.createTextNode(name),
        );
        item.append(
          k,
          node("span", `${seconds(ms)} (${pct}%)`, "stat-v " + txtCls),
        );
        grid2.append(item);
      }
      const modeStr = [
        r.streaming ? "流式" : "非流式",
        EFFORT_LABELS[r.reasoningEffort] || r.reasoningEffort,
      ]
        .filter(Boolean)
        .join(" · ");
      const modeItem = node("div", null, "stat-item");
      modeItem.append(
        node("span", "传输 / 推理", "stat-k"),
        node("span", modeStr, "stat-v"),
      );
      grid2.append(modeItem);

      card.append(grid2);
      return card;
    }
  }
  function routeCard(r) {
    // 来源与路由（单卡双段，去重）
    const card = node("section", null, "detail-card");
    const heading = node("div", null, "card-hd");
    heading.append(node("h3", "来源与路由"));
    card.append(heading);

    const originHead = node("div", null, "origin-head");
    const { source, location, action } = originInfo(r);
    if (source) originHead.append(node("span", source, "source-badge"));
    const headline =
      [location, action && !location.includes(action) ? action : null]
        .filter(Boolean)
        .join(" · ") || "—";
    originHead.append(document.createTextNode(headline));
    card.append(originHead);

    const topKv = node("dl", null, "kv-list");
    if (r.workspaceName && !headline.includes(r.workspaceName)) {
      topKv.append(node("dt", "工作区"), node("dd", r.workspaceName, "mono"));
    }
    if (r.actorName && !headline.includes(r.actorName)) {
      topKv.append(node("dt", "成员"), node("dd", r.actorName));
    }
    if (topKv.childNodes.length) card.append(topKv);

    const routeWrap = node("div", null, "card-divider");
    const routeKv = node("dl", null, "kv-list");
    const channel =
      [
        ...new Set(
          [r.providerName || r.provider, r.runtimeEngine].filter(Boolean),
        ),
      ].join(" · ") || "—";
    routeKv.append(node("dt", "渠道 / 引擎"), node("dd", channel));

    if (r.failoverCount > 0) {
      routeKv.append(node("dt", "切号路径"));
      const dd = node("dd");
      const box = node("div", null, "failover-box");
      box.append(node("span", `切号 ${r.failoverCount} 次`, "failover-badge"));
      const flow = node("div", null, "chain-flow");
      const chain = r.failoverChain?.length
        ? r.failoverChain
        : [r.accountLabel].filter(Boolean);
      chain.forEach((acct, i) => {
        if (i > 0) flow.append(node("span", "→", "chain-arrow"));
        flow.append(
          node(
            "span",
            acct,
            "chain-node" + (i === chain.length - 1 ? " final" : ""),
          ),
        );
      });
      box.append(flow);
      dd.append(box);
      routeKv.append(dd);
    } else if (r.accountLabel) {
      routeKv.append(
        node("dt", "执行账号"),
        node("dd", r.accountLabel, "mono"),
      );
    }
    routeWrap.append(routeKv);
    card.append(routeWrap);
    return card;
  }
  function traceCard(r, traceOpen) {
    const details = node("details", null, "trace-box");
    details.open = traceOpen;
    details.append(node("summary", "排障信息"));

    const tBody = node("div", null, "trace-content");
    const idRow = node("div", null, "req-id-row");
    const codeEl = node("code", r.id);
    const copyBtn = node("button", "复制", "btn");
    copyBtn.type = "button";
    copyBtn.style.height = "24px";
    copyBtn.style.padding = "0 8px";
    const fb = node("span", null, "copy-feedback");
    fb.setAttribute("role", "status");
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(r.id);
        fb.textContent = "已复制";
      } catch {
        if (!codeEl.isConnected || !drawer.open) return;
        const sel = window.getSelection();
        sel?.selectAllChildren(codeEl);
        fb.textContent = "请手动复制";
      }
      setTimeout(() => {
        fb.textContent = "";
      }, 1800);
    };
    idRow.append(node("span", "请求编号", "soft"), codeEl, copyBtn, fb);
    tBody.append(idRow);

    const traceKv = node("dl", null, "kv-list");
    traceKv.append(
      node("dt", "原始时间"),
      node("dd", r.timestamp, "mono"),
      node("dt", "动作标识"),
      node("dd", `${text(r.sourceType)} / ${text(r.operation)}`, "mono"),
      node("dt", "计费口径"),
      node("dd", r.pricingMode || "unknown", "mono"),
    );
    tBody.append(traceKv);
    details.append(tBody);
    return details;
  }

  drawer.onkeydown = (e) => {
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      !["ArrowUp", "ArrowDown"].includes(e.key)
    )
      return;
    e.preventDefault();
    openDrawer(current + (e.key === "ArrowUp" ? -1 : 1));
  };
  function row(r, idx) {
    const tr = node("tr");
    function cell(top, bottom, cls = "", sub = "") {
      const td = node("td");
      td.dataset.label = labels[tr.cells.length];
      td.append(node("span", top, cls), node("small", bottom, sub));
      td.title = text(top) + " · " + text(bottom);
      tr.append(td);
      return td;
    }
    const first = cell(
      time(r.timestamp),
      statuses[r.status],
      "",
      r.status === "ok" ? "green" : r.status === "error" ? "red" : "",
    );
    first.title = r.timestamp;
    const open = node("button", time(r.timestamp));
    open.setAttribute("aria-label", "请求明细 " + time(r.timestamp));
    first.firstChild.replaceWith(open);
    const origin = originInfo(r);
    tr.onclick = () => openDrawer(idx, open);
    const { source, location, secondary } = origin;
    const place = cell(location, secondary, "", r.failoverCount ? "amber" : "");
    if (source) {
      if (!location) place.firstChild.textContent = "";
      place.firstChild.prepend(node("b", source, "source-badge"));
    }
    place.title = [source, location, secondary].filter(Boolean).join(" · ");
    cell(
      r.model,
      [r.runtimeEngine, r.providerName || r.provider]
        .filter(Boolean)
        .join(" · "),
    );
    cell(
      (r.streaming ? "流 " : "非流 ") + number(r.tokensPerSecond, " t/s", 1),
      r.reasoningEffort || "—",
    );
    const usage = cell(
      "↑" + tokens(r.inputTokens) + " ↓" + tokens(r.outputTokens),
      r.cacheHitRate > 0
        ? "缓存 " +
            tokens(r.cachedInputTokens) +
            " · " +
            number(r.cacheHitRate, "%", 1)
        : "无缓存命中",
      "",
      r.cacheHitRate > 0 ? "green" : "",
    );
    usage.title = `输入 ${text(r.inputTokens)} · 输出 ${text(r.outputTokens)} · 缓存 ${text(r.cachedInputTokens)}`;
    const cost = cell(money(r.estimatedCostUsd), billing(r));
    cost.title = exactCost(r.estimatedCostUsd) + " · " + billing(r);
    const latency = cell(
      seconds(r.ttftMs),
      seconds(r.totalDurationMs),
      r.ttftMs == null ? "" : tone(r.ttftMs),
    );
    latency.className = "latency";
    latency.title =
      "首字 / 生成 / 总耗时 · " +
      [r.ttftMs, r.generationMs, r.totalDurationMs].map(seconds).join(" / ");
    const sum = r.ttftMs + r.generationMs;
    if (
      Number.isFinite(r.ttftMs) &&
      Number.isFinite(r.generationMs) &&
      sum > 0
    ) {
      const bar = node("i"),
        segment = node("b");
      segment.style.height = (100 * r.ttftMs) / sum + "%";
      bar.append(segment);
      latency.append(bar);
    }
    const pct = contextPercent(r);
    const context = cell(
      number(pct, "%") + " · 工具 " + number(r.toolCallCount),
      "",
    );
    context.lastChild.remove();
    if (Number.isFinite(pct)) context.append(contextMeter(pct));
    if (r.jumpTarget) context.append(jumpButton(r, message));
    return tr;
  }
  function options(select, entries) {
    const value = select.value;
    // 时间窗缩小时仍保留正在查询的值，不让界面悄悄切回“全部”。
    const retained =
      value && !entries.has(value)
        ? select.options[select.selectedIndex]
        : null;
    // 五秒轮询时避免反复重建数千个未变化的选项。
    if (!retained && select.options.length === entries.size + 1) {
      let index = 1;
      for (const [id, label] of entries) {
        const option = select.options[index];
        if (option.value !== id || option.textContent !== label) break;
        index++;
      }
      if (index === select.options.length) return;
    }
    select.replaceChildren(
      select.options[0],
      ...Array.from(entries, ([id, label]) => {
        const option = node("option", label);
        option.value = id;
        return option;
      }),
      ...(retained ? [retained] : []),
    );
    select.value = value;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }
  function refreshModels() {
    const p = form.elements.provider.value;
    const choices = new Map();
    for (const [id, names] of models)
      if (!p || id === p) for (const name of names) choices.set(name, name);
    options(form.elements.model, choices);
  }
  function render(data) {
    const s = data.summary;
    displayed = data.items.slice(0, 200);
    if (data.facets) {
      // 新网关每次返回完整时间窗，切换范围后丢弃旧选项。
      providers.clear();
      models.clear();
      for (const { id, name } of data.facets.providers) {
        providers.set(id, name || id);
        const names = data.facets.modelsByProvider[id];
        models.set(id, new Set(Array.isArray(names) ? names : []));
      }
    } else {
      // 旧网关只返回当前页，保留之前见过的渠道和模型。
      for (const r of displayed) {
        if (!r.provider || !r.model) continue;
        if (!models.has(r.provider)) models.set(r.provider, new Set());
        models.get(r.provider).add(r.model);
        providers.set(r.provider, r.providerName || r.provider);
      }
    }
    options(form.elements.provider, providers);
    refreshModels();
    $("#kpis").replaceChildren(
      kpi(
        "首字延迟 (TTFT)",
        seconds(s.avgTtftMs),
        "P95 " + seconds(s.p95TtftMs),
        s.avgTtftMs == null ? "" : tone(s.avgTtftMs),
      ),
      kpi(
        "综合缓存命中率",
        s.inputTokens ? number(s.cacheHitRate, "%", 1) : "—",
        tokens(s.cachedInputTokens) + " / " + tokens(s.inputTokens),
        "",
        text(s.cachedInputTokens) + " / " + text(s.inputTokens),
      ),
      kpi(
        "平均输出速率",
        number(s.avgTps, " t/s", 1),
        tokens(s.totalTokens) + " Token",
        "",
        text(s.totalTokens),
      ),
      kpi(
        "请求数",
        number(s.count),
        "切号 " +
          number(s.failoverTotalCount) +
          " · 失败 " +
          number(s.errorCount),
      ),
      costSummary(displayed),
    );
    $("tbody").replaceChildren(...displayed.map(row));
    const hint =
      data.totalBuffered > displayed.length
        ? `当前显示 ${number(displayed.length)} 条 · 缓冲区共 ${number(data.totalBuffered)} 条`
        : "";
    message.textContent = displayed.length
      ? hint
      : data.totalBuffered
        ? "没有匹配的请求记录 · " + hint
        : "暂无模型请求记录";
    $("#updated").textContent = time(data.generatedAt);
    pending = null;
    $("#resume").hidden = true;
  }
  function query() {
    const { range, provider, model, status, sourceType } = Object.fromEntries(
      new FormData(form),
    );
    const sinceMs =
      range === "today"
        ? new Date().setHours(0, 0, 0, 0)
        : Date.now() - Number(range) * 3600000;
    const q = { limit: 100, sinceMs };
    if (provider) q.provider = provider;
    if (model) q.model = model;
    if (sourceType) q.sourceType = sourceType;
    if (status === "failover") q.onlyFailover = true;
    else if (status) q.status = status;
    return q;
  }
  // 同时只允许一次 RPC。筛选变化使旧查询失效，滚动和查看详情期间保留原行。
  async function load(force = false) {
    if (busy) {
      queued = queued || force;
      return;
    }
    if (!force && (paused || document.hidden)) return;
    const revision = epoch;
    busy = true;
    $("#refresh").disabled = true;
    try {
      const data = await sdk.telemetry.getRecentRequests(query());
      if (revision !== epoch) return;
      if (
        drawer.open ||
        (!force &&
          (paused ||
            list.scrollTop > 40 ||
            $("tbody").contains(document.activeElement)))
      ) {
        pending = data;
        const ids = new Set(displayed.map((r) => r.id));
        const count = data.items.filter((r) => !ids.has(r.id)).length;
        $("#resume").hidden = !count;
        $("#resume").textContent = count + " 条新请求 · 回到顶部并恢复";
      } else render(data);
    } catch {
      if (revision === epoch)
        message.textContent = "请求记录暂不可用，请刷新重试";
    } finally {
      busy = false;
      $("#refresh").disabled = false;
      if (queued) {
        queued = false;
        void load(true);
      }
    }
  }
  function filter() {
    epoch++;
    pending = null;
    $("#resume").hidden = true;
    list.scrollTop = 0;
    void load(true);
  }
  form.onchange = (e) => {
    if (e.target.name === "provider") {
      form.elements.model.value = "";
      refreshModels();
    }
    filter();
  };
  form.onreset = () =>
    // 等浏览器完成原生表单重置，再读取筛选值。
    setTimeout(() => {
      refreshModels();
      filter();
    });
  $("#refresh").onclick = filter;
  // 跨边界拖动时 click 可能落在共同祖先 dialog，需同时检查起点和结束坐标。
  function onBackdrop(event) {
    if (event.target !== drawer) return false;
    const rect = drawer.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX >= rect.right ||
      event.clientY < rect.top ||
      event.clientY >= rect.bottom
    );
  }
  let startedOutside = false;
  drawer.onpointerdown = (event) => {
    startedOutside = event.isPrimary && event.button === 0 && onBackdrop(event);
  };
  drawer.onpointercancel = () => {
    startedOutside = false;
  };
  drawer.onclick = (event) => {
    if (startedOutside && onBackdrop(event)) closeDrawer();
    startedOutside = false;
  };
  drawer.oncancel = (event) => {
    event.preventDefault();
    closeDrawer();
  };
  function closeDrawer() {
    drawer.close();
    startedOutside = false;
    $("tr[aria-current]")?.removeAttribute("aria-current");
    current = -1;
    trigger?.focus();
    trigger = undefined;
  }
  $("#live").onclick = () => {
    paused = !paused;
    $("#live").textContent = paused ? "已暂停" : "实时中";
    $("#live").setAttribute("aria-pressed", String(!paused));
    if (!paused) filter();
  };
  $("#resume").onclick = () => {
    list.scrollTop = 0;
    if (paused) $("#live").click();
    else if (pending) render(pending);
  };
  function theme({ theme, themeTokens }) {
    document.documentElement.dataset.theme = theme;
    for (const [key, value] of Object.entries(themeTokens || {}))
      if (key.startsWith("--"))
        document.documentElement.style.setProperty(key, value);
  }
  sdk.events.on("theme.changed", theme);
  sdk.ui.getContext().then((ctx) => {
    theme(ctx);
    void load(true);
  });
  setInterval(() => void load(), 5000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void load();
  });
})();
