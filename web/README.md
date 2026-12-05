# Appspace · iOS 作品馆

纯静态 H5 站点（原生 JS / CSS，无构建步骤），数据来自项目根目录的 `cloned-ios-apps.json`，截图与录屏来自 `resources/`。由零依赖的 Node 静态服务器 `scripts/serve.js` 提供访问，固定端口 **3000**，支持视频 Range 请求（可拖动进度）。

## 目录要求

容器只打包 `web/` 本身，数据与媒体资源在运行时以只读方式挂载，因此需保持如下结构：

```
Appspace/
├── cloned-ios-apps.json   # 作品数据
├── resources/             # 商店截图与演示录屏（体积较大，不打进镜像）
└── web/                   # 本目录
    ├── Dockerfile
    ├── docker-compose.yml
    ├── index.html
    ├── assets/
    └── scripts/serve.js
```

## 使用 Docker Compose 启动（推荐）

前置条件：已安装 Docker（Windows / macOS 使用 Docker Desktop）。

```bash
cd web
docker-compose up -d --build
```

启动后访问：<http://localhost:3000/>

这台服务器上的 Docker 没有 Compose 插件。`docker compose`（中间是空格）会被 Docker 本体解析，于是出现 `unknown shorthand flag: 'd' in -d`。请使用带连字符的 `docker-compose`。

若提示 `docker-compose: command not found`，安装独立的 Compose 后再执行上面的命令：

```bash
sudo curl -fsSL "https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
sudo chmod +x /usr/local/bin/docker-compose
```

常用命令：

```bash
docker-compose logs -f      # 查看日志
docker-compose ps           # 查看状态（含健康检查结果）
docker-compose restart      # 重启
docker-compose down         # 停止并移除容器
```

修改了 `web/` 下的页面代码后，需要重新构建：`docker-compose up -d --build`。
更新 `resources/` 或 `cloned-ios-apps.json` 不需要重建，刷新页面即可。

## 使用 docker 命令启动

```bash
cd web
docker build -t appspace-web .
```

macOS / Linux：

```bash
docker run -d --name appspace-web -p 3000:3000 \
  -v "$(pwd)/../resources:/app/resources:ro" \
  -v "$(pwd)/../cloned-ios-apps.json:/app/cloned-ios-apps.json:ro" \
  --restart unless-stopped \
  appspace-web
```

Windows PowerShell：

```powershell
docker run -d --name appspace-web -p 3000:3000 `
  -v "${PWD}\..\resources:/app/resources:ro" `
  -v "${PWD}\..\cloned-ios-apps.json:/app/cloned-ios-apps.json:ro" `
  --restart unless-stopped `
  appspace-web
```

停止并删除：`docker rm -f appspace-web`

## 更换对外端口

容器内固定监听 3000，页面在根路径。若宿主机 3000 已被占用，只改映射的左侧端口，例如在 `docker-compose.yml` 中改为 `"8000:3000"`，然后访问 <http://localhost:8000/>。

## 不用 Docker 本地启动

在项目根目录执行（需要 Node.js 18+）：

```bash
node web/scripts/serve.js
```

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
- **图片或视频 404**：确认 `resources/` 已正确挂载，可执行 `docker exec appspace-web ls /app/resources` 检查。
- **Windows 上挂载很慢或看不到文件**：在 Docker Desktop 的 Settings → Resources → File sharing 中允许访问项目所在磁盘。
