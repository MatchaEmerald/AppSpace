#!/usr/bin/env bash
# res-api [--build]：按宿主机的 TCP 端口找到已有 Compose 后端。
set -euo pipefail

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --build ) ]] || fail "用法：res-api [--build]"
repo=$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")
port=${BACKEND_PORT:-3001}
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || fail "BACKEND_PORT 应为 1 至 65535 的端口号"

# 已停止容器保留 HostConfig 中的绑定；运行容器的 Ports 还包含动态分配的实际端口。
ids=$(docker ps --all --filter label=com.docker.compose.project --filter label=com.docker.compose.service \
  --format '{{if ne (lower (.Label "com.docker.compose.oneoff")) "true"}}{{.ID}}{{end}}')
bindings='{{range $key, $bindings := .NetworkSettings.Ports}}{{range $bindings}}{{println $key .HostPort .HostIp}}{{end}}{{end}}{{range $key, $bindings := .HostConfig.PortBindings}}{{range $bindings}}{{println $key .HostPort .HostIp}}{{end}}{{end}}'
target=''
for id in $ids; do
  ports=$(docker inspect --format "$bindings" "$id")
  while read -r container_port published ip; do
    [[ $container_port == */tcp && $published == "$port" ]] || continue
    [[ -z $target ]] || fail "多个 Compose 容器映射了宿主机端口 $port（$target、$id），请核对 docker ps -a 和 BACKEND_PORT。"
    target=$id
    host=${ip:-127.0.0.1}
    break
  done <<< "$ports"
done
[[ -n $target ]] || fail "没有找到映射宿主机 TCP $port 的 Compose 容器。请用 docker ps -a 核对发布端口，可通过 BACKEND_PORT 指定。"

label() { docker inspect --format "{{index .Config.Labels \"com.docker.compose.$1\"}}" "$target"; }
project=$(label project)
service=$(label service)
printf '后端目标：%s / %s（宿主机端口 %s，容器 %s）\n' "$project" "$service" "$port" "$target"
git -C "$repo" pull --ff-only

if [[ $# == 0 ]]; then
  docker restart "$target"
else
  if command -v docker-compose >/dev/null 2>&1; then
    compose=(docker-compose)
  elif docker compose version >/dev/null 2>&1; then
    compose=(docker compose)
  else
    fail "重建需要 Docker Compose"
  fi
  workdir=$(label project.working_dir)
  configs=$(label project.config_files)
  [[ -d $workdir && -n $configs && $configs != '<no value>' ]] || fail "无法从容器标签定位原 Compose 配置，请在原 Compose 项目目录重建 $service。"
  cd "$workdir"
  compose+=(--project-directory "$workdir" -p "$project")
  IFS=, read -ra files <<< "$configs"
  for file in "${files[@]}"; do
    [[ -f $file ]] || fail "找不到 Compose 文件：$file"
    compose+=(-f "$file")
  done
  env_files=$(label project.environment_file)
  if [[ -n $env_files && $env_files != '<no value>' ]]; then
    IFS=, read -ra files <<< "$env_files"
    for file in "${files[@]}"; do compose+=(--env-file "$file"); done
  fi
  "${compose[@]}" up -d --build --force-recreate --no-deps "$service"
fi

case "$host" in
  0.0.0.0) host=127.0.0.1 ;;
  ::) host='[::1]' ;;
  *:*) host="[$host]" ;;
esac
local_url="http://$host:$port/api/stats"
for _ in {1..20}; do
  code=$(curl --noproxy '*' -s --max-time 3 -o /dev/null -w '%{http_code}' "$local_url" || true)
  [[ $code == 200 ]] && break
  sleep 1
done
[[ $code == 200 ]] || fail "$local_url 未就绪（HTTP $code），请检查 $project / $service 的容器日志。"
printf '后端已重启，%s 返回 HTTP 200。\n' "$local_url"
public_url=${API_CHECK_URL:-https://lpbadmin.hukess.top/api/stats}
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$public_url" || true)
if [[ $code == 200 ]]; then
  printf '%s 返回 HTTP 200。\n' "$public_url"
else
  printf '警告：本地后端已就绪，但 %s 返回 HTTP %s，请检查域名和反向代理。\n' "$public_url" "$code" >&2
fi
