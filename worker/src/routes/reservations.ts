import { Hono } from 'hono';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { books, borrows, reservations, users, type ReservationRow } from '../db/schema';
import { getConfig } from '../lib/config';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { contains, trimmedQuery, whereAll } from '../lib/like';
import { parsePage, paginate, type PageQuery } from '../lib/pagination';
import { reservationOut } from '../lib/serializers';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { hasUnpaidFines } from '../services/fines';
import { cancelHold, expireReadyHolds, markReadyFromShelf } from '../services/holds';

export const reservationsApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);
reservationsApi.use('*', authMiddleware);

const reservationSchema = z.object({ bookId: idParam });
const idOnly = validateParam(z.object({ id: idParam }));

/** status 筛选：active = waiting 或 ready */
function statusFilter(status: string | undefined) {
  if (status === 'active') return inArray(reservations.status, ['waiting', 'ready']);
  if (status) return eq(reservations.status, status);
  return undefined;
}

async function getReservation(db: DrizzleD1Database, id: number): Promise<ReservationRow> {
  const row = await db.select().from(reservations).where(eq(reservations.id, id)).get();
  if (!row) throw notFound('预约不存在');
  return row;
}

async function listRows(db: DrizzleD1Database, where: ReturnType<typeof whereAll>, p: PageQuery) {
  const joined = () =>
    db
      .select({ hold: reservations, user: users, book: books })
      .from(reservations)
      .innerJoin(users, eq(reservations.userId, users.id))
      .innerJoin(books, eq(reservations.bookId, books.id));
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)` })
    .from(reservations)
    .innerJoin(users, eq(reservations.userId, users.id))
    .innerJoin(books, eq(reservations.bookId, books.id))
    .where(where);
  const rows = await joined()
    .where(where)
    .orderBy(desc(reservations.createdAt), desc(reservations.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  return { total: Number(total), rows };
}

async function reservationResponse(db: DrizzleD1Database, id: number) {
  const row = await db
    .select({ hold: reservations, user: users, book: books })
    .from(reservations)
    .innerJoin(users, eq(reservations.userId, users.id))
    .innerJoin(books, eq(reservations.bookId, books.id))
    .where(eq(reservations.id, id))
    .get();
  return reservationOut(row!.hold, row!.user, row!.book);
}

// ---------- 读者 ----------
reservationsApi.post('/', validateJson(reservationSchema), async (c) => {
  const me = c.get('user');
  const { bookId } = c.req.valid('json');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  await expireReadyHolds(db, cfg);
  const book = await db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) throw notFound('图书不存在');
  if (book.availableCopies > 0) throw badRequest('该书当前有在馆复本，可直接借阅');
  const [borrowing] = await db
    .select({ id: borrows.id })
    .from(borrows)
    .where(and(eq(borrows.userId, me.id), eq(borrows.bookId, bookId), sql`${borrows.status} != 'returned'`))
    .limit(1);
  if (borrowing) throw badRequest('您正在借阅此书，不能预约');
  const [exists] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(eq(reservations.userId, me.id), eq(reservations.bookId, bookId), inArray(reservations.status, ['waiting', 'ready'])),
    )
    .limit(1);
  if (exists) throw badRequest('您已预约此书，请勿重复提交');
  if (await hasUnpaidFines(db, me.id)) throw badRequest('您有未结清违约金，暂不能预约');
  const hold = await db
    .insert(reservations)
    .values({ userId: me.id, bookId, status: 'waiting' })
    .returning()
    .get();
  return c.json(reservationOut(hold!, me, book));
});

reservationsApi.get('/my', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  await expireReadyHolds(db, cfg);
  const p = parsePage(c.req.query(), 10);
  const where = whereAll(eq(reservations.userId, me.id), statusFilter(trimmedQuery(c.req.query('status'))));
  const { total, rows } = await listRows(db, where, p);
  return c.json(paginate(rows.map((r) => reservationOut(r.hold, r.user, r.book)), total, p));
});

reservationsApi.post('/:id/cancel', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  const hold = await getReservation(db, id);
  if (hold.userId !== me.id && me.role !== 'admin') throw forbidden('只能取消自己的预约');
  if (hold.status !== 'waiting' && hold.status !== 'ready') throw badRequest('该预约已结束，不能取消');
  const book = await db.select().from(books).where(eq(books.id, hold.bookId)).get();
  await cancelHold(db, hold, book!, cfg);
  return c.json(await reservationResponse(db, id));
});

// ---------- 管理员 ----------
admin.get('/', async (c) => {
  const db = getDb(c);
  const cfg = getConfig(c.env);
  await expireReadyHolds(db, cfg);
  const p = parsePage(c.req.query(), 10);
  const keyword = trimmedQuery(c.req.query('keyword'));
  const where = whereAll(
    statusFilter(trimmedQuery(c.req.query('status'))),
    keyword
      ? or(contains(users.username, keyword), contains(users.nickname, keyword), contains(books.title, keyword))
      : undefined,
  );
  const { total, rows } = await listRows(db, where, p);
  return c.json(paginate(rows.map((r) => reservationOut(r.hold, r.user, r.book)), total, p));
});

admin.post('/:id/ready', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const cfg = getConfig(c.env);
  const hold = await getReservation(db, id);
  if (hold.status !== 'waiting') throw badRequest('只有排队中的预约可以置为可取');
  const [first] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(and(eq(reservations.bookId, hold.bookId), eq(reservations.status, 'waiting')))
    .orderBy(reservations.createdAt, reservations.id)
    .limit(1);
  if (!first || first.id !== hold.id) throw badRequest('只能按排队顺序处理队首预约');
  const book = await db.select().from(books).where(eq(books.id, hold.bookId)).get();
  if (!(await markReadyFromShelf(db, book!, cfg, me.id))) throw badRequest('该书没有在馆复本，不能置为可取');
  return c.json(await reservationResponse(db, id));
});

export const reservationsAdmin = admin;
