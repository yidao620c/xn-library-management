import { Hono } from 'hono';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { messageReads, messages, users, type MessageRow } from '../db/schema';
import { badRequest, notFound } from '../lib/errors';
import { parsePage, paginate } from '../lib/pagination';
import { messageOut } from '../lib/serializers';
import { nowIso } from '../lib/time';
import { idParam, validateJson, validateParam, z } from '../lib/validate';
import { authMiddleware, getDb, requireAdmin } from '../middleware/auth';
import type { AppEnv } from '../types';
import { batch } from '../lib/batch';

/** 站内消息（挂载于 /api/messages）：读者可见全局消息与定向消息；管理员可群发/删除 */
export const messagesApi = new Hono<AppEnv>();
const admin = new Hono<AppEnv>();
admin.use('*', authMiddleware, requireAdmin);
messagesApi.use('*', authMiddleware);

const messageSchema = z.object({
  title: z.string().min(1, '标题不能为空').max(200, '标题最多 200 个字符'),
  content: z.string().min(1, '内容不能为空').max(5000, '内容最多 5000 个字符'),
  targetUserId: idParam.nullable().optional(),
});
const idOnly = validateParam(z.object({ id: idParam }));

/** 当前用户可见的消息：全局（target_user_id IS NULL）或定向给自己 */
const visibleTo = (userId: number) => or(isNull(messages.targetUserId), eq(messages.targetUserId, userId));

messagesApi.get('/', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const p = parsePage(c.req.query(), 10);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(messages).where(visibleTo(me.id));
  const rows = await db
    .select()
    .from(messages)
    .where(visibleTo(me.id))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  const ids = rows.map((m) => m.id);
  const readRows =
    ids.length === 0
      ? []
      : await db
          .select({ messageId: messageReads.messageId })
          .from(messageReads)
          .where(and(eq(messageReads.userId, me.id), inArray(messageReads.messageId, ids)));
  const readSet = new Set(readRows.map((r) => r.messageId));
  return c.json(paginate(rows.map((m) => messageOut(m, { isRead: readSet.has(m.id) })), Number(total), p));
});

messagesApi.get('/unread-count', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const [row] = await db
    .select({
      unread: sql<number>`coalesce(sum(case when ${messageReads.id} is null then 1 else 0 end), 0)`,
    })
    .from(messages)
    .leftJoin(
      messageReads,
      and(eq(messageReads.messageId, messages.id), eq(messageReads.userId, me.id)),
    )
    .where(visibleTo(me.id));
  return c.json({ unreadCount: Number(row?.unread ?? 0) });
});

messagesApi.post('/read-all', async (c) => {
  const me = c.get('user');
  const db = getDb(c);
  const now = nowIso();
  await db.run(sql`
    insert into message_reads (message_id, user_id, created_at)
    select id, ${me.id}, ${now} from messages
    where (target_user_id is null or target_user_id = ${me.id})
      and id not in (select message_id from message_reads where user_id = ${me.id})
    on conflict (message_id, user_id) do nothing
  `);
  return c.json({ detail: '全部消息已读' });
});

messagesApi.post('/:id/read', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const me = c.get('user');
  const db = getDb(c);
  const message = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, id), visibleTo(me.id)))
    .get();
  if (!message) throw notFound('消息不存在');
  await db.insert(messageReads).values({ messageId: id, userId: me.id, readAt: nowIso() }).onConflictDoNothing();
  return c.json({ detail: '已标记为已读' });
});

// ---------- 管理员 ----------
admin.get('/admin/list', async (c) => {
  const db = getDb(c);
  const p = parsePage(c.req.query(), 10);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(messages);
  const rows = await db
    .select()
    .from(messages)
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(p.size)
    .offset(p.offset)
    .all();
  const targetIds = [...new Set(rows.map((m) => m.targetUserId).filter((x): x is number => x !== null))];
  const targets =
    targetIds.length === 0
      ? []
      : await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, targetIds));
  const nameById = new Map(targets.map((t) => [t.id, t.username]));
  return c.json(
    paginate(
      rows.map((m) => messageOut(m, { targetUsername: targetName(m, nameById) })),
      Number(total),
      p,
    ),
  );
});

function targetName(m: Pick<MessageRow, 'targetUserId'>, nameById: Map<number, string>): string {
  if (m.targetUserId === null) return '全体用户';
  return nameById.get(m.targetUserId) ?? '未知用户';
}

admin.post('/', validateJson(messageSchema), async (c) => {
  const me = c.get('user');
  const data = c.req.valid('json');
  const db = getDb(c);
  const targetUserId = data.targetUserId ?? null;
  if (targetUserId !== null) {
    const target = await db.select({ id: users.id }).from(users).where(eq(users.id, targetUserId)).get();
    if (!target) throw badRequest('目标用户不存在');
  }
  const row = await db
    .insert(messages)
    .values({ title: data.title.trim(), content: data.content.trim(), targetUserId, createdBy: me.id })
    .returning()
    .get();
  return c.json(messageOut(row!, { targetUsername: targetUserId === null ? '全体用户' : null, isRead: false }));
});

admin.delete('/:id', idOnly, async (c) => {
  const { id } = c.req.valid('param');
  const db = getDb(c);
  const message = await db.select({ id: messages.id }).from(messages).where(eq(messages.id, id)).get();
  if (!message) throw notFound('消息不存在');
  await batch(db, [
    db.delete(messageReads).where(eq(messageReads.messageId, id)),
    db.delete(messages).where(eq(messages.id, id)),
  ]);
  return c.json({ detail: '消息已删除' });
});

export const messagesAdmin = admin;
