#!/usr/bin/env sh
set -eu
umask 077
mkdir -p backups
raw=$(mktemp backups/vora-XXXXXXXX.sql.part)
compressed="$raw.gz.part"
trap 'rm -f "$raw" "$compressed"' 0
trap 'exit 1' 1 2 3 15
# POSIX sh cannot detect a failed first command in a pipeline. Check pg_dump itself.
docker compose exec -T postgres pg_dump -U vora --no-owner --no-acl vora > "$raw"
test -s "$raw"
gzip -c "$raw" > "$compressed"
gzip -t "$compressed"
file="backups/vora-$(date -u +%Y%m%dT%H%M%SZ)-$(basename "$raw" .sql.part).sql.gz"
mv "$compressed" "$file"
printf 'Backup do banco salvo em %s\nGuarde a MASTER_KEY separadamente. Os vídeos locais exigem backup do volume media.\n' "$file"
