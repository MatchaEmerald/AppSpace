# 资料格式与接口 v1

## 本地输入

以资料目录为根，典型布局如下。图标、文档和录屏文件名与应用名一致。也可以每款单独建目录，放 `icon.png`、`README.md`、`截图/01.png` 和 `demo.mov`。

```text
图标/拾页.png
商店图/拾页/01.png
商店图/拾页/02.png
产品文档/拾页.md
录屏/拾页.mov
```

`scan` 生成 UTF-8 JSON，调用方 AI 填好后类似下例。所有路径只使用根目录内的相对路径，分隔符为 `/`。图标一张，截图至少一张。图片支持 PNG、JPEG、WebP、AVIF，每份最多 40 MiB。录屏可选，一款最多一份 MOV、MP4、M4V、QT 或 WebM，最多 2 GiB。媒体必须能无损减小体积，否则不会上传。录屏出错可先发布图文，报告会列出警告。

```json
{
  "version": 1,
  "title": "本周新品",
  "items": [
    {
      "name": "拾页",
      "folder": "shiyebook",
      "tech": "Swift",
      "group": "",
      "bundleId": "",
      "doc": "产品文档/拾页.md",
      "icon": "图标/拾页.png",
      "shots": ["商店图/拾页/01.png", "商店图/拾页/02.png"],
      "storeListShots": [],
      "video": "录屏/拾页.mov",
      "review": "",
      "product": {
        "tagline": "把书页摘录和阅读感想收在一起",
        "summary": "拍下书页后框选喜欢的段落，按书名保存并随手记下感想。",
        "category": "学习阅读",
        "audience": "需要整理阅读笔记的读者",
        "features": [{"title": "书页摘录", "desc": "框选书页照片上的文字保存摘录"}],
        "scenarios": ["阅读纸质书时收藏段落"]
      }
    }
  ],
  "unmatched": []
}
```

- 必填 `name`、`product.tagline`、`icon`、`shots`。`doc`、`unmatched` 只供本地使用。`review` 非空会阻止该款上架。`storeListShots` 为价目页截图序号，从 1 开始。
- 名称、Bundle ID、目录名各不超过 200 字符，目录名留空自动生成，手填只用英文、数字、点、下划线、短横线。技术栈可选 Swift、OC、Flutter、RN、Other 或空值，分组最长 100 字符。
- 简介最长 120 字符、概述 1600、品类 60、目标用户 300。功能与场景各最多 12 条，每个功能名最长 100 字符、描述 400 字符，场景各 300 字符。
- 品类优先选择效率工具、生活记录、健康运动、饮食烹饪、财务记账、学习阅读、社交社区、影音创作、摄影图像、旅行出行、家居宠物、时尚美妆、兴趣爱好、情感关系、母婴家庭、游戏娱乐、其他。
- 每批最多 500 款、2500 个媒体，JSON 请求体上限 2 MiB。超过时按应用拆分。标题最长 70 字符。

## 可信配置

后端和调用方分别配置同一个独立随机 `APPSPACE_PUBLISH_TOKEN`，至少 32 字符。只在调用方设置 `APPSPACE_API_ORIGIN` 为已部署后端的 HTTPS 根地址，本机可用 `http://127.0.0.1:3001`。若作品馆与 API 分站，再设置 `APPSPACE_PUBLIC_ORIGIN` 为作品馆根地址。脚本使用 `--config` 时仅从该配置取值。仅配置后台密码不会开启此 API。调用方无需 Kimi、OSS 密钥或后台密码。

## HTTP

根路径 `/api/v1/publish/`。所有请求均带 `Authorization: Bearer <APPSPACE_PUBLISH_TOKEN>`。JSON 请求使用 `application/json`。

1. `POST check` 只读预检。`POST batches` 建立或恢复批次。两者均使用上面的清单结构，去掉 `doc` 与 `unmatched`，把每个文件路径转换为 `{"path":"图标/拾页.png","size":12345,"sha256":"64位小写十六进制摘要"}`，无录屏时省略 `video`。脚本自动完成转换。服务端拒绝管理字段、原始文档、外部 URL 和越界路径。
2. `POST batches` 返回 `batchId`、`chunkBytes`、`uploads`、`items`、`counts`。每个待传文件含 `id/path/size/sha256/offset`，从该字节偏移继续。全部待补或已存在时批次号可为空。相同 items 的原始顺序、字段及摘要在批次保留期内可复用。批次距上次写入 14 天后可清理。
3. `PUT batches/{batchId}/files/{id}?offset=0` 用 `application/octet-stream` 传一段媒体。设置实际 Content-Length，每段不超过 `chunkBytes`，按响应 `offset` 续传。服务端验证完整文件摘要并执行无损处理。
4. `GET batches/{batchId}` 查看状态。`POST batches/{batchId}/publish` 发送 `{}`，仅提交就绪项。仍在处理的应用就绪后再次提交。`{"retry":true}` 允许重新提交曾发布失败的应用。文件损坏应先更换源文件。
5. 报告中的 `index` 是从 0 开始的清单序号。`eligible` 表示预检通过，`uploading / processing / ready / publishing` 仍未完成，`published` 已发布，`skipped` 已有，`needs_input` 需补充，`failed` 失败。查看 `reasons` 与 `warnings`。`savedBytes` 是本批通过无损处理的媒体合计减小的字节数。HTTP 401 表示令牌错误，404 表示目标不存在，503 表示服务未配置。CLI 默认最多等待 3600 秒，可用 `--timeout` 指定 1 至 86400 秒。
