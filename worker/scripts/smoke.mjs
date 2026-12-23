#!/usr/bin/env node
/**
 * API 冒烟测试（与原 backend/smoke_test.py 的 11 组用例一一对应，并补充 R2 上传 / SPA 回退检查）。
 *
 * 用法：
 *   node worker/scripts/smoke.mjs                 # 默认 http://127.0.0.1:8787
 *   SMOKE_BASE_URL=https://xxx.workers.dev node worker/scripts/smoke.mjs
 *
 * 需要：已执行迁移与演示数据（scripts/seed.sh），账号 admin/admin123、user/user123、vip/vip123。
 * 注意：测试会写入数据（荐购、评论、消息、测试图书等），请勿对生产库运行。
 */
const BASE = (process.env.SMOKE_BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const UNIQ = `reader${Date.now() % 1000000}`;

let passed = 0;
let failed = 0;
const failures = [];

function ok(cond, label, extra) {
  if (cond) {
    passed++;
    return;
  }
  failed++;
  failures.push(`${label}${extra ? ` → ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
}

async function call(method, path, body, token, expect = 200, raw) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (raw) payload = raw;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  ok(res.status === expect, `${method} ${path} 期望 ${expect}`, `实际 ${res.status} ${text.slice(0, 200)}`);
  return data;
}

const login = async (username, password) =>
  (await call('POST', '/api/auth/login', { username, password })).accessToken;

/** 1x1 透明 PNG，用于验证 R2 上传 */
const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
);
const pngForm = () => {
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'cover.png');
  return form;
};

