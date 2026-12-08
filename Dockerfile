# syntax=docker/dockerfile:1

# Every RUN step runs on the build machine's own platform: the frontends and the backend are cross-compiled, and the
# runtime stage only copies files. An arm64 image is therefore built in minutes and without emulation.

FROM mcr.microsoft.com/dotnet/aspnet:10.0-alpine AS runtime-base

FROM --platform=$BUILDPLATFORM node:22-alpine AS web-build
WORKDIR /src

COPY web/vault/package.json web/vault/package-lock.json ./web/vault/
COPY web/admin/package.json web/admin/package-lock.json ./web/admin/
RUN cd web/vault && npm ci && cd ../admin && npm ci

COPY web/vault ./web/vault
COPY web/admin ./web/admin
COPY web/shared ./web/shared
RUN cd web/vault && npm run build && cd ../admin && npm run build
RUN mkdir -p /out/vault /out/admin \
    && cp -r web/vault/dist/. /out/vault/ \
    && cp -r web/admin/dist/. /out/admin/

FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:10.0-alpine AS api-build
ARG TARGETARCH
WORKDIR /src
COPY KeePort.sln global.json ./
COPY src/KeePort.Api ./src/KeePort.Api
# Docker names the architectures amd64/arm64, .NET calls them x64/arm64.
RUN case "$TARGETARCH" in \
      amd64) echo linux-musl-x64 ;; \
      arm64) echo linux-musl-arm64 ;; \
      *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac > /tmp/rid \
    && dotnet restore src/KeePort.Api/KeePort.Api.csproj -r "$(cat /tmp/rid)"
COPY --from=web-build /out/vault ./src/KeePort.Api/wwwroot
COPY --from=web-build /out/admin ./src/KeePort.Api/wwwroot/admin
RUN dotnet publish src/KeePort.Api/KeePort.Api.csproj -c Release -r "$(cat /tmp/rid)" --self-contained false \
      -o /app/publish --no-restore

# Files for the runtime stage, prepared here so it needs no RUN: the keeport user (UID/GID 1000, as before 0.28),
# its home, data and backup folders, the keeport-admin helper and the time zone data (tzdata, the same files on every
# architecture), so TZ=Europe/Berlin works for the time of the daily backup.
FROM --platform=$BUILDPLATFORM node:22-alpine AS rootfs
COPY --from=runtime-base /etc/passwd /etc/group /rootfs/etc/
RUN apk add --no-cache tzdata \
    && mkdir -p /rootfs/usr/share \
    && cp -r /usr/share/zoneinfo /rootfs/usr/share/zoneinfo \
    && echo 'keeport:x:1000:1000::/home/keeport:/sbin/nologin' >> /rootfs/etc/passwd \
    && echo 'keeport:x:1000:keeport' >> /rootfs/etc/group \
    && mkdir -p /rootfs/data /rootfs/backups /rootfs/home/keeport /rootfs/usr/local/bin \
    && printf '#!/bin/sh\n# Emergency commands, e.g. keeport-admin reset-mfa <username>\nexec dotnet /app/KeePort.Api.dll "$@"\n' \
         > /rootfs/usr/local/bin/keeport-admin \
    && chmod 755 /rootfs/usr/local/bin/keeport-admin

FROM runtime-base AS runtime
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="KeePort" \
      org.opencontainers.image.description="Self-hosted web vault and WebDAV sync server for KeePass files" \
      org.opencontainers.image.source="https://github.com/madcoda9000/KeePort" \
      org.opencontainers.image.documentation="https://github.com/madcoda9000/KeePort/wiki" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION"
COPY --from=rootfs /rootfs/etc/passwd /rootfs/etc/group /etc/
COPY --from=rootfs /rootfs/usr/local/bin/keeport-admin /usr/local/bin/
COPY --from=rootfs /rootfs/usr/share/zoneinfo /usr/share/zoneinfo
COPY --from=rootfs --chown=1000:1000 /rootfs/data /data
COPY --from=rootfs --chown=1000:1000 /rootfs/backups /backups
COPY --from=rootfs --chown=1000:1000 /rootfs/home/keeport /home/keeport
# The program belongs to root: KeePort (UID 1000) can read it but not change it.
COPY --from=api-build /app/publish /app
WORKDIR /app
# ASPNETCORE_HTTP_PORTS from the base image is emptied, so ASP.NET Core does not warn that ASPNETCORE_URLS overrides it.
ENV ASPNETCORE_URLS=http://+:8080 \
    ASPNETCORE_HTTP_PORTS= \
    KeePort__DataDir=/data \
    KeePort__BackupDir=/backups \
    KeePort__CookieSecure=true
USER keeport
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["dotnet", "KeePort.Api.dll"]
