import { Hono } from 'hono';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { books, categories, type CategoryRow } from '../db/schema';
import { badRequest, notFound } from '../lib/errors';
import { categoryOut } from '../lib/serializers';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';

/** 图书分类（挂载于 /api/categories）：所有人可读，增删改需管理员 */
export const categoriesApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);

const categorySchema = z.object({
  name: z.string().min(1, '分类名称不能为空').max(50, '分类名称最多 50 个字符'),
  description: z.string().max(500, '分类简介最多 500 个字符').default(''),
});
const idOnly = validateParam(z.object({ id: idParam }));

/** 批量统计各分类下的图书数（一次 GROUP BY 查询） */
export async function bookCountByCategory(db: DrizzleD1Database, ids: number[]): Promise<Map<number, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ categoryId: books.categoryId, count: sql<number>`count(*)` })
    .from(books)
    .where(inArray(books.categoryId, ids))
    .groupBy(books.categoryId);
  return new Map(rows.map((r) => [r.categoryId!, Number(r.count)]));
}

async function getCategory(db: DrizzleD1Database, id: number): Promise<CategoryRow> {
  const row = await db.select().from(categories).where(eq(categories.id, id)).get();
  if (!row) throw notFound('分类不存在');
  return row;
}

async function nameTaken(db: DrizzleD1Database, name: string, excludeId?: number): Promise<boolean> {
  const row = await db
    .select({ id: categories.id })
    .from(categories)
    .where(excludeId === undefined ? eq(categories.name, name) : sql`${categories.name} = ${name} and ${categories.id} != ${excludeId}`)
    .get();
  return row !== undefined;
}

categoriesApi.get('/', async (c) => {
  const db = getDb(c);
  const rows = await db.select().from(categories).orderBy(asc(categories.createdAt), asc(categories.id));
  const counts = await bookCountByCategory(db, rows.map((r) => r.id));
  return c.json(rows.map((r) => categoryOut(r, counts.get(r.id) ?? 0)));
});

admin.post('/', validateJson(categorySchema), async (c) => {
  const data = c.req.valid('json');
  const name = data.name.trim();
  const db = getDb(c);
  if (await nameTaken(db, name)) throw badRequest('分类名称已存在');
  const row = await db
    .insert(categories)
    .values({ name, description: data.description.trim() })
    .returning()
    .get();
  return c.json(categoryOut(row!, 0));
});

admin.put('/:id', idOnly, validateJson(categorySchema), async (c) => {
  const { id } = c.req.valid('param');
  const data = c.req.valid('json');
  const name = data.name.trim();
  const db = getDb(c);
  await getCategory(db, id);
  if (await nameTaken(db, name, id)) throw badRequest('分类名称已存在');
  const updated = await db
    .update(categories)
    .set({ name, description: data.description.trim() })
    .where(eq(categories.id, id))
    .returning()
    .get();
  const counts = await bookCountByCategory(db, [id]);
  return c.json(categoryOut(updated!, counts.get(id) ?? 0));
});

admin.delete('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  await getCategory(db, id);
  const [cnt] = await db
    .select({ count: sql<number>`count(*)` })
    .from(books)
    .where(eq(books.categoryId, id));
  const count = Number(cnt?.count ?? 0);
  if (count > 0) throw badRequest(`该分类下还有 ${count} 本图书，无法删除`);
  await db.delete(categories).where(eq(categories.id, id));
  return c.json({ detail: '分类已删除' });
});

// 公开 GET 注册在前，管理接口挂载在后（Hono 按注册顺序匹配）
categoriesApi.route('/', admin);
