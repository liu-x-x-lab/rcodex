const STAGE_CLOCK_INTERVAL_MS = 1000;

function startedAtMs(meta) {
  const value = Number(meta?.dataset?.stageStartedAtMs);
  return Number.isFinite(value) ? value : null;
}

function stageMetaText(meta, elapsedText) {
  return [
    meta?.dataset?.stageItemCount || "",
    meta?.dataset?.stageStatus || "",
    elapsedText,
  ].filter(Boolean).join(" · ");
}

export function createSessionStageClockController({
  document = globalThis.document,
  timerScope = globalThis,
  now = () => Date.now(),
  isActive = () => true,
  findCurrentMeta = () => document?.querySelector?.(
    ".session-stage.is-current .session-stage-meta[data-stage-started-at-ms]",
  ) || null,
  formatElapsed = () => "",
} = {}) {
  let intervalId = null;

  function stop() {
    if (intervalId === null) {
      return;
    }
    timerScope.clearInterval(intervalId);
    intervalId = null;
  }

  function update(meta) {
    const startedAt = startedAtMs(meta);
    if (startedAt === null) {
      return false;
    }
    // 这里只修改当前阶段的元信息，避免每秒重建最多 2000 条消息的会话窗口。
    const elapsedText = formatElapsed(Number(now()) - startedAt);
    meta.textContent = stageMetaText(meta, elapsedText);
    return true;
  }

  function tick() {
    const meta = findCurrentMeta();
    if (document?.hidden || !isActive() || !meta || !update(meta)) {
      stop();
    }
  }

  function sync() {
    const meta = findCurrentMeta();
    if (document?.hidden || !isActive() || !meta || !update(meta)) {
      stop();
      return;
    }
    if (intervalId === null) {
      intervalId = timerScope.setInterval(tick, STAGE_CLOCK_INTERVAL_MS);
    }
  }

  function handleVisibilityChange() {
    sync();
  }

  document?.addEventListener?.("visibilitychange", handleVisibilityChange);

  return {
    sync,
    destroy() {
      stop();
      document?.removeEventListener?.("visibilitychange", handleVisibilityChange);
    },
  };
}
