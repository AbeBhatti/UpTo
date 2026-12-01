#!/usr/bin/env bash
# Backs up the UpTo database to a local file (WO-10). Supabase's free plan
# keeps no backups, so this is the only copy there is: run it weekly, and
# before any risky change, and keep the files somewhere private.
#
#   scripts/backup-db.sh                    # reads DIRECT_URL from the repo-root .env
#   BACKUP_DIR=~/Drive/upto scripts/backup-db.sh
#
# Read-only: pg_dump only reads. It uses DIRECT_URL (the session pooler,
# port 5432): the transaction pooler cannot run pg_dump.
#
# NEVER commit a dump or upload it as a CI artifact. The repo is public and a
# dump holds every student's email and password hash.
#
# Restore, into a scratch database first, never straight over ours:
#   createdb upto_restore
#   pg_restore --no-owner --no-privileges --dbname "postgresql://localhost/upto_restore" <file>.dump
# (One error, schema "public" already exists, is expected and harmless.)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${DIRECT_URL:-}" && -f "$root/.env" ]]; then
  DIRECT_URL="$(grep -E '^DIRECT_URL=' "$root/.env" | head -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/')"
fi
url="${DIRECT_URL:-}"
if [[ -z "$url" ]]; then
  echo "Set DIRECT_URL (the Supabase session pooler URL, port 5432) in .env or the environment." >&2
  exit 2
fi
if [[ "$url" == *":6543/"* || "$url" == *"pgbouncer=true"* ]]; then
  echo "DIRECT_URL points at the transaction pooler (6543). pg_dump needs the session pooler, port 5432." >&2
  exit 2
fi
# Prisma-only parameters that libpq rejects.
url="$(printf '%s' "$url" | sed -E 's/[?&](connection_limit|pgbouncer|pool_timeout)=[^&]*//g; s/&/?/')"

if ! command -v pg_dump >/dev/null; then
  echo "pg_dump not found. macOS: brew install postgresql@17 (it must be at least the server's version)." >&2
  exit 2
fi

server_major="$(psql "$url" -tAc 'show server_version_num' | cut -c1-2)"
client_major="$(pg_dump --version | grep -oE '[0-9]+' | head -1)"
if (( client_major < server_major )); then
  echo "pg_dump is version $client_major but the database is $server_major; pg_dump refuses older clients." >&2
  echo "macOS: brew install postgresql@$server_major, then run with PATH=\"\$(brew --prefix postgresql@$server_major)/bin:\$PATH\"." >&2
  exit 2
fi

dir="${BACKUP_DIR:-$HOME/upto-backups}"
mkdir -p "$dir"
chmod 700 "$dir"
file="$dir/upto-$(date -u +%Y-%m-%dT%H%MZ).dump"

# The public schema is UpTo's: the app's 20 tables and Prisma's migration history.
pg_dump "$url" --format=custom --schema=public --no-owner --no-privileges --file "$file"
chmod 600 "$file"

tables="$(pg_restore --list "$file" | grep -c ' TABLE DATA ' || true)"
echo "Backed up $tables tables to $file ($(du -h "$file" | cut -f1))."