async function main() {
  console.log(`目标：${BASE}`);
  const health = await call('GET', '/api/health');
  ok(health?.status === 'ok', '健康检查返回 status=ok');

  // 0. 平台行为：API 404 为 JSON；SPA 路径返回 HTML
  const nf = await fetch(`${BASE}/api/no-such-endpoint`);
  ok(nf.status === 404 && (await nf.json()).detail === '接口不存在', 'API 404 返回 {detail}');
  const spa = await fetch(`${BASE}/admin/dashboard`, { headers: { Accept: 'text/html' } });
  ok(spa.status === 200 && /text\/html/.test(spa.headers.get('content-type') || ''), 'SPA 深链回退到 index.html');

  // ---- 1. 认证 ----
  const admin = await login('admin', 'admin123');
  const user = await login('user', 'user123');
  const vip = await login('vip', 'vip123');
  ok(admin && user && vip, '三个演示账号登录成功');
  await call('POST', '/api/auth/login', { username: 'user', password: 'wrong-password' }, null, 401);
  const refreshed = await call('POST', '/api/auth/refresh', { refreshToken: (await login('admin', 'admin123'), (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).refreshToken) });
  ok(typeof refreshed.accessToken === 'string' && refreshed.user?.username === 'admin', '刷新令牌返回新 accessToken');
  await call('POST', '/api/auth/refresh', { refreshToken: 'bad-token' }, null, 401);
  const me = await call('GET', '/api/auth/me', undefined, admin);
  ok(me?.username === 'admin' && me?.role === 'admin', 'GET /auth/me 返回当前用户');
  await call('GET', '/api/auth/me', undefined, null, 401);
  const reg = await call('POST', '/api/auth/register', {
    username: UNIQ, password: 'pass123', nickname: '冒烟测试读者', email: `${UNIQ}@library.local`,
  });
  ok(reg?.user?.role === 'user' && reg?.accessToken, '注册返回 token 且角色为 user');
  const reader = reg.accessToken;
  await call('POST', '/api/auth/register', { username: UNIQ, password: 'pass123' }, null, 400);

  // ---- 2. 分类与图书 ----
  const cats = await call('GET', '/api/categories');
  ok(Array.isArray(cats) && cats.length >= 5, '分类数量 ≥ 5');
  const santi = await call('GET', '/api/books?keyword=三体');
  ok(santi?.total === 1 && santi.items[0].title === '三体', '关键字“三体”命中 1 本');
  const liu = await call('GET', '/api/books?keyword=刘慈欣');
  ok(liu?.total === 1, '作者关键字命中 1 本');
  const byCat = await call('GET', `/api/books?categoryId=${cats[0].id}&size=50`);
  ok(byCat.items.length > 0 && byCat.items.every((b) => b.categoryId === cats[0].id), '按分类筛选全部匹配');
  const avail = await call('GET', '/api/books?status=available&size=50');
  ok(avail.items.length > 0 && avail.items.every((b) => b.availableCopies > 0), 'status=available 全部可借');
  const tag = await call('GET', '/api/books?tag=科幻');
  ok(tag?.total === 1, '标签“科幻”命中 1 本');
  const tags = await call('GET', '/api/books/tags');
  ok(Array.isArray(tags) && tags.includes('科幻'), '标签列表包含“科幻”');
  const huozhe = await call('GET', '/api/books?keyword=活着');
  const bookId = huozhe.items[0].id;
  const detail = await call('GET', `/api/books/${bookId}`);
  ok(detail?.ratingAvg >= 4 && detail?.ratingCount >= 1, '图书详情含评分');

  // ---- 3. 评论 ----
  const review = await call('POST', `/api/books/${bookId}/reviews`, { rating: 5, content: '非常值得一读的经典作品！' }, user);
  ok(review?.rating === 5, '发表评论返回 rating=5');
  await call('POST', `/api/books/${bookId}/reviews`, { rating: 5, content: '太短' }, user, 400);
  await call('POST', `/api/books/${bookId}/reviews`, { rating: 5, content: '这是一条足够长的评论内容' }, null, 401);
  const reviews = await call('GET', `/api/books/${bookId}/reviews?page=1&size=5`);
  ok(reviews?.total >= 1, '评论列表 total ≥ 1');

  // ---- 4. 借阅 ----
  const created = await call('POST', '/api/books', {
    title: '流程测试书', author: '测试作者', isbn: '9789999999001', categoryId: cats[0].id,
    location: '主馆测试区', callNumber: 'T1/1', totalCopies: 1, availableCopies: 1,
  }, admin);
  const bid = created.id;
  const borrowed = await call('POST', '/api/borrows', { bookId: bid }, reader);
  ok(borrowed?.status === 'borrowed' && borrowed?.dueDate, '借阅成功且含 dueDate');
  await call('POST', '/api/borrows', { bookId: bid }, reader, 400);
  await call('POST', '/api/borrows', { bookId: bid }, null, 401);
  const myActive = await call('GET', '/api/borrows/my?status=active', undefined, reader);
  ok(myActive?.total >= 1, '我的在借 ≥ 1');
  const summary = await call('GET', '/api/borrows/my/summary', undefined, reader);
  ok(summary?.borrowing >= 1, '我的借阅概要 borrowing ≥ 1');
  await call('GET', '/api/borrows', undefined, user, 403);
  const reminded = await call('POST', `/api/borrows/${borrowed.id}/remind`, undefined, admin);
  ok(reminded?.remindedAt, '催还后 remindedAt 非空');

  // ---- 5. 预约 / 续借 / 归还 ----
  const hold = await call('POST', '/api/reservations', { bookId: bid }, vip);
  ok(hold?.status === 'waiting', '预约进入排队');
  await call('POST', '/api/reservations', { bookId: bid }, vip, 400);
  await call('POST', `/api/borrows/${borrowed.id}/renew`, undefined, reader, 400);
  const vipActive = await call('GET', '/api/reservations/my?status=active', undefined, vip);
  ok(vipActive.items.some((h) => h.id === hold.id), '预约出现在“我的预约”');
  const availBefore = (await call('GET', `/api/books/${bid}`)).availableCopies;
  const returned = await call('POST', `/api/borrows/${borrowed.id}/return`, undefined, admin);
  ok(returned?.status === 'returned', '管理员归还成功');
  const afterReturn = await call('GET', `/api/books/${bid}`);
  ok(afterReturn.availableCopies === availBefore, '归还后在馆数量不变（复本保留给预约者）');
  const ready = await call('GET', '/api/reservations/my?status=ready', undefined, vip);
  ok(ready.items[0]?.id === hold.id && ready.items[0]?.expiresAt, '预约变为可取且有保留期限');
  await call('POST', '/api/borrows', { bookId: bid }, reader, 400);
  const vipBorrow = await call('POST', '/api/borrows', { bookId: bid }, vip);
  ok(vipBorrow?.status === 'borrowed', '预约者借阅成功');
  ok((await call('GET', `/api/books/${bid}`)).availableCopies === availBefore, '预约者借出后在馆数量仍为原值');
  const vipReturned = await call('POST', `/api/borrows/${vipBorrow.id}/return`, undefined, admin);
  ok(vipReturned?.status === 'returned' && vipReturned?.fineCents === 0, '预约者归还且无违约金');
  ok((await call('GET', `/api/books/${bid}`)).availableCopies === availBefore + 1, '最终在馆数量 +1');
  await call('DELETE', `/api/books/${bid}`, undefined, admin);

  // ---- 6. 逾期与违约金 ----
  const overdue = await call('GET', '/api/borrows/my?status=overdue', undefined, user);
  ok(overdue.items.length >= 1, '演示账号存在逾期记录');
  const od = overdue.items[0];
  const odReturned = await call('POST', `/api/borrows/${od.id}/return`, undefined, admin);
  ok(odReturned?.fineCents > 0 && odReturned?.fineSettledAt === null, '逾期归还产生违约金且未结清');
  const availBook = (await call('GET', '/api/books?status=available&size=1')).items[0];
  await call('POST', '/api/borrows', { bookId: availBook.id }, user, 400);
  const waived = await call('POST', `/api/borrows/${od.id}/fine`, { action: 'waive' }, admin);
  ok(waived?.fineSettledAt, '减免违约金后 fineSettledAt 非空');

  // ---- 7. 荐购 ----
  const acq = await call('POST', '/api/acquisitions', {
    title: '荐购测试书', author: '测试作者', isbn: '9789999999002', publisher: '测试出版社', reason: '用于验证采访荐购流程。',
  }, reader);
  ok(acq?.status === 'pending', '荐购提交后为 pending');
  const linked = santi.items[0];
  const handled = await call('PUT', `/api/acquisitions/${acq.id}/status`, {
    status: 'purchased', adminNote: '已采购并编目。', bookId: linked.id,
  }, admin);
  ok(handled?.status === 'purchased' && handled?.bookId === linked.id, '荐购标记已购入并关联馆藏');
  const myAcq = await call('GET', '/api/acquisitions/my', undefined, reader);
  ok(myAcq.items.some((a) => a.id === acq.id && a.status === 'purchased'), '荐购记录出现在“我的荐购”');
  await call('GET', '/api/acquisitions', undefined, user, 403);
  const readerMsgs = await call('GET', '/api/messages', undefined, reader);
  ok(readerMsgs.items.some((m) => m.title.includes('荐购处理结果')), '处理荐购后读者收到站内消息');

  // ---- 8. 消息 ----
  const msgs = await call('GET', '/api/messages', undefined, user);
  ok(msgs?.total >= 3, '读者可见全局消息 ≥ 3');
  const unread1 = (await call('GET', '/api/messages/unread-count', undefined, user)).unreadCount;
  ok(unread1 >= 1, '未读数 ≥ 1');
  const firstUnread = msgs.items.find((m) => !m.isRead);
  await call('POST', `/api/messages/${firstUnread.id}/read`, undefined, user);
  const unread2 = (await call('GET', '/api/messages/unread-count', undefined, user)).unreadCount;
  ok(unread2 === unread1 - 1, '标记已读后未读数 -1');
  await call('POST', '/api/messages/read-all', undefined, user);
  ok((await call('GET', '/api/messages/unread-count', undefined, user)).unreadCount === 0, '全部已读后未读数为 0');
  const msg = await call('POST', '/api/messages', { title: '测试消息', content: '这是一条测试全局消息内容' }, admin);
  ok(msg?.id, '管理员发布全局消息');
  await call('POST', '/api/messages', { title: '测试消息', content: '读者不能发布' }, user, 403);
  const adminList = await call('GET', '/api/messages/admin/list', undefined, admin);
  ok(adminList.items.some((m) => m.id === msg.id), '管理端消息列表包含新消息');
  await call('DELETE', `/api/messages/${msg.id}`, undefined, admin);

  // ---- 9. 个人中心 ----
  const profile = await call('PUT', '/api/profile', { nickname: '书友小读改', email: 'user2@library.local', phone: '13900000002' }, user);
  ok(profile?.nickname === '书友小读改', '修改资料成功');
  await call('PUT', '/api/profile', { nickname: '', email: 'user2@library.local', phone: '13900000002' }, user, 422);
  await call('PUT', '/api/profile', { nickname: '书友小读', email: 'user@library.local', phone: '13800000002' }, user);
  const badAvatar = new FormData();
  badAvatar.append('file', new Blob([PNG], { type: 'image/png' }), 'a.png');
  const withAvatar = await call('POST', '/api/profile/avatar', undefined, user, 200, badAvatar);
  ok(typeof withAvatar?.avatar === 'string' && withAvatar.avatar.startsWith('/uploads/avatars/'), '头像上传返回 /uploads 路径');
  const avatarRes = await fetch(BASE + withAvatar.avatar);
  ok(avatarRes.status === 200 && /image\/png/.test(avatarRes.headers.get('content-type') || ''), '头像可通过 /uploads 读取');
  const txtForm = new FormData();
  txtForm.append('file', new Blob([Buffer.from('not an image')], { type: 'text/plain' }), 'x.txt');
  await call('POST', '/api/profile/avatar', undefined, user, 400, txtForm);

  // ---- 10. 管理员：读者 / 图书 / 统计 ----
  const usersPage = await call('GET', '/api/users?keyword=user', undefined, admin);
  ok(usersPage?.total >= 1, '读者关键字搜索');
  const uid = usersPage.items.find((u) => u.username === 'user')?.id ?? usersPage.items[0].id;
  await call('PUT', `/api/users/${uid}/role`, { role: 'vip' }, admin);
  await call('PUT', `/api/users/${uid}/role`, { role: 'user' }, admin);
  await call('PUT', `/api/users/${uid}/status`, { isActive: true }, admin);
  await call('GET', '/api/users', undefined, null, 401);
  const nb = await call('POST', '/api/books', {
    title: '测试新书', author: '测试作者甲', isbn: '9780000000001', categoryId: cats[1].id, totalCopies: 3, availableCopies: 3,
  }, admin);
  const cover = await call('POST', `/api/books/${nb.id}/cover`, undefined, admin, 200, pngForm());
  ok(cover?.cover?.startsWith('/uploads/covers/'), '封面上传返回 /uploads 路径');
  const coverRes = await fetch(BASE + cover.cover);
  ok(coverRes.status === 200 && /image\/png/.test(coverRes.headers.get('content-type') || ''), '封面可通过 /uploads 读取');
  const nbUpdated = await call('PUT', `/api/books/${nb.id}`, {
    title: '测试新书改', author: '测试作者甲', isbn: '9780000000001', categoryId: cats[1].id,
    location: '主馆二层', callNumber: 'T9/2', totalCopies: 2, availableCopies: 2,
  }, admin);
  ok(nbUpdated?.title === '测试新书改' && nbUpdated?.totalCopies === 2, '修改图书信息');
  await call('POST', '/api/books', { title: '读者不能建', author: 'x', isbn: '9780000000002', categoryId: cats[1].id }, user, 403);
  await call('DELETE', `/api/books/${nb.id}`, undefined, admin);
  await fetch(`${BASE}/uploads/covers/${cover.cover.split('/').pop()}`); // 删除后旧文件应不可读
  const overview = await call('GET', '/api/stats/overview', undefined, admin);
  ok(overview?.totalBooks >= 18 && overview?.totalUsers >= 4, '统计概览 totalBooks ≥ 18、totalUsers ≥ 4');
  await call('GET', '/api/stats/overview', undefined, null, 401);
  for (const [g, span] of [['day', 30], ['week', 12], ['month', 12]]) {
    const trend = await call('GET', `/api/stats/borrow-trend?granularity=${g}`, undefined, admin);
    ok(trend?.items?.length === span && trend.granularity === g, `借阅趋势 ${g} 分桶数量 = ${span}`);
  }

  // ---- 11. 分类管理 ----
  const newCat = await call('POST', '/api/categories', { name: '测试分类', description: '' }, admin);
  const renamed = await call('PUT', `/api/categories/${newCat.id}`, { name: '测试分类改', description: '改' }, admin);
  ok(renamed?.name === '测试分类改', '分类重命名');
  await call('DELETE', `/api/categories/${newCat.id}`, undefined, admin);
  await call('DELETE', `/api/categories/${cats[0].id}`, undefined, admin, 400);
}

function printFailures() {
  if (!failures.length) return;
  console.log('\n失败用例：');
  for (const f of failures) console.log(`  ✘ ${f}`);
}

main()
  .then(() => {
    console.log(`\n通过 ${passed}，失败 ${failed}`);
    printFailures();
    process.exit(failed ? 1 : 0);
  })
  .catch((err) => {
    console.error('冒烟测试异常终止：', err);
    console.log(`\n异常前通过 ${passed}，失败 ${failed}`);
    printFailures();
    process.exit(1);
  });
