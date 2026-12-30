# Appspace · iOS 作品馆

纯静态 H5 站点（原生 JS / CSS，无构建步骤，不需要 Node 服务器），由 Docker 里的 nginx 托管，固定端口 **3000**。

作品数据来自后端公开接口。前台按访问地址选择本地服务或正式接口域名。截图与录屏来自 `resources/` 或 OSS。

## 目录要求

镜像只打包页面本身（`index.html`、`assets/`），媒体资源在运行时以只读方式挂载，因此需保持如下结构：

```
Appspace/
├── cloned-ios-apps.json   # 新作品库首次启动时导入的初始数据
├── data/                 # 宿主机上的 SQLite 数据目录
├── resources/             # 商店截图与演示录屏（体积较大，不打进镜像）
├── server/                # Node API、管理后台及独立的 Docker Compose 配置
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

### 安装前后端重启命令

在 Linux 服务器上进入实际部署代码的仓库。以下示例使用原安装路径 `/home/AppSpace`。前后端分别部署时，在各自的 Docker 宿主机安装对应命令即可。

```bash
cd /home/AppSpace
git pull --ff-only
chmod +x frontend/res-web.sh server/res-api.sh
sudo ln -sfn "$PWD/frontend/res-web.sh" /usr/local/bin/res-web
sudo ln -sfn "$PWD/server/res-api.sh" /usr/local/bin/res-api
hash -r
command -v res-web res-api
```

删除旧的 `res-start` 时，先用 `type -a res-start` 查看来源。旧软链接的目标文件已改名时，仍可用 `ls -l /usr/local/bin/res-start` 找到链接。确认旧入口位于 `/usr/local/bin` 后执行以下命令。

```bash
sudo rm -f -- /usr/local/bin/res-start
hash -r
type -a res-start
```

最后一条提示找不到命令即表示清理完成。若 `type -a` 显示了其他安装路径，请使用实际路径。若显示 Bash 别名或函数，从定义它的启动文件（如 `~/.bashrc`）删除对应定义，重新打开终端。曾用旧名 `res-restart` 安装的入口也可按同样方式单独清理。

| 命令 | 行为 |
|---|---|
| `res-web` | 拉取代码，在现有前端 Compose 项目中构建并重启 `frontend`，检查本机首页和 `https://lpbing.hukess.top/` |
| `res-api` | 拉取代码，使用 `server/docker-compose.yml` 构建并启动 `appspace-api` 项目中的 `api`，检查本机及正式域名的 `/api/stats`。首次部署和以后更新都使用这条命令 |

默认宿主机端口为前端 3000、后端 3001。其他端口可以通过 `FRONTEND_PORT=8000 res-web` 或 `BACKEND_PORT=13001 res-api` 指定。自定义端口请在后续部署时沿用，并同步修改对应域名的反向代理。

#### 已有前端时首次上线后端

1. 在后端宿主机运行 `res-api`。脚本会创建后端容器，将仓库的 `data/` 挂载到 `/app/data`。SQLite 使用 `data/appspace.db`，新库会从 `cloned-ios-apps.json` 初始化一次。重建会保留项目编辑、排序以及主动清空的作品库。
2. 后台登录密码取自仓库根目录的 `.env`。首次部署如果缺少这个文件，脚本会创建仅部署账号可读写的文件并生成随机 `ADMIN_PASSWORD`。已有配置原样沿用，请确认其中已设置 `ADMIN_PASSWORD`。OSS 上传密钥可按 `.env.example` 补充。修改配置后再运行 `res-api` 生效。
3. 将 `appservice.lpbing.top` 的 `/` 反向代理到后端。若 Nginx 在同一宿主机上运行，默认上游为 `http://127.0.0.1:3001`，转发 `Host` 和 `X-Forwarded-Proto`。若 Nginx 在容器或其他主机上，使用它能够访问的后端宿主机地址。
4. 确认 `https://appservice.lpbing.top/api/stats` 返回作品统计 JSON，并可访问 `https://appservice.lpbing.top/admin/`。然后在前端宿主机运行 `res-web`，更新线上前端的接口地址。以后按改动范围运行对应命令即可。

