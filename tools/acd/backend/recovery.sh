#!/usr/bin/env bash
set -euo pipefail

command=${1:-}
container=${2:-}
archive=${3:-}
if [[ $# != 3 || ! $container =~ ^acd-phase2-[A-Za-z0-9_.-]+$ || ! $command =~ ^(backup|restore)$ ]]; then
  echo 'Usage: recovery.sh backup|restore acd-phase2-LOCAL_CONTAINER ARCHIVE' >&2
  exit 2
fi

if [[ $command == backup ]]; then
  # Noclobber protects a previous backup. Only link a completed archive.
  temporary=$(mktemp -- "${archive}.XXXXXX")
  trap 'rm -f -- "$temporary"' EXIT
  docker exec "$container" pg_dump -U postgres --no-password -d acd_phase1 \
    --format=custom --strict-names --schema=acd \
    --exclude-table-data=acd.proposal_principals >"$temporary"
  ln -T -- "$temporary" "$archive"
  exit 0
fi

if [[ ! -f $archive ]]; then
  echo 'Supply a trusted Phase 2 archive from the backup command.' >&2
  exit 2
fi
docker exec -i "$container" psql -X -U postgres -d acd_phase1 --no-password -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DO $$
BEGIN
  IF pg_catalog.to_regnamespace('acd') IS NOT NULL THEN
    RAISE EXCEPTION 'Restore requires a fresh catalogue database';
  END IF;
END;
$$;

-- Group roles and the SECURITY DEFINER owner are cluster-level objects. Restore
-- local group roles only. Provision and bind real logins separately.
CREATE ROLE acd_phase1_reader NOLOGIN;
CREATE ROLE acd_phase1_history_reader NOLOGIN;
CREATE ROLE acd_phase1_proposer NOLOGIN;
CREATE ROLE acd_phase1_proposal_executor NOLOGIN;
COMMIT;
SQL

docker exec -i "$container" pg_restore -U postgres --no-password -d acd_phase1 \
  --single-transaction --exit-on-error < "$archive"
