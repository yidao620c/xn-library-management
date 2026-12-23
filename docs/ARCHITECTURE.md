# 架构说明

> 本文描述 `cloudflare` 分支重构后的系统架构。业务需求与模块边界见 [REQUIREMENTS.md](./REQUIREMENTS.md)，部署步骤见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

## 1. 总览

```
                    ┌──────────────────────────── Cloudflare ────────────────────────────┐
                    │                                                                      │
 浏览器 ──HTTPS──▶  │   Worker  xn-library  (Hono, TypeScript)                           │
                    │   ├─ /api/*        REST API（JWT 双 Token 鉴权、业务逻辑）           │
                    │   ├─ /uploads/*    读取 R2 中的封面/头像（带缓存头）                 │
                    │   └─ 其它路径      Workers Static Assets：frontend/dist（SPA 回退）   │
                    │        │                    │                       │               │
                    │        ▼                    ▼                       ▼               │
                    │   D1 (SQLite)           R2 Bucket              Cron Trigger         │
                    │   xn-library-db        xn-library-uploads      */10 * * * *         │
                    │   业务数据库            封面 / 头像               过期预约清理         │
                    └──────────────────────────────────────────────────────────────────────┘
```

- **一个 Worker 同时承担 API 与静态站点**：`wrangler.jsonc` 的 `assets.run_worker_first = ["/api/*", "/uploads/*"]` 让这两类请求先进入 Worker；其余请求直接由 Workers Static Assets 返回 `frontend/dist` 中的文件，未命中时回退 `index.html`（Vue Router history 模式）。
- **无服务器、无容器**：不需要 Nginx / Uvicorn / Docker；本地开发同样由 `wrangler dev` 在 Node 进程内用 miniflare 模拟 D1 / R2 / Cron，与线上行为一致。
- **前端零改动接入**：axios `baseURL: '/api'`，封面/头像 URL 为 `/uploads/...`，与旧架构同源部署完全一致，因此前端代码不需要区分环境。

## 2. 技术选型

| 层 | 旧架构（main） | 新架构（cloudflare） | 说明 |
| --- | --- | --- | --- |
| 运行时 | Python 3.10 + Uvicorn | Cloudflare Workers（V8 isolates，`compatibility_date` 2025-10-01） | 冷启动毫秒级，按请求计费 |
| Web 框架 | FastAPI | **Hono 5** | 轻量、路由语义与 FastAPI 接近；子应用 `route()` 挂载 |
| 参数校验 | Pydantic 2 | **Zod 4** + `@hono/zod-validator` | 错误统一为 `{ detail }`，与旧接口一致 |
| ORM | SQLAlchemy | **Drizzle ORM**（`drizzle-orm/d1`）+ drizzle-kit 生成迁移 | 类型安全，批量语句用 D1 `batch()` |
| 数据库 | SQLite 文件 | **Cloudflare D1**（边缘 SQLite） | 表结构与旧版一致（整数主键、`_cents` 金额、ISO 时间） |
| 文件存储 | 本地 `uploads/` 目录 | **Cloudflare R2** | 桶私有，经 Worker `/uploads/*` 读取 |
| 认证 | python-jose (HS256) | **Web Crypto**（HMAC-SHA256 自实现 JWT） | 仍为 Access(30min) + Refresh(7d) 双 Token |
| 密码哈希 | passlib (PBKDF2) | **Web Crypto PBKDF2**（SHA-256，100k 次） | 格式 `pbkdf2_sha256$iter$salt$hash`，与旧数据兼容 |
| 定时任务 | 借阅接口顺带处理 | **Cron Triggers**（每 10 分钟）+ 接口顺带处理 | 过期"可取"预约释放复本 |
| 部署 | 手动 / 内网 | `wrangler deploy` | 全球边缘节点 |

## 3. 目录结构

