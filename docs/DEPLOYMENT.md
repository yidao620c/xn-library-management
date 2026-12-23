# 部署与运维手册

本文覆盖：本地开发环境、首次部署到 Cloudflare、日常更新发布、环境配置、自动化 CI、监控与常见问题。架构说明见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

## 1. 准备

| 需要 | 说明 |
| --- | --- |
| Node.js ≥ 20 | 推荐 LTS；仓库自带 `package.json`（npm workspaces），`npm install` 一次安装 worker 与 frontend 依赖 |
| npm ≥ 9（随 Node 附带） | |
| Cloudflare 账号 | 免费套餐即可运行（Workers Free：每天 10 万次请求；D1：5 GB 存储；R2：10 GB 存储） |
| wrangler | 已作为 `worker` 的 devDependency 安装，无需全局安装 |

```bash
git clone <repo> && cd xn-library-management
git checkout cloudflare
npm install
```

## 2. 环境配置

项目有三类配置，职责互不重叠：

| 文件 / 位置 | 用途 | 是否提交 |
| --- | --- | --- |
| `worker/wrangler.jsonc` → `vars` | 运行参数（借期、上限、上传大小…），随代码部署 | ✅ 提交 |
| `worker/.dev.vars` | **本地** `wrangler dev` 使用的密钥（`JWT_SECRET`） | ❌ 忽略（模板 `.dev.vars.example`） |
| Worker Secrets（`wrangler secret put`） | **线上**密钥（`JWT_SECRET`） | 不在仓库中 |
| `worker/.env` | wrangler 访问 Cloudflare API 的凭据（`CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`），也可改用 `wrangler login` | ❌ 忽略（模板 `.env.example`） |

```bash
cp worker/.dev.vars.example worker/.dev.vars      # 本地密钥，默认值可直接用
cp worker/.env.example worker/.env                # 仅在使用 API Token 时需要，填入账号 ID 与 Token
```

> API Token 权限：Dashboard → My Profile → API Tokens → Create Token → 模板 **Edit Cloudflare Workers**，再额外添加 **D1: Edit** 与 **R2: Edit**（Account 级别）。

可选环境变量：

| 变量 | 作用 |
| --- | --- |
| `WRANGLER_SEND_METRICS=false` | 关闭 wrangler 匿名统计 |
| `SMOKE_BASE_URL` | `scripts/smoke.sh` 的默认目标地址 |
| `WORKER_ORIGIN` | 前端 Vite 代理目标（默认 `http://127.0.0.1:8787`） |

## 3. 本地开发

```bash
npm run dev            # 迁移 + 演示数据 → 同时启动 Worker(:8787) 与 Vite(:5173)
```

- 浏览器打开 `http://localhost:5173`（前端热更新，API 代理到 Worker）。
- 本地 D1 / R2 数据存放在 `worker/.wrangler/state/`（已忽略），与线上完全隔离。
- 其它用法：`npm run dev -- worker`（只跑 Worker 并托管构建产物）、`npm run dev -- web`、`npm run dev -- --reset`（清空本地数据重建）。
- 演示账号：`admin/admin123`（管理员）、`user/user123`（读者）、`vip/vip123`（VIP）。

```bash
npm run typecheck     # Worker TypeScript 类型检查
npm run smoke         # 接口冒烟测试（需 Worker 已启动）
```

## 4. 首次部署（三步）

```bash
# ① 创建 Cloudflare 资源：D1 数据库、R2 存储桶，写入 database_id，生成 JWT_SECRET
npm run setup

# ② 部署：构建前端 → 远程迁移 → 发布 Worker
npm run deploy

# ③ 导入演示数据（可选，线上库为空时）
npm run seed -- --remote
```

`npm run setup` 做了什么：

1. `wrangler whoami` 校验登录（未登录时提示 `wrangler login` 或配置 `.env`）。
2. `wrangler d1 create xn-library-db`（已存在则复用），把返回的 `database_id` 写入 `worker/wrangler.jsonc`。
3. `wrangler r2 bucket create xn-library-uploads`（已存在则复用）。
4. `openssl rand -base64 32` 生成随机密钥，`wrangler secret put JWT_SECRET`（已存在则跳过）。

`npm run deploy` 做了什么（`scripts/deploy.sh`）：

1. 检查鉴权、`database_id` 非占位、`JWT_SECRET` 已设置。
2. `npm run build` → `frontend/dist`。
3. `wrangler d1 migrations apply DB --remote`（只应用新迁移）。
4. 线上库为空时提示是否导入演示数据（加 `--seed` 自动导入）。
5. `wrangler deploy` → 输出 `https://xn-library.<子域>.workers.dev`。
6. 交互确认后对线上地址运行冒烟测试（`--no-smoke` 跳过）。

常用参数：`npm run deploy -- --skip-build`、`--skip-migrate`、`--seed`、`--no-smoke`。

## 5. 日常更新

```bash
git pull
npm run deploy            # 有新迁移时自动应用；迁移只会向前执行，不会改动已应用的记录
```

