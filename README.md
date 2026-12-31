# 图书管理系统

读者可以在线检索馆藏、借阅、续借和预约图书。管理员可以维护馆藏、办理归还、处理荐购和违约金，并查看借阅统计。

Vue 3 前端和 Hono API 由同一个 Cloudflare Worker 提供服务。D1 保存业务数据，R2 存放图书封面和读者头像。本地开发无需 Cloudflare 账号。

## 本地快速开始

准备 **Node.js 22.19.0 或更高版本**、npm 和 Bash。当前 Wrangler 依赖要求的 Node.js 版本高于根目录 `package.json` 声明的最低版本。

在仓库根目录执行以下命令。首次构建会生成 Worker 静态资源配置指向的 `frontend/dist/`。

```bash
npm install
npm run build
npm run dev
```

打开 [http://localhost:5173](http://localhost:5173) 体验前端。Vite 支持热更新，并将 `/api` 和 `/uploads` 请求转发给本地 Worker。访问 [健康检查接口](http://127.0.0.1:8787/api/health)，返回的 JSON 中应包含 `"status":"ok"`。

`npm run dev` 会在缺少 `worker/.dev.vars` 时从模板创建该文件，执行本地 D1 迁移，并在用户表为空时导入演示数据。后续启动直接运行 `npm run dev` 即可。本地 D1 和 R2 数据保存在 `worker/.wrangler/state/`，与线上环境隔离。

### 演示账号

| 角色 | 用户名 | 密码 | 默认在借上限 |
| --- | --- | --- | ---: |
| 普通读者 | `user` | `user123` | 5 本 |
| 高额度读者 | `vip` | `vip123` | 10 本 |
| 管理员 | `admin` | `admin123` | 20 本 |

### 验证与重置

保持开发服务运行，在另一个终端执行 `npm run smoke`。测试会使用上述三个账号，创建测试数据，并归还普通读者的逾期图书。重复运行时，可能因缺少逾期记录而失败。

如需恢复演示数据，先停止开发服务，再执行 `npm run dev -- --reset`。**这会清空本地 D1 的全部数据**，请先保留需要的记录。

## 部署到 Cloudflare

准备好可使用 Workers、D1 和 R2 的 Cloudflare 账号。安装项目依赖后，在仓库根目录运行以下命令。

```bash
npx wrangler login
npm run setup
npm run deploy -- --no-smoke
```

- 首次部署时，`setup` 会创建或复用 D1 数据库和 R2 存储桶，将 `database_id` 写入 `worker/wrangler.jsonc`，并在缺少 `JWT_SECRET` 时用 OpenSSL 生成密钥。
- 后续发布只需执行 `npm run deploy -- --no-smoke`。脚本会构建前端、迁移远程 D1 并发布 Worker。`--no-smoke` 可避免向线上环境写入测试数据。
- **生产环境请勿导入演示数据**，演示管理员密码已公开。新库默认没有管理员。先通过网站注册自己的账号，再在对应的 D1 控制台核对该账号的用户名和 ID，将其 `users.role` 更新为 `admin`，然后重新登录。
- 如需在隔离的测试环境导入演示数据，可在用户表为空时执行 `npm run seed -- --remote`。不要同时使用 `--reset`，该操作会尝试删除远程数据库中的表。

非交互式部署可参考 [worker/.env.example](./worker/.env.example) 配置 `worker/.env`。请勿提交凭据或本地密钥。更多配置和故障排查见[部署手册](./docs/DEPLOYMENT.md)。

## 主要功能

| 模块 | 功能 |
| --- | --- |
| 馆藏与检索 | 管理 ISBN、封面、分类、标签、馆藏地、索书号和复本数。按书名、作者或 ISBN 搜索，按分类、标签和在馆状态筛选 |
| 借阅与归还 | 借阅、续借、催还、柜台归还、逾期标记、违约金收缴与减免 |
| 预约 | 排队、到书通知、限期保留和取消预约。借阅与预约接口及每 10 分钟运行的定时任务处理过期保留 |
| 荐购 | 读者提交建议，管理员采纳、购入或拒绝，并反馈处理结果 |
| 书评 | 支持多次评论，正文去除首尾空白后至少 6 个字，可选五星评分 |
| 账号与消息 | 注册登录、角色管理、个人资料、头像上传、全局公告、个人通知和已读状态 |
| 统计 | 馆藏、读者、在借、逾期、预约、荐购与违约金指标，以及按日、周、月汇总的借阅趋势 |

默认借期 14 天，可续借 1 次，续借期 14 天，预约到书后保留 3 天。借阅规则、违约金和上传大小限制均可在 [worker/wrangler.jsonc](./worker/wrangler.jsonc) 的 `vars` 中调整。

## 开发参考

| 根目录命令 | 用途 |
| --- | --- |
| `npm run dev -- worker` | 只启动 Worker，在 [8787 端口](http://127.0.0.1:8787) 提供 API 和构建后的前端。前端改动后需重新构建 |
| `npm run dev -- web` | 只启动 Vite，需另行启动 Worker |
| `npm run build` | 构建前端到 `frontend/dist/` |
| `npm run typecheck` | 检查 Worker 的 TypeScript 类型 |
| `npm run db:generate` | 修改表结构后生成迁移文件 |
| `npm run db:migrate:local` | 仅应用本地 D1 迁移 |
| `npm run seed` | 应用本地迁移，用户表为空时导入演示数据 |
| `npm run logs` | 查看线上 Worker 实时日志 |

- [前端](./frontend/) 使用 Vue 3、Vite、Pinia、Vue Router、Axios、Element Plus 和 ECharts。界面遵循 [DESIGN.md](./DESIGN.md)，颜色和字体使用 [main.css](./frontend/src/styles/main.css) 中的设计令牌。
- [Worker 入口](./worker/src/index.ts) 将 `/api/*` 交给 Hono，将 `/uploads/*` 映射到 R2，其余路径提供静态资源并支持 SPA 路由回退。API 使用 Zod 校验参数、Drizzle ORM 访问 D1，使用 JWT 访问令牌和刷新令牌管理会话。
- [架构说明](./docs/ARCHITECTURE.md)介绍模块与数据流。[需求文档](./docs/REQUIREMENTS.md)和[功能清单](./docs/FEATURES.md)说明业务流程与功能边界。

## 界面预览

![图书管理系统首页](./images/homepage01.png)

![管理员后台](./images/Admin01.png)

## 许可证

本项目采用 [MIT 许可证](./LICENSE)。
