FROM node:22-alpine

WORKDIR /app
# serve.js 以 /app 为站点根：/app/web 来自镜像，/app/resources 与 /app/cloned-ios-apps.json 运行时挂载
COPY . /app/web/

ENV NODE_ENV=production
EXPOSE 3000
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/web/ || exit 1

CMD ["node", "/app/web/scripts/serve.js"]
