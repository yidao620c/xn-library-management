## 图书管理系统

本项目为一个在线图书管理系统，采用前后端分离架构，**整体运行在 Cloudflare 边缘云上**：后端为 Cloudflare Workers（Hono + Drizzle ORM）提供 REST API + JWT 服务，数据库使用 D1，封面/头像存放在 R2，前端 Vue 3 构建产物由同一个 Worker 静态托管——无需服务器、无需容器，一条命令即可全球部署。后端接口同时为后续移动 App、H5 和微信小程序复用预留。

> 当前为 `cloudflare` 分支（Cloudflare 全栈重构版）。架构说明见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)，部署手册见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)。

## 主要功能

1. **编目与馆藏**

- 支持图书元数据、封面、分类、标签、馆藏地、索书号与复本数管理。
- ISBN 唯一，未归还复本约束馆藏数量，避免账实不一致。

2. **读者与权限管理**

- 提供用户注册、登录和权限管理功能。支持基于 JWT（JSON Web Token）的认证机制。
- 角色提供管理员、普通读者、高额度读者。管理员可进行馆藏、流通、预约、荐购、读者等操作。

3. **会话管理**

- 支持自动刷新 AccessToken：AccessToken 过期时自动使用 RefreshToken 换取新 Token（并发请求共享同一次刷新）。

4. **流通管理**

- 支持借阅、管理员柜台归还、续借、催还、借阅上限、同书未还去重。
- 支持预约排队、到书保留、保留期过期（Cron 每 10 分钟 + 接口顺带处理）、预约取消。
- 逾期自动标记，归还时生成违约金，管理员可收缴或减免。

5. **OPAC 搜索与发现**

- 提供图书标题、作者、ISBN 号等字段的搜索功能。
- 支持按分类、标签、在馆状态筛选；详情页展示馆藏位置与预约队列。

6. **采访与荐购**

- 读者可提交购书建议，管理员可采纳、购入、拒绝并反馈处理结果。
- 完整采购订单、供应商、发票与预算管理预留到后续版本。

7. **图书评分与评论**

- 支持用户在图书详情页面对每一本图书进行评分和评论。满分 5 分，使用五角星标识评分；评分为可选（默认 0 分），评论必填且字数必须大于 5 个字。支持多次评分评论，最终评分为平均值。
- 在图书搜索结果列表中，每本图书卡片显示评分（五角星）。

8. **消息中心**

- 管理员能发布系统全局消息。
- 用户在消息中心能看到公告以及预约到书、催还、违约金、荐购处理等个人消息，并区分未读和已读。

9. **个人中心**

- 支持用户查看和修改基本信息：用户名（不可修改）、昵称、邮件、手机号、头像。
- 头像支持上传 webp、png、jpeg 格式图片，大小 100K 以内；图书封面 2M 以内。文件保存在 R2。

10. **报表统计**

- 提供馆藏、读者、在借、逾期、预约、荐购与违约金指标。
- 提供按天/周/月的借阅趋势统计。

完整模块边界、交互流程和后续预留见 [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) 与 [docs/FEATURES.md](./docs/FEATURES.md)。

## 技术架构

```
浏览器 ──▶ Worker xn-library (Hono)  ──▶ D1 (SQLite) / R2 (封面、头像)
              ├─ /api/*       REST API（JWT 双 Token）
              ├─ /uploads/*   读取 R2 文件
              └─ 其它路径     Workers Static Assets 托管 frontend/dist（SPA 回退）
           Cron Trigger */10 * * * *   清理过期预约保留期
```

### 前端

- Vue 3.4（Composition API）、Vite 5、Pinia 2、Vue Router 4、Axios、Element Plus 2、TypeScript 5、ECharts 6
- 构建产物 `frontend/dist/` 由 Worker 直接托管，不需要 Nginx 或对象存储

### 后端（`worker/`）

- Cloudflare Workers + **Hono 5**（Web 框架）+ **Zod 4**（参数校验）
- **Drizzle ORM** + **D1**（SQLite，迁移脚本 `worker/migrations/`）
- **R2** 对象存储（上传文件）+ **Cron Triggers**（定时任务）
- Web Crypto 实现 JWT（HS256）与 PBKDF2 密码哈希，零原生依赖
- 接口响应格式（含错误 `{ detail }`）与原 FastAPI 版本保持一致，前端无需修改

## 快速开始

环境要求：Node.js ≥ 20、npm；部署到线上需要 Cloudflare 账号（免费套餐即可）。

```bash
git checkout cloudflare
npm install

# 本地开发（首次自动执行数据库迁移并导入演示数据）
npm run dev          # Worker: http://127.0.0.1:8787   Vite 热更新: http://localhost:5173

# 部署到 Cloudflare
npm run setup        # ① 创建 D1 / R2，写入 database_id，生成 JWT_SECRET（仅需一次）
npm run deploy       # ② 构建前端 → 远程迁移 → 发布 Worker
npm run seed -- --remote   # ③ 可选：导入演示数据
```

测试账号：管理员 `admin / admin123`；普通读者 `user / user123`；高额度读者 `vip / vip123`。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 本地开发：迁移 + 演示数据 + 同时启动 Worker 与 Vite（`-- worker` / `-- web` / `-- --reset`） |
| `npm run build` | 构建前端到 `frontend/dist/` |
| `npm run typecheck` | Worker TypeScript 类型检查 |
| `npm run smoke` | 接口冒烟测试（约 150 项断言，可传入线上地址） |
| `npm run seed` | 迁移 + 导入演示数据（`--local` / `--remote` / `--reset`） |
| `npm run deploy` | 部署到 Cloudflare（`--seed` 导入演示数据，`--no-smoke` 跳过线上冒烟） |
| `npm run logs` | `wrangler tail` 查看线上实时日志 |
| `npm run db:generate` | 修改表结构后生成 D1 迁移脚本 |

### 环境配置

- 运行参数（借期、借阅上限、上传大小等）：`worker/wrangler.jsonc` → `vars`
- 本地密钥：`worker/.dev.vars`（模板 `.dev.vars.example`）
- 线上密钥：`wrangler secret put JWT_SECRET`（`npm run setup` 自动生成）
- Cloudflare 凭据：`wrangler login` 交互登录，或 `worker/.env`（模板 `.env.example`）

详见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)。

## 前端UI规范

- 界面设计遵循 [DESIGN.md](./DESIGN.md)（Apple 风格设计语言）：单一强调色 Action Blue `#0066cc`、SF Pro 字体栈与负字距标题、胶囊形态主操作按钮、白色/羊皮纸画布分区、卡片细边界且不使用阴影。
- 所有 UI 必须使用 `frontend/src/styles/main.css` 中定义的设计令牌（CSS 变量），不得在组件中引入规范之外的颜色与字体。

## 效果图

![](images/homepage01.png)

![](images/Admin01.png)
