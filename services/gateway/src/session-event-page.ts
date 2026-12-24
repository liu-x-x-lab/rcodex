import {
  filterSessionTimelineEntriesForClient,
  type ClientEventViewOptions,
} from "./event-payload-filter.js";
import {
  countTrailingSameTimestampEntries,
  formatAfterCursor,
  parseAfterCursor,
  shareSessionTimelineTimestamp,
  trimSessionTimelineEntriesToRecentTimestampBoundary,
  type SessionTimelineEntry,
} from "./session-history.js";

export interface ClientSessionEventPage {
  events: SessionTimelineEntry[];
  hasMore: boolean;
  nextBefore: string;
  nextAfter: string;
  /** 带同毫秒已消费计数的精确增量游标（`<ISO时间戳>|<数量>`），避免同毫秒跨边界漏读。 */
  nextAfterCursor?: string;
}

export type ClientSessionEventPageDirection = "latest" | "before" | "after";

export interface BuildClientSessionEventPageOptions
  extends ClientEventViewOptions {
  limit: number;
  direction: ClientSessionEventPageDirection;
  cursor?: string;
  rawScanBatchSize?: number;
  maxRawEntriesToScan?: number;
  maxClientPageBytes?: number;
  loadEntries: (
    maxEntries: number,
    cursor: string | undefined,
  ) => SessionTimelineEntry[];
  hasEarlierEntries?: (beforeTimestamp: string) => boolean;
}

const DEFAULT_RAW_SCAN_BATCH_SIZE = 500;
const DEFAULT_MAX_RAW_ENTRIES_TO_SCAN = 2_000;
const DEFAULT_MAX_CLIENT_PAGE_BYTES = 2 * 1024 * 1024;

// 请求内有限快照只读一次磁盘；多轮隐藏事件过滤和 hasMore 检测复用它。
export async function buildClientSessionEventPageAsync(
  options: Omit<BuildClientSessionEventPageOptions, "loadEntries" | "hasEarlierEntries"> & {
    loadSnapshot: (maxEntries: number) => Promise<SessionTimelineEntry[]>;
  },
): Promise<ClientSessionEventPage> {
  const budget = options.direction === "after" ? options.limit + 1
    : Math.max(options.limit + 1, options.maxRawEntriesToScan ?? DEFAULT_MAX_RAW_ENTRIES_TO_SCAN);
  const snapshot = await options.loadSnapshot(budget + 1);
  const page = buildClientSessionEventPage({
    ...options,
    loadEntries: (limit, cursor) => {
      if (options.direction === "after") {
        const parsedAfter = parseAfterCursor(cursor);
        // 复合游标（带 sameMsOffset）已在 loadSnapshot 内完成同毫秒偏移跳过，此处仅保留 >= timestampMs 的增量。
        const entries = parsedAfter
          ? snapshot.filter(({ message }) => {
              const at = Date.parse(message.timestamp);
              if (!Number.isFinite(at)) {
                return false;
              }
              return parsedAfter.sameMsOffset !== undefined
                ? at >= parsedAfter.timestampMs
                : at > parsedAfter.timestampMs;
            })
          : snapshot;
        return trimSessionTimelineEntriesToRecentTimestampBoundary(entries, limit);
      }
      const at = Date.parse(cursor ?? "");
      const entries = Number.isFinite(at)
        ? snapshot.filter(({ message }) => Date.parse(message.timestamp) < at)
        : snapshot;
      return trimSessionTimelineEntriesToRecentTimestampBoundary(entries, limit);
    },
    hasEarlierEntries: (before) => snapshot.some(({ message }) => Date.parse(message.timestamp) < Date.parse(before)),
  });
  // 最新原始时间可能属于被过滤的内部事件；作为增量校准的完整性水位返回。
  if (options.direction === "latest") {
    const lastTimestamp = snapshot.at(-1)?.message.timestamp ?? "";
    page.nextAfter = lastTimestamp;
    page.nextAfterCursor = formatAfterCursor(
      lastTimestamp,
      countTrailingSameTimestampEntries(snapshot),
    );
  }
  return page;
}

