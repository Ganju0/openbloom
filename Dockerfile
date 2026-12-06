# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc turbo.json ./
COPY apps/webuiapps/package.json apps/webuiapps/package.json
COPY apps/server/package.json apps/server/package.json
COPY packages/vibe-container/package.json packages/vibe-container/package.json

RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm --filter @openroom/webuiapps build

FROM node:22-bookworm-slim AS runtime

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_ENV=production
ENV PORT=3000
ENV OPENROOM_DATA_DIR=/data

RUN corepack enable && corepack prepare pnpm@9.0.0 --activate \
  && apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/apps ./apps
COPY --chown=node:node --from=build /app/packages ./packages

RUN mkdir -p /data && chown node:node /data

USER node

EXPOSE 3000

CMD ["pnpm", "--filter", "@openroom/webuiapps", "preview"]
