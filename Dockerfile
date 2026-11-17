FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV VITE_DEMO_MODE=false
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ARG YTDLP_VERSION=2026.10.26
ARG GALLERYDL_VERSION=1.32.20
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates tini \
 && python3 -m venv /opt/ytdlp \
 && /opt/ytdlp/bin/pip install --no-cache-dir "yt-dlp[default]==${YTDLP_VERSION}" "gallery-dl==${GALLERYDL_VERSION}" \
 && rm -rf /var/lib/apt/lists/*
ENV PATH="/opt/ytdlp/bin:${PATH}" NODE_ENV=production DATA_DIR=/app/var NPM_CONFIG_CACHE=/tmp/npm-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist/web ./dist/web
COPY --from=build /app/apps ./apps
COPY --from=build /app/packages ./packages
COPY --from=build /app/db ./db
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/tsconfig.json ./tsconfig.json
RUN mkdir -p /app/var && chown -R node:node /app/var
USER node
EXPOSE 4000
ENTRYPOINT ["tini","--"]
CMD ["npm","start"]
