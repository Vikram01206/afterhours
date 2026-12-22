# Use Node 24 LTS (includes built-in node:sqlite — zero native compile!)
FROM node:24-slim

WORKDIR /app
RUN npm install -g pnpm@12

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY server ./server
COPY web/package.json ./web/package.json

RUN pnpm install --frozen-lockfile --filter @afterhours/server...
RUN pnpm --filter @afterhours/shared build && pnpm --filter @afterhours/server build
RUN mkdir -p /data && chown -R node:node /data /app

ENV NODE_ENV=production
ENV PORT=4000
ENV AFTERHOURS_DATA_DIR=/data
EXPOSE 4000

USER node
VOLUME ["/data"]
CMD ["node", "server/dist/index.js"]
