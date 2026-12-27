FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
# npm stays silent when an optional part does not download, and the build then fails. So load the builder here, and try again.
RUN for i in 1 2 3; do npm ci --no-audit --no-fund && node -e "import('rolldown').then(() => import('lightningcss'))" && exit 0; echo "Install was incomplete. Trying again."; npm cache clean --force; done; exit 1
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
