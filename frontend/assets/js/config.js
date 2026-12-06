// 素材地址配置。本地调试保持 assetBase 为空，直接读项目根目录的 resources/；
// Docker 打包时 Dockerfile 会用 OSS 地址覆盖本文件（构建参数 ASSET_BASE / OSS_RESIZE）。
// ossResize 为 true 时按显示尺寸追加 x-oss-process 缩放参数，只拉取需要的分辨率。
window.APPSPACE_CONFIG = { assetBase: "", ossResize: false };