#### 后端构建时无法拉取 Node 基础镜像

若日志停在 `load metadata for docker.io/library/node:24-bookworm-slim`，说明失败发生在取得基础镜像的阶段。`res-api` 默认使用 Docker Hub，构建失败时会从 Amazon ECR Public 的 Docker 官方镜像仓库再试一次。服务器上已生成的 `.env` 可以继续使用。要直接使用备用源，在后端宿主机运行：

```bash
cd /home/AppSpace
git pull --ff-only
APPSPACE_NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim res-api
```

若备用源也报拉取错误，可在服务器上单独执行 `docker pull public.ecr.aws/docker/library/node:24-bookworm-slim` 查看 Docker 守护进程返回的错误。如果服务器使用私有镜像仓库，把同一官方镜像同步到该仓库，并将 `APPSPACE_NODE_IMAGE` 设为完整镜像地址。显式指定镜像时，脚本只使用该地址。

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

容器内固定监听 3000，页面在根路径。若宿主机 3000 已被占用，可运行 `FRONTEND_PORT=8000 res-web`，然后访问 <http://localhost:8000/>。

## 与后端联动

本地后端使用 Node 24。先在项目根目录运行 `npm ci --prefix server`，安装 FFmpeg（包含 ffprobe），再运行 `node server/index.js`，默认端口为 3001。前台根据浏览器地址选择公开 API，适用于首页、作品详情、列表和搜索。

| 前台访问方式 | 浏览器实际请求 |
|---|---|
| Node 本地联调，例如 `http://192.168.1.20:3001/` | 当前主机和端口的 `/api/`，手机访问时也使用电脑的局域网地址 |
| 本地 Docker，例如 `http://localhost:3000/` | 同源 `/api/`，容器内的 nginx 转发到 `API_UPSTREAM`，默认目标为 `http://host.docker.internal:3001` |
| 单独运行静态开发服务器，例如 `http://192.168.1.20:5173/` | 同一主机的 3001 端口；后端在另一台机器或端口时，可在 `assets/js/config.js` 的配置对象中指定 `localApiOrigin` |
| 正式站点 | 直接请求 `https://appservice.lpbing.top/api/` |

本地地址包括 localhost、局域网 IP 和 `.local` 主机名。后端允许浏览器跨域读取下列公开 GET 接口，前台请求不携带登录 Cookie。后台页面与管理接口由同一服务提供，正式入口是 `https://appservice.lpbing.top/admin/`，本地入口是 `http://localhost:3001/admin/`。

| 页面区块 | 接口 | 请求时机 | 返回 |
|---|---|---|---|
| 首屏统计、滚动字幕、页脚 | `GET /api/stats` | 打开页面 | 作品数、视频数、截图数、各技术栈数量、更新时间 |
| 首屏大图墙 | `GET /api/home/wall` | 打开页面 | 每日挑选的 24 张截图路径（只有路径） |
| 今日精选 | `GET /api/home/spotlight` | 滚动到该区块 | 最多 5 款，按后台手选顺序展示后自动补齐，返回名称、图标、分类、介绍、录屏和前 3 张展示图 |
| 演示影院 | `GET /api/home/reel` | 滚动到该区块附近 | 后台选入影院且已上架的作品，按全库展示顺序返回，以及全部已上架录屏数 |
| 作品墙、索引 | `GET /api/apps?media=&tech=&q=&sort=&page=&size=&shots=` | 滚动到该区块附近；作品墙每页 20 条、滚到底再取下一页 | 分页列表（卡片所需字段）、总数、各技术栈数量 |
| 作品详情 | `GET /api/apps/:folder`（附带作品墙当前的筛选参数） | 打开详情 | 完整作品信息，以及在当前筛选下的序号、上一个、下一个（只含名称、图标、封面） |
| 搜索面板 | `GET /api/search?q=` | 输入关键词 | 前 40 条匹配（名称、图标、截图数）和总数 |

