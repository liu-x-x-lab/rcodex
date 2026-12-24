const ACTIVE_STATUSES = new Set(["starting", "running", "waiting-approval"]);
const makeId = () => globalThis.crypto?.randomUUID?.() || "answer-" + Date.now() + "-" + Math.random().toString(36).slice(2);

export function latestInputRequest(previous, incoming) {
  if (!previous) return incoming;
  if (previous.status === "submitted" && incoming.status !== "submitted") return previous;
  return (previous.revision ?? 0) > (incoming.revision ?? 0) ? previous : incoming;
}

export function questionIndex(entries, currentRequests = []) {
  const byId = new Map();
  const explicit = [];
  for (const entry of entries || []) {
    const message = entry?.message || entry;
    if (["input-requested", "input-resolved"].includes(message?.type)) {
      if (message.payload?.request?.id) explicit.push(message.payload.request);
      continue;
    }
    const item = message?.payload?.jsonPayload?.item;
    if (item?.inputRequest?.id) byId.set(item.inputRequest.id, latestInputRequest(byId.get(item.inputRequest.id), item.inputRequest));
  }
  // 原消息里的快照只用于初始显示，后续状态事件和当前会话快照优先。
  for (const request of [...explicit, ...currentRequests]) {
    if (request?.id) byId.set(request.id, latestInputRequest(byId.get(request.id), request));
  }
  const byItem = new Map();
  for (const request of byId.values()) {
    if (request.transport === "async-message" && request.itemId) byItem.set(request.itemId, request);
  }
  return { byId, byItem };
}

export function inputQuestionView(request) {
  return { id: "input-request-" + request.id, kind: "input-request", label: "问题",
    text: (request.questions || []).map((q) => q.question).join("\n\n"),
    timestamp: request.createdAt, turnId: request.turnId, request };
}

export function collectQuestionAnswers(request, draft) {
  const answers = {};
  const skippedQuestionIds = [];
  for (const question of request.questions || []) {
    const field = Object.hasOwn(draft.fields, question.id) ? draft.fields[question.id] : {};
    if (field.mode === "skip") { skippedQuestionIds.push(question.id); continue; }
    if (question.multiSelect) {
      const selected = (question.options || []).filter((o) => (field.options || []).includes(o.label)).map((o) => o.label);
      if (field.includeText) {
        if (!String(field.text || "").trim()) throw new Error("填写你的回答");
        selected.push(String(field.text).trim());
      }
      if (!selected.length) throw new Error("请回答每个问题，或明确选择暂不回答");
      Object.defineProperty(answers, question.id, { value: [...new Set(selected)], enumerable: true });
      continue;
    }
    const answer = String(field.mode === "option" ? field.option : field.text || "").trim();
    if (!answer) throw new Error("请回答每个问题，或明确选择暂不回答");
    Object.defineProperty(answers, question.id, { value: [answer], enumerable: true });
  }
  if (!Object.keys(answers).length) throw new Error("请至少填写一个回答");
  if (new TextEncoder().encode(JSON.stringify({ answers, skippedQuestionIds })).length > 128 * 1024) throw new Error("回答内容过长，请精简后再提交");
  return { answers, skippedQuestionIds, submissionId: draft.submissionId };
}