```
xn-library-management/
├── package.json               # npm workspaces 根：统一脚本（dev / build / deploy / seed / smoke）
├── scripts/
│   ├── setup.sh               # 一次性创建 D1、R2，写入 database_id，设置 JWT_SECRET
│   ├── dev.sh                 # 本地开发：迁移 + 演示数据 + 启动 Worker / Vite
│   ├── seed.sh                # 迁移 + 按需导入演示数据（--local / --remote / --reset）
│   ├── deploy.sh              # 构建 → 远程迁移 → 部署 → 冒烟测试
│   └── smoke.sh               # 接口冒烟测试入口
├── worker/                    # Cloudflare Worker（API + 静态托管）
│   ├── wrangler.jsonc         # Worker 配置：绑定、静态资源、Cron、运行参数（vars）
│   ├── .dev.vars.example      # 本地环境变量模板（JWT_SECRET）
│   ├── .env.example           # wrangler 使用的 Cloudflare 凭据模板
│   ├── drizzle.config.ts
│   ├── migrations/            # D1 迁移（`wrangler d1 migrations apply`）
│   ├── scripts/
│   │   ├── generate-seed.ts   # 生成演示数据 SQL（18 本图书、3 个账号、历史借阅/预约/消息）
│   │   └── smoke.mjs          # 冒烟测试（约 150 项断言）
│   └── src/
│       ├── index.ts           # 入口：挂载 /api、/uploads、SPA 回退、scheduled()
│       ├── types.ts           # Bindings（D1/R2/ASSETS/env）
│       ├── db/schema.ts       # Drizzle 表定义（与旧 SQLite 结构一致）
│       ├── middleware/auth.ts # JWT 解析、角色守卫（requireAdmin）
│       ├── lib/               # jwt / password / validate / errors / uploads / pagination / batch ...
│       ├── services/          # holds（预约队列）、fines（违约金）领域逻辑
│       └── routes/            # auth、books、categories、borrows、reservations、reviews、
│                              # acquisitions、messages、users、stats
├── frontend/                  # Vue 3 + Vite（与旧架构相同，构建产物由 Worker 托管）
│   └── vite.config.ts         # dev 时 /api、/uploads 代理到 http://127.0.0.1:8787
└── docs/
```

## 4. 请求处理流程

1. **`/api/*`** → Hono `api` 子应用：`logger` → `secureHeaders` → 路由匹配（公开路由先注册，管理路由 `admin.use('*', requireAdmin)` 后注册）→ Zod 校验 → Drizzle 查询 D1 → JSON。
2. **`/uploads/*`** → 从 R2 取对象，写入 `Content-Type`、`ETag`、`Cache-Control: public, max-age=86400`。
3. **其它路径** → `ASSETS.fetch()`；404 且为 GET 时改写为 `/index.html` 再取一次（SPA 回退）。
4. **错误格式**：所有错误统一为 `{ "detail": "..." }`（`ApiError` / ZodError → 422 / 未知异常 → 500），与原 FastAPI 保持一致，前端无需修改。

## 5. API 一览

所有接口前缀 `/api`，除标注外均需 `Authorization: Bearer <accessToken>`。

| 模块 | 公开 / 读者接口 | 管理员接口 |
| --- | --- | --- |
| 认证 | `POST /auth/register`、`POST /auth/login`、`POST /auth/refresh`、`GET /auth/me` | — |
| 分类 | `GET /categories` | `POST /categories`、`PUT /categories/{id}`、`DELETE /categories/{id}` |
| 图书 | `GET /books`（keyword/categoryId/status/tag/page/size）、`GET /books/tags`、`GET /books/{id}` | `POST /books`、`PUT /books/{id}`、`DELETE /books/{id}`、`POST /books/{id}/cover` |
| 书评 | `GET /books/{id}/reviews`、`POST /books/{id}/reviews`、`DELETE /reviews/{id}` | — |
| 借阅 | `POST /borrows`、`GET /borrows/my`、`GET /borrows/my/summary`、`POST /borrows/{id}/renew` | `GET /borrows`、`POST /borrows/{id}/return`、`POST /borrows/{id}/remind`、`POST /borrows/{id}/fine`（`{action: pay\|waive}`） |
| 预约 | `POST /reservations`、`GET /reservations/my`、`POST /reservations/{id}/cancel` | `GET /reservations`、`POST /reservations/{id}/ready` |
| 荐购 | `POST /acquisitions`、`GET /acquisitions/my` | `GET /acquisitions`、`PUT /acquisitions/{id}/status` |
| 消息 | `GET /messages`、`GET /messages/unread-count`、`POST /messages/{id}/read`、`POST /messages/read-all` | `GET /messages/admin/list`、`POST /messages`（全局公告）、`DELETE /messages/{id}` |
| 个人中心 | `PUT /profile`、`POST /profile/avatar`（读取用 `GET /auth/me`） | `GET /users`、`PUT /users/{id}/role`、`PUT /users/{id}/status`、`DELETE /users/{id}` |
| 统计 | — | `GET /stats/overview`、`GET /stats/borrow-trend?span=day\|week\|month` |
| 其它 | `GET /health` | — |

