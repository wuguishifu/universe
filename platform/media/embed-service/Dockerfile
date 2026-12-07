# Built from the repo root (see build-server-apps.yml). The release bundle CI copies out of /app is
# just the binary.
FROM mirror.gcr.io/library/golang:1.27 AS build_image

WORKDIR /src

COPY platform/media/embed-service/go.mod platform/media/embed-service/go.sum ./
RUN go mod download

COPY platform/media/embed-service/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/embed-service .

FROM gcr.io/distroless/static-debian12:nonroot

LABEL maintainer="Bo Bramer <bramer.bo@gmail.com>"
LABEL org.opencontainers.image.source=https://github.com/wuguishifu/universe

WORKDIR /app

COPY --from=build_image /out/embed-service ./embed-service

EXPOSE 8080

# There's no shell or curl in this image, so the health check is the binary itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["/app/embed-service", "healthcheck"]

# Set last so a new version only changes this layer. CI passes both (see build-server-apps.yml);
# local builds leave them empty and the app reports "unknown".
ARG VERSION
ARG VERSION_TAG
ENV VERSION=${VERSION}
ENV VERSION_TAG=${VERSION_TAG}

ENTRYPOINT ["/app/embed-service"]
