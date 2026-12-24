export const CONSOLE_USAGE_PERIODS = [
  "today", "yesterday", "this_week", "this_month", "7d", "14d", "30d", "all",
] as const;

export type ConsoleUsagePeriod = (typeof CONSOLE_USAGE_PERIODS)[number];

export function isConsoleUsagePeriod(value: unknown): value is ConsoleUsagePeriod {
  return CONSOLE_USAGE_PERIODS.some(period => period === value);
}

export interface UsagePeriodRange {
  startMs: number;
  endMs: number;
  endExclusive: boolean;
}

export function usagePeriodRange(period: ConsoleUsagePeriod, now: Date): UsagePeriodRange {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const todayMs = start.getTime();
  switch (period) {
    case "yesterday":
      start.setDate(start.getDate() - 1);
      return { startMs: start.getTime(), endMs: todayMs, endExclusive: true };
    case "this_week":
      start.setDate(start.getDate() - (start.getDay() + 6) % 7);
      break;
    case "this_month":
      start.setDate(1);
      break;
    case "7d":
    case "14d":
    case "30d":
      start.setDate(start.getDate() - (parseInt(period, 10) - 1));
      break;
  }
  return { startMs: period === "all" ? -Infinity : start.getTime(), endMs: now.getTime(), endExclusive: false };
}

export function inUsagePeriodRange(time: number, range: UsagePeriodRange): boolean {
  return Number.isFinite(time) && time >= range.startMs &&
    (range.endExclusive ? time < range.endMs : time <= range.endMs);
}

export function parseUsageDateParam(raw: string | null, now: Date): string | undefined {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const day = new Date(raw + "T00:00:00");
  // 反检本地日历，拒绝自动进位到下月的日期。
  if (day.getFullYear() !== Number(raw.slice(0, 4)) ||
      day.getMonth() + 1 !== Number(raw.slice(5, 7)) ||
      day.getDate() !== Number(raw.slice(8)) ||
      day.getTime() > usagePeriodRange("today", now).startMs) return undefined;
  return raw;
}

export function usageDateRange(dateStr: string, now: Date): UsagePeriodRange {
  const start = new Date(dateStr + "T00:00:00");
  const startMs = start.getTime();
  const today = usagePeriodRange("today", now);
  if (startMs === today.startMs) return today;
  start.setDate(start.getDate() + 1);
  return { startMs, endMs: start.getTime(), endExclusive: true };
}
