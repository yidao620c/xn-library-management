#!/usr/bin/env bash
# =============================================================================
# 数据库初始化脚本：执行 D1 迁移；库为空时导入演示数据
#
# 用法：
#   scripts/seed.sh              # 本地（wrangler dev 使用的 .wrangler/state）
#   scripts/seed.sh --reset      # 本地：清空本地 D1 状态后重建（开发调试用）
#   scripts/seed.sh --remote     # 线上 Cloudflare D1（需已 wrangler login / 设置 CLOUDFLARE_API_TOKEN）
#   scripts/seed.sh --remote --reset   # 线上：删表重建后导入演示数据（危险！仅在首次部署时使用）
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/worker"

MODE="local"
RESET=0
for arg in "$@"; do
  case "$arg" in
    --local) MODE="local" ;;
    --remote) MODE="remote" ;;
    --reset) RESET=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（支持 --local / --remote / --reset）" >&2; exit 1 ;;
  esac
done
FLAG="--$MODE"

if [ "$MODE" = "local" ] && [ "$RESET" = 1 ]; then
  echo "→ 清空本地 D1 状态（.wrangler/state/v3/d1）"
  rm -rf .wrangler/state/v3/d1
fi

if [ "$MODE" = "remote" ]; then
  echo "→ 目标：线上 D1 数据库（${FLAG}）"
  if [ "$RESET" = 1 ]; then
    read -r -p "将删除线上全部表并重新导入演示数据，确认继续？输入 yes 继续：" ans
    [ "$ans" = "yes" ] || { echo "已取消"; exit 1; }
    npx wrangler d1 execute DB "$FLAG" --yes \
      --command "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '_cf_%'" --json \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const r of JSON.parse(s)[0].results)console.log(`drop table if exists \`${r.name}\`;`)})' \
      | npx wrangler d1 execute DB "$FLAG" --yes --file=/dev/stdin
  fi
fi

echo "→ 执行数据库迁移（${MODE}）"
npx wrangler d1 migrations apply DB "$FLAG"

# 判断是否已有数据：users 表有记录则跳过演示数据
count=$(npx wrangler d1 execute DB "$FLAG" --json --command "select count(*) as n from users" 2>/dev/null \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s)[0].results[0].n))}catch{process.stdout.write("0")}})')

if [ "$count" != "0" ]; then
  echo "✓ 数据库已有 ${count} 个用户，跳过演示数据导入（如需重建请加 --reset）"
else
  if [ ! -f scripts/seed.sql ]; then
    echo "→ 生成演示数据 SQL（scripts/seed.sql）"
    npm run seed:generate --silent
  fi
  echo "→ 导入演示数据（${MODE}）"
  # wrangler 会为每条语句打印一段 JSON，这里只保留结果摘要行
  npx wrangler d1 execute DB "$FLAG" --file scripts/seed.sql | grep -E "commands executed|rror" | tail -n 3
  echo "✓ 演示数据已导入：admin/admin123（管理员）、user/user123（读者）、vip/vip123（VIP）"
fi
