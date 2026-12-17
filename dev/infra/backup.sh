#!/bin/bash
# Pull a backup of the production database and server config over SSH into
# this script's directory. Each file is replaced only after a good pull, and
# the script exits 1 if any pull fails. Run it from a machine that keeps a
# history of the directory.
#
# Restore: create the roles from db-prod-roles.sql with psql, then load
# db-prod.dump with pg_restore. db-prod-saves.csv is the reference file for
# `pdx-admin reprocess --reference`. Uploaded saves live in R2 and need a
# backup of their own.

set -uo pipefail
umask 077

cd "$(dirname "$0")" || exit 1

host=${PDX_BACKUP_HOST:-ubuntu@app.pdx.tools}
compose='pdx-tools/docker-compose.sh exec -T --user postgres db'
failed=0

backup() {
    local out="$1"
    shift
    if "$@" > "$out.tmp" && [ -s "$out.tmp" ]; then
        mv "$out.tmp" "$out"
    else
        echo "$(date): FAILED to back up $out" >&2
        rm -f "$out.tmp"
        failed=1
    fi
}

echo "$(date): starting db backup"
backup db-prod.dump ssh "$host" "$compose pg_dump --format=custom --exclude-table='*prisma*'"
# Roles are cluster objects, so pg_dump leaves them out.
backup db-prod-roles.sql ssh "$host" "$compose pg_dumpall --roles-only"
backup db-prod-saves.csv ssh "$host" "$compose psql --command '\\COPY eu4_saves TO STDOUT CSV HEADER'"
backup config-prod.tar ssh "$host" 'tar -c -f - -C pdx-tools .'
# The roles and the config hold secrets and stay private. Tools outside this
# account read the dump and the CSV.
chmod 644 db-prod.dump db-prod-saves.csv 2> /dev/null

if [ "$failed" -ne 0 ]; then
    echo "$(date): pdx-tools backup FAILED" >&2
    exit 1
fi

echo "$(date): done with pdx-tools backup"
