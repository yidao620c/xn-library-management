import { Hono } from 'hono';
import { desc, eq, or, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { borrows, messageReads, messages, reviews, users, type UserRow } from '../db/schema';
import { getConfig } from '../lib/config';
import { badRequest, notFound } from '../lib/errors';
import { contains, trimmedQuery, whereAll } from '../lib/like';
import { parsePage, paginate } from '../lib/pagination';
import { userOut } from '../lib/serializers';
import { deleteStoredObject, readImageUpload } from '../lib/uploads';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { batch } from '../lib/batch';

/** 管理员：用户管理（挂载于 /api/users） */
export const usersAdmin = new Hono<AppEnv>();
usersAdmin.use('*', authMiddleware, requireAdmin);

/** 登录用户：个人中心（挂载于 /api/profile） */
export const profile = new Hono<AppEnv>();
profile.use('*', authMiddleware);

const roleSchema = z.object({ role: z.enum(['admin', 'user', 'vip']) });
const statusSchema = z.object({ isActive: z.boolean() });
const profileSchema = z.object({
  nickname: z.string().min(1, '昵称不能为空').max(50, '昵称最多 50 个字符'),
  email: z.string().max(120, '邮箱最多 120 个字符').default(''),
  phone: z.string().max(20, '电话最多 20 个字符').default(''),
});
const idOnly = validateParam(z.object({ id: idParam }));

export async function getUser(db: DrizzleD1Database, id: number): Promise<UserRow> {
  const user = await db.select().from(users).where(eq(users.id, id)).get();
  if (!user) throw notFound('用户不存在');
  return user;
}

usersAdmin.get('/', async (c) => {
  const db = getDb(c);
  const keyword = trimmedQuery(c.req.query('keyword'));
  const role = trimmedQuery(c.req.query('role'));
  const where = whereAll(
    keyword
      ? or(contains(users.username, keyword), contains(users.nickname, keyword), contains(users.email, keyword))
      : undefined,
    role ? eq(users.role, role) : undefined,
  );
  const p = parsePage(c.req.query(), 10);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(users).where(where);
  const rows = await db
    .select()
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  return c.json(paginate(rows.map(userOut), Number(total), p));
});

usersAdmin.put('/:id/role', idOnly, validateJson(roleSchema), async (c) => {
  const { id } = c.req.valid('param');
  const { role } = c.req.valid('json');
  const db = getDb(c);
  await getUser(db, id);
  if (id === c.get('user').id) throw badRequest('不能修改自己的角色');
  const user = await db.update(users).set({ role }).where(eq(users.id, id)).returning().get();
  return c.json(userOut(user!));
});

usersAdmin.put('/:id/status', idOnly, validateJson(statusSchema), async (c) => {
  const { id } = c.req.valid('param');
  const { isActive } = c.req.valid('json');
  const db = getDb(c);
  await getUser(db, id);
  if (id === c.get('user').id) throw badRequest('不能禁用自己的账号');
  const user = await db.update(users).set({ isActive }).where(eq(users.id, id)).returning().get();
  return c.json(userOut(user!));
});

usersAdmin.delete('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  await getUser(db, id);
  if (id === c.get('user').id) throw badRequest('不能删除自己的账号');
  const [row] = await db
    .select({ active: sql<number>`count(*)` })
    .from(borrows)
    .where(sql`${borrows.userId} = ${id} and ${borrows.status} != 'returned'`);
  if (Number(row?.active ?? 0) > 0) throw badRequest('该用户还有未归还的图书，无法删除');
  await batch(db, [
    db.delete(reviews).where(eq(reviews.userId, id)),
    db.delete(messageReads).where(eq(messageReads.userId, id)),
    db.delete(messages).where(eq(messages.targetUserId, id)),
    db.delete(users).where(eq(users.id, id)),
  ]);
  return c.json({ detail: '用户已删除' });
});

profile.put('/', validateJson(profileSchema), async (c) => {
  const me = c.get('user');
  const data = c.req.valid('json');
  const user = await getDb(c)
    .update(users)
    .set({ nickname: data.nickname.trim(), email: data.email.trim(), phone: data.phone.trim() })
    .where(eq(users.id, me.id))
    .returning()
    .get();
  return c.json(userOut(user!));
});

profile.post('/avatar', async (c) => {
  const me = c.get('user');
  const cfg = getConfig(c.env);
  const upload = await readImageUpload(c, 'avatars', me.id, cfg.maxAvatarBytes, '头像');
  await c.env.BUCKET.put(upload.key, upload.bytes, { httpMetadata: { contentType: upload.contentType } });
  const user = await getDb(c)
    .update(users)
    .set({ avatar: upload.url })
    .where(eq(users.id, me.id))
    .returning()
    .get();
  await deleteStoredObject(c.env, me.avatar);
  return c.json(userOut(user!));
});
