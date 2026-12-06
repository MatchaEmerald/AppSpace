#!/usr/bin/env bash
# res-web：在现有的前端 Compose 项目中更新服务，验证本机及公网首页。
set -euo pipefail

FRONTEND_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_DIR="$(dirname "$FRONTEND_DIR")"

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }
[[ $# == 0 ]] || fail "用法：res-web"
if [[ -n ${FRONTEND_PORT:-} ]]; then
  [[ $FRONTEND_PORT =~ ^[1-9][0-9]{0,4}$ ]] && (( FRONTEND_PORT <= 65535 )) || fail "FRONTEND_PORT 应为 1 至 65535 的端口号"
fi

if command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
elif docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
else
  fail "未找到 docker-compose 或 docker compose，安装方法见 frontend/README.md"
fi

cd "$REPO_DIR"
step "正在通过 HTTP/1.1 拉取前端最新代码（$REPO_DIR）…"
git -c http.version=HTTP/1.1 pull --ff-only || fail "拉取失败，请根据上方 Git 错误处理后重试"
git log -1 --format='当前版本：%h %s（%cr）'

step "重建并重启前端容器"
cd "$FRONTEND_DIR"
"${COMPOSE[@]}" up -d --build --force-recreate --no-deps frontend

published=$("${COMPOSE[@]}" port frontend 3000)
published=${published%%$'\n'*}
[[ -n $published ]] || fail "未找到前端容器 3000 端口对应的宿主机地址"
case "$published" in
  0.0.0.0:*) published="127.0.0.1:${published##*:}" ;;
  '[::]:'*|:::*) published="[::1]:${published##*:}" ;;
esac
local_url="http://$published/"
step "等待前端首页就绪：$local_url"
for _ in $(seq 1 20); do
  code="$(curl --noproxy '*' -s --max-time 3 -o /dev/null -w '%{http_code}' "$local_url" || true)"
  [ "$code" = "200" ] && break
  sleep 1
done
if [ "${code:-}" != "200" ]; then
  "${COMPOSE[@]}" logs --tail 30 frontend
  fail "首页没有返回 200（最后一次状态码：${code:-无响应}），请查看上面的日志"
fi

printf '前端已就绪，%s 返回 HTTP 200。\n' "$local_url"
public_url=${FRONTEND_CHECK_URL:-https://lpbing.hukess.top/}
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$public_url" || true)
if [[ $code == 200 ]]; then
  printf '公网首页已就绪：%s 返回 HTTP 200。\n' "$public_url"
else
  printf '警告：%s 返回 HTTP %s，请检查前端域名的反向代理。\n' "$public_url" "$code" >&2
fi
