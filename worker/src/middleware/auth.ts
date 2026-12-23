import { createMiddleware } from 'hono/factory';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { users } from '../db/schema';
import { forbidden, unauthorized } from '../lib/errors';
import { verifyToken } from '../lib/jwt';
import type { AppEnv } from '../types';

export const getDb = (c: { env: AppEnv['Bindings'] }) => drizzle(c.env.DB);

/** 解析 Bearer access token，加载用户；失败统一 401 */
export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw unauthorized();
  const userId = await verifyToken(token, 'access', c.env.JWT_SECRET);
  if (userId === null) throw unauthorized();
  const user = await getDb(c).select().from(users).where(eq(users.id, userId)).get();
  if (!user || !user.isActive) throw unauthorized();
  c.set('user', user);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('user').role !== 'admin') throw forbidden();
  await next();
});
