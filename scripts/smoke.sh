#!/usr/bin/env bash
# =============================================================================
# 运行接口冒烟测试（worker/scripts/smoke.mjs，约 150 项断言，覆盖认证、检索、借阅、预约、
# 违约金、荐购、消息、个人中心、管理后台、上传等全部接口）
#
# 用法：
#   npm run smoke                      # 本地 Worker（http://127.0.0.1:8787，需已 npm run dev）
#   npm run smoke -- https://library.example.com   # 指定环境（线上会先确认）
#   SMOKE_BASE_URL=https://... npm run smoke
#
# 注意：测试会注册新用户、创建测试图书/评论/消息，并在结束时清理可删除的数据；
#       每次运行需要一个“存在逾期记录”的普通读者账号（演示数据中的 user）。
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="${1:-${SMOKE_BASE_URL:-http://127.0.0.1:8787}}"
BASE="${BASE%/}"

case "$BASE" in
  http://127.0.0.1*|http://localhost*|http://\[::1\]*) ;;
  *)
    if [ -t 0 ]; then
      read -r -p "将在非本地环境 $BASE 创建测试数据，确认继续？[y/N] " ans
      case "$ans" in y|Y|yes) ;; *) echo "已取消"; exit 1;; esac
    fi
    ;;
esac

SMOKE_BASE_URL="$BASE" node "$ROOT/worker/scripts/smoke.mjs"
