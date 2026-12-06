#!/usr/bin/env bash
# res-web：更新代码、重新构建并重启前端。FRONTEND_PORT 与 Compose 的宿主机端口一致。
set -euo pipefail

FRONTEND_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_DIR="$(dirname "$FRONTEND_DIR")"
PORT="${FRONTEND_PORT:-3000}"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }
[[ $# == 0 ]] || fail "用法：res-web"

if command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
elif docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
else
  fail "未找到 docker-compose 或 docker compose，安装方法见 frontend/README.md"
fi

step "拉取最新代码：$REPO_DIR"
cd "$REPO_DIR"
git pull --ff-only || fail "git pull 失败（本地可能有未提交的改动或分叉），请手动处理后重试"
git log -1 --format='当前版本：%h %s（%cr）'

step "重建并重启前端容器"
cd "$FRONTEND_DIR"
"${COMPOSE[@]}" up -d --build --force-recreate --no-deps frontend

step "等待服务就绪：http://localhost:$PORT/"
for _ in $(seq 1 20); do
  code="$(curl --noproxy '*' -s --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)"
  [ "$code" = "200" ] && break
  sleep 1
done
if [ "${code:-}" != "200" ]; then
  "${COMPOSE[@]}" logs --tail 30 frontend
  fail "首页没有返回 200（最后一次状态码：${code:-无响应}），请查看上面的日志"
fi

printf '前端已重启，首页返回 HTTP 200（端口 %s）。\n' "$PORT"
