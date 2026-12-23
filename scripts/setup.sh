#!/usr/bin/env bash
# =============================================================================
# 一次性初始化 Cloudflare 资源（部署前执行）
#   1. 检查 Cloudflare 登录状态（wrangler login 或 worker/.env 中的 API Token）
#   2. 创建 D1 数据库 xn-library-db（已存在则复用），并把 database_id 写入 worker/wrangler.jsonc
#   3. 创建 R2 存储桶 xn-library-uploads（已存在则复用）
#   4. 设置 Worker 密钥 JWT_SECRET（已存在则跳过）
#
# 用法：npm run setup   或   bash scripts/setup.sh
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/worker"

# 读取 worker/.env（CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN），wrangler 本身也会自动读取
if [ -f .env ]; then
  set -a; . ./.env; set +a
  echo "→ 已加载 worker/.env"
fi

D1_NAME=$(grep -oE '"database_name": *"[^"]+"' wrangler.jsonc | head -n1 | sed -E 's/.*"([^"]+)"$/\1/')
R2_NAME=$(grep -oE '"bucket_name": *"[^"]+"' wrangler.jsonc | head -n1 | sed -E 's/.*"([^"]+)"$/\1/')

# 打印除 npm notice 之外的 wrangler 输出
wr() { npx wrangler "$@" 2>&1 | grep -v "^npm notice" || true; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "缺少命令：$1" >&2; exit 1; }; }
need node; need npx

echo "== 1/4 检查 Cloudflare 登录状态 =="
if ! npx wrangler whoami >/dev/null 2>&1; then
  cat >&2 <<'EOF'
✘ 未能通过 Cloudflare 鉴权。请任选其一：
  1) 交互登录：            npx wrangler login
  2) 使用 API Token：      cp worker/.env.example worker/.env 并填写 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN
EOF
  exit 1
fi
npx wrangler whoami 2>&1 | grep -E "logged in|Account Name|│" | head -n 4

echo "== 2/4 创建 D1 数据库：$D1_NAME =="
db_id=$(wr d1 list --json | node -e '
  let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const name=process.argv[1];
    try{const hit=JSON.parse(s).find(d=>d.name===name);if(hit)process.stdout.write(hit.uuid);}catch{}
  })' "$D1_NAME")
if [ -n "$db_id" ]; then
  echo "  已存在，复用 database_id=$db_id"
else
  wr d1 create "$D1_NAME"
  db_id=$(wr d1 list --json | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
      const name=process.argv[1];
      try{const hit=JSON.parse(s).find(d=>d.name===name);if(hit)process.stdout.write(hit.uuid);}catch{}
    })' "$D1_NAME")
  [ -n "$db_id" ] || { echo "✘ 未能获取 D1 database_id，请手动执行 npx wrangler d1 create $D1_NAME 并填写到 worker/wrangler.jsonc" >&2; exit 1; }
fi
# 写入 wrangler.jsonc（macOS/Linux 通用：sed -i.bak）
sed -i.bak -E "s/(\"database_id\": *\")[^\"]*/\1$db_id/" wrangler.jsonc && rm -f wrangler.jsonc.bak
echo "  ✓ 已写入 worker/wrangler.jsonc"

echo "== 3/4 创建 R2 存储桶：$R2_NAME =="
if wr r2 bucket list --json | node -e '
  let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const name=process.argv[1];
    try{process.exit(JSON.parse(s).some(b=>b.name===name)?0:1)}catch{process.exit(1)}
  })' "$R2_NAME"; then
  echo "  已存在，复用"
else
  wr r2 bucket create "$R2_NAME"
fi
echo "  ✓ R2 存储桶就绪（桶为私有，文件通过 Worker 的 /uploads/* 读取）"

echo "== 4/4 设置 Worker 密钥 JWT_SECRET =="
if wr secret list --json 2>/dev/null | grep -q '"JWT_SECRET"'; then
  echo "  JWT_SECRET 已存在，跳过（如需轮换：npx wrangler secret put JWT_SECRET）"
else
  secret=$(openssl rand -base64 32)
  printf '%s' "$secret" | npx wrangler secret put JWT_SECRET 2>&1 | grep -v "^npm notice" || true
  echo "  ✓ 已生成随机 JWT_SECRET 并写入 Worker 密钥（本地开发请把同一个值填入 worker/.dev.vars，或使用任意本地密钥）"
fi

cat <<EOF

✓ Cloudflare 资源初始化完成。下一步：
  npm run deploy          # 构建前端 → 远程迁移数据库 → 部署 Worker（可选导入演示数据）
EOF
