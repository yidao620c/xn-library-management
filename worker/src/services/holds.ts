import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { books, messages, reservations, type BookRow, type ReservationRow } from '../db/schema';
import type { AppConfig } from '../lib/config';
import { formatLocalDateTime } from '../lib/format';
import { addDaysIso, nowIso } from '../lib/time';
import type { Db } from '../types';
import { batch } from '../lib/batch';

/**
 * 预约队列（holds）领域服务，移植自 backend/app/services/holds.py。
 *
 * 规则：一本书同一时刻最多有一条"可取（ready）"预约；归还的复本优先留给队首，
 * 没有排队者时才回到在馆数；可取预约超过 HOLD_DAYS 未借阅即过期，复本顺延给下一位。
 *
 * 所有状态变更都通过 D1 batch 执行（batch 内隐含事务），保证"预约状态 + 通知消息 +
 * 在馆数"三者一致。
 */

type BookRef = Pick<BookRow, 'id' | 'title'>;

/** 在馆数 +1，但不超过馆藏总量 */
export function stmtIncrementCopies(db: Db, bookId: number): BatchItem<'sqlite'> {
  return db
    .update(books)
    .set({ availableCopies: sql`min(${books.totalCopies}, ${books.availableCopies} + 1)` })
    .where(eq(books.id, bookId));
}

/** 在馆数 -1 的条件更新：仅当 available_copies > 0；返回受影响行用于判断是否成功 */
export function stmtDecrementCopies(db: Db, bookId: number) {
  return db
    .update(books)
    .set({ availableCopies: sql`${books.availableCopies} - 1` })
    .where(and(eq(books.id, bookId), sql`${books.availableCopies} > 0`))
    .returning({ id: books.id });
}

/** 某本书排队最靠前的 waiting 预约 */
export async function nextWaiting(db: Db, bookId: number): Promise<ReservationRow | undefined> {
  return db
    .select()
    .from(reservations)
    .where(and(eq(reservations.bookId, bookId), eq(reservations.status, 'waiting')))
    .orderBy(asc(reservations.createdAt), asc(reservations.id))
    .limit(1)
    .get();
}

/** 把预约置为可取并通知读者（两条语句，需在同一个 batch 中执行） */
function markReadyStmts(
  db: Db,
  hold: ReservationRow,
  bookTitle: string,
  cfg: AppConfig,
  createdBy: number | null,
): BatchItem<'sqlite'>[] {
  const readyAt = nowIso();
  const expiresAt = addDaysIso(readyAt, cfg.holdDays);
  return [
    db.update(reservations).set({ status: 'ready', readyAt, expiresAt }).where(eq(reservations.id, hold.id)),
    db.insert(messages).values({
      title: '预约图书可取',
      content: `您预约的《${bookTitle}》已到馆并保留，请在 ${formatLocalDateTime(
        expiresAt,
        cfg.statsTzOffsetMinutes,
      )} 前借阅。`,
      targetUserId: hold.userId,
      createdBy,
    }),
  ];
}

/** 归还复本的处理：有人排队则直接留给队首，否则在馆数 +1 */
export async function handleReturnedCopy(db: Db, book: BookRef, cfg: AppConfig, adminId: number) {
  const next = await nextWaiting(db, book.id);
  if (next) await batch(db, markReadyStmts(db, next, book.title, cfg, adminId));
  else await stmtIncrementCopies(db, book.id);
}

/** 管理员手动把馆内复本分配给队首（在馆数 -1） */
export async function markReadyFromShelf(db: Db, book: BookRef, cfg: AppConfig, adminId: number) {
  const next = await nextWaiting(db, book.id);
  if (!next) return false;
  const dec = await stmtDecrementCopies(db, book.id);
  if (dec.length === 0) return false;
  await batch(db, markReadyStmts(db, next, book.title, cfg, adminId));
  return true;
}

/** 读者取消预约；若取消的是"可取"预约，复本顺延给下一位或回到在馆数 */
export async function cancelHold(db: Db, hold: ReservationRow, book: BookRef, cfg: AppConfig) {
  const now = nowIso();
  const cancel = db.update(reservations).set({ status: 'cancelled', finishedAt: now }).where(eq(reservations.id, hold.id));
  if (hold.readyAt === null) {
    await cancel;
    return;
  }
  const next = await nextWaiting(db, hold.bookId);
  const stmts: BatchItem<'sqlite'>[] = [cancel];
  if (next) stmts.push(...markReadyStmts(db, next, book.title, cfg, null));
  else stmts.push(stmtIncrementCopies(db, hold.bookId));
  await batch(db, stmts);
}

/**
 * 过期的可取预约：置为 expired，复本顺延给下一位排队者，否则回到在馆数。
 * 每次最多处理 limit 条，以控制单次 Worker 调用的 D1 查询数（免费版上限 50）。
 * 固定读取 3 次后，每条预约一个 batch。
 */
export async function expireReadyHolds(db: Db, cfg: AppConfig, limit = 8): Promise<number> {
  const now = nowIso();
  const expired = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.status, 'ready'), sql`${reservations.expiresAt} < ${now}`))
    .orderBy(asc(reservations.expiresAt), asc(reservations.id))
    .limit(limit)
    .all();
  if (expired.length === 0) return 0;

  const bookIds = [...new Set(expired.map((h) => h.bookId))];
  const bookRows = await db
    .select({ id: books.id, title: books.title })
    .from(books)
    .where(inArray(books.id, bookIds));
  const titleById = new Map(bookRows.map((b) => [b.id, b.title]));
  const waiting = await db
    .select()
    .from(reservations)
    .where(and(inArray(reservations.bookId, bookIds), eq(reservations.status, 'waiting')))
    .orderBy(asc(reservations.createdAt), asc(reservations.id))
    .all();
  const nextByBook = new Map<number, ReservationRow>();
  for (const w of waiting) if (!nextByBook.has(w.bookId)) nextByBook.set(w.bookId, w);

  for (const hold of expired) {
    const title = titleById.get(hold.bookId) ?? '';
    const stmts: BatchItem<'sqlite'>[] = [
      db.update(reservations).set({ status: 'expired', finishedAt: now }).where(eq(reservations.id, hold.id)),
      db.insert(messages).values({
        title: '预约保留期已过',
        content: `您预约的《${title}》超过保留期，本次预约已结束。`,
        targetUserId: hold.userId,
      }),
    ];
    const next = nextByBook.get(hold.bookId);
    if (next) {
      stmts.push(...markReadyStmts(db, next, title, cfg, null));
      nextByBook.delete(hold.bookId);
    } else {
      stmts.push(stmtIncrementCopies(db, hold.bookId));
    }
    await batch(db, stmts);
  }
  return expired.length;
}
