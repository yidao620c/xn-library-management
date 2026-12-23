/**
 * 日期/时间格式化。
 *
 * 所有时间在数据库中以 ISO-8601 UTC 文本存储，接口输出也保持 UTC ISO 字符串，
 * 由前端按本地时区渲染；只有在生成面向读者的中文提示文案（消息、催还通知）时
 * 才需要转换成"图书馆所在时区"的可读文本，这里用固定偏移量（分钟）实现。
 */
import { MINUTE_MS } from './time';

const pad = (n: number): string => String(n).padStart(2, '0');

/** 偏移后的 Date 对象（读取时请使用 getUTC* 方法） */
function shifted(iso: string | Date, offsetMinutes: number): Date {
  const ms = (typeof iso === 'string' ? new Date(iso) : iso).getTime();
  return new Date(ms + offsetMinutes * MINUTE_MS);
}

/** YYYY-MM-DD HH:mm */
export function formatLocalDateTime(iso: string | Date, offsetMinutes: number): string {
  const d = shifted(iso, offsetMinutes);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}`;
}

/** YYYY-MM-DD */
export function formatLocalDate(iso: string | Date, offsetMinutes: number): string {
  return formatLocalDateTime(iso, offsetMinutes).slice(0, 10);
}

/** 偏移时区下"本地日"零点对应的 UTC 毫秒数，用于趋势统计按日分桶 */
export function startOfShiftedDay(ms: number, offsetMinutes: number): number {
  const d = new Date(ms + offsetMinutes * MINUTE_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - offsetMinutes * MINUTE_MS;
}
