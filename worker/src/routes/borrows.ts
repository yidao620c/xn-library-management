import { Hono } from 'hono';
import { and, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { books, borrows, messages, reservations, users, type BorrowRow } from '../db/schema';
import { borrowLimit, getConfig } from '../lib/config';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { formatLocalDate } from '../lib/format';
import { contains, trimmedQuery, whereAll } from '../lib/like';
import { parsePage, paginate, type PageQuery } from '../lib/pagination';
import { borrowOut } from '../lib/serializers';
import { addDaysIso, nowIso } from '../lib/time';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { fineCentsFor, hasUnpaidFines } from '../services/fines';
import { expireReadyHolds, handleReturnedCopy, stmtDecrementCopies } from '../services/holds';
import { batch } from '../lib/batch';

export const borrowsApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);
borrowsApi.use('*', authMiddleware);

const borrowSchema = z.object({ bookId: idParam });
const fineSchema = z.object({ action: z.enum(['pay', 'waive']) });
const idOnly = validateParam(z.object({ id: idParam }));

const ROLE_LABEL: Record<string, string> = { user: '普通读者', vip: '高额度读者', admin: '管理员' };

/** status 筛选：active=未归还，overdue=未归还且已到期 */
function statusFilter(status: string | undefined) {
  const now = nowIso();
  switch (status) {
    case 'active':
      return ne(borrows.status, 'returned');
    case 'borrowed':
      return eq(borrows.status, 'borrowed');
    case 'returned':
      return eq(borrows.status, 'returned');
    case 'overdue':
      return and(ne(borrows.status, 'returned'), lt(borrows.dueDate, now));
    default:
      return undefined;
  }
}

async function getBorrow(db: DrizzleD1Database, id: number): Promise<BorrowRow> {
  const row = await db.select().from(borrows).where(eq(borrows.id, id)).get();
  if (!row) throw notFound('借阅记录不存在');
  return row;
}