export function buildClientSessionEventPage(
  options: BuildClientSessionEventPageOptions,
): ClientSessionEventPage {
  const limit = Math.max(1, Math.floor(options.limit));
  const materializedItemCache = new Map<string, boolean>();
  const hasMaterializedTimelineItem = options.hasMaterializedTimelineItem
    ? (itemId: string) => {
        const cached = materializedItemCache.get(itemId);
        if (cached !== undefined) {
          return cached;
        }
        const materialized = options.hasMaterializedTimelineItem?.(itemId) === true;
        materializedItemCache.set(itemId, materialized);
        return materialized;
      }
    : undefined;
  const normalizedOptions = {
    ...options,
    limit,
    maxClientPageBytes: Math.max(
      1,
      Math.floor(
        options.maxClientPageBytes ?? DEFAULT_MAX_CLIENT_PAGE_BYTES,
      ),
    ),
    hasMaterializedTimelineItem,
  };
  if (options.direction === "after") {
    return buildForwardClientSessionEventPage(normalizedOptions);
  }

  const page = buildBackwardClientSessionEventPage(normalizedOptions);
  if (
    !page.hasMore &&
    page.nextBefore &&
    options.hasEarlierEntries?.(page.nextBefore)
  ) {
    return { ...page, hasMore: true };
  }
  return page;
}

function buildForwardClientSessionEventPage(
  options: BuildClientSessionEventPageOptions & { limit: number },
): ClientSessionEventPage {
  const parsedCursor = parseAfterCursor(options.cursor);
  const rawEvents = options.loadEntries(options.limit + 1, options.cursor);
  const events = filterSessionTimelineEntriesForClient(rawEvents, options);
  const selected = selectNewestClientEvents(
    events,
    options.limit,
    options.maxClientPageBytes ?? DEFAULT_MAX_CLIENT_PAGE_BYTES,
  );
  // after 用于移动端断线补拉。即使原始流事件被客户端过滤，达到
  // limit + 1 也说明存在积压，客户端应切换到有界最新快照。
  const hasMore =
    rawEvents.length > options.limit || selected.omitted;
  const pageEvents = selected.events;
  const lastRawTimestamp = rawEvents.at(-1)?.message.timestamp ?? "";
  const nextAfter = lastRawTimestamp || parsedCursor?.timestamp || options.cursor || "";
  let nextAfterCursor = "";
  if (lastRawTimestamp) {
    const trailingSameMs = countTrailingSameTimestampEntries(rawEvents);
    const lastMs = Date.parse(lastRawTimestamp);
    const totalSameMs =
      parsedCursor
      && parsedCursor.sameMsOffset !== undefined
      && Number.isFinite(lastMs)
      && parsedCursor.timestampMs === lastMs
        ? parsedCursor.sameMsOffset + trailingSameMs
        : trailingSameMs;
    nextAfterCursor = formatAfterCursor(lastRawTimestamp, totalSameMs);
  } else if (parsedCursor && parsedCursor.sameMsOffset !== undefined) {
    nextAfterCursor = formatAfterCursor(
      parsedCursor.timestamp,
      parsedCursor.sameMsOffset,
    );
  }
  return {
    events: pageEvents,
    hasMore,
    nextBefore: pageEvents[0]?.message.timestamp ?? "",
    nextAfter,
    ...(nextAfterCursor ? { nextAfterCursor } : {}),
  };
}

