#!/usr/bin/env bash
set -euo pipefail

command=${1:-}
container=${2:-}
archive=${3:-}
if [[ $# != 3 || ! $container =~ ^acd-phase[23]-[A-Za-z0-9_.-]+$ || ! $command =~ ^(backup|restore)$ ]]; then
  echo 'Usage: recovery.sh backup|restore acd-phase2-or-phase3-LOCAL_CONTAINER ARCHIVE' >&2
  exit 2
fi

if [[ $command == backup ]]; then
  # Noclobber protects a previous backup. Only link a completed archive.
  temporary=$(mktemp -- "${archive}.XXXXXX")
  trap 'rm -f -- "$temporary"' EXIT
  docker exec "$container" pg_dump -U postgres --no-password -d acd_phase1 \
    --format=custom --strict-names --schema=acd \
    --exclude-table-data=acd.proposal_principals --exclude-table-data=acd.editor_principals \
    --exclude-table-data=acd.candidate_deletions --exclude-table-data=acd.candidate_privacy_ready >"$temporary"
  ln -T -- "$temporary" "$archive"
  exit 0
fi

if [[ ! -f $archive ]]; then
  echo 'Supply a trusted Phase 2 archive from the backup command.' >&2
  exit 2
fi
# Old Phase 2 archives rely on migrations to create Phase 3 roles later.
archive_entries=$(docker exec -i "$container" pg_restore --list < "$archive")
editorial_roles=false
if [[ $archive_entries == *"FUNCTION acd editorial_inspect("* ]]; then editorial_roles=true; fi
candidate_roles=false
if [[ $archive_entries == *"TABLE acd candidate_accounts "* ]]; then candidate_roles=true; fi
docker exec -i "$container" psql -X -U postgres -d acd_phase1 --no-password -v ON_ERROR_STOP=1 \
  -v editorial_roles="$editorial_roles" -v candidate_roles="$candidate_roles" <<'SQL'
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
\if :editorial_roles
CREATE ROLE acd_phase3_editor NOLOGIN;
CREATE ROLE acd_phase3_editorial_executor NOLOGIN;
\endif
\if :candidate_roles
CREATE ROLE acd_candidate_service NOLOGIN;
CREATE ROLE acd_candidate_alert_worker NOLOGIN;
CREATE ROLE acd_candidate_executor NOLOGIN;
CREATE ROLE acd_employer_intake NOLOGIN;
CREATE ROLE acd_employer_operator NOLOGIN;
\endif
COMMIT;
SQL

docker exec -i "$container" pg_restore -U postgres --no-password -d acd_phase1 \
  --single-transaction --exit-on-error < "$archive"