/** 列表查询：关联读者与图书摘要，按借用时间倒序 */
async function listRows(db: DrizzleD1Database, where: ReturnType<typeof whereAll>, p: PageQuery) {
  const base = db
    .select({ borrow: borrows, user: users, book: books })
    .from(borrows)
    .innerJoin(users, eq(borrows.userId, users.id))
    .innerJoin(books, eq(borrows.bookId, books.id));
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)` })
    .from(borrows)
    .innerJoin(users, eq(borrows.userId, users.id))
    .innerJoin(books, eq(borrows.bookId, books.id))
    .where(where);
  const rows = await base.where(where).orderBy(desc(borrows.borrowedAt), desc(borrows.id)).limit(p.size).offset(p.offset).all();
  return { total: Number(total), rows };
}

/** 按主键读取借阅记录（含读者、图书摘要）并序列化 */
async function borrowResponse(db: DrizzleD1Database, borrowId: number) {
  const row = await db
    .select({ borrow: borrows, user: users, book: books })
    .from(borrows)
    .innerJoin(users, eq(borrows.userId, users.id))
    .innerJoin(books, eq(borrows.bookId, books.id))
    .where(eq(borrows.id, borrowId))
    .get();
  return borrowOut(row!.borrow, row!.user, row!.book, nowIso());
}

// ---------- 读者 ----------
borrowsApi.post('/', validateJson(borrowSchema), async (c) => {
  const me = c.get('user');
  const { bookId } = c.req.valid('json');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  await expireReadyHolds(db, cfg);
  const book = await db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) throw notFound('图书不存在');
  const now = nowIso();

  const [same] = await db
    .select({ id: borrows.id })
    .from(borrows)
    .where(and(eq(borrows.userId, me.id), eq(borrows.bookId, bookId), ne(borrows.status, 'returned')))
    .limit(1);
  if (same) throw badRequest('您已借阅此书且尚未归还');
  if (await hasUnpaidFines(db, me.id)) throw badRequest('您有未结清违约金，请先到流通台处理');

  const [{ activeCount }] = await db
    .select({ activeCount: sql<number>`count(*)` })
    .from(borrows)
    .where(and(eq(borrows.userId, me.id), ne(borrows.status, 'returned')));
  const limit = borrowLimit(cfg, me.role);
  if (Number(activeCount) >= limit) {
    throw badRequest(`已达到 ${ROLE_LABEL[me.role] ?? me.role} 最大在借上限（${limit} 册），请先归还部分图书`);
  }

  const readyHold = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.userId, me.id),
        eq(reservations.bookId, bookId),
        eq(reservations.status, 'ready'),
        sql`${reservations.expiresAt} > ${now}`,
      ),
    )
    .get();

  const borrow = {
    userId: me.id,
    bookId,
    status: 'borrowed',
    borrowedAt: now,
    dueDate: addDaysIso(now, cfg.loanDays),
  };
  let borrowId: number;
  if (readyHold) {
    await db.update(reservations).set({ status: 'borrowed', finishedAt: now }).where(eq(reservations.id, readyHold.id));
    borrowId = (await db.insert(borrows).values(borrow).returning({ id: borrows.id }).get())!.id;
  } else {
    // 条件更新让 SQLite 复核在馆数，避免并发请求超借
    const dec = await stmtDecrementCopies(db, bookId);
    if (dec.length === 0) throw badRequest('该书已全部借出或被预约保留，可先加入预约队列');
    borrowId = (await db.insert(borrows).values(borrow).returning({ id: borrows.id }).get())!.id;
  }
  return c.json(await borrowResponse(db, borrowId));
});

borrowsApi.get('/my', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const p = parsePage(c.req.query(), 10);
  const where = whereAll(eq(borrows.userId, me.id), statusFilter(trimmedQuery(c.req.query('status'))));
  const { total, rows } = await listRows(db, where, p);
  const now = nowIso();
  return c.json(paginate(rows.map((r) => borrowOut(r.borrow, r.user, r.book, now)), total, p));
});

borrowsApi.get('/my/summary', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const now = nowIso();
  const [row] = await db
    .select({
      borrowing: sql<number>`sum(case when ${borrows.status} != 'returned' then 1 else 0 end)`,
      overdue: sql<number>`sum(case when ${borrows.status} != 'returned' and ${borrows.dueDate} < ${now} then 1 else 0 end)`,
      returned: sql<number>`sum(case when ${borrows.status} = 'returned' then 1 else 0 end)`,
      unpaidFines: sql<number>`sum(case when ${borrows.fineCents} > 0 and ${borrows.fineSettledAt} is null then 1 else 0 end)`,
    })
    .from(borrows)
    .where(eq(borrows.userId, me.id));
  const n = (v: unknown) => Number(v ?? 0);
  return c.json({
    borrowing: n(row?.borrowing),
    overdue: n(row?.overdue),
    returned: n(row?.returned),
    unpaidFines: n(row?.unpaidFines),
  });
});

borrowsApi.post('/:id/renew', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  const borrow = await getBorrow(db, id);
  if (borrow.userId !== me.id && me.role !== 'admin') throw forbidden('只能操作自己的借阅记录');
  if (borrow.status !== 'borrowed') throw badRequest('只有借阅中的记录可以续借');
  if (borrow.dueDate < nowIso()) throw badRequest('已逾期的图书不能续借，请先归还');
  if (borrow.renewCount >= cfg.maxRenewals) throw badRequest('该记录已达到续借次数上限');
  const [hold] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(and(eq(reservations.bookId, borrow.bookId), inArray(reservations.status, ['waiting', 'ready'])))
    .limit(1);
  if (hold) throw badRequest('该书有读者排队预约，不能续借');
  await db
    .update(borrows)
    .set({ renewCount: borrow.renewCount + 1, dueDate: addDaysIso(borrow.dueDate, cfg.renewalDays) })
    .where(eq(borrows.id, id));
  return c.json(await borrowResponse(db, id));
});

// ---------- 管理员 ----------
admin.get('/', async (c) => {
  const db = getDb(c);
  const p = parsePage(c.req.query(), 10);
  const keyword = trimmedQuery(c.req.query('keyword'));
  const where = whereAll(
    statusFilter(trimmedQuery(c.req.query('status'))),
    keyword
      ? or(contains(users.username, keyword), contains(users.nickname, keyword), contains(books.title, keyword))
      : undefined,
  );
  const { total, rows } = await listRows(db, where, p);
  const now = nowIso();
  return c.json(paginate(rows.map((r) => borrowOut(r.borrow, r.user, r.book, now)), total, p));
});

admin.post('/:id/return', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  await expireReadyHolds(db, cfg);
  const borrow = await getBorrow(db, id);
  if (borrow.status !== 'borrowed') throw badRequest('该记录不是借阅中，不能归还');
  const book = await db.select().from(books).where(eq(books.id, borrow.bookId)).get();
  const now = nowIso();
  const fineCents = fineCentsFor(borrow.dueDate, now, cfg);
  const stmts: BatchItem<'sqlite'>[] = [
    db.update(borrows)
      .set({ returnedAt: now, fineCents, status: 'returned' })
      .where(eq(borrows.id, id)),
  ];
  if (fineCents > 0 && book) {
    stmts.push(
      db.insert(messages).values({
        title: '图书逾期归还通知',
        content: `您归还的《${book.title}》已逾期，产生违约金 ${(fineCents / 100).toFixed(2)} 元，请到流通台结清。`,
        targetUserId: borrow.userId,
        createdBy: me.id,
      }),
    );
  }
  await batch(db, stmts);
  if (book) await handleReturnedCopy(db, book, cfg, me.id);
  return c.json(await borrowResponse(db, id));
});

admin.post('/:id/fine', idOnly, validateJson(fineSchema), async (c) => {
  const { id } = c.req.valid('param');
  const { action } = c.req.valid('json');
  const me = c.get('user');
  const db = getDb(c);
  const borrow = await getBorrow(db, id);
  if (borrow.status !== 'returned' || borrow.fineCents <= 0) throw badRequest('该记录没有违约金');
  if (borrow.fineSettledAt !== null) throw badRequest('该违约金已处理');
  const book = await db.select().from(books).where(eq(books.id, borrow.bookId)).get();
  const actionText = action === 'pay' ? '已收缴' : '已减免';
  await batch(db, [
    db.update(borrows).set({ fineSettledAt: nowIso() }).where(eq(borrows.id, id)),
    db.insert(messages).values({
      title: '违约金处理结果',
      content: `《${book?.title ?? ''}》的违约金 ${(borrow.fineCents / 100).toFixed(2)} 元${actionText}。`,
      targetUserId: borrow.userId,
      createdBy: me.id,
    }),
  ]);
  return c.json(await borrowResponse(db, id));
});

admin.post('/:id/remind', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  const borrow = await getBorrow(db, id);
  if (borrow.status === 'returned') throw badRequest('该图书已归还，无需催还');
  const now = nowIso();
  const book = await db.select().from(books).where(eq(books.id, borrow.bookId)).get();
  const overdueText = borrow.dueDate < now ? '已逾期' : `应还日期为 ${formatLocalDate(borrow.dueDate, cfg.statsTzOffsetMinutes)}`;
  await batch(db, [
    db.update(borrows).set({ remindedAt: now }).where(eq(borrows.id, id)),
    db.insert(messages).values({
      title: '图书催还通知',
      content: `管理员提醒：您借阅的《${book?.title ?? ''}》${overdueText}，请尽快归还。`,
      targetUserId: borrow.userId,
      createdBy: me.id,
    }),
  ]);
  return c.json(await borrowResponse(db, id));
});

export const borrowsAdmin = admin;
