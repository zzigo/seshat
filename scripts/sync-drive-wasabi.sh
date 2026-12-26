#!/usr/bin/env bash
set -euo pipefail

LOCAL_LIBROS="/Users/zztt/Library/CloudStorage/GoogleDrive-lucianoazzigotti@gmail.com/My Drive/libros"
WASABI_DEST="wasabi:untref-licmusica/zzttuntref/libros"

echo "==> [1/3] Syncing My Drive/libros -> Wasabi (${WASABI_DEST}) with server-side rename tracking..."
rclone sync "$LOCAL_LIBROS" "$WASABI_DEST" \
  --track-renames \
  --track-renames-strategy size,leaf \
  --size-only \
  --exclude ".DS_Store" \
  --exclude ".seshat/**" \
  --exclude "*.crdownload" \
  --fast-list \
  --transfers 16 \
  --checkers 32 \
  --stats-one-line \
  --stats=10s \
  "$@"

if [[ " $* " != *" --dry-run "* ]]; then
  echo "==> [2/3] Pulling latest Zotero changes into Seshat (waiting until sync finishes)..."
  ssh hetzner 'bash -lc "cd /opt/packages/seshat && npx tsx --env-file=.env scripts/run-zotero-sync-once.ts pull"'

  echo "==> [3/3] Relinking Seshat catalog_artifacts to live Wasabi keys via Zotero linked_file paths..."
  ssh hetzner 'bash -lc "cd /opt/packages/seshat && node --env-file=.env scripts/relink-wasabi-from-zotero.mjs"'
fi

echo "==> All 3 stages complete (Drive -> Wasabi -> Zotero Pull -> Seshat Wasabi Relink)."
