FROM nginx:alpine

# 只打包页面本身；/resources 与 /cloned-ios-apps.json 运行时挂载到站点根目录
COPY index.html /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
COPY nginx.conf.template /etc/nginx/templates/default.conf.template

# 后端 API 地址，未启动后端时页面自动使用静态 JSON
ENV API_UPSTREAM=http://host.docker.internal:3001
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/ || exit 1
