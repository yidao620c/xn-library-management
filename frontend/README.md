# 图书管理系统 — 前端（Vue 3 + Vite）

基于 **Vue 3（Composition API + TypeScript）+ Vite 5 + Pinia + Vue Router + Element Plus + ECharts** 的图书管理系统前端，界面遵循项目根目录 `DESIGN.md` 的 Apple 风格设计规范（单一强调色 `#0066cc`、胶囊按钮、白色/羊皮纸画布交替、极简阴影）。

在新的 Cloudflare 架构中，前端不再独立部署：`npm run build` 产出的 `frontend/dist/` 由 Worker 的静态资源托管（Workers Assets）直接对外服务，并作为 SPA 回退入口。完整的启动、部署说明见根目录 [README.md](../README.md) 与 [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)。

## 本地开发

```bash
# 1. 启动 Worker（提供 API + 本地 D1 / R2 模拟），监听 http://127.0.0.1:8787
npm run dev:worker            # 在仓库根目录执行

# 2. 启动 Vite 开发服务器（热更新），监听 http://localhost:5173
npm run dev:web               # 在仓库根目录执行；等价于 cd frontend && npm run dev
```

Vite 已配置代理，`/api` 与 `/uploads` 请求会转发到 `http://127.0.0.1:8787`（可用环境变量 `WORKER_ORIGIN` 覆盖），无需处理跨域。

也可以只启动 Worker，直接访问 `http://127.0.0.1:8787/` 使用已构建的前端（需先在根目录执行 `npm run build`）。

## 测试账号

登录页提供一键填入的测试账号，也可手动输入：

| 角色 | 用户名 | 密码 |
| --- | --- | --- |
| 管理员 | `admin` | `admin123` |
| 普通读者 | `user` | `user123` |
| 高额度读者 | `vip` | `vip123` |

## 功能页面

| 页面 | 路由 | 说明 |
| --- | --- | --- |
| 图书检索 | `/` | 关键词（书名/作者/ISBN）搜索、分类芯片、标签与在馆状态筛选、分页图书卡片（封面/星级评分） |
| 图书详情 | `/books/:id` | 馆藏地/索书号、平均评分、立即借阅、无复本预约、评分评论 |
| 登录 / 注册 | `/login`、`/register` | JWT 登录、注册即自动登录 |
| 我的借阅 | `/my/borrows` | 在借/逾期/已还/未结清违约金汇总，续借，催还提醒 |
| 我的预约 | `/reservations` | 排队/可取/已结束预约，保留截止时间，取消预约 |
| 图书荐购 | `/acquisitions` | 提交购书建议，查看处理结果 |
| 消息中心 | `/messages` | 公告与个人通知，未读/已读，一键全部已读 |
| 个人中心 | `/profile` | 修改昵称/邮箱/手机号/头像（webp/png/jpeg，≤100K） |
| 管理后台 | `/admin/*` | 仪表盘、图书编目、分类管理、流通台、预约管理、荐购处理、读者管理、消息发布 |

## 会话管理（AccessToken 自动刷新）

`src/api/client.ts` 中的 axios 响应拦截器：任意请求返回 401 时自动使用 RefreshToken 调用 `POST /api/auth/refresh`，换取新双 Token 后重放原请求（并发请求共享同一次刷新）；刷新失败则清除本地会话并跳转登录页。Token 与用户信息持久化在 `localStorage`。

## 目录结构

```
frontend/
├── index.html
├── vite.config.ts          # 端口 5173，/api 与 /uploads 代理到 Worker
└── src/
    ├── main.ts             # 应用入口（Element Plus + 中文语言包）
    ├── App.vue
    ├── router/             # 路由与登录/管理员守卫
    ├── stores/             # Pinia：auth（Token、用户、未读数）
    ├── api/                # axios 封装（自动刷新）+ 类型化 API 模块
    ├── types/              # TypeScript 类型定义
    ├── styles/main.css     # 设计令牌 + Element Plus 主题定制
    ├── components/         # GlobalNav / SubNav / BookCard / CoverImage / StarDisplay
    ├── layouts/            # AppLayout（用户端）/ AdminLayout（后台）
    └── views/              # 页面（含 admin/ 八个管理页面）
```

## 构建与预览

```bash
npm run build     # 产物输出到 dist/（Worker 静态托管读取该目录）
npm run preview   # 本地预览构建产物（不含 API）
```
