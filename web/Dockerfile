FROM node:22-alpine

WORKDIR /app
# 页面在 /app/web，对外根路径 / 由 serve.js 映射；/app/resources 与 /app/cloned-ios-apps.json 运行时挂载
COPY . /app/web/

ENV NODE_ENV=production
EXPOSE 3000
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/ || exit 1

CMD ["node", "/app/web/scripts/serve.js"]
