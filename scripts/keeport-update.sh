#!/usr/bin/env bash
# Updates a KeePort installation to a release from GitHub (Synology DSM, QNAP, or any Docker host).
#
# Usage:   sudo bash keeport-update.sh            -> latest release
#          sudo bash keeport-update.sh v0.15.0     -> a specific release
# Options (environment variables):
#   BASE_DIR=/volume1/docker   folder that contains the KeePort folder (QNAP: /share/Container)
#   APP_NAME=keeport           name of the KeePort folder (= Compose project name)
#   YES=1                      no confirmation prompt (e.g. for a scheduled task)
#   FORCE=1                    install even if the version is already running
#   HEALTH_TIMEOUT=300         seconds to wait for the container to become healthy
#   BUILD=1                    build the image from the source code instead of downloading the ready-made one
#   IGNORE_COMPOSE_CHANGES=1   update even though docker-compose.yml was edited (the edits are not carried over)
#
# What it does: backs up the data, puts the new release next to the old one, keeps your .env, your
# docker-compose.override.yml (own additions such as an extra network, since 0.33.1), your data and backup folders
# (also when they are inside the KeePort folder; a missing backup folder is created, since 0.33.2),
# downloads the ready-made image (since 0.28; it builds the image itself if the download fails or BUILD=1 is set),
# starts KeePort, and restores the previous version automatically if the update fails.
# It never deletes anything; cleanup commands are printed at the end.
set -euo pipefail

BASE_DIR="${BASE_DIR:-/volume1/docker}"
APP_NAME="${APP_NAME:-keeport}"
REPO="madcoda9000/KeePort"
CONTAINER="keeport"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"

APP_DIR="$BASE_DIR/$APP_NAME"
BACKUP_DIR="$BASE_DIR/keeport-backups"
STAMP="$(date +%Y%m%d-%H%M%S)"

# Prints a progress message.
info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
# Prints a warning to stderr.
warn() { printf '\033[1;33m!! \033[0m %s\n' "$*" >&2; }
# Prints an error to stderr and exits.
die()  { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# --- Requirements ------------------------------------------------------------
[ "$(id -u)" -eq 0 ] || die "Run with sudo: sudo bash $0 [vX.Y.Z]"
[ -f "$APP_DIR/docker-compose.yml" ] || die "No KeePort installation in $APP_DIR (adjust BASE_DIR/APP_NAME)."
[ -f "$APP_DIR/.env" ] || die "$APP_DIR/.env is missing."
command -v curl >/dev/null || die "curl was not found."
command -v docker >/dev/null || die "docker was not found (Container Manager / Container Station installed?)."

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null; then
  COMPOSE=(docker-compose)
else
  die "Neither 'docker compose' nor 'docker-compose' was found."
fi

# Runs docker compose in the given project folder.
compose() { local dir="$1"; shift; (cd "$dir" && "${COMPOSE[@]}" "$@"); }

# --- Versions ----------------------------------------------------------------
CURRENT="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$APP_DIR/web/vault/package.json" 2>/dev/null | head -1)"
CURRENT="${CURRENT:-unknown}"

TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  # The latest regular release; pre-releases (e.g. v1.1.0-rc.1) are only installed when passed by name.
  TARGET="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
    | sed -nE 's/.*"tag_name":[[:space:]]*"([^"]+)".*/\1/p' | head -1)" || true
  [ -n "$TARGET" ] || die "Could not determine the latest release. Pass a version, e.g.: sudo bash $0 v0.15.0"
