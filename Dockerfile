FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY web ./web
RUN npm run build

FROM node:24-alpine
RUN apk add --no-cache openssl postgresql17-client
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY setup ./setup
COPY server ./server
COPY --from=web /app/web/dist ./web/dist
ENV NODE_ENV=production
CMD ["node", "server/main.ts"]
