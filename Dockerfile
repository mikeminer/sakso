# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
ARG TARGETARCH
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=7890 \
    HOST=0.0.0.0 \
    YT_MP3_RUNTIME_DIR=/opt/sakso/runtime \
    YT_MP3_PREFER_BUNDLED=1 \
    SAKSO_TOOL_TMPDIR=/opt/sakso/tmp \
    PATH="/opt/sakso/runtime:${PATH}"

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg unzip \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/sakso/runtime /opt/sakso/tmp \
    && chmod 1777 /opt/sakso/tmp \
    && case "$TARGETARCH" in \
         arm64) YTDLP_ASSET="yt-dlp_linux_aarch64"; DENO_ASSET="deno-aarch64-unknown-linux-gnu.zip" ;; \
         *) YTDLP_ASSET="yt-dlp_linux"; DENO_ASSET="deno-x86_64-unknown-linux-gnu.zip" ;; \
       esac \
    && curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YTDLP_ASSET}" -o /opt/sakso/runtime/yt-dlp \
    && curl -fsSL "https://github.com/denoland/deno/releases/latest/download/${DENO_ASSET}" -o /tmp/deno.zip \
    && unzip -q /tmp/deno.zip -d /opt/sakso/runtime \
    && rm /tmp/deno.zip \
    && ln -sf "$(command -v ffmpeg)" /opt/sakso/runtime/ffmpeg \
    && ln -sf "$(command -v ffprobe)" /opt/sakso/runtime/ffprobe \
    && chmod 755 /opt/sakso/runtime/yt-dlp /opt/sakso/runtime/deno \
    && ffmpeg -version >/dev/null \
    && ffprobe -version >/dev/null \
    && /opt/sakso/runtime/yt-dlp --version \
    && /opt/sakso/runtime/deno --version

COPY --from=builder /app/package.json /app/package-lock.json /app/next.config.ts /app/LICENSE /app/COPYRIGHT /app/THIRD_PARTY_NOTICES.md ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/app ./app

RUN npm prune --omit=dev && npm cache clean --force && chown -R node:node /app /opt/sakso/tmp

USER node

EXPOSE 7890

HEALTHCHECK --interval=30s --timeout=10s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 7890) + '/api/health').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]

