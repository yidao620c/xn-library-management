import { and, eq, gt, isNull } from 'drizzle-orm';
import { borrows } from '../db/schema';
import { lateDays } from '../lib/time';
import type { AppConfig } from '../lib/config';
import type { Db } from '../types';

/**
 * 逾期违约金：按整天向上取整，每天 FINE_CENTS_PER_DAY 分；未逾期为 0。
 * 与原 Python 实现 fine_cents_for(due_date, returned_at) 等价。
 */
export function fineCentsFor(dueIso: string, returnedIso: string, cfg: AppConfig): number {
  return lateDays(dueIso, returnedIso) * cfg.fineCentsPerDay;
}

/** 是否存在未结清（fine_cents > 0 且 fine_settled_at IS NULL）的违约金 */
export async function hasUnpaidFines(db: Db, userId: number): Promise<boolean> {
  const row = await db
    .select({ id: borrows.id })
    .from(borrows)
    .where(and(eq(borrows.userId, userId), gt(borrows.fineCents, 0), isNull(borrows.fineSettledAt)))
    .limit(1)
    .get();
  return row !== undefined;
}
