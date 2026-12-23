import { Hono } from 'hono';
import { and, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { books, borrows, categories, reservations, reviews, type BookRow } from '../db/schema';
import { getConfig } from '../lib/config';
import { badRequest, notFound } from '../lib/errors';
import { contains, trimmedQuery, whereAll } from '../lib/like';
import { parsePage, paginate } from '../lib/pagination';
import { bookOut, emptyStats, type BookStats } from '../lib/serializers';
import { deleteStoredObject, readImageUpload } from '../lib/uploads';
import { idParam, intQuery, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { batch } from '../lib/batch';

export const booksApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);

const bookFields = {
  title: z.string().min(1, '书名不能为空').max(200, '书名最多 200 个字符'),
  author: z.string().max(100, '作者最多 100 个字符').default(''),
  isbn: z.string().min(1, 'ISBN 不能为空').max(20, 'ISBN 最多 20 个字符'),
  publisher: z.string().max(100, '出版社最多 100 个字符').default(''),
  description: z.string().max(5000, '简介最多 5000 个字符').default(''),
  categoryId: idParam.optional(),
  location: z.string().max(100, '馆藏地最多 100 个字符').default('主馆'),
  callNumber: z.string().max(50, '索书号最多 50 个字符').default(''),
  tags: z.string().max(255, '标签最多 255 个字符').default(''),
  totalCopies: z.number().int().min(1).max(999).default(1),
};
const copiesSchema = z.number().int().min(0).max(999);
const createSchema = z.object({ ...bookFields, availableCopies: copiesSchema.default(1) });
const updateSchema = z.object({ ...bookFields, availableCopies: copiesSchema });
const idOnly = validateParam(z.object({ id: idParam }));

export async function getBook(db: DrizzleD1Database, id: number): Promise<BookRow> {
  const book = await db.select().from(books).where(eq(books.id, id)).get();
  if (!book) throw notFound('图书不存在');
  return book;
}

/** 分类 id → 名称 */
async function categoryNames(db: DrizzleD1Database, ids: (number | null)[]): Promise<Map<number, string>> {
  const list = [...new Set(ids.filter((x): x is number => x !== null))];
  if (list.length === 0) return new Map();
  const rows = await db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** 批量计算评分与预约数（两次聚合查询，避免逐本查询） */
async function bookStats(db: DrizzleD1Database, ids: number[]): Promise<Map<number, BookStats>> {
  const result = new Map<number, BookStats>();
  if (ids.length === 0) return result;
  const ratings = await db
    .select({
      bookId: reviews.bookId,
      avg: sql<number>`coalesce(avg(${reviews.rating}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(reviews)
    .where(inArray(reviews.bookId, ids))
    .groupBy(reviews.bookId);
  const holds = await db
    .select({ bookId: reservations.bookId, count: sql<number>`count(*)` })
    .from(reservations)
    .where(and(inArray(reservations.bookId, ids), inArray(reservations.status, ['waiting', 'ready'])))
    .groupBy(reservations.bookId);
  const ratingByBook = new Map(ratings.map((r) => [r.bookId, r]));
  const holdByBook = new Map(holds.map((h) => [h.bookId, Number(h.count)]));
  for (const id of ids) {
    const r = ratingByBook.get(id);
    result.set(id, {
      ratingAvg: r ? Math.round(Number(r.avg) * 10) / 10 : 0,
      ratingCount: r ? Number(r.count) : 0,
      reservationCount: holdByBook.get(id) ?? 0,
    });
  }
  return result;
}

async function checkCategory(db: DrizzleD1Database, categoryId: number | undefined) {
  if (categoryId === undefined) return;
  const row = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).get();
  if (!row) throw badRequest('分类不存在');
}

async function isbnTaken(db: DrizzleD1Database, isbn: string, excludeId?: number): Promise<boolean> {
  const row = await db
    .select({ id: books.id })
    .from(books)
    .where(excludeId === undefined ? eq(books.isbn, isbn) : sql`${books.isbn} = ${isbn} and ${books.id} != ${excludeId}`)
    .get();
  return row !== undefined;
}

async function activeBorrows(db: DrizzleD1Database, bookId: number): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(borrows)
    .where(sql`${borrows.bookId} = ${bookId} and ${borrows.status} != 'returned'`);
  return Number(row?.count ?? 0);
}

// ---------- 公开查询 ----------
booksApi.get('/', async (c) => {
  const db = getDb(c);
  const keyword = trimmedQuery(c.req.query('keyword'));
  const tag = trimmedQuery(c.req.query('tag'));
  const status = trimmedQuery(c.req.query('status'));
  const categoryId = intQuery(c.req.query('categoryId'));
  if (categoryId === null) throw badRequest('categoryId 必须是正整数');
  const where = whereAll(
    keyword ? or(contains(books.title, keyword), contains(books.author, keyword), contains(books.isbn, keyword)) : undefined,
    categoryId !== undefined ? eq(books.categoryId, categoryId) : undefined,
    status === 'available' ? gt(books.availableCopies, 0) : undefined,
    status === 'unavailable' ? eq(books.availableCopies, 0) : undefined,
    tag ? contains(books.tags, tag) : undefined,
  );
  const p = parsePage(c.req.query(), 12);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(books).where(where);
  const rows = await db
    .select()
    .from(books)
    .where(where)
    .orderBy(desc(books.createdAt), desc(books.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  const ids = rows.map((r) => r.id);
  const [names, stats] = await Promise.all([categoryNames(db, rows.map((r) => r.categoryId)), bookStats(db, ids)]);
  return c.json(paginate(rows.map((b) => bookOut(b, b.categoryId !== null ? (names.get(b.categoryId) ?? null) : null, stats.get(b.id) ?? emptyStats)), Number(total), p));
});

booksApi.get('/tags', async (c) => {
  const rows = await getDb(c).select({ tags: books.tags }).from(books);
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const r of rows) {
    for (const t of (r.tags ?? '').split(',')) {
      const v = t.trim();
      if (v && !seen.has(v)) {
        seen.add(v);
        tags.push(v);
      }
    }
  }
  return c.json(tags);
});

booksApi.get('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  const book = await getBook(db, id);
  const names = await categoryNames(db, [book.categoryId]);
  const stats = await bookStats(db, [id]);
  return c.json(bookOut(book, book.categoryId !== null ? (names.get(book.categoryId) ?? null) : null, stats.get(id) ?? emptyStats));
});

// ---------- 管理员维护 ----------
admin.post('/', validateJson(createSchema), async (c) => {
  const data = c.req.valid('json');
  const db = getDb(c);
  if (data.availableCopies > data.totalCopies) throw badRequest('在馆数量不能超过馆藏总量');
  const isbn = data.isbn.trim();
  if (await isbnTaken(db, isbn)) throw badRequest('ISBN 已存在');
  await checkCategory(db, data.categoryId);
  const book = await db
    .insert(books)
    .values({
      title: data.title.trim(),
      author: data.author.trim(),
      isbn,
      publisher: data.publisher.trim(),
      description: data.description.trim(),
      categoryId: data.categoryId ?? null,
      location: data.location.trim() || '主馆',
      callNumber: data.callNumber.trim(),
      tags: data.tags.trim(),
      totalCopies: data.totalCopies,
      availableCopies: data.availableCopies,
    })
    .returning()
    .get();
  const names = await categoryNames(db, [book!.categoryId]);
  return c.json(bookOut(book!, book!.categoryId !== null ? (names.get(book!.categoryId) ?? null) : null, emptyStats));
});

admin.put('/:id', idOnly, validateJson(updateSchema), async (c) => {
  const { id } = c.req.valid('param');
  const data = c.req.valid('json');
  const db = getDb(c);
  await getBook(db, id);
  if (data.availableCopies > data.totalCopies) throw badRequest('在馆数量不能超过馆藏总量');
  const active = await activeBorrows(db, id);
  const minAvailable = Math.max(0, data.totalCopies - active);
  if (data.availableCopies < minAvailable) {
    throw badRequest(`该书有 ${active} 册未归还，在馆数量不能低于 ${minAvailable}`);
  }
  const isbn = data.isbn.trim();
  if (await isbnTaken(db, isbn, id)) throw badRequest('ISBN 已存在');
  await checkCategory(db, data.categoryId);
  const book = await db
    .update(books)
    .set({
      title: data.title.trim(),
      author: data.author.trim(),
      isbn,
      publisher: data.publisher.trim(),
      description: data.description.trim(),
      categoryId: data.categoryId ?? null,
      location: data.location.trim() || '主馆',
      callNumber: data.callNumber.trim(),
      tags: data.tags.trim(),
      totalCopies: data.totalCopies,
      availableCopies: data.availableCopies,
    })
    .where(eq(books.id, id))
    .returning()
    .get();
  const [names, stats] = await Promise.all([categoryNames(db, [book!.categoryId]), bookStats(db, [id])]);
  return c.json(bookOut(book!, book!.categoryId !== null ? (names.get(book!.categoryId) ?? null) : null, stats.get(id) ?? emptyStats));
});

admin.delete('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  const book = await getBook(db, id);
  const active = await activeBorrows(db, id);
  if (active > 0) throw badRequest(`该书有 ${active} 条未归还记录，无法删除`);
  const [holdRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(reservations)
    .where(and(eq(reservations.bookId, id), inArray(reservations.status, ['waiting', 'ready'])));
  const holds = Number(holdRow?.count ?? 0);
  if (holds > 0) throw badRequest(`该书有 ${holds} 条未结束预约，无法删除`);
  await batch(db, [db.delete(reviews).where(eq(reviews.bookId, id)), db.delete(books).where(eq(books.id, id))]);
  await deleteStoredObject(c.env, book.cover);
  return c.json({ detail: '图书已删除' });
});

admin.post('/:id/cover', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  const book = await getBook(db, id);
  const cfg = getConfig(c.env);
  const upload = await readImageUpload(c, 'covers', id, cfg.maxCoverBytes, '封面');
  await c.env.BUCKET.put(upload.key, upload.bytes, { httpMetadata: { contentType: upload.contentType } });
  await db.update(books).set({ cover: upload.url }).where(eq(books.id, id));
  await deleteStoredObject(c.env, book.cover);
  return c.json({ cover: upload.url });
});

export const booksAdmin = admin;
