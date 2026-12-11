# syntax=docker/dockerfile:1
FROM mirror.gcr.io/library/node:24-slim AS build_image

LABEL maintainer="Bo Bramer <bramer.bo@gmail.com>"
LABEL org.opencontainers.image.source=https://github.com/wuguishifu/universe

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV COREPACK_INTEGRITY_KEYS="0"
RUN corepack enable

WORKDIR /app

COPY . ./

ARG BUILD_ENV

RUN pnpm install --frozen-lockfile

# The build fetches the games list from the build-assets bucket (tools/build-assets) unless the
# context already has it. CI passes the bucket's settings as build args and its read-only key as
# secrets, and CI=true so a failed fetch fails the build; elsewhere it builds without the list.
ARG CI
ARG BUILD_ASSETS_S3_BUCKET
ARG BUILD_ASSETS_S3_ENDPOINT
ARG BUILD_ASSETS_S3_REGION

# emits dist/projects/clipper/service with main.js plus a pruned package.json + pnpm-lock.yaml
# (generatePackageJson in webpack.config.js)
RUN --mount=type=secret,id=S3_ACCESS_KEY_ID,env=S3_ACCESS_KEY_ID \
    --mount=type=secret,id=S3_SECRET_ACCESS_KEY,env=S3_SECRET_ACCESS_KEY \
    NX_DAEMON=false ENVIRONMENT=$BUILD_ENV pnpm nx build clipper-service

RUN node tools/scripts/prune-deploy-manifest.mjs dist/projects/clipper/service/package.json

FROM mirror.gcr.io/library/node:24-slim

# CI doesn't pass --build-arg BUILD_ENV; without a default ENVIRONMENT would be "" and fail validation.
ARG BUILD_ENV=production
ENV ENVIRONMENT=${BUILD_ENV}

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV COREPACK_INTEGRITY_KEYS="0"
RUN corepack enable

WORKDIR /app

COPY --from=build_image /app/dist/projects/clipper/service ./

# --no-frozen-lockfile because the pruned manifest no longer matches the
# generated lockfile's workspace entries; versions stay pinned by the lockfile
RUN pnpm install --prod --ignore-scripts --no-frozen-lockfile \
    && rm -rf "$(pnpm store path)"

EXPOSE 3008

# It decodes media it's handed with ffmpeg, so it shouldn't do that as root. Writes only to the
# system temp dir.
USER node

# Set last so a new version only changes this layer. CI passes both (see build-server-apps.yml);
# local builds leave them empty and the app reports "unknown".
ARG VERSION
ARG VERSION_TAG
ENV VERSION=${VERSION}
ENV VERSION_TAG=${VERSION_TAG}

CMD ["node", "main.js"]
