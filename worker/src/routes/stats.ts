import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { acquisitionRequests, books, borrows, messages, reservations, reviews, users } from '../db/schema';
import { getConfig } from '../lib/config';
import { startOfShiftedDay } from '../lib/format';
import { parsePage, paginate } from '../lib/pagination';
import { DAY_MS, MINUTE_MS, nowIso } from '../lib/time';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';

/** 统计（挂载于 /api/stats，仅管理员） */
export const statsApi = new Hono<AppEnv>();
statsApi.use('*', authMiddleware, requireAdmin);

interface Overview {
  totalBooks: number;
  totalCopies: number;
  availableCopies: number;
  totalUsers: number;
  totalReviews: number;
  borrowing: number;
  overdue: number;
  totalMessages: number;
  waitingReservations: number;
  readyReservations: number;
  pendingAcquisitions: number;
  unpaidFineCents: number;
}

statsApi.get('/overview', async (c) => {
  const now = nowIso();
  const [row] = await getDb(c).all<Overview>(sql`
    select
      (select count(*) from ${books}) as totalBooks,
      (select coalesce(sum(total_copies), 0) from ${books}) as totalCopies,
      (select coalesce(sum(available_copies), 0) from ${books}) as availableCopies,
      (select count(*) from ${users}) as totalUsers,
      (select count(*) from ${reviews}) as totalReviews,
      (select count(*) from ${borrows} where status != 'returned') as borrowing,
      (select count(*) from ${borrows} where status != 'returned' and due_date < ${now}) as overdue,
      (select count(*) from ${messages}) as totalMessages,
      (select count(*) from ${reservations} where status = 'waiting') as waitingReservations,
      (select count(*) from ${reservations} where status = 'ready') as readyReservations,
      (select count(*) from ${acquisitionRequests} where status = 'pending') as pendingAcquisitions,
      (select coalesce(sum(fine_cents), 0) from ${borrows} where fine_cents > 0 and fine_settled_at is null) as unpaidFineCents
  `);
  const n = (v: unknown) => Number(v ?? 0);
  const r = row ?? ({} as Overview);
  return c.json({
    totalBooks: n(r.totalBooks),
    totalCopies: n(r.totalCopies),
    availableCopies: n(r.availableCopies),
    totalUsers: n(r.totalUsers),
    totalReviews: n(r.totalReviews),
    borrowing: n(r.borrowing),
    overdue: n(r.overdue),
    totalMessages: n(r.totalMessages),
    waitingReservations: n(r.waitingReservations),
    readyReservations: n(r.readyReservations),
    pendingAcquisitions: n(r.pendingAcquisitions),
    unpaidFineCents: n(r.unpaidFineCents),
  });
});

type Granularity = 'day' | 'week' | 'month';
const SPAN: Record<Granularity, number> = { day: 30, week: 12, month: 12 };

/** 与 C 标准 %W 一致：周一为一周之首，首个周一之前为第 0 周 */
function weekNumber(shifted: Date): number {
  const y = shifted.getUTCFullYear();
  const yday = Math.round((Date.UTC(y, shifted.getUTCMonth(), shifted.getUTCDate()) - Date.UTC(y, 0, 1)) / DAY_MS);
  const jan1Wd = new Date(Date.UTC(y, 0, 1)).getUTCDay();
  return Math.floor((yday + 7 - jan1Wd) / 7);
}

statsApi.get('/borrow-trend', async (c) => {
  const g = (c.req.query('granularity') ?? 'day') as Granularity;
  const granularity: Granularity = g in SPAN ? g : 'day';
  const span = SPAN[granularity];
  const off = getConfig(c.env).statsTzOffsetMinutes * MINUTE_MS;

  const bucketStart = (ms: number): number => {
    const day = startOfShiftedDay(ms, off / MINUTE_MS);
    if (granularity === 'day') return day;
    if (granularity === 'week') {
      const dow = new Date(day + off).getUTCDay();
      return day - ((dow + 6) % 7) * DAY_MS;
    }
    const d = new Date(day + off);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - off;
  };
  const nextBucket = (ms: number): number => {
    if (granularity === 'day') return ms + DAY_MS;
    if (granularity === 'week') return ms + 7 * DAY_MS;
    const d = new Date(ms + off);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - off;
  };
  const label = (ms: number): string => {
    const d = new Date(ms + off);
    const y = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    if (granularity === 'week') return `${y}年第${weekNumber(d)}周`;
    if (granularity === 'month') return `${y}-${mm}`;
    return `${y}-${mm}-${dd}`;
  };

  const nowMs = Date.now();
  const current = bucketStart(nowMs);
  let first = current;
  if (granularity === 'month') {
    const d = new Date(current + off);
    first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (span - 1), 1) - off;
  } else {
    first = current - (span - 1) * (granularity === 'week' ? 7 * DAY_MS : DAY_MS);
  }

  const rows = await getDb(c)
    .select({ borrowedAt: borrows.borrowedAt })
    .from(borrows)
    .where(sql`${borrows.borrowedAt} >= ${new Date(first).toISOString()}`);
  const counts = new Map<number, number>();
  for (const r of rows) {
    const key = bucketStart(new Date(r.borrowedAt).getTime());
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const items: { label: string; count: number }[] = [];
  for (let cursor = first; cursor <= current; cursor = nextBucket(cursor)) {
    items.push({ label: label(cursor), count: counts.get(cursor) ?? 0 });
  }
  return c.json({ granularity, span, items });
});