参数取值：`media` 为 `all` / `video` / `shots` / `any`（有视频或截图），`tech` 为 `Swift` / `OC` / `Flutter` / `RN` / `Other`，`sort` 为 `featured` / `name` / `shots` / `random`，`size` 最大 1000，`shots` 限制每条返回的展示截图张数（索引视图传 5，不传则返回全部）。首屏图墙和今日精选的自动位置按 UTC 日期轮换。影院片单在后台维护，清空后前台隐藏影院。等待接口时各区块显示骨架屏。

后台「首页看板 → 今日精选 → 管理精选」可搜索作品、加入手选名单、调整顺序或移除，再点「保存精选」。手选和自动位置都要求作品已上架、有录屏且至少有 3 张展示图。移除全部手选并保存即可恢复每日全自动选取。作品下架、删除或素材不再满足条件时会退出手选名单。

- 本地 Docker 代理的后端地址变更时，修改 `docker-compose.yml` 中的 `API_UPSTREAM` 后执行 `docker-compose up -d`。
- 后端未启动时页面显示“无法读取作品数据”，必须先部署后端。

## 素材地址：本地 vs 打包后

素材地址由 `assets/js/config.js` 决定，数据里的路径形如 `resources/xxx/01.webp`：

| 场景 | `assetBase` | 图片和视频来源 |
|---|---|---|
| 本地调试（`node server/index.js`，访问 `http://localhost:3001/`） | 空 | 项目根目录的 `resources/`，不消耗 OSS 流量 |
| Docker 打包后 | `https://appspace-assets.oss-cn-beijing.aliyuncs.com/` | OSS，对象键与本地路径一致 |

- 打包时由 Dockerfile 覆盖 `config.js`，地址在 `docker-compose.yml` 的 `build.args.ASSET_BASE` 中修改；构建参数 `OSS_RESIZE=true` 可按显示尺寸获取缩略图（需开通 OSS 图片处理）。
- 本地的 `config.js` 保持为空，不要提交 OSS 地址。新作品的后台上传会直接返回完整地址，不需要再运行素材同步脚本。
- 打包后容器内可以不挂载 `resources/`；图标路径由后端随作品数据返回，后端读不到本地图标清单时会从 OSS 拉取。
- 页面会读取图标像素来计算配色，从 OSS 读取需要在 Bucket 的跨域设置中允许前台域名的 GET 请求；未配置时页面照常显示，只是配色退回默认。

## 常见问题

- **正式页面提示无法读取作品数据**：检查 `https://appservice.lpbing.top/api/stats` 是否返回 JSON，以及响应是否包含 `Access-Control-Allow-Origin: *`。若返回 502，检查该域名的反向代理目标和 Node 服务。`res-api` 会在本机接口就绪后检查这个正式接口，可通过 `API_CHECK_URL` 覆盖检查地址。
- **图片或视频 404**：确认 `resources/` 已正确挂载，可执行 `docker exec appspace-frontend ls /usr/share/nginx/html/resources` 检查。
- **本地 Docker 读取不到作品**：执行 `curl -i http://localhost:3000/api/stats`，若返回 502，检查后端是否已启动以及容器是否能连接 `API_UPSTREAM`。
- **Windows 上挂载很慢或看不到文件**：在 Docker Desktop 的 Settings → Resources → File sharing 中允许访问项目所在磁盘。

## 管理后台

### 用 AI 直接上架

项目包含 [appspace-publish Skill](../skills/appspace-publish/SKILL.md) 和 [清单格式、HTTP 接口](../skills/appspace-publish/references/format.md)。复制整个 `skills/appspace-publish` 目录到调用端的 `~/.codex/skills/`。调用方 AI 读取本地文档，接口只接收整理后的字段与媒体，不调用 Kimi。原网页入口仍可独立使用。

在后端的 `.env` 配置独立随机令牌 `APPSPACE_PUBLISH_TOKEN`（至少 32 个字符）并重启服务。调用端只需同一令牌、`APPSPACE_API_ORIGIN` 和可选的 `APPSPACE_PUBLIC_ORIGIN`。分站部署时分别指定 API 和前台的 HTTPS 根地址。不要把后端的管理员密码或 OSS 密钥分发给调用方。

先让 AI 预检，再对明确要上架的目录执行发布。Skill 批次可以在网页后台查看，续传和重试使用原清单。对已有作品、下架作品和存在冲突的应用不会执行覆盖或自动补缺。