## 6. 关键实现说明

- **路由顺序**：Hono 按注册顺序匹配。每个模块把公开子应用（如 `booksApi.get('/')`）先挂载，再挂载带 `requireAdmin` 的 `admin` 子应用；`bookReviews` 挂在 `/books/:id/reviews`，避免与 `POST /books` 冲突。
- **事务**：D1 不支持交互式事务，涉及多表写入（借阅、归还、预约入队）使用 `db.batch([...])` 原子执行；业务校验在批量前完成。
- **预约队列**：`services/holds.ts` 维护 `waiting → ready → expired/cancelled/fulfilled` 状态机；归还时若有排队预约，复本被保留（`availableCopies` 不增加），Cron 与借阅接口都会顺带处理超期保留。
- **违约金**：`services/fines.ts` 按自然日（UTC+8，可配置 `STATS_TZ_OFFSET_MINUTES`）计算，未结清违约金的读者不能借阅或续借。
- **上传**：`multipart/form-data` → 校验类型（webp/png/jpeg）与大小（头像 100K、封面 2M，可配置）→ 写入 R2 `avatars/` 或 `covers/` 前缀，旧文件删除；返回 `/uploads/<key>` 路径。
- **统计**：借阅趋势按 day/week/month 分桶，用一条 SQL `group by` + 应用层补零。
- **可观测性**：`observability.enabled = true`，`wrangler tail` 实时查看日志；Hono logger 输出每个请求的方法、路径、状态与耗时。

## 7. 配置项

运行参数在 `worker/wrangler.jsonc` 的 `vars` 中（非敏感，随代码部署），敏感项用 Worker Secrets：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `JWT_SECRET` | —（必填，Secret） | JWT 签名密钥 |
| `ACCESS_TOKEN_EXPIRE_MINUTES` / `REFRESH_TOKEN_EXPIRE_DAYS` | 30 / 7 | Token 有效期 |
| `LOAN_DAYS` / `RENEWAL_DAYS` / `MAX_RENEWALS` | 14 / 14 / 1 | 借期、续借期、最大续借次数 |
| `HOLD_DAYS` | 3 | 到书保留天数 |
| `FINE_CENTS_PER_DAY` | 10 | 逾期每天违约金（分） |
| `MAX_ACTIVE_BORROWS_USER/VIP/ADMIN` | 5 / 10 / 20 | 各角色同时在借上限 |
| `MAX_AVATAR_BYTES` / `MAX_COVER_BYTES` | 102400 / 2097152 | 上传大小限制 |
| `STATS_TZ_OFFSET_MINUTES` | 480 | 统计与违约金计算时区（+08:00） |
| `PASSWORD_ITERATIONS` | 100000 | PBKDF2 迭代次数（新注册/改密） |

本地开发通过 `worker/.dev.vars` 覆盖（模板 `.dev.vars.example`）；线上通过 `wrangler secret put` 或 `wrangler.jsonc` 的 `vars` 修改后重新部署。

## 8. 从旧架构迁移数据

D1 是标准 SQLite，可直接导入旧版 `backend/library.db`：

```bash
# 1. 导出旧库数据（去掉建表语句，表结构以 migrations/0000_init.sql 为准）
sqlite3 backend/library.db .dump | grep -E "^INSERT" > old-data.sql
# 2. 本地导入验证
cd worker && npx wrangler d1 execute DB --local --file ../old-data.sql
# 3. 上传旧封面/头像到 R2（键名与 URL 中的路径一致，例如 uploads/covers/xxx.jpg → covers/xxx.jpg）
npx wrangler r2 object put xn-library-uploads/covers/xxx.jpg --file uploads/covers/xxx.jpg
```

注意：旧版密码使用 bcrypt（passlib），Workers 上改用 Web Crypto PBKDF2-SHA256，两者不兼容。
导入旧数据后，旧用户需要重置密码，例如把所有旧用户密码统一重置为临时口令后通知其修改：

```bash
# 生成一个 PBKDF2 哈希（Node 26 自带 crypto.pbkdf2）
node -e "const c=require('crypto'),s=c.randomBytes(16).toString('base64'),h=c.pbkdf2Sync('Temp1234',s,100000,32,'sha256').toString('base64');console.log('pbkdf2_sha256$100000$'+s+'$'+h)"
# 再执行：update users set password_hash = '<上面输出的哈希>' where id > 0;
```

JWT 载荷格式与旧版一致，但签名密钥不同，旧 Token 会自然失效，用户重新登录即可。
