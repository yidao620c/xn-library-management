#!/usr/bin/env bash
# =============================================================================
# 部署到 Cloudflare Workers（生产环境）
#   1. 检查鉴权、D1 database_id、JWT_SECRET 密钥
#   2. 构建前端（frontend/dist → Workers Static Assets）
#   3. 执行远程 D1 迁移（wrangler d1 migrations apply --remote）
#   4. 首次部署可选导入演示数据（--seed）
#   5. wrangler deploy，随后对线上地址跑一遍冒烟测试（会创建并清理测试数据）
#
# 用法：npm run deploy -- [--skip-build] [--skip-migrate] [--seed] [--no-smoke]
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/worker"

SKIP_BUILD=0; SKIP_MIGRATE=0; DO_SEED=0; DO_SMOKE=1
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --skip-migrate) SKIP_MIGRATE=1 ;;
    --seed) DO_SEED=1 ;;
    --no-smoke) DO_SMOKE=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg" >&2; exit 1 ;;
  esac
done

# 运行 wrangler，过滤 npm notice，但保留 wrangler 自身的退出码
wr() { npx wrangler "$@" 2>&1 | grep -v "^npm notice"; return "${PIPESTATUS[0]}"; }

if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

echo "== 1/5 部署前检查 =="
if ! npx wrangler whoami >/dev/null 2>&1; then
  echo "✘ 未能通过 Cloudflare 鉴权：请先 npx wrangler login，或在 worker/.env 中配置 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN" >&2
  exit 1
fi
if grep -qE '"database_id": *"0{8}-' wrangler.jsonc; then
  echo "✘ worker/wrangler.jsonc 中的 database_id 仍为占位值，请先执行：npm run setup" >&2
  exit 1
fi
if ! wr secret list --json | grep -q '"JWT_SECRET"'; then
  echo "✘ Worker 尚未设置 JWT_SECRET 密钥，请先执行：npm run setup（或 npx wrangler secret put JWT_SECRET）" >&2
  exit 1
fi
echo "  ✓ 鉴权、D1、JWT_SECRET 均已就绪"

echo "== 2/5 构建前端 =="
if [ "$SKIP_BUILD" = 1 ]; then
  echo "  已跳过（--skip-build）"
else
  (cd "$ROOT" && npm run build --silent)
  echo "  ✓ frontend/dist 已更新"
fi

echo "== 3/5 执行远程数据库迁移 =="
if [ "$SKIP_MIGRATE" = 1 ]; then
  echo "  已跳过（--skip-migrate）"
else
  mig_out=$(wr d1 migrations apply DB --remote)
  echo "$mig_out" | grep -vE "^\s*[│┌└├]" | sed 's/^/  /' || true
  echo "  ✓ 迁移已应用"
fi

echo "== 4/5 演示数据 =="
count=$(wr d1 execute DB --remote --json --command "select count(*) as n from users" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s)[0].results[0].n))}catch{process.stdout.write("0")}})')
if [ "$count" != "0" ]; then
  echo "  线上已有 $count 个用户，跳过"
else
  if [ "$DO_SEED" = 1 ]; then
    [ -f scripts/seed.sql ] || npm run seed:generate --silent
    wr d1 execute DB --remote --file scripts/seed.sql | grep -E "commands executed|rror"
    echo "  ✓ 演示数据已导入（admin/admin123、user/user123、vip/vip123）"
  else
    echo "  线上数据库为空：未导入演示数据。如需导入请执行 npm run seed -- --remote（或部署时加 --seed）"
  fi
fi

echo "== 5/5 部署 Worker =="
out=$(wr deploy)
echo "$out" | grep -vE "^\s*$" | grep -vE "Total Upload|Worker Startup|Unbound|No bindings" | sed 's/^/  /'
url=$(echo "$out" | grep -oE "https://[A-Za-z0-9.-]+\.(workers\.dev|[a-z]+)(/[^ ]*)?" | head -n1)
url="${url%/}"

if [ -z "$url" ]; then
  echo "  ⚠ 未能从输出中解析线上地址，请手动运行：npm run smoke -- https://你的域名"
  exit 0
fi
echo "  ✓ 部署完成：$url"

if [ "$DO_SMOKE" = 1 ]; then
  echo "== 冒烟测试（$url，会创建并清理测试数据）=="
  if [ -t 0 ]; then
    read -r -p "  对线上环境运行冒烟测试？[Y/n] " ans
    case "$ans" in n|N) echo "  已跳过"; exit 0;; esac
  fi
  (cd "$ROOT" && SMOKE_BASE_URL="$url" node worker/scripts/smoke.mjs)
fi
