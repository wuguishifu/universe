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

# emits dist/platform/postgres/backups-service with main.js plus a pruned package.json + pnpm-lock.yaml
# (generatePackageJson in webpack.config.js), and the page in dist/platform/postgres/backups-web
RUN NX_DAEMON=false ENVIRONMENT=$BUILD_ENV pnpm nx run-many -t build \
    -p postgres-backups-service postgres-backups-web

RUN node tools/scripts/prune-deploy-manifest.mjs dist/platform/postgres/backups-service/package.json

FROM mirror.gcr.io/library/node:24-slim

# pg_dump refuses a server newer than itself, so this must be at least the database's major version.
ARG PG_MAJOR=18

# The PostgreSQL project's apt repository has every major version's client for this Debian release.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
    && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
    && apt-get install -y --no-install-recommends postgresql-client-${PG_MAJOR} \
    && rm -rf /var/lib/apt/lists/*
ENV PG_DUMP_PATH=/usr/lib/postgresql/${PG_MAJOR}/bin/pg_dump

# CI doesn't pass --build-arg BUILD_ENV; without a default ENVIRONMENT would be "" and fail validation.
ARG BUILD_ENV=production
ENV ENVIRONMENT=${BUILD_ENV}

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV COREPACK_INTEGRITY_KEYS="0"
RUN corepack enable

WORKDIR /app

COPY --from=build_image /app/dist/platform/postgres/backups-service ./

# --no-frozen-lockfile because the pruned manifest no longer matches the
# generated lockfile's workspace entries; versions stay pinned by the lockfile
RUN pnpm install --prod --ignore-scripts --no-frozen-lockfile \
    && rm -rf "$(pnpm store path)"

# The service serves the page from here.
COPY --from=build_image /app/dist/platform/postgres/backups-web ./web
ENV WEB_ROOT=/app/web

EXPOSE 3016

# Dumps stream from pg_dump straight to the bucket, so it writes nothing to disk and needs no root.
USER node

# Set last so a new version only changes this layer. CI passes both (see build-server-apps.yml);
# local builds leave them empty and the app reports "unknown".
ARG VERSION
ARG VERSION_TAG
ENV VERSION=${VERSION}
ENV VERSION_TAG=${VERSION_TAG}

CMD ["node", "main.js"]
