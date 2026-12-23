import { Hono } from 'hono';
import { desc, eq, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { books, reviews, users } from '../db/schema';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { parsePage, paginate, type PageQuery } from '../lib/pagination';
import { reviewOut } from '../lib/serializers';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb } from '../middleware/auth';
import type { AppEnv } from '../types';

/** 书评：列表公开，发表需登录，只能删除自己的评论（管理员除外） */
export const bookReviews = new Hono<AppEnv>();
export const reviewsApi = new Hono<AppEnv>();

const reviewSchema = z.object({
  rating: z.number().int().min(0).max(5).default(0),
  content: z.string().min(1, '评论内容不能为空').max(2000, '评论内容最多 2000 个字符'),
});
const idOnly = validateParam(z.object({ id: idParam }));

async function requireBook(db: DrizzleD1Database, id: number): Promise<void> {
  const book = await db.select({ id: books.id }).from(books).where(eq(books.id, id)).get();
  if (!book) throw notFound('图书不存在');
}

/** 取图书下的评论（带评论人摘要） */
async function listReviews(db: DrizzleD1Database, bookId: number, p: PageQuery) {
  return db
    .select({ review: reviews, user: users })
    .from(reviews)
    .innerJoin(users, eq(reviews.userId, users.id))
    .where(eq(reviews.bookId, bookId))
    .orderBy(desc(reviews.createdAt), desc(reviews.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
}

bookReviews.get('/', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  await requireBook(db, id);
  const p = parsePage(c.req.query(), 10);
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)` })
    .from(reviews)
    .where(eq(reviews.bookId, id));
  const rows = await listReviews(db, id, p);
  return c.json(paginate(rows.map((r) => reviewOut(r.review, r.user)), Number(total), p));
});

bookReviews.post('/', idOnly, authMiddleware, validateJson(reviewSchema), async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const { rating, content } = c.req.valid('json');
  const db = getDb(c);
  await requireBook(db, id);
  const text = content.trim();
  if ([...text].length <= 5) throw badRequest('评论内容必须大于 5 个字');
  const review = await db
    .insert(reviews)
    .values({ bookId: id, userId: me.id, rating, content: text })
    .returning()
    .get();
  return c.json(reviewOut(review!, me));
});

reviewsApi.use('*', authMiddleware);

reviewsApi.delete('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const review = await db.select().from(reviews).where(eq(reviews.id, id)).get();
  if (!review) throw notFound('评论不存在');
  if (review.userId !== me.id && me.role !== 'admin') throw forbidden('只能删除自己的评论');
  await db.delete(reviews).where(eq(reviews.id, id));
  return c.json({ detail: '评论已删除' });
});