function buildBackwardClientSessionEventPage(
  options: BuildClientSessionEventPageOptions & { limit: number },
): ClientSessionEventPage {
  const targetVisibleEvents = options.limit + 1;
  const maxRawEntriesToScan = Math.max(
    targetVisibleEvents,
    options.maxRawEntriesToScan ?? DEFAULT_MAX_RAW_ENTRIES_TO_SCAN,
  );
  const rawScanBatchSize = Math.max(
    targetVisibleEvents,
    Math.min(
      options.rawScanBatchSize ?? DEFAULT_RAW_SCAN_BATCH_SIZE,
      maxRawEntriesToScan,
    ),
  );

  let cursor = options.cursor;
  let scannedRawEvents = 0;
  let rawEvents: SessionTimelineEntry[] = [];
  let mayHaveMoreRawEvents = false;

  const buildResult = (
    visibleEvents: SessionTimelineEntry[],
    hasMoreRaw: boolean,
  ): ClientSessionEventPage => {
    const base = buildBackwardPageFromVisibleEvents(
      visibleEvents,
      options.limit,
      hasMoreRaw,
      rawEvents[0]?.message.timestamp ?? "",
      options.maxClientPageBytes ?? DEFAULT_MAX_CLIENT_PAGE_BYTES,
    );
    if (options.direction === "latest") {
      const lastRawTimestamp = rawEvents.at(-1)?.message.timestamp ?? "";
      return {
        ...base,
        nextAfterCursor: formatAfterCursor(
          lastRawTimestamp,
          countTrailingSameTimestampEntries(rawEvents),
        ),
      };
    }
    return base;
  };

  while (scannedRawEvents < maxRawEntriesToScan) {
    const remainingScanBudget = maxRawEntriesToScan - scannedRawEvents;
    const batchLimit = Math.min(rawScanBatchSize, remainingScanBudget);
    const batch = options.loadEntries(batchLimit, cursor);
    if (batch.length === 0) {
      break;
    }

    scannedRawEvents += batch.length;
    rawEvents = [...batch, ...rawEvents];

    const visibleEvents = filterSessionTimelineEntriesForClient(
      rawEvents,
      options,
    );
    if (visibleEvents.length >= targetVisibleEvents) {
      return buildResult(visibleEvents, false);
    }

    if (batch.length < batchLimit) {
      return buildResult(visibleEvents, false);
    }

    const nextCursor = batch[0]?.message.timestamp;
    if (!nextCursor || nextCursor === cursor) {
      return buildResult(visibleEvents, false);
    }
    cursor = nextCursor;
    mayHaveMoreRawEvents = scannedRawEvents >= maxRawEntriesToScan;
  }

  const visibleEvents = filterSessionTimelineEntriesForClient(
    rawEvents,
    options,
  );
  return buildResult(visibleEvents, mayHaveMoreRawEvents);
}

function buildBackwardPageFromVisibleEvents(
  visibleEvents: SessionTimelineEntry[],
  limit: number,
  mayHaveMoreRawEvents = false,
  rawBoundary = "",
  maxClientPageBytes = DEFAULT_MAX_CLIENT_PAGE_BYTES,
): ClientSessionEventPage {
  const selected = selectNewestClientEvents(
    visibleEvents,
    limit,
    maxClientPageBytes,
  );
  const hasMoreVisibleEvents = selected.omitted;
  const hasMore = selected.omitted || mayHaveMoreRawEvents;
  const pageEvents = selected.events;
  return {
    events: pageEvents,
    hasMore,
    // 有逻辑事件未返回时必须从首个返回事件继续，避免跳过它们；否则本次扫描的
    // 原始事件已全部消费，应推进到最早原始边界，不能反复读取隐藏 delta。
    nextBefore: hasMoreVisibleEvents
      ? pageEvents[0]?.message.timestamp ?? rawBoundary
      : rawBoundary || pageEvents[0]?.message.timestamp || "",
    nextAfter: "",
  };
}

function selectNewestClientEvents(
  events: SessionTimelineEntry[],
  limit: number,
  maxBytes: number,
): { events: SessionTimelineEntry[]; omitted: boolean } {
  const selected: SessionTimelineEntry[] = [];
  let selectedBytes = 0;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) {
      continue;
    }
    const eventBytes = estimateClientEventBytes(event);
    const sharesOldestTimestamp = shareSessionTimelineTimestamp(
      event,
      selected[0],
    );
    // 条数和字节都是软上限：至少保留一个事件，并完整保留最老入选
    // 时间戳组，否则 nextBefore 的严格小于查询会跳过同毫秒事件。
    if (
      selected.length > 0
      && (selected.length >= limit || selectedBytes + eventBytes > maxBytes)
      && !sharesOldestTimestamp
    ) {
      break;
    }
    selected.unshift(event);
    selectedBytes += eventBytes;
  }
  return {
    events: selected,
    omitted: selected.length < events.length,
  };
}

function estimateClientEventBytes(entry: SessionTimelineEntry): number {
  try {
    return Buffer.byteLength(JSON.stringify(entry), "utf8");
  } catch {
    return DEFAULT_MAX_CLIENT_PAGE_BYTES + 1;
  }
}