fi
case "$TARGET" in v*) ;; *) TARGET="v$TARGET" ;; esac
# Only release tag names: the target ends up in paths, URLs and commands.
[[ "$TARGET" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "Not a KeePort version: $TARGET (expected e.g. v1.2.3)."

info "Installed: v$CURRENT   ->   target: $TARGET"
if [ "v$CURRENT" = "$TARGET" ] && [ "${FORCE:-0}" != "1" ]; then
  info "KeePort already runs $TARGET. (FORCE=1 reinstalls it.)"
  exit 0
fi

# --- Data and backup locations from .env ---------------------------------------
# Reads one setting from .env, without quotes and spaces.
env_value() { sed -nE "s/^[[:space:]]*$1=(.*)\$/\\1/p" "$APP_DIR/.env" | tail -1 | tr -d "\"' \r"; }

# Prints the path of a folder below the app folder relative to it (e.g. "data" for ./data or $APP_DIR/data), or nothing.
inside_app() {
  case "$1" in
    ./*) printf '%s' "${1#./}" ;;
    "$APP_DIR"/*) printf '%s' "${1#"$APP_DIR"/}" ;;
  esac
}

KEEPORT_DATA="$(env_value KEEPORT_DATA)"
DATA_INSIDE_APP=""   # relative path if the data lives inside the app folder (e.g. ./data)
case "$KEEPORT_DATA" in
  ""|keeport-data) DATA_KIND="volume"; VOLUME="${APP_NAME}_keeport-data" ;;
  /*|./*)          DATA_KIND="folder"; DATA_INSIDE_APP="$(inside_app "$KEEPORT_DATA")"
                   DATA_PATH="${DATA_INSIDE_APP:+$APP_DIR/$DATA_INSIDE_APP}"; DATA_PATH="${DATA_PATH:-$KEEPORT_DATA}" ;;
  ../*)            DATA_KIND="folder"; DATA_PATH="$APP_DIR/$KEEPORT_DATA" ;;
  *)               DATA_KIND="volume"; VOLUME="${APP_NAME}_${KEEPORT_DATA}" ;;
esac

# The folder for KeePort's own encrypted backups (since 0.33); a name without a slash is a Docker volume.
KEEPORT_BACKUP_PATH="$(env_value KEEPORT_BACKUP_PATH)"
BACKUPS_PATH=""        # the folder on the host, if it is a folder
BACKUPS_INSIDE_APP=""  # relative path if it lives inside the app folder
case "$KEEPORT_BACKUP_PATH" in
  /*|./*) BACKUPS_INSIDE_APP="$(inside_app "$KEEPORT_BACKUP_PATH")"
          BACKUPS_PATH="${BACKUPS_INSIDE_APP:+$APP_DIR/$BACKUPS_INSIDE_APP}"; BACKUPS_PATH="${BACKUPS_PATH:-$KEEPORT_BACKUP_PATH}" ;;
  ../*)   BACKUPS_PATH="$APP_DIR/$KEEPORT_BACKUP_PATH" ;;
esac
for inside in "$DATA_INSIDE_APP" "$BACKUPS_INSIDE_APP"; do
  [ -n "$inside" ] && warn "$APP_DIR/$inside is inside the KeePort folder, which every update replaces. It is carried over, but a folder outside it is safer (DEPLOYMENT.md -> Configuration reference)."
done

if [ "$DATA_KIND" = "volume" ]; then
  docker volume inspect "$VOLUME" >/dev/null 2>&1 || die "Docker volume $VOLUME not found - where is the data? (check KEEPORT_DATA in .env)"
  info "Data: Docker volume $VOLUME"
  warn "Your data is in a Docker volume. NAS backup tools such as Hyper Backup or Hybrid Backup Sync don't include it."
  warn "To change that, see DEPLOYMENT.md -> 'Move data from the Docker volume to a folder'."
else
  [ -f "$DATA_PATH/keeport.db" ] || die "No keeport.db in $DATA_PATH (check KEEPORT_DATA in .env)."
  info "Data: folder $DATA_PATH"
fi

TMP="$(mktemp -d "$BASE_DIR/.keeport-update.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

# --- Own changes to docker-compose.yml ------------------------------------------
# The update replaces docker-compose.yml with the one of the new release. Own additions belong into
# docker-compose.override.yml, which Docker Compose reads automatically and which is carried over.
OVERRIDES=()
for name in docker-compose.override.yml docker-compose.override.yaml; do
  [ -f "$APP_DIR/$name" ] && OVERRIDES+=("$name")
done
[ "${#OVERRIDES[@]}" -gt 0 ] && info "Keeping your ${OVERRIDES[*]}"
if [ "$CURRENT" != "unknown" ] \
  && curl -fsSL "https://raw.githubusercontent.com/$REPO/v$CURRENT/docker-compose.yml" -o "$TMP/original-compose.yml" 2>/dev/null; then
  if ! cmp -s "$TMP/original-compose.yml" "$APP_DIR/docker-compose.yml"; then
    warn "Your docker-compose.yml differs from the one of v$CURRENT. The update replaces it, so these changes are lost:"
    diff -u "$TMP/original-compose.yml" "$APP_DIR/docker-compose.yml" | sed -n '3,$p' | sed 's/^/     /' >&2 || true
    warn "Move your additions (e.g. an extra network) into $APP_DIR/docker-compose.override.yml - it is kept on updates."
    warn "Example and details: DEPLOYMENT.md -> 'Own additions to docker-compose.yml'."
    if [ "${IGNORE_COMPOSE_CHANGES:-0}" != "1" ]; then
      [ "${YES:-0}" = "1" ] && die "Stopped because of the changes above. Move them into docker-compose.override.yml, or set IGNORE_COMPOSE_CHANGES=1."
      read -r -p "Update anyway and drop these changes? [y/N] " answer
      case "$answer" in y|Y|yes|Yes|j|J|ja|Ja) ;; *) info "Cancelled. Nothing was changed."; exit 0 ;; esac
    fi
  fi
else
  warn "Could not compare docker-compose.yml with the original of v$CURRENT; own changes in it are replaced by the update."
fi

if [ "${YES:-0}" != "1" ]; then
  read -r -p "KeePort will be stopped briefly, backed up and updated. Continue? [y/N] " answer
  case "$answer" in y|Y|yes|Yes|j|J|ja|Ja) ;; *) info "Cancelled."; exit 0 ;; esac
fi

# --- Download the release ----------------------------------------------------

info "Downloading $TARGET"
curl -fL --progress-bar "https://github.com/$REPO/archive/refs/tags/$TARGET.tar.gz" -o "$TMP/release.tar.gz" \
  || die "Download failed - does the release $TARGET exist?"
tar xzf "$TMP/release.tar.gz" -C "$TMP"
NEW_SRC="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
[ -n "$NEW_SRC" ] && [ -f "$NEW_SRC/docker-compose.yml" ] || die "The archive does not contain a KeePort release."

# --- Stop and back up ---------------------------------------------------------
# Starts the previous container again after a failed backup.
restart_previous() { compose "$APP_DIR" start || docker start "$CONTAINER" >/dev/null || true; }

info "Stopping KeePort"
# An older Compose may reject an edited docker-compose.yml; the container is then stopped directly.
compose "$APP_DIR" stop || docker stop "$CONTAINER" >/dev/null || die "KeePort could not be stopped."

# The copies hold the whole data folder unencrypted (database, keys, admin certificate): only root may read them.
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/keeport-data-v$CURRENT-$STAMP.tgz"
info "Backing up the data to $BACKUP_FILE"
if [ "$DATA_KIND" = "volume" ]; then
  docker run --rm -v "$VOLUME":/data:ro -v "$BACKUP_DIR":/backup alpine \
    tar czf "/backup/$(basename "$BACKUP_FILE")" -C /data . \
    || { restart_previous; die "Backup failed - KeePort keeps running unchanged."; }
else
  tar czf "$BACKUP_FILE" -C "$DATA_PATH" . \
    || { restart_previous; die "Backup failed - KeePort keeps running unchanged."; }
fi
chmod 600 "$BACKUP_FILE"

# --- Swap the folders ---------------------------------------------------------
OLD_DIR="$BASE_DIR/$APP_NAME-old-v$CURRENT-$STAMP"
info "Moving the previous version to $OLD_DIR"
mv "$APP_DIR" "$OLD_DIR"
mv "$NEW_SRC" "$APP_DIR"
cp -p "$OLD_DIR/.env" "$APP_DIR/.env"
for name in "${OVERRIDES[@]}"; do
  cp -p "$OLD_DIR/$name" "$APP_DIR/$name"
done
PINNED="$(env_value KEEPORT_VERSION)"
if [ -n "$PINNED" ] && [ "v${PINNED#v}" != "$TARGET" ]; then
  warn "KEEPORT_VERSION=$PINNED in .env keeps the image at that version. Remove the line to run $TARGET."
fi
# Removed in 0.2.1; a wrong value made the admin console unreachable.
sed -i '/^[#[:space:]]*KEEPORT_ADMIN_PORT=/d' "$APP_DIR/.env"
# Folders inside the old app folder (data, backups) move into the new one.
for inside in "$DATA_INSIDE_APP" "$BACKUPS_INSIDE_APP"; do
  if [ -n "$inside" ] && [ -e "$OLD_DIR/$inside" ]; then
    mkdir -p "$(dirname "$APP_DIR/$inside")"
    mv "$OLD_DIR/$inside" "$APP_DIR/$inside"
  fi
done
# Docker on a NAS does not create a missing folder for a bind mount, so the backup folder is created here.
if [ -n "$BACKUPS_PATH" ] && [ ! -d "$BACKUPS_PATH" ]; then
  info "Creating the backup folder $BACKUPS_PATH"
  mkdir -p "$BACKUPS_PATH"
  chown 1000:1000 "$BACKUPS_PATH"
fi

# Puts the data back as it was before the update, because the new version may already have brought it up to date and
# an older KeePort refuses to start on that (since 0.35). The changed data is kept: next to the data folder, or packed
# next to the data backup for a Docker volume.
restore_data() {
  info "Putting the data back as it was before the update"
  if [ "$DATA_KIND" = "volume" ]; then
    FAILED_DATA="$BACKUP_DIR/keeport-data-failed-$TARGET-$STAMP.tgz"
    # The file names are passed as arguments, never pasted into the command.
    docker run --rm -v "$VOLUME":/data -v "$BACKUP_DIR":/backup alpine sh -c \
      'tar czf "/backup/$1" -C /data . && chmod 600 "/backup/$1" && find /data -mindepth 1 -delete && tar xzf "/backup/$2" -C /data' \
      restore-data "$(basename "$FAILED_DATA")" "$(basename "$BACKUP_FILE")" \
      || warn "The data could not be put back. Restore $BACKUP_FILE into the volume $VOLUME by hand."
  else
    FAILED_DATA="$DATA_PATH.failed-$TARGET-$STAMP"
    { mv "$DATA_PATH" "$FAILED_DATA" && mkdir -p "$DATA_PATH" && chown --reference="$FAILED_DATA" "$DATA_PATH" \
      && chmod --reference="$FAILED_DATA" "$DATA_PATH" && tar xzpf "$BACKUP_FILE" -C "$DATA_PATH"; } \
      || warn "The data could not be put back. Unpack $BACKUP_FILE into $DATA_PATH by hand."
  fi
}

STARTED=0
# Restores the previous version after a failed update and exits.
rollback() {
  warn "$1 - restoring v$CURRENT"
  compose "$APP_DIR" logs --tail 40 "$CONTAINER" || true
  compose "$APP_DIR" down || true
  for inside in "$DATA_INSIDE_APP" "$BACKUPS_INSIDE_APP"; do
    if [ -n "$inside" ] && [ -e "$APP_DIR/$inside" ]; then
      mkdir -p "$(dirname "$OLD_DIR/$inside")"
      mv "$APP_DIR/$inside" "$OLD_DIR/$inside"
    fi
  done
  mv "$APP_DIR" "$BASE_DIR/$APP_NAME-failed-$TARGET-$STAMP"
  mv "$OLD_DIR" "$APP_DIR"
  FAILED_DATA=""
  [ "$STARTED" = "1" ] && restore_data
  # The previous image is still on this machine, so nothing needs to be built or downloaded.
  compose "$APP_DIR" up -d || compose "$APP_DIR" up -d --build \
    || warn "The previous version does not start either - check the logs (an edited docker-compose.yml may need a newer Docker Compose)."
  die "Update to $TARGET failed. v$CURRENT is running again with the data from before the update. Data backup: $BACKUP_FILE${FAILED_DATA:+, data as left by $TARGET: $FAILED_DATA}"
}

# The new docker-compose.yml together with the override must be valid for this Docker Compose.
if ! compose "$APP_DIR" config -q; then
  rollback "docker-compose.yml of $TARGET and your ${OVERRIDES[*]:-settings} do not fit together (see the message above)"
fi

# --- Download or build, start, check health ------------------------------------
if [ "${BUILD:-0}" = "1" ]; then
  info "Building $TARGET from the source code (BUILD=1, this takes a few minutes)"
  compose "$APP_DIR" build || rollback "Build failed"
elif compose "$APP_DIR" pull "$CONTAINER"; then
  info "Downloaded the image of $TARGET"
else
  warn "The image could not be downloaded - building $TARGET from the source code instead (this takes a few minutes)"
  compose "$APP_DIR" build || rollback "Build failed"
fi
info "Starting $TARGET"
STARTED=1
compose "$APP_DIR" up -d || rollback "Start failed"

info "Waiting for KeePort to become ready (up to ${HEALTH_TIMEOUT}s)"
status="unknown"
for ((waited = 0; waited < HEALTH_TIMEOUT; waited += 5)); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$CONTAINER" 2>/dev/null || echo missing)"
  [ "$status" = "healthy" ] && break
  if [ "$(docker inspect -f '{{.RestartCount}}' "$CONTAINER" 2>/dev/null || echo 0)" -ge 3 ]; then
    rollback "The container keeps restarting"
  fi
  sleep 5
done
[ "$status" = "healthy" ] || rollback "KeePort did not become ready in time (status: $status)"

# --- Result --------------------------------------------------------------------
NOW="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$APP_DIR/web/vault/package.json" | head -1)"
info "Done: KeePort v$NOW is running."
echo
echo "  Data backup:        $BACKUP_FILE"
echo "  Previous version:   $OLD_DIR"
echo
echo "  The data backups in $BACKUP_DIR are not encrypted and only readable by root."
echo "  Keep the newest and delete older ones you no longer need."
echo
echo "  When everything works, clean up with:"
echo "    sudo rm -rf \"$OLD_DIR\""
echo "    sudo docker image prune -f     # removes unused old images"
