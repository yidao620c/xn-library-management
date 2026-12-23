export const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;

/** 当前时刻的 ISO-8601 UTC 字符串（与数据库存储格式一致） */
export const nowIso = () => new Date().toISOString();

export const toIso = (d: Date) => d.toISOString();

export function addDaysIso(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * DAY_MS).toISOString();
}

export function addMinutesIso(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * MINUTE_MS).toISOString();
}

export function addSecondsIso(iso: string, seconds: number): string {
  return new Date(new Date(iso).getTime() + seconds * 1000).toISOString();
}

/** 是否已过期（字符串比较，依赖统一的 ISO 格式） */
export const isBefore = (a: string, b: string) => a < b;

/** 逾期天数：不足一天按一天算，未逾期为 0 */
export function lateDays(dueIso: string, atIso: string): number {
  const late = Math.ceil((new Date(atIso).getTime() - new Date(dueIso).getTime()) / DAY_MS);
  return late > 0 ? late : 0;
}
