import { Hono } from 'hono';
import { desc, eq, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { acquisitionRequests, books, messages, users, type BookRow, type UserRow } from '../db/schema';
import { badRequest, notFound } from '../lib/errors';
import { contains, trimmedQuery, whereAll } from '../lib/like';
import { parsePage, paginate, type PageQuery } from '../lib/pagination';
import { acquisitionOut } from '../lib/serializers';
import { nowIso } from '../lib/time';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { batch } from '../lib/batch';

/** 采访荐购（挂载于 /api/acquisitions） */
export const acquisitionsApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);
acquisitionsApi.use('*', authMiddleware);

const STATUS_TEXT: Record<string, string> = {
  pending: '待处理',
  approved: '已采纳',
  purchased: '已购入',
  rejected: '不予采购',
};

const acquisitionSchema = z.object({
  title: z.string().min(1, '书名不能为空').max(200, '书名最多 200 个字符'),
  author: z.string().max(100, '作者最多 100 个字符').default(''),
  isbn: z.string().max(20, 'ISBN 最多 20 个字符').default(''),
  publisher: z.string().max(100, '出版社最多 100 个字符').default(''),
  reason: z.string().min(1, '荐购理由不能为空').max(1000, '荐购理由最多 1000 个字符'),
});
const statusSchema = z.object({
  status: z.enum(['pending', 'approved', 'purchased', 'rejected']),
  adminNote: z.string().max(1000, '备注最多 1000 个字符').default(''),
  bookId: idParam.nullable().optional(),
});
const idOnly = validateParam(z.object({ id: idParam }));

type Db = ReturnType<typeof getDb>;

/** 荐购记录 + 读者 + 可选关联图书 */
const joined = (db: Db) =>
  db
    .select({ request: acquisitionRequests, user: users, book: books })
    .from(acquisitionRequests)
    .innerJoin(users, eq(acquisitionRequests.userId, users.id))
    .leftJoin(books, eq(acquisitionRequests.bookId, books.id));

const countQuery = (db: Db) =>
  db
    .select({ total: sql<number>`count(*)` })
    .from(acquisitionRequests)
    .innerJoin(users, eq(acquisitionRequests.userId, users.id));

async function listRows(db: Db, where: ReturnType<typeof whereAll>, p: PageQuery) {
  const [{ total }] = await countQuery(db).where(where);
  const rows = await joined(db)
    .where(where)
    .orderBy(desc(acquisitionRequests.createdAt), desc(acquisitionRequests.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  return { total: Number(total), rows };
}

type JoinedRequest = {
  request: typeof acquisitionRequests.$inferSelect;
  user: UserRow;
  book: BookRow | null;
};
const serialize = (r: JoinedRequest) =>
  acquisitionOut(r.request, r.user, r.book);

acquisitionsApi.post('/', validateJson(acquisitionSchema), async (c) => {
  const me = c.get('user');
  const data = c.req.valid('json');
  const row = await getDb(c)
    .insert(acquisitionRequests)
    .values({
      userId: me.id,
      title: data.title.trim(),
      author: data.author.trim(),
      isbn: data.isbn.trim(),
      publisher: data.publisher.trim(),
      reason: data.reason.trim(),
      status: 'pending',
      adminNote: '',
    })
    .returning()
    .get();
  return c.json(acquisitionOut(row!, me, null));
});

acquisitionsApi.get('/my', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const status = trimmedQuery(c.req.query('status'));
  const where = whereAll(eq(acquisitionRequests.userId, me.id), status ? eq(acquisitionRequests.status, status) : undefined);
  const p = parsePage(c.req.query(), 10);
  const { total, rows } = await listRows(db, where, p);
  return c.json(paginate(rows.map(serialize), total, p));
});

admin.get('/', async (c) => {
  const db = getDb(c);
  const status = trimmedQuery(c.req.query('status'));
  const keyword = trimmedQuery(c.req.query('keyword'));
  const where = whereAll(
    status ? eq(acquisitionRequests.status, status) : undefined,
    keyword
      ? or(
          contains(acquisitionRequests.title, keyword),
          contains(acquisitionRequests.author, keyword),
          contains(acquisitionRequests.isbn, keyword),
          contains(users.username, keyword),
          contains(users.nickname, keyword),
        )
      : undefined,
  );
  const p = parsePage(c.req.query(), 10);
  const { total, rows } = await listRows(db, where, p);
  return c.json(paginate(rows.map(serialize), total, p));
});

admin.put('/:id/status', idOnly, validateJson(statusSchema), async (c) => {
  const { id } = c.req.valid('param');
  const data = c.req.valid('json');
  const me = c.get('user');
  const db = getDb(c);
  const request = await db.select().from(acquisitionRequests).where(eq(acquisitionRequests.id, id)).get();
  if (!request) throw notFound('荐购记录不存在');

  let bookId: number | null = null;
  if (data.bookId !== undefined && data.bookId !== null) {
    const linked = await db.select({ id: books.id }).from(books).where(eq(books.id, data.bookId)).get();
    if (!linked) throw badRequest('关联图书不存在');
    if (data.status !== 'purchased') throw badRequest('只有已购入状态可以关联馆藏图书');
    bookId = linked.id;
  } else if (data.status === 'purchased') {
    bookId = request.bookId;
  }

  const oldStatus = request.status;
  const adminNote = data.adminNote.trim();
  const handled = data.status !== 'pending';
  const now = nowIso();
  const stmts: BatchItem<'sqlite'>[] = [
    db.update(acquisitionRequests).set({
      status: data.status,
      adminNote,
      bookId,
      handledBy: handled ? me.id : null,
      handledAt: handled ? now : null,
    }).where(eq(acquisitionRequests.id, id)),
  ];
  if (data.status !== 'pending' && data.status !== oldStatus) {
    const note = adminNote ? `处理备注：${adminNote}` : '暂无备注。';
    stmts.push(
      db.insert(messages).values({
        title: `荐购处理结果：${STATUS_TEXT[data.status]}`,
        content: `您荐购的《${request.title}》处理结果为“${STATUS_TEXT[data.status]}”。${note}`,
        targetUserId: request.userId,
        createdBy: me.id,
      }),
    );
  }
  await batch(db, stmts);
  const row = await joined(db).where(eq(acquisitionRequests.id, id)).get();
  return c.json(serialize(row!));
});

export const acquisitionsAdmin = admin;
