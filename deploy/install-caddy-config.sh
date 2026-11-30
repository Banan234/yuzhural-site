#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="${1:-/opt/yuzhural-site}"
SOURCE_FILE="$PROJECT_ROOT/infra/caddy/Caddyfile"
TARGET_FILE="/etc/caddy/Caddyfile"
BACKUP_FILE="$TARGET_FILE.bak.$(date +%Y%m%d%H%M%S).$$"
STAGED_FILE="$(sudo mktemp "$TARGET_FILE.new.XXXXXX")"
trap 'sudo rm -f -- "$STAGED_FILE"' EXIT

sudo install -m 0644 "$SOURCE_FILE" "$STAGED_FILE"
sudo caddy fmt --overwrite "$STAGED_FILE"
sudo caddy validate --config "$STAGED_FILE" --adapter caddyfile

if [[ -f "$TARGET_FILE" ]]; then
  sudo cp -p -- "$TARGET_FILE" "$BACKUP_FILE"
fi

sudo mv -f -- "$STAGED_FILE" "$TARGET_FILE"
if ! sudo systemctl reload caddy; then
  if [[ -f "$BACKUP_FILE" ]]; then
    sudo cp -p -- "$BACKUP_FILE" "$STAGED_FILE"
    sudo mv -f -- "$STAGED_FILE" "$TARGET_FILE"
    sudo systemctl reload caddy
  else
    sudo rm -f -- "$TARGET_FILE"
  fi
  exit 1
fi
