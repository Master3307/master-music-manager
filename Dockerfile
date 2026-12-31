# syntax=docker/dockerfile:1
# Master Music Manager as a container: the app, FFmpeg, FluidSynth (MIDI), Chromaprint (song recognition), archive tools.
#   docker run -p 4545:4545 -v mmm-data:/data -v /path/to/music:/music ghcr.io/master3307/master-music-manager

FROM node:22-bookworm-slim AS build
WORKDIR /app
# Compilers only in case a native module has no ready-made binary for this platform.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.23.0 node-gyp
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY web ./web
RUN pnpm build && pnpm prune --prod

FROM node:22-bookworm-slim
ARG VERSION=dev
LABEL org.opencontainers.image.title="Master Music Manager" \
      org.opencontainers.image.description="Manage, tag, play and share your music library (Navidrome, Jellyfin, OpenSubsonic or a folder). The whole app in one container: FFmpeg, FluidSynth, Chromaprint and archive tools included." \
      org.opencontainers.image.source="https://github.com/Master3307/master-music-manager" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${VERSION}"
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg fluidsynth fluid-soundfont-gm libchromaprint-tools p7zip-full libarchive-tools ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data /music && chown node:node /data /music
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/dist ./web/dist
COPY web/src/lib ./web/src/lib
COPY web/src/styles/error.css ./web/src/styles/error.css
COPY package.json LICENSE NOTICE README.md ./
COPY server ./server
COPY scripts ./scripts
ENV NODE_ENV=production MMM_DOCKER=1 MMM_DATA_DIR=/data MMM_HOST=0.0.0.0 MMM_PORT=4545
USER node
VOLUME ["/data"]
EXPOSE 4545
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:4545/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "scripts/serve.mjs"]
