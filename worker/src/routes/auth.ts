import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { users, type UserRow } from '../db/schema';
import { getConfig } from '../lib/config';
import { badRequest, forbidden, unauthorized } from '../lib/errors';
import { signToken, verifyToken } from '../lib/jwt';
import { hashPassword, verifyPassword } from '../lib/password';
import { userOut } from '../lib/serializers';
import { validateJson, z } from '../lib/validate';
import { authMiddleware, getDb } from '../middleware/auth';
import type { AppEnv, Bindings } from '../types';

export const auth = new Hono<AppEnv>();

const registerSchema = z.object({
  username: z
    .string()
    .min(3, '用户名至少 3 个字符')
    .max(50, '用户名最多 50 个字符')
    .regex(/^[a-zA-Z0-9_]+$/, '用户名只能包含字母、数字和下划线'),
  password: z.string().min(6, '密码至少 6 位').max(64, '密码最多 64 位'),
  nickname: z.string().max(50).default(''),
  email: z.string().max(120).default(''),
  phone: z.string().max(20).default(''),
});

const loginSchema = z.object({ username: z.string(), password: z.string() });
const refreshSchema = z.object({ refreshToken: z.string().min(1, '缺少 refreshToken') });

/** 签发访问/刷新令牌；输出结构与原 TokenOut 一致 */
async function tokenPayload(env: Bindings, user: UserRow) {
  const cfg = getConfig(env);
  const [accessToken, refreshToken] = await Promise.all([
    signToken(user.id, 'access', cfg.accessTokenMinutes * 60, env.JWT_SECRET),
    signToken(user.id, 'refresh', cfg.refreshTokenDays * 24 * 60 * 60, env.JWT_SECRET),
  ]);
  return {
    accessToken,
    refreshToken,
    tokenType: 'bearer',
    expiresIn: cfg.accessTokenMinutes * 60,
    user: userOut(user),
  };
}

auth.post('/register', validateJson(registerSchema), async (c) => {
  const data = c.req.valid('json');
  const db = getDb(c);
  const exists = await db.select({ id: users.id }).from(users).where(eq(users.username, data.username)).get();
  if (exists) throw badRequest('用户名已被注册');
  const passwordHash = await hashPassword(data.password, getConfig(c.env).passwordIterations);
  const user = await db
    .insert(users)
    .values({
      username: data.username,
      passwordHash,
      nickname: data.nickname.trim() || data.username,
      email: data.email.trim(),
      phone: data.phone.trim(),
      role: 'user',
    })
    .returning()
    .get();
  return c.json(await tokenPayload(c.env, user));
});

auth.post('/login', validateJson(loginSchema), async (c) => {
  const { username, password } = c.req.valid('json');
  const db = getDb(c);
  const user = await db.select().from(users).where(eq(users.username, username)).get();
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw unauthorized('用户名或密码错误');
  }
  if (!user.isActive) throw forbidden('账号已被禁用，请联系管理员');
  return c.json(await tokenPayload(c.env, user));
});

auth.post('/refresh', validateJson(refreshSchema), async (c) => {
  const { refreshToken } = c.req.valid('json');
  const userId = await verifyToken(refreshToken, 'refresh', c.env.JWT_SECRET);
  if (userId === null) throw unauthorized('刷新凭证无效或已过期，请重新登录');
  const user = await getDb(c).select().from(users).where(eq(users.id, userId)).get();
  if (!user || !user.isActive) throw unauthorized('账号不存在或已禁用');
  return c.json(await tokenPayload(c.env, user));
});

auth.get('/me', authMiddleware, (c) => c.json(userOut(c.get('user'))));
