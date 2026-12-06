# Appspace · iOS 作品馆

纯静态 H5 站点（原生 JS / CSS，无构建步骤，不需要 Node 服务器），由 Docker 里的 nginx 托管，固定端口 **3000**。

作品数据全部来自后端接口（nginx 转发到 `server/`，见下文“与后端联动”），需要先启动后端。截图与录屏来自 `resources/` 或 OSS。

## 目录要求

镜像只打包页面本身（`index.html`、`assets/`），媒体资源在运行时以只读方式挂载，因此需保持如下结构：

```
Appspace/
├── cloned-ios-apps.json   # 作品初始数据，后端数据库为空时自动导入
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

`deploy.sh` 会依次执行 `git pull`、重建并重启容器，然后检查首页和后端接口是否可访问。首次在服务器上把它装成全局命令：

```bash
chmod +x /home/AppSpace/frontend/deploy.sh
sudo ln -sf /home/AppSpace/frontend/deploy.sh /usr/local/bin/res-restart
```

之后在任意目录执行 `res-restart` 即可。

修改了 `frontend/` 下的页面代码后，需要重新构建：`docker-compose up -d --build`。
更新 `resources/` 或在后台修改作品不需要重建，刷新页面即可。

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
  --restart unless-stopped \
  appspace-frontend
```

Windows PowerShell：

```powershell
docker run -d --name appspace-frontend -p 3000:3000 `
  -v "${PWD}\..\resources:/usr/share/nginx/html/resources:ro" `
  --restart unless-stopped `
  appspace-frontend
```

停止并删除：`docker rm -f appspace-frontend`

## 更换对外端口

容器内固定监听 3000，页面在根路径。若宿主机 3000 已被占用，只改映射的左侧端口，例如在 `docker-compose.yml` 中改为 `"8000:3000"`，然后访问 <http://localhost:8000/>。

## 与后端联动

后端在宿主机上单独启动（项目根目录执行 `node server/index.js`，默认端口 3001，后台地址 `http://服务器:3001/admin/`）。nginx 只把下面的公开接口转发到环境变量 `API_UPSTREAM`，默认 `http://host.docker.internal:3001`，即宿主机的 3001 端口；登录和管理接口不经过前台暴露，且只放行 GET。

| 页面区块 | 接口 | 请求时机 | 返回 |
|---|---|---|---|
| 首屏统计、滚动字幕、页脚 | `GET /api/stats` | 打开页面 | 作品数、视频数、截图数、各技术栈数量、更新时间 |
| 首屏大图墙 | `GET /api/home/wall` | 打开页面 | 每日挑选的 24 张截图路径（只有路径） |
| 今日精选 | `GET /api/home/spotlight` | 滚动到该区块 | 5 个作品：名称、图标、分类、一句话介绍、概述、录屏、前 3 张截图（每日自动选取） |
| 演示影院 | `GET /api/home/reel` | 滚动到该区块附近 | 后台选入影院且已上架的作品，按全库展示顺序返回，以及全部已上架录屏数 |
| 作品墙、索引 | `GET /api/apps?media=&tech=&q=&sort=&page=&size=&shots=` | 滚动到该区块附近；作品墙每页 20 条、滚到底再取下一页 | 分页列表（卡片所需字段）、总数、各技术栈数量 |
| 作品详情 | `GET /api/apps/:folder`（附带作品墙当前的筛选参数） | 打开详情 | 完整作品信息，以及在当前筛选下的序号、上一个、下一个（只含名称、图标、封面） |
| 搜索面板 | `GET /api/search?q=` | 输入关键词 | 前 40 条匹配（名称、图标、截图数）和总数 |

参数取值：`media` 为 `all` / `video` / `shots` / `any`（有视频或截图），`tech` 为 `Swift` / `OC` / `Flutter` / `RN` / `Other`，`sort` 为 `featured` / `name` / `shots` / `random`，`size` 最大 1000，`shots` 限制每条返回的展示截图张数（索引视图传 5，不传则返回全部）。首屏图墙与今日精选按 UTC 日期轮换。影院片单在后台维护，清空后前台隐藏影院。等待接口时各区块显示骨架屏。

- 后端端口或地址不同：修改 `docker-compose.yml` 中的 `API_UPSTREAM` 后执行 `docker-compose up -d`。
- 后端未启动时页面显示“无法读取作品数据”，必须先部署后端。

## 素材地址：本地 vs 打包后

素材地址由 `assets/js/config.js` 决定，数据里的路径形如 `resources/xxx/01.webp`：

| 场景 | `assetBase` | 图片和视频来源 |
|---|---|---|
| 本地调试（`node server/index.js`，访问 `http://localhost:3001/`） | 空 | 项目根目录的 `resources/`，不消耗 OSS 流量 |
| Docker 打包后 | `https://appspace-assets.oss-cn-beijing.aliyuncs.com/` | OSS，对象键与本地路径一致 |

- 打包时由 Dockerfile 覆盖 `config.js`，地址在 `docker-compose.yml` 的 `build.args.ASSET_BASE` 中修改；构建参数 `OSS_RESIZE=true` 可按显示尺寸获取缩略图（需开通 OSS 图片处理）。
- 本地的 `config.js` 保持为空，不要提交 OSS 地址。新增素材后用 `node server/upload-resources.js` 同步到 OSS。
- 打包后容器内可以不挂载 `resources/`；图标路径由后端随作品数据返回，后端读不到本地图标清单时会从 OSS 拉取。
- 页面会读取图标像素来计算配色，从 OSS 读取需要在 Bucket 的跨域设置中允许前台域名的 GET 请求；未配置时页面照常显示，只是配色退回默认。

## 常见问题

- **页面提示无法读取作品数据**：执行 `curl -i http://localhost:3000/api/stats`，返回 502 说明后端没有启动或 nginx 连不上后端，处理方法见下一条。
- **图片或视频 404**：确认 `resources/` 已正确挂载，可执行 `docker exec appspace-frontend ls /usr/share/nginx/html/resources` 检查。
- **后台改了数据前台不变**：执行 `curl -i http://localhost:3000/api/stats`，返回 502 说明 nginx 连不上后端，检查后端是否已启动、`API_UPSTREAM` 是否正确，以及云服务器安全组 / 防火墙是否拦截了容器访问宿主机 3001 端口。
- **Windows 上挂载很慢或看不到文件**：在 Docker Desktop 的 Settings → Resources → File sharing 中允许访问项目所在磁盘。

## 管理后台

`/admin/` 是首页看板，`/admin/apps.html` 管理全库。调位时填写全库名次，前台默认列表与影院使用同一顺序。下架会隐藏作品，重新上架可恢复已选影院位置。后台字号保存在当前浏览器。

启动新版后端时，SQLite 在事务内将旧产品 JSON 转入产品、核心功能和使用场景三张表，同时补齐 8 位项目 ID。升级前请备份数据库，先停止旧后端再启动新版。旧精选中有录屏的条目迁入影院，原来没有入选项时初始化最多 20 部已上架录屏。之后片单由后台维护。导出包含项目 ID、上下架、影院选择与权重，旧版种子 JSON 仍可导入。