### 批量上架

在「作品管理 → 批量上架」进入 `/admin/batches.html`。可直接拖入一个总目录，或分次追加不同类型的文件。建议使用以下命名。

```text
本周新应用/
├── 商店图/拾页/01.png
├── 商店图/拾页/02.png
├── 图标/拾页.png
├── 产品文档/拾页.docx
└── 录屏/拾页.mov
```

1. 每款一份文档，可用 DOCX、带文字层的 PDF、UTF-8 的 MD 或 TXT。系统把提取后的正文交给 Kimi，文档中请只放可提供给模型的内容。没有文档时，可在「核对」里手填一句话介绍。
2. 点「待处理」集中处理缺失和冲突。补图可以再次拖入目录。命名不一致时用「合并匹配」预览后确认。重复命中旧作品默认跳过，勾选「仅补缺失项」也不会将已下架作品重新上架。
3. 核对全批勾选数量后提交。素材传入临时区完成后可以关页，回到批次记录查看结果。传入中断时重新选择同一批原文件可从已收到的分片继续。上传失败可重试，成功的作品不会重复创建。
4. 默认允许图文先上架。处理速度较慢的录屏会在就绪后自动补充，失败时进入详情更换录屏。若作品已被改动或下架，自动补录停止。

**部署与检查**

- 从根目录的 `.env.example` 补充部署机自己的 `.env`。需要 `ADMIN_PASSWORD`、`KIMI_API_KEY`、`OSS_ACCESS_KEY_ID` 和 `OSS_ACCESS_KEY_SECRET`。默认模型为 `kimi-k3.2-flash`，可用 `KIMI_MODEL` 调整。仅在服务器保管密钥。执行 `node --env-file=.env server/check-kimi.js` 可用虚构文档验证一次实际模型调用，会产生 API 用量。
- 后端镜像已包含 FFmpeg、ffprobe、图片和文档依赖。本机运行时，若命令不在 PATH 中，可设置 `FFMPEG_PATH` 与 `FFPROBE_PATH`。先备份数据库，再分别重建后端和前端。数据库增加图标字段和批次发布回执。原有作品继续读取旧图标清单。
- 批次放在 SQLite 所在目录下的 `batch-work/`，需持久化、可写且不可作为静态文件目录。一个数据目录使用一个后台进程。临时原件和产物需要磁盘空间，批次空闲 14 天后清理，单款临时上传 1 天。清理不会删除作品及已上传的 OSS 对象。
- 分片为 768 KiB。反向代理应允许 PUT、POST、DELETE，JSON 请求上限为 2 MiB。图片、文档、录屏接收上限分别为 40、12、2048 MiB。压缩产物当前按图片 20 MiB、视频 500 MiB 限制。OSS 需允许后端写入，并能从公开素材地址读取和校验大小。
- 图标和截图做无损 WebP、PNG 压缩并比对像素。视频优先做无损封装优化，校验音视频包、时间轴及音频采样。若体积未减小，对可处理的 YUV420P 视频尝试 VP9 无损编码并比对每帧。已高度压缩、编码不支持、无法减小或校验失败的文件不会上传。新媒体经服务端上传，不再需要浏览器向 OSS 直接 POST。
- 运行 `npm test --prefix server` 做回归。测试用临时数据库、模拟 AI 和对象存储，未安装 FFmpeg 时会跳过录屏编码测试。历史素材同步脚本只用于旧资源迁移，不用于新作品上架。

### 作品与精选管理

`/admin/` 是首页看板，`/admin/apps.html` 管理全库。调位时填写全库名次，前台默认列表与影院使用同一顺序。下架会隐藏作品，重新上架可恢复已选影院位置。后台字号保存在当前浏览器。

启动新版后端时，SQLite 在事务内将旧产品 JSON 转入产品、核心功能和使用场景三张表，同时补齐 8 位项目 ID。升级前请备份数据库，先停止旧后端再启动新版。旧精选中有录屏的条目迁入影院，原来没有入选项时初始化最多 20 部已上架录屏。之后片单由后台维护。导出包含项目 ID、上下架、影院选择与权重，旧版种子 JSON 仍可导入。
