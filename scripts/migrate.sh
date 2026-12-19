#!/bin/sh
# Entrypoint of compose.yaml's one-shot `migrate` service, which runs in the
# transit-tracker-api image before transit-tracker-api starts. It matches
# Railway's preDeploy, plus the first import: upstream only syncs on its cron,
# so a fresh database would serve an empty timetable until 03:00.
#
#   migrate.sh          migrate, then sync only if no feed has ever synced
#   migrate.sh --sync   migrate, then sync (pnpm compose:sync)
#
# "Synced" means a row in import_metadata, which upstream writes only after an
# import succeeds, and reads in its own hasEverSynced().
set -eu

synced_feed_count() {
  node -e '
    const { Client } = require("pg");
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    client
      .connect()
      .then(() => client.query("SELECT count(*)::int AS n FROM import_metadata"))
      .then((result) => console.log(result.rows[0].n))
      .finally(() => client.end());
  '
}

pnpm gtfs:db:migrate

if [ "${1:-}" = "--sync" ]; then
  exec node ./dist/cli sync
fi

if [ "$(synced_feed_count)" -gt 0 ]; then
  echo "migrate: feeds already synced, skipping the first import"
  exit 0
fi

echo "migrate: no feed has synced yet, running the first import"
node ./dist/cli sync

# Upstream logs a failed feed sync and exits 0, so check it imported
if [ "$(synced_feed_count)" -eq 0 ]; then
  echo "migrate: the first import failed" >&2
  exit 1
fi
