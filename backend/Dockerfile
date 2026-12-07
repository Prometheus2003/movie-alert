# MovieAlert backend: Node 22 + headless Chromium (Playwright) + SQLite (node:sqlite)
FROM node:22-bookworm-slim

WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
  && npx playwright install --with-deps chromium \
  && npm prune --omit=dev \
  && rm -rf /var/lib/apt/lists/* /root/.npm

ENV NODE_ENV=production \
    PORT=4000 \
    DATABASE_PATH=/data/movie-alert.db
RUN mkdir -p /data

EXPOSE 4000
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "dist/index.js"]
