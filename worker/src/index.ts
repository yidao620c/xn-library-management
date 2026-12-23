import { Hono } from 'hono';
import type { Context } from 'hono';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { drizzle } from 'drizzle-orm/d1';
import { ZodError } from 'zod';
import { getConfig } from './lib/config';
import { ApiError } from './lib/errors';
import { nowIso } from './lib/time';
import { expireReadyHolds } from './services/holds';
import { auth } from './routes/auth';
import { acquisitionsAdmin, acquisitionsApi } from './routes/acquisitions';
import { booksAdmin, booksApi } from './routes/books';
import { borrowsAdmin, borrowsApi } from './routes/borrows';
import { categoriesApi } from './routes/categories';
import { messagesAdmin, messagesApi } from './routes/messages';
import { reservationsAdmin, reservationsApi } from './routes/reservations';
import { bookReviews, reviewsApi } from './routes/reviews';
import { statsApi } from './routes/stats';
import { profile, usersAdmin } from './routes/users';
import type { AppEnv, Bindings } from './types';

/** 统一错误响应：{ detail } —— 与原 FastAPI 保持一致 */
export function handleError(err: unknown, c: Context<AppEnv>) {
  if (err instanceof ApiError) return c.json({ detail: err.detail }, err.status as ContentfulStatusCode);
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const detail = issue ? `${issue.path.join('.') || '参数'}：${issue.message}` : '请求参数不合法';
    return c.json({ detail }, 422);
  }
  console.error(`[api] ${c.req.method} ${c.req.path}`, err);
  return c.json({ detail: '服务器内部错误' }, 500);
}

const api = new Hono<AppEnv>();
api.use('*', logger());
api.use('*', secureHeaders());
api.onError(handleError);

// 公开接口在前，需鉴权的管理接口在后（Hono 按注册顺序匹配，公开 GET 命中后即返回）
api.route('/auth', auth);
api.route('/categories', categoriesApi);
api.route('/books', booksApi);
// 书评：/books/:id/reviews（公开浏览，登录后发表）
api.route('/books/:id/reviews', bookReviews);
api.route('/books', booksAdmin);
api.route('/reviews', reviewsApi);
api.route('/profile', profile);
api.route('/users', usersAdmin);
api.route('/borrows', borrowsApi);
api.route('/borrows', borrowsAdmin);
api.route('/reservations', reservationsApi);
api.route('/reservations', reservationsAdmin);
api.route('/acquisitions', acquisitionsApi);
api.route('/acquisitions', acquisitionsAdmin);
api.route('/messages', messagesApi);
api.route('/messages', messagesAdmin);
api.route('/stats', statsApi);

api.get('/health', (c) => c.json({ status: 'ok', service: 'library-api', time: nowIso() }));
// 子应用的 notFound 不会向上冒泡（父级会继续匹配到 SPA 回退），因此用兜底路由显式返回 404 JSON
api.all('*', (c) => c.json({ detail: '接口不存在' }, 404));

const app = new Hono<AppEnv>();
app.onError(handleError);
app.route('/api', api);

/** R2 中的上传文件（封面 / 头像），带基本缓存头 */
app.get('/uploads/*', async (c) => {
  const key = new URL(c.req.url).pathname.slice('/uploads/'.length);
  if (!/^[\w./-]+$/.test(key)) return c.json({ detail: '文件不存在' }, 404);
  const object = await c.env.BUCKET.get(key);
  if (!object) return c.json({ detail: '文件不存在' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'public, max-age=86400');
  return new Response(object.body, { headers });
});

/** 其余路径交给 Workers Static Assets；未命中时回退到 SPA 入口 */
app.all('*', async (c) => {
  let response = await c.env.ASSETS.fetch(c.req.raw);
  if (response.status === 404 && c.req.method === 'GET') {
    const url = new URL(c.req.url);
    url.pathname = '/index.html';
    response = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
  }
  // fetch 返回的响应头不可修改，复制一份以便 secureHeaders 等中间件追加安全头
  const headers = new Headers(response.headers);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
});

/** 定时任务：将超过保留期的“可取”预约置为过期并释放复本 */
export async function runScheduledTasks(env: Bindings): Promise<{ expiredHolds: number }> {
  const db = drizzle(env.DB);
  const expiredHolds = await expireReadyHolds(db, getConfig(env));
  return { expiredHolds };
}

export default {
  fetch: (req, env, ctx) => app.fetch(req, env, ctx),
  scheduled: (_controller, env, ctx) => {
    ctx.waitUntil(
      runScheduledTasks(env)
        .then((r) => console.log(`[cron] expired holds: ${r.expiredHolds}`))
        .catch((err) => console.error('[cron] failed', err)),
    );
  },
} satisfies ExportedHandler<Bindings>;
