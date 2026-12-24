# Ghost Libraries (Swarmholler) Setup

Seshat integrates [emberian/swarmholler](https://github.com/emberian/swarmholler) as an optional, loopback-only **Ghost Libraries** Dockview pod in `/workspace`.

## Design & Safety Rules

- **Zero BitTorrent on Hetzner**: Seshat only proxies read-only SQLite FTS5 search (`GET /search`, `GET /catalogs`, `GET /status`) and Wayback-cached `.torrent` metadata (`POST /manifest`). Server-side BitTorrent downloads (`POST /save` with `file`/`scimag`) are **never** exposed or called.
- **Local client downloads**: Users open `magnet:` links or download `.torrent` files to their own machine, fetch with their local BitTorrent client, and drop the resulting PDF/EPUB/DJVU onto Seshat.
- **Admin + per-user access**: Admins (`SESHAT_ADMIN_EMAILS` / `SESHAT_ADMIN_GROUPS`) have access automatically. Admins can grant or revoke access for individual users in `/admin` (`Allow ghost search` / `Revoke ghost search`), stored in `catalog_user_accounts.ghost_search_enabled`.

## Installing Swarmholler on Hetzner (Mode 2 — HTTPS-only Starter Index)

Requires ~7 GiB free during the build; final SQLite index is ~1.71 GiB (11.86M Z-Library + Project Gutenberg records).

```bash
ssh hetzner
sudo mkdir -p /opt/swarmholler
sudo chown "$USER:$USER" /opt/swarmholler
git clone https://github.com/emberian/swarmholler.git /opt/swarmholler
cd /opt/swarmholler

python3 -m venv .venv
.venv/bin/python -m pip install duckdb==2.0.1 orjson isal

# Downloads ~1 GB over HTTPS from Hugging Face + Project Gutenberg (no BitTorrent)
.venv/bin/python fetch.py
.venv/bin/python build.py
```

### Optional: Add Magnet Links (HTTPS-only via Wayback)

To attach torrent infohashes (`btih`) to starter catalog hits so the Ghost Libraries pod shows **Open magnet (local)** and **Copy magnet** buttons without joining any BitTorrent swarm on Hetzner:

```bash
cd /opt/swarmholler
mkdir -p aa-index
curl -fsSL 'https://web.archive.org/web/20261210013814id_/https://annas-archive.gl/dyn/torrents.json' -o aa-index/torrents.json
.venv/bin/python map_torrents.py aa-index/torrents.json
```

## Starting via PM2

`ecosystem.config.cjs` automatically registers `seshat-swarmholler` on `127.0.0.1:8743` when `/opt/swarmholler/swarmholler` exists:

```bash
cd /opt/packages/seshat
pm2 reload ecosystem.config.cjs --update-env
pm2 status
curl -fsS http://127.0.0.1:8743/catalogs
```

Keep Caddy unchanged — Swarmholler must remain bound to `127.0.0.1` only.
