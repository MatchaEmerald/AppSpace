#!/usr/bin/env bash
# res-api：首次创建后端服务，之后用同一命令更新并重启。
set -euo pipefail

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --build ) ]] || fail "用法：res-api"
repo=$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")
export BACKEND_PORT=${BACKEND_PORT:-3001}
[[ $BACKEND_PORT =~ ^[1-9][0-9]{0,4}$ ]] && (( BACKEND_PORT <= 65535 )) || fail "BACKEND_PORT 应为 1 至 65535 的端口号"

if command -v docker-compose >/dev/null 2>&1; then
  compose=(docker-compose)
elif docker compose version >/dev/null 2>&1; then
  compose=(docker compose)
else
  fail "未找到 Docker Compose，安装方法见 frontend/README.md"
fi

cd "$repo"
printf '正在通过 HTTP/1.1 拉取后端最新代码（%s）…\n' "$repo"
git -c http.version=HTTP/1.1 pull --ff-only
git log -1 --format='当前版本：%h %s（%cr）'
[[ -f cloned-ios-apps.json ]] || fail "缺少初始数据文件 $repo/cloned-ios-apps.json"
mkdir -p data resources
if [[ ! -e .env ]]; then
  (
    tmp_env=$(mktemp .env.init.XXXXXXXX)
    trap 'rm -f -- "$tmp_env"' EXIT
    password=$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')
    printf 'ADMIN_PASSWORD=%s\n' "$password" > "$tmp_env"
    # 用硬链接一次性发布配置，并保留其他部署进程可能已创建的 .env。
    if ln -T "$tmp_env" .env; then
      printf '已生成后台登录密码，保存在 %s/.env 的 ADMIN_PASSWORD。\n' "$repo"
    elif [[ ! -f .env ]]; then
      fail "无法创建 $repo/.env"
    fi
  )
fi
[[ -f .env && -r .env ]] || fail "后端需要可读取的配置文件 $repo/.env"

# 让容器以部署账号的 UID/GID 读配置、写入宿主机的 SQLite 目录。
APPSPACE_UID=$(id -u)
APPSPACE_GID=$(id -g)
export APPSPACE_UID APPSPACE_GID
cd "$repo/server"
compose+=(-p appspace-api -f docker-compose.yml)
if [[ -n ${APPSPACE_NODE_IMAGE:-} ]]; then
  "${compose[@]}" build api
elif ! "${compose[@]}" build api; then
  export APPSPACE_NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim
  printf '默认源构建失败，改用 %s 重试。\n' "$APPSPACE_NODE_IMAGE" >&2
  "${compose[@]}" build api || fail "后端镜像构建失败。请查看上方构建日志；若基础镜像仍无法拉取，可通过 APPSPACE_NODE_IMAGE 指定服务器可访问的等价 Node 24 镜像。"
fi
"${compose[@]}" up -d --no-build --force-recreate --no-deps api

local_url="http://127.0.0.1:$BACKEND_PORT/api/stats"
for _ in {1..20}; do
  code=$(curl --noproxy '*' -s --max-time 3 -o /dev/null -w '%{http_code}' "$local_url" || true)
  [[ $code == 200 ]] && break
  sleep 1
done
if [[ $code != 200 ]]; then
  "${compose[@]}" logs --tail 30 api
  fail "$local_url 未就绪（HTTP $code）"
fi
printf '本机后端已就绪：%s 返回 HTTP 200。\n' "$local_url"
public_url=${API_CHECK_URL:-https://appservice.lpbing.top/api/stats}
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$public_url" || true)
if [[ $code == 200 ]]; then
  printf '公网接口已就绪：%s 返回 HTTP 200。\n' "$public_url"
else
  printf '警告：%s 返回 HTTP %s，请检查后端域名的反向代理是否指向本服务（宿主机端口 %s）。\n' "$public_url" "$code" "$BACKEND_PORT" >&2
fi
