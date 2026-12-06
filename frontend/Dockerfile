FROM nginx:alpine

# 打包后的素材地址：图片和视频从 OSS 加载（对象键与本地 resources/ 路径一致）
ARG ASSET_BASE=https://appspace-assets.oss-cn-beijing.aliyuncs.com/
ARG OSS_RESIZE=false

# 只打包页面本身；数据走后端接口，/resources 可选，运行时挂载到站点根目录
COPY index.html /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
RUN printf 'window.APPSPACE_CONFIG = { assetBase: "%s", ossResize: %s, localApiOrigin: location.origin };\n' "$ASSET_BASE" "$OSS_RESIZE" \
      > /usr/share/nginx/html/assets/js/config.js

# 本地访问前台时，同源 /api 通过 nginx 转发到宿主机的后端服务
ENV API_UPSTREAM=http://host.docker.internal:3001
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/ || exit 1