export function createInputRequestController({ documentRef = globalThis.document,
  storage = globalThis.sessionStorage, submit, getSession, t = (value) => value }) {
  const cards = new Map();
  const drafts = new Map();
  const storageKey = "rcodex-question-drafts";
  let persistTimer;
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) || "[]");
    for (const [key, value] of saved.slice(-64)) if (value?.fields) drafts.set(key, value);
  } catch { /* 浏览器禁止存储时仍保留当前页面草稿。 */ }
  function persist() {
    clearTimeout(persistTimer);
    try {
      const saved = [...drafts].slice(-64);
      while (saved.length && JSON.stringify(saved).length > 1024 * 1024) saved.shift();
      storage?.setItem(storageKey, JSON.stringify(saved));
    } catch { /* 存储配额不足不影响提交。 */ }
  }
  globalThis.addEventListener?.("pagehide", persist);
  function node(tag, className, text) {
    const element = documentRef.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function draftFor(request) {
    const key = request.sessionId + ":" + request.id;
    if (!drafts.has(key)) {
      drafts.set(key, { submissionId: makeId(), fields: {} });
      while (drafts.size > 64) drafts.delete(drafts.keys().next().value);
    }
    return drafts.get(key);
  }
  function save(card) {
    // 密码题只留在本次打开的内存中，不进入浏览器持久化草稿。
    const fields = Object.fromEntries(Object.entries(card.draft.fields).filter(([id]) =>
      !card.request.questions.find((q) => q.id === id)?.isSecret));
    drafts.set(card.key, { ...card.draft, fields });
    while (drafts.size > 64) drafts.delete(drafts.keys().next().value);
    // 输入时只更新内存；短防抖合并持久化，避免每个字符都序列化所有草稿。
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persist, 150);
  }
  function buildFields(card) {
    if (card.form) return;
    const form = node("form", "question-form");
    const fieldset = node("fieldset", "question-fields");
    const controls = [];
    for (const [index, question] of card.request.questions.entries()) {
      const group = node("fieldset", "question-field");
      const legend = node("legend", "", (card.request.questions.length > 1 ? (index + 1) + ". " : "") + question.question);
      group.append(legend);
      // 原生 RPC 可以使用任意题目 ID，不能将 __proto__ 等名称解析到继承对象。
      if (!Object.hasOwn(card.draft.fields, question.id)) {
        Object.defineProperty(card.draft.fields, question.id, { value: {}, enumerable: true, writable: true, configurable: true });
      }
      const value = card.draft.fields[question.id];
      const radioName = card.request.id + "-" + question.id;
      const radios = [];
      const choose = (mode, option) => {
        value.mode = mode; value.option = option;
        if (card.error) card.error.hidden = true;
        card.draft.submissionId = makeId();
        refreshFields(); save(card);
      };
      const option = (label, mode, rawValue, description) => {
        const wrapper = node("label", "question-option");
        const radio = node("input");
        radio.type = question.multiSelect && mode !== "skip" ? "checkbox" : "radio"; radio.name = radioName;
        radio.value = mode === "option" ? rawValue : mode;
        radio.addEventListener("change", () => {
          if (question.multiSelect && mode !== "skip") {
            if (mode === "option") {
              const selected = new Set(value.options || []);
              if (radio.checked) selected.add(rawValue); else selected.delete(rawValue);
              value.options = [...selected];
            } else value.includeText = radio.checked;
          }
          choose(mode, rawValue);
        });
        const copy = node("span", "question-option-copy");
        copy.append(node("span", "", label));
        if (description) copy.append(node("small", "", description));
        wrapper.append(radio, copy);
        group.append(wrapper);
        radios.push({ radio, wrapper, mode, rawValue });
      };
      for (const item of question.options || []) option(item.label, "option", item.label, item.description);
      let input;
      if (question.isOther || !question.options?.length) {
        if (question.options?.length) option(t("自己填写"), "text");
        input = node(question.isSecret ? "input" : "textarea", "input-answer-field question-answer");
        if (question.isSecret) { input.type = "password"; input.autocomplete = "off"; }
        else input.rows = 3;
        input.setAttribute("aria-label", question.question);
        input.placeholder = t("填写你的回答");
        input.value = value.text || "";
        input.addEventListener("input", () => { value.text = input.value; choose("text"); });
        group.append(input);
      }
      option(t("暂不回答"), "skip");
      function refreshFields() {
        for (const { radio, wrapper, mode, rawValue } of radios) {
          radio.checked = question.multiSelect && mode !== "skip"
            ? value.mode !== "skip" && (mode === "option" ? (value.options || []).includes(rawValue) : value.includeText === true)
            : value.mode === mode && (mode !== "option" || value.option === rawValue);
          wrapper.classList.toggle("selected", radio.checked);
        }
        if (input) input.hidden = !!question.options?.length && (question.multiSelect ? !value.includeText || value.mode === "skip" : value.mode !== "text");
      }
      refreshFields();
      controls.push({ question, value, input, refreshFields });
      fieldset.append(group);
    }
    const error = node("p", "question-error");
    error.setAttribute("role", "alert"); error.hidden = true;
    const actions = node("div", "question-actions");
    const button = node("button", "question-submit", t("提交回答"));
    button.type = "submit";
    if (card.request.transport === "claude-tool" || card.request.transport === "acp-elicitation") {
      const cancel = node("button", "question-submit question-cancel", t("取消提问"));
      cancel.type = "button";
      cancel.addEventListener("click", async () => {
        if (card.busy || card.request.status !== "pending") return;
        card.busy = true; update(card);
        try {
          card.request = latestInputRequest(card.request, await submit(card.request, {
            answers: {}, submissionId: card.draft.submissionId, cancel: true,
          }));
        } catch (failure) { error.textContent = t(failure.message || "回答发送失败，请重试"); error.hidden = false; }
        finally { card.busy = false; update(card); }
      });
      card.cancelButton = cancel;
      actions.append(cancel);
    }
    actions.append(button);
    form.append(fieldset, error, actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (card.busy || button.disabled) return;
      try {
        const data = collectQuestionAnswers(card.request, card.draft);
        card.busy = true; error.hidden = true; update(card);
        const result = await submit(card.request, { ...data, continueAfterTurn: card.request.status === "expired" });
        card.request = latestInputRequest(card.request, result);
        if (result.status === "submitted") { drafts.delete(card.key); persist(); }
      } catch (failure) {
        error.textContent = failure instanceof Error ? t(failure.message) : t("回答发送失败，请重试");
        error.hidden = false;
      } finally { card.busy = false; update(card); }
    });
    card.form = form; card.fieldset = fieldset; card.actions = actions; card.button = button; card.error = error; card.controls = controls;
    card.element.append(form);
    update(card);
  }
  function update(card) {
    const locale = t("自己填写");
    if (card.locale !== locale) {
      card.locale = locale;
      card.title.textContent = t("问题") + (card.request.questions?.length > 1 ? " · " + card.request.questions.length : "");
      if (card.form && !card.busy) {
        card.form.remove(); card.form = null;
        buildFields(card);
      }
    }
    const status = card.request.status;
    const session = getSession?.(card.request.sessionId);
    const followUp = status === "expired" && card.request.transport === "async-message";
    const allowed = status === "pending" || followUp && !ACTIVE_STATUSES.has(session?.status);
    const isTerminal = status === "submitted" || status === "cancelled" || (status === "expired" && !followUp);
    if (card.summary) {
      card.summary.textContent = card.request.questions?.[0]?.question || card.request.summary || "";
    }
    card.status.textContent = t({ pending: "待回答", sending: "正在确认发送", uncertain: "发送结果待确认",
      submitted: "已回答", expired: "本轮已结束", cancelled: "已关闭" }[status] || "问题");
    // 状态首次进入终态（已回答/已关闭/已结束）时自动收起，避免继续占据底部空间；后续允许用户手动展开回看。
    if (card.lastStatus !== status) {
      if (isTerminal) card.element.open = false;
      else if (status === "pending") card.element.open = true;
      card.lastStatus = status;
    }
    if (["submitted", "cancelled"].includes(status) && drafts.delete(card.key)) persist();
    if (!card.form) return;
    if (status === "cancelled") {
      card.draft.fields = {};
      for (const { value, input, refreshFields } of card.controls) {
        for (const key of Object.keys(value)) delete value[key];
        if (input) input.value = "";
        refreshFields();
      }
      card.error.hidden = true;
    }
    card.fieldset.disabled = card.busy || !allowed;
    card.button.disabled = card.busy || !allowed;
    if (card.cancelButton) {
      card.cancelButton.hidden = status !== "pending";
      card.cancelButton.disabled = card.busy;
    }
    card.button.hidden = ["submitted", "cancelled"].includes(status) || status === "expired" && !followUp;
    if (card.actions) {
      card.actions.hidden = card.button.hidden && (!card.cancelButton || card.cancelButton.hidden);
    }
    card.button.textContent = t(card.busy ? "发送中…" : followUp ? "继续回答" : "提交回答");
    if (status === "submitted") {
      if (drafts.delete(card.key)) persist();
      for (const { question, value, input, refreshFields } of card.controls) {
        const answer = card.request.answers?.[question.id]?.join("\n") || "";
        value.mode = card.request.skippedQuestionIds?.includes(question.id) ? "skip"
          : question.options?.some((o) => o.label === answer) ? "option" : "text";
        value.option = answer; value.text = answer;
        if (question.multiSelect) {
          const selected = card.request.answers?.[question.id] || [];
          value.options = selected.filter((a) => question.options?.some((o) => o.label === a));
          value.text = selected.filter((a) => !question.options?.some((o) => o.label === a)).join("\n");
          value.includeText = !!value.text;
        }
        if (input) input.value = value.text;
        refreshFields();
      }
      card.error.hidden = true;
    }
    if (status === "uncertain") {
      card.error.textContent = t("回答可能已发送，请先检查会话消息，避免重复发送");
      card.error.hidden = false;
    }
  }
  return {
    render(request) {
      const key = request.sessionId + ":" + request.id;
      let card = cards.get(key);
      if (!card) {
        const element = node("details", "session-question-card");
        element.dataset.inputRequestId = request.id;
        element.open = request.status === "pending";
        const heading = node("summary", "question-heading");
        const status = node("span", "question-status");
        const title = node("strong", "", t("问题") + (request.questions?.length > 1 ? " · " + request.questions.length : ""));
        const summary = node("span", "question-summary", request.questions?.[0]?.question || request.summary || "");
        heading.append(title, summary, status);
        element.append(heading);
        card = {
          key, element, status, title, summary, request, lastStatus: request.status,
          locale: t("自己填写"), draft: structuredClone(draftFor(request)), busy: false,
        };
        cards.set(key, card);
        element.addEventListener("toggle", () => { if (element.open) buildFields(card); });
        if (element.open) buildFields(card);
        // 已离开视口的卡片释放 DOM，草稿仍单独保存。
        if (cards.size > 100) for (const [oldKey, old] of cards) {
          if (!old.element.isConnected && !old.busy && oldKey !== key) { cards.delete(oldKey); if (cards.size <= 100) break; }
        }
      } else card.request = latestInputRequest(card.request, request);
      update(card);
      return card.element;
    },
    refresh() { for (const card of cards.values()) update(card); },
  };
}
