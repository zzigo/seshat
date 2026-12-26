#!/usr/bin/env bash

# Required parameters:
# @raycast.schemaVersion 1
# @raycast.title updateseshat
# @raycast.mode fullOutput

# Optional parameters:
# @raycast.icon 📚
# @raycast.packageName Seshat

# Documentation:
# @raycast.description Sync My Drive/libros -> Wasabi (preserving .seshat/) and auto-relink Seshat catalog from Zotero
# @raycast.author Luciano Azzigotti

set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

exec /Users/zztt/projects/packages/seshat/scripts/sync-drive-wasabi.sh "$@"
