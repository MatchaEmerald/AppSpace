# Appspace · iOS 作品馆

纯静态 H5 站点（原生 JS / CSS，无构建步骤，不需要 Node 服务器），由 Docker 里的 nginx 托管，固定端口 **3000**。

数据优先读取后端接口 `/api/apps`（nginx 转发到 `server/`，见下文“与后端联动”）；后端未启动时自动改读项目根目录的 `cloned-ios-apps.json`。截图与录屏来自 `resources/`。

## 目录要求

镜像只打包页面本身（`index.html`、`assets/`），数据与媒体资源在运行时以只读方式挂载，因此需保持如下结构：

```
Appspace/
├── cloned-ios-apps.json   # 作品数据（后端不可用时的兜底）
├── resources/             # 商店截图与演示录屏（体积较大，不打进镜像）
├── server/                # 后端 + 后台（Node 项目，独立启动）
└── frontend/              # 本目录
    ├── Dockerfile
    ├── docker-compose.yml
    ├── nginx.conf.template
    ├── index.html
    ├── assets/
    └── scripts/           # 数据整理脚本，不进镜像
```

## 使用 Docker Compose 启动（推荐）

前置条件：已安装 Docker（Windows / macOS 使用 Docker Desktop）。

```bash
cd frontend
docker-compose up -d --build
```

如果之前运行过旧版容器 `appspace-web`，先执行 `docker rm -f appspace-web` 释放 3000 端口。

启动后访问：<http://localhost:3000/>

这台服务器上的 Docker 没有 Compose 插件。`docker compose`（中间是空格）会被 Docker 本体解析，于是出现 `unknown shorthand flag: 'd' in -d`。请使用带连字符的 `docker-compose`。

若提示 `docker-compose: command not found`，安装独立的 Compose 后再执行上面的命令。国内直连 GitHub 很慢，这里通过加速代理下载（约 60MB）：

```bash
sudo curl -fL --progress-bar "https://gh-proxy.com/https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-linux-$(uname -m)" -o /usr/local/bin/docker-compose
sudo chmod +x /usr/local/bin/docker-compose
docker-compose version
```

代理不可用时，把 `https://gh-proxy.com/` 换成 `https://ghfast.top/` 再试。也可以改用阿里云镜像源安装 Compose 插件（安装后命令是 `docker compose`，中间为空格）：

```bash
# CentOS / Alibaba Cloud Linux
sudo yum-config-manager --add-repo https://mirrors.aliyun.com/docker-ce/linux/centos/docker-ce.repo
sudo yum install -y docker-compose-plugin

# Ubuntu / Debian（需已按阿里云文档配置 docker-ce 源）
sudo apt-get update && sudo apt-get install -y docker-compose-plugin
```

常用命令：

```bash
docker-compose logs -f      # 查看日志
docker-compose ps           # 查看状态（含健康检查结果）
docker-compose restart      # 重启
docker-compose down         # 停止并移除容器
```

### 一键更新（拉取代码并重启）

`deploy.sh` 会依次执行 `git pull`、重建并重启容器，然后检查首页、静态数据和后端接口是否可访问。首次在服务器上把它装成全局命令：

```bash
chmod +x /home/AppSpace/frontend/deploy.sh
sudo ln -sf /home/AppSpace/frontend/deploy.sh /usr/local/bin/res-restart
```

之后在任意目录执行 `res-restart` 即可。

修改了 `frontend/` 下的页面代码后，需要重新构建：`docker-compose up -d --build`。
更新 `resources/` 或 `cloned-ios-apps.json` 不需要重建，刷新页面即可。

## 使用 docker 命令启动

```bash
cd frontend
docker build -t appspace-frontend .
```

macOS / Linux：

```bash
docker run -d --name appspace-frontend -p 3000:3000 \
  --add-host host.docker.internal:host-gateway \
  -v "$(pwd)/../resources:/usr/share/nginx/html/resources:ro" \
  -v "$(pwd)/../cloned-ios-apps.json:/usr/share/nginx/html/cloned-ios-apps.json:ro" \
  --restart unless-stopped \
  appspace-frontend
```

Windows PowerShell：

```powershell
docker run -d --name appspace-frontend -p 3000:3000 `
  -v "${PWD}\..\resources:/usr/share/nginx/html/resources:ro" `
  -v "${PWD}\..\cloned-ios-apps.json:/usr/share/nginx/html/cloned-ios-apps.json:ro" `
  --restart unless-stopped `
  appspace-frontend
```

停止并删除：`docker rm -f appspace-frontend`

## 更换对外端口

容器内固定监听 3000，页面在根路径。若宿主机 3000 已被占用，只改映射的左侧端口，例如在 `docker-compose.yml` 中改为 `"8000:3000"`，然后访问 <http://localhost:8000/>。

## 与后端联动

后端在宿主机上单独启动（项目根目录执行 `node server/index.js`，默认端口 3001，后台地址 `http://服务器:3001/admin/`）。nginx 只把公开接口 `/api/apps` 转发到环境变量 `API_UPSTREAM`，默认 `http://host.docker.internal:3001`，即宿主机的 3001 端口；后台和管理接口不经过前台暴露。

- 后端端口或地址不同：修改 `docker-compose.yml` 中的 `API_UPSTREAM` 后执行 `docker-compose up -d`。
- 不部署后端：无需任何改动，接口返回 502 时页面自动改读 `cloned-ios-apps.json`。

## 图片走 OSS / CDN（可选）

如果把 `resources/` 上传到对象存储，可在 `index.html` 中修改配置，页面会从该地址加载图片和视频：

```html
<script>window.APPSPACE_CONFIG = { assetBase: "https://your-bucket.oss-cn-hangzhou.aliyuncs.com/", ossResize: true };</script>
```

- `assetBase`：资源前缀，留空表示使用本服务器。数据里的路径形如 `resources/xxx/01.webp`，因此存储桶中需保留 `resources/` 这一层目录。
- `ossResize`：是否追加阿里云 OSS 的 `x-oss-process` 参数，按显示尺寸获取缩略图。

此时容器内可以不挂载 `resources/`，只挂载 `cloned-ios-apps.json`。

## 常见问题

- **页面提示无法读取数据**：检查 `cloned-ios-apps.json` 是否存在于项目根目录。若挂载前文件不存在，Docker 会在宿主机创建同名空目录，需删除该目录后放回文件再启动。
- **图片或视频 404**：确认 `resources/` 已正确挂载，可执行 `docker exec appspace-frontend ls /usr/share/nginx/html/resources` 检查。
- **后台改了数据前台不变**：执行 `curl -i http://localhost:3000/api/apps`，返回 502 说明 nginx 连不上后端，检查后端是否已启动、`API_UPSTREAM` 是否正确，以及云服务器安全组 / 防火墙是否拦截了容器访问宿主机 3001 端口。
- **Windows 上挂载很慢或看不到文件**：在 Docker Desktop 的 Settings → Resources → File sharing 中允许访问项目所在磁盘。