回滚：`cd worker && npx wrangler rollback`（回退到上一个 Worker 版本；D1 迁移不可自动回滚，请保证迁移向后兼容）。

## 6. 自定义域名

默认发布到 `*.workers.dev`。绑定自有域名（域名需已托管在该 Cloudflare 账号），在 `worker/wrangler.jsonc` 中添加：

```jsonc
  "routes": [
    { "pattern": "library.example.com", "custom_domain": true }
  ],
```

然后 `npm run deploy`（Cloudflare 会自动添加 DNS 记录并签发证书）。也可以在 Dashboard → Workers & Pages → `xn-library` → Settings → Domains & Routes 中添加。前端使用相对路径 `/api`、`/uploads`，无需改代码或重新构建。

## 7. 修改运行参数

编辑 `worker/wrangler.jsonc` 的 `vars`（如 `LOAN_DAYS`、`FINE_CENTS_PER_DAY`），然后 `npm run deploy`。线上密钥轮换：

```bash
cd worker && npx wrangler secret put JWT_SECRET    # 立即生效，所有用户需重新登录
```

## 8. 数据库迁移

```bash
npm run db:generate                      # 修改 worker/src/db/schema.ts 后生成 SQL 迁移（drizzle-kit generate）
npm run db:migrate:local                  # 应用到本地 D1
npm run db:migrate:remote                 # 应用到线上 D1（deploy.sh 会自动执行）
```

生成时指定名称：`cd worker && npx drizzle-kit generate --name add_field`。

直接查看 / 操作数据：

```bash
cd worker
npx wrangler d1 execute DB --local  --command "select id,title,available_copies from books limit 5"
npx wrangler d1 execute DB --remote --command "select count(*) from users"
npx wrangler d1 export DB --remote --output backup.sql      # 备份
npx wrangler d1 time-travel info DB --remote                # 查看 30 天内可恢复时间点
```

## 9. 文件存储（R2）

封面与头像存于私有桶 `xn-library-uploads`，外网只能通过 Worker 的 `/uploads/<key>` 读取。常用命令：

```bash
cd worker
npx wrangler r2 object list xn-library-uploads
npx wrangler r2 object delete xn-library-uploads/covers/book_12_xxx.jpg
```

## 10. 日志与监控

```bash
npm run logs                 # = wrangler tail，实时查看线上请求日志与 [cron] 输出
```

Dashboard → Workers & Pages → `xn-library` → Metrics / Logs（已开启 `observability`，保留最近 3 天请求日志，可检索 `status >= 500`）。

Cron：Dashboard → `xn-library` → Settings → Trigger Events → Cron，可查看每次执行；本地手动触发：`curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"`。

## 11. GitHub Actions 自动部署（可选）

在仓库 Settings → Secrets and variables → Actions 添加 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，然后创建 `.github/workflows/deploy.yml`：

```yaml
name: Deploy
on:
  push:
    branches: [cloudflare]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run typecheck
      - run: npm run build
      - working-directory: worker
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          WRANGLER_SEND_METRICS: "false"
        run: |
          npx wrangler d1 migrations apply DB --remote
          npx wrangler deploy
```

> 仓库默认忽略 `package-lock.json`；若要用 `npm ci`，请先把根目录与 `frontend/` 的 lock 文件纳入版本控制（从 `.gitignore` 移除对应行）。

## 12. 常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| `A request to the Cloudflare API ... authentication error 10000` | `.env` 中的 Token 无效或权限不足；重新 `wrangler login` 或重建 Token（需 Workers + D1 + R2 编辑权限） |
| `database_id 仍为占位值` | 尚未执行 `npm run setup`，或手动创建后忘了把 ID 写入 `wrangler.jsonc` |
| 部署后访问 `/api/health` 返回 HTML | `run_worker_first` 配置被改动；应保留 `["/api/*", "/uploads/*"]` |
| 登录返回 500 / `JWT_SECRET` 未定义 | 未设置 Secret：`cd worker && npx wrangler secret put JWT_SECRET` |
| 本地 `wrangler dev` 启动报端口占用 | 修改 `worker/package.json` 中 `dev` 脚本的 `--port`，并同步 `frontend/vite.config.ts` 代理地址 |
| 本地数据错乱、想重来 | `npm run dev -- --reset`（只影响 `.wrangler/state`） |
| 上传头像/封面返回 413 | Workers Free 请求体上限 100 MB，一般不会触发；若通过自定义域名前面有其它代理，检查其限制 |
| 冒烟测试在某步失败 | 查看 Worker 日志 `npm run logs`；冒烟测试会创建 `reader*` 测试用户与测试图书，失败时请手动清理 |

## 13. 费用参考

按当前实现，个人/小型图书馆规模（日请求 < 10 万、数据库 < 5 GB、文件 < 10 GB）可完全运行在 Cloudflare 免费套餐内。超出后 Workers Paid（$5/月）提供 1000 万次请求/月，D1 与 R2 按用量计费。
