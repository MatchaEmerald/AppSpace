#!/usr/bin/env bash
# 拉取远程仓库最新代码，并重建、重启前端 Docker 容器。可在任意目录执行。
#
# 安装为全局命令（服务器上执行一次，路径按实际项目位置调整）：
#   chmod +x /home/AppSpace/frontend/deploy.sh
#   sudo ln -sf /home/AppSpace/frontend/deploy.sh /usr/local/bin/res-restart
# 之后任意目录执行：res-restart
#
# 环境变量：FRONTEND_PORT（宿主机端口，默认 3000，需与 docker-compose.yml 一致）
set -euo pipefail

FRONTEND_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_DIR="$(dirname "$FRONTEND_DIR")"
PORT="${FRONTEND_PORT:-3000}"
CONTAINER="appspace-frontend"
LEGACY_CONTAINER="appspace-web"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[警告]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }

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

step "检查数据与素材"
[ -f cloned-ios-apps.json ] || fail "缺少 $REPO_DIR/cloned-ios-apps.json（若是同名目录，请删除后放回文件）"
[ -d resources ] || warn "缺少 $REPO_DIR/resources/，图片和视频将无法显示（该目录不在 git 中，需单独上传）"

if docker ps -a --format '{{.Names}}' | grep -qx "$LEGACY_CONTAINER"; then
  step "删除旧版容器 $LEGACY_CONTAINER"
  docker rm -f "$LEGACY_CONTAINER" >/dev/null
fi

step "重建并重启前端容器"
cd "$FRONTEND_DIR"
"${COMPOSE[@]}" up -d --build --remove-orphans
docker image prune -f >/dev/null

step "等待服务就绪：http://localhost:$PORT/"
for _ in $(seq 1 20); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/" || true)"
  [ "$code" = "200" ] && break
  sleep 1
done
if [ "${code:-}" != "200" ]; then
  "${COMPOSE[@]}" logs --tail 30
  fail "首页没有返回 200（最后一次状态码：${code:-无响应}），请查看上面的日志"
fi

data="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/cloned-ios-apps.json" || true)"
api="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/api/apps" || true)"
echo "首页 200 · 静态数据 $data · 后端接口 $api"
[ "$data" = "200" ] || warn "静态数据不可访问，检查 cloned-ios-apps.json 挂载"
[ "$api" = "200" ] || warn "后端接口不可用，页面将使用静态 JSON（未启动后端时属正常）"

printf '\n\033[1;32m部署完成\033[0m：http://服务器IP:%s/\n' "$PORT"
