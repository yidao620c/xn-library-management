/**
 * 生成演示数据 SQL（worker/scripts/seed.sql）。
 *
 * 用法：npm run seed:generate（或由 scripts/seed.sh 自动调用）
 * 之后由 `wrangler d1 execute DB --file scripts/seed.sql [--local|--remote]` 导入。
 *
 * 口令使用与 Worker 相同的 PBKDF2-SHA256 实现（src/lib/password.ts），
 * 演示账号：admin/admin123、user/user123、vip/vip123。
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { hashPassword } from '../src/lib/password';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'seed.sql');
const ITERATIONS = Number(process.env.PASSWORD_ITERATIONS) || 100_000;

const CATEGORIES: [string, string][] = [
  ['文学小说', '中外小说、散文与诗歌'],
  ['科学技术', '计算机、物理与科普读物'],
  ['历史人文', '中外历史与人物传记'],
  ['经济管理', '经济学、管理与投资'],
  ['艺术设计', '艺术史与设计美学'],
  ['少儿读物', '童话与儿童文学'],
];

const BOOKS: [string, string, string, string, string, string, number, string][] = [
  ['三体', '刘慈欣', '9787536692930', '重庆出版社', '文学小说', '科幻,雨果奖', 4,
    '文化大革命之际，一次秘密的绝密计划意外地与外星文明取得联系，人类历史的进程从此改变。地球文明向宇宙发出的第一声啼鸣，以太阳为中心，以光速向宇宙深处飞驰……'],
  ['活着', '余华', '9787506365437', '作家出版社', '文学小说', '经典,当代文学', 3,
    '地主少爷福贵嗜赌成性，终于赌光了家业一贫如洗。穷困之中福贵因母亲生病前去求医，没想到半路上被国民党部队抓了壮丁……'],
  ['百年孤独', '加西亚·马尔克斯', '9787544253994', '南海出版公司', '文学小说', '外国文学,魔幻现实主义', 3,
    '描写了布恩迪亚家族七代人的传奇故事，以及加勒比海沿岸小镇马孔多的百年兴衰，反映了拉丁美洲一个世纪以来风云变幻的历史。'],
  ['围城', '钱锺书', '9787020127894', '人民文学出版社', '文学小说', '经典,讽刺', 2,
    '围城故事发生于1920到1940年代。主角方鸿渐是中国南方一个乡绅青年，在海外游学数年后返乡，途中的种种经历与婚恋纠葛折射出人生的围城。'],
  ['时间简史', '史蒂芬·霍金', '9787535732309', '湖南科学技术出版社', '科学技术', '物理,科普', 3,
    '讲述关于宇宙本性的最前沿知识，从宇宙大爆炸到黑洞，从量子力学到相对论，是普及宇宙学知识的经典之作。'],
  ['人类简史', '尤瓦尔·赫拉利', '9787508647357', '中信出版社', '历史人文', '历史,科普', 4,
    '十万年前，地球上至少有六种不同的人，但今日，世界舞台为什么只剩下了我们自己？从认知革命、农业革命到科学革命，我们真的了解自己吗？'],
  ['算法导论', '托马斯·科尔曼', '9787111407010', '机械工业出版社', '科学技术', '计算机,算法', 2,
    '全面论述了算法的内容，对每一个算法都给出了清晰的分析与证明，是一本广泛使用的算法教材与参考书。'],
  ['深入理解计算机系统', '兰德尔·E. 布莱恩特', '9787111544937', '机械工业出版社', '科学技术', '计算机,系统', 3,
    '从程序员的视角详细阐述计算机系统的本质概念，展示这些概念如何实实在在地影响应用程序的正确性、性能和实用性。'],
  ['Python编程：从入门到实践', '埃里克·马瑟斯', '9787115428028', '人民邮电出版社', '科学技术', '编程,Python', 5,
    '一本针对所有层次的Python读者而作的Python入门书。全书分两部分：第一部分介绍用Python编程所必须了解的基本概念；第二部分将理论付诸实践。'],
  ['明朝那些事儿', '当年明月', '9787801656087', '中国海关出版社', '历史人文', '历史,通俗说史', 4,
    '对明朝十七帝和其他王公权贵和小人物的命运进行全景展示，尤其对官场政治、战争、帝王心术着墨最多，并加入对当时政治经济的评价。'],
  ['万历十五年', '黄仁宇', '9787101052039', '中华书局', '历史人文', '历史,明史', 2,
    '万历十五年，亦即公元1587年，在西欧历史上为西班牙舰队全部出动征英的前一年。当年，在明朝发生了若干为历史学家所易于忽视的事件。'],
  ['穷查理宝典', '彼得·考夫曼', '9787508683326', '中信出版社', '经济管理', '投资,思维模型', 3,
    '完整收录了查理·芒格的个人传记与投资哲学，以及过去二十年来芒格主要的公开演讲和媒体访谈。'],
  ['经济学原理', '曼昆', '9787301256532', '北京大学出版社', '经济管理', '经济,教材', 3,
    '曼昆的《经济学原理》是国内外广受欢迎的经济学经典教材之一。本书主要从供给需求、企业行为与消费者行为等角度阐述经济学基本原理。'],
  ['艺术的故事', '贡布里希', '9787807463726', '广西美术出版社', '艺术设计', '艺术,美术史', 2,
    '概括地叙述了从最早的洞窟绘画到当今的实验艺术的发展历程，以朴素的语言重新讲述艺术史，阐明艺术史是各种传统不断迂回、不断改变的历史。'],
  ['设计中的设计', '原研哉', '9787208068485', '上海人民出版社', '艺术设计', '设计,美学', 2,
    '原研哉的设计作品表现出来的不仅仅是设计本身，更多的是对设计背后的文化与思考的探究。设计不是一种技能，而是捕捉事物本质的感觉能力与洞察能力。'],
  ['小王子', '安托万·德·圣-埃克苏佩里', '9787020042494', '人民文学出版社', '少儿读物', '童话,经典', 5,
    '小王子是一个超凡脱俗的仙童，他遨游太空的历险记温暖了全世界的读者。在对爱与责任的感悟中，我们每个人都能看见自己的影子。'],
  ['夏洛的网', 'E.B.怀特', '9787532761801', '上海译文出版社', '少儿读物', '童话,友谊', 3,
    '在朱克曼家的谷仓里，快乐地生活着一群动物。小猪威尔伯和蜘蛛夏洛建立了真挚的友谊。一个关于友谊与承诺的故事。'],
  ['窗边的小豆豆', '黑柳彻子', '9787544250580', '南海出版公司', '少儿读物', '教育,成长', 4,
    '讲述了作者上小学时的一段真实故事：因淘气被原学校退学后，来到巴学园，在小林校长的爱护和引导下，一般人眼里怪怪的小豆豆逐渐成了一个大家都能接受的孩子。'],
];

/** 可复现的伪随机（mulberry32），保证每次生成的演示数据一致 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);
const randint = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const choice = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
};
const statements: string[] = [];
const insert = (table: string, rows: Record<string, unknown>[]) => {
  for (const row of rows) {
    const cols = Object.keys(row);
    statements.push(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(row[c])).join(', ')});`,
    );
  }
};
const update = (table: string, id: number, set: Record<string, unknown>) => {
  const assigns = Object.entries(set).map(([k, v]) => `${k} = ${lit(v)}`);
  statements.push(`UPDATE ${table} SET ${assigns.join(', ')} WHERE id = ${id};`);
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const at = (daysAgo: number, hour: number) => Date.now() - daysAgo * DAY - hour * HOUR;

async function main() {
  console.log(`生成口令哈希（PBKDF2-SHA256 × ${ITERATIONS}）...`);
  const now = Date.now();
  const created = iso(now - 30 * DAY);

  // ---- 用户（id 固定为 1/2/3，便于后续数据引用） ----
  insert('users', [
    { id: 1, username: 'admin', password_hash: await hashPassword('admin123', ITERATIONS), nickname: '系统管理员', email: 'admin@library.local', phone: '', role: 'admin', is_active: 1, avatar: null, created_at: created },
    { id: 2, username: 'user', password_hash: await hashPassword('user123', ITERATIONS), nickname: '书友小读', email: 'user@library.local', phone: '13800000002', role: 'user', is_active: 1, avatar: null, created_at: created },
    { id: 3, username: 'vip', password_hash: await hashPassword('vip123', ITERATIONS), nickname: '尊享读者', email: 'vip@library.local', phone: '13800000003', role: 'vip', is_active: 1, avatar: null, created_at: created },
  ]);

  // ---- 分类（id 1..6） ----
  insert('categories', CATEGORIES.map(([name, description], i) => ({ id: i + 1, name, description, created_at: created })));

  // ---- 图书（id 1..18，上架时间错开便于排序） ----
  const bookRows = BOOKS.map(([title, author, isbn, publisher, cat, tags, copies, description], i) => ({
    id: i + 1, title, author, isbn, publisher, description,
    category_id: CATEGORIES.findIndex(([n]) => n === cat) + 1,
    cover: null, location: '主馆', call_number: `${String.fromCharCode(65 + (i % 6))}${(i % 5) + 1}/${i + 1}`,
    tags, total_copies: copies, available_copies: copies, created_at: iso(now - (BOOKS.length - i) * DAY),
  }));
  insert('books', bookRows);

  // ---- 过去 6 个月的历史借阅（全部已归还，用于仪表盘趋势） ----
  const usersForHistory = [2, 3, 1];
  const borrows: Record<string, unknown>[] = [];
  for (let i = 0; i < 160; i++) {
    const borrowedAt = at(randint(0, 175), randint(0, 23));
    let returnedAt = borrowedAt + randint(2, 13) * DAY;
    if (returnedAt > now) returnedAt = now - randint(1, 12) * HOUR;
    borrows.push({
      user_id: choice(usersForHistory), book_id: randint(1, BOOKS.length), status: 'returned',
      created_at: iso(borrowedAt), due_date: iso(borrowedAt + 14 * DAY), returned_at: iso(returnedAt),
      renew_count: 0, fine_cents: 0,
    });
  }
  // ---- 少量在借记录：多数未逾期，个别逾期 ----
  const activeSpecs: [number, number, boolean][] = [
    [2, 8, false], [2, 12, false], [2, 22, true],
    [3, 3, false], [3, 25, true], [3, 6, false],
    [1, 2, false],
  ];
  for (const [userId, daysAgo, overdue] of activeSpecs) {
    const borrowedAt = at(daysAgo, randint(0, 12));
    borrows.push({
      user_id: userId, book_id: randint(1, BOOKS.length), status: 'borrowed',
      created_at: iso(borrowedAt), due_date: iso(borrowedAt + (overdue ? 2 : 14) * DAY),
      renew_count: 0, fine_cents: 0,
    });
  }
  insert('borrows', borrows);

  // ---- 在借记录扣减在馆数量；若有书全部借出则放一条排队预约演示流程 ----
  const taken = new Map<number, number>();
  for (const b of borrows) if (b.status !== 'returned') taken.set(b.book_id as number, (taken.get(b.book_id as number) ?? 0) + 1);
  let unavailable: number | null = null;
  for (const book of bookRows) {
    const n = Math.min(taken.get(book.id as number) ?? 0, book.total_copies as number);
    const available = Math.max(0, (book.total_copies as number) - n);
    if (available !== book.available_copies) update('books', book.id as number, { available_copies: available });
    if (available === 0 && unavailable === null) unavailable = book.id as number;
  }
  if (unavailable !== null) {
    insert('reservations', [{ user_id: 2, book_id: unavailable, status: 'waiting', created_at: iso(now - DAY) }]);
  }

  insert('acquisition_requests', [
    { id: 1, user_id: 2, title: '数据密集型应用系统设计', author: '马丁·克莱普曼', isbn: '97871151895238', publisher: '人民邮电出版社',
      reason: '想深入学习分布式数据系统的一致性与可靠性设计。', status: 'pending', admin_note: '', book_id: null, created_at: iso(now - 3 * DAY) },
    { id: 2, user_id: 3, title: '网络是怎样连接的', author: '户根勤', isbn: '9787115447130', publisher: '人民邮电出版社',
      reason: '适合作为网络入门补充读物，讲解从浏览器到服务器的完整链路。', status: 'pending', admin_note: '', book_id: null, created_at: iso(now - 2 * DAY) },
  ]);

  const reviews: [number, number, number, string][] = [
    [0, 1, 5, '气势磅礴的科幻史诗，黑暗森林法则令人不寒而栗，强烈推荐！'],
    [0, 2, 5, '读完久久不能平静，人类在宇宙中的位置值得我们深思。'],
    [1, 1, 4, '福贵的一生太苦了，但活着本身就是意义，值得反复阅读。'],
    [1, 3, 5, '平实的文字里藏着巨大的力量，余华最好的作品之一。'],
    [5, 2, 4, '视角宏大又通俗易懂，刷新了我对人类历史的认知。'],
    [8, 1, 5, 'Python 入门首选，例子丰富，跟着练完就能上手写项目。'],
    [9, 3, 4, '把明史写得妙趣横生，一口气读完根本停不下来。'],
    [15, 2, 5, '写给大人的童话，每次重读都有新的感动。'],
  ];
  insert('reviews', reviews.map(([bookIdx, userId, rating, content], i) => ({
    book_id: bookIdx + 1, user_id: userId, rating, content, created_at: iso(now - (reviews.length - i) * DAY),
  })));

  insert('messages', [
    { title: '世界读书日专题活动开启', content: '4 月 23 日世界读书日，本馆推出「共读一本书」专题活动，借阅指定书目可获双倍积分，欢迎大家参与。', target_user_id: null, created_by: 1, created_at: iso(now - 6 * DAY) },
    { title: '新书上架通知', content: '本月新到一批科学技术与少儿读物，已在首页同步上架，欢迎前往借阅。每人限借额度不变。', target_user_id: null, created_by: 1, created_at: iso(now - 4 * DAY) },
    { title: '系统维护通知', content: '本系统将于本周日凌晨 2:00-4:00 进行例行维护，期间可能短暂无法访问，请提前安排借阅与归还。', target_user_id: null, created_by: 1, created_at: iso(now - 1 * DAY) },
  ]);

  const header = [
    '-- 演示数据（由 scripts/generate-seed.ts 生成，请勿手改）',
    `-- 生成时间：${new Date(now).toISOString()}；账号：admin/admin123、user/user123、vip/vip123`,
    '-- 仅适用于空库；scripts/seed.sh 会先检查 users 表是否为空',
    '',
  ].join('\n');
  writeFileSync(OUT, header + statements.join('\n') + '\n');
  console.log(`已写入 ${OUT}（${statements.length} 条语句）`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
