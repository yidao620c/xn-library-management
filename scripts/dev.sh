#!/usr/bin/env bash
# =============================================================================
# 本地开发：初始化本地 D1（迁移 + 演示数据）后启动开发服务器
#
# 用法：
#   npm run dev              # 同时启动 Worker（API，:8787）与 Vite（前端热更新，:5173）
#   npm run dev -- worker    # 只启动 Worker，并托管已构建的前端 → http://127.0.0.1:8787
#   npm run dev -- web       # 只启动 Vite（API 代理到 :8787，需 Worker 已在运行）
#   npm run dev -- --reset   # 启动前清空本地 D1 并重新导入演示数据
#
# 本地数据保存在 worker/.wrangler/state（已被 .gitignore 忽略），与线上完全隔离。
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="all"
RESET=0
for arg in "$@"; do
  case "$arg" in
    all|worker|web) MODE="$arg" ;;
    --reset) RESET=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（支持 all | worker | web | --reset）" >&2; exit 1 ;;
  esac
done

# 依赖：npm workspaces（根 node_modules 同时包含 worker 与 frontend 依赖）
if [ ! -d node_modules ] || [ ! -d node_modules/wrangler ] || [ ! -d node_modules/vite ]; then
  echo "→ 安装依赖（npm install）"
  npm install --silent
fi

# 本地密钥：首次运行时从模板生成 worker/.dev.vars
if [ ! -f worker/.dev.vars ]; then
  cp worker/.dev.vars.example worker/.dev.vars
  echo "→ 已生成 worker/.dev.vars（本地 JWT_SECRET，可按需修改）"
fi

if [ "$MODE" != "web" ]; then
  if [ "$RESET" = 1 ]; then
    bash scripts/seed.sh --reset
  else
    bash scripts/seed.sh --local
  fi
fi

case "$MODE" in
  all)
    echo "→ 启动 Worker（http://127.0.0.1:8787）+ Vite（http://localhost:5173）"
    npx concurrently -k -n worker,web -c blue,green \
      "npm run dev -w xn-library-worker" \
      "npm run dev -w library-frontend"
    ;;
  worker)
    if [ ! -f frontend/dist/index.html ]; then
      echo "→ 构建前端（frontend/dist 不存在）"
      npm run build --silent
    fi
    echo "→ 启动 Worker：http://127.0.0.1:8787（前端改动需重新 npm run build）"
    npm run dev -w xn-library-worker
    ;;
  web)
    echo "→ 启动 Vite：http://localhost:5173（/api 代理到 http://127.0.0.1:8787）"
    npm run dev -w library-frontend
    ;;
esac
