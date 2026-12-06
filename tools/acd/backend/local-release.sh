#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  printf '%s\n' 'Usage: bash tools/acd/backend/local-release.sh check /absolute/retained-replay.json' \
    '       bash tools/acd/backend/local-release.sh serve /absolute/private/session.json' >&2
  exit 2
}

[[ $# == 2 && $2 == /* ]] || usage
case "$1" in
  check)
    [[ -f $2 && -r $2 ]] || usage
    runner_args=("$2") ;;
  serve)
    [[ -d $(dirname -- "$2") && ! -e $2 && ! -L $2 ]] || usage
    runner_args=(--serve "$2") ;;
  *) usage ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.."
# Next loads dotenv files from the checkout after the environment is cleared.
for dotenv in .env .env.local .env.{development,production,test}{,.local}; do
  if [[ -e $dotenv || -L $dotenv ]]; then
    printf 'Local release cannot start with Next.js environment file %s. Use a clean checkout.\n' "$dotenv" >&2
    exit 1
  fi
done
[[ -x node_modules/.bin/tsx ]] || { printf '%s\n' 'Install the project dependencies first.' >&2; exit 1; }

docker_local=(env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH
  docker --host=unix:///var/run/docker.sock)
container=
runner_pid=
cleanup() {
  if [[ -n $runner_pid ]]; then
    kill -TERM "$runner_pid" 2>/dev/null || true
    wait "$runner_pid" 2>/dev/null || true
  fi
  if [[ -n $container ]]; then
    "${docker_local[@]}" rm -fv "$container" >/dev/null
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
container=$("${docker_local[@]}" run --detach --pull=never --publish 127.0.0.1::5432 \
  --env POSTGRES_DB=acd_phase1 --env POSTGRES_PASSWORD \
  postgres:17@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9)
port=$("${docker_local[@]}" port "$container" 5432/tcp)
if [[ ! $port =~ ^127[.]0[.]0[.]1:([0-9]+)$ ]]; then
  printf '%s\n' 'PostgreSQL was not bound to a loopback port.' >&2
  exit 1
fi
database_url="postgresql://postgres:${POSTGRES_PASSWORD}@${port}/acd_phase1"
unset POSTGRES_PASSWORD

for ((attempt = 0; attempt < 60; attempt++)); do
  if "${docker_local[@]}" exec "$container" pg_isready -h 127.0.0.1 -U postgres -d acd_phase1 --quiet; then
    break
  fi
  sleep 1
done
if (( attempt == 60 )); then
  printf '%s\n' 'Disposable PostgreSQL did not become ready.' >&2
  exit 1
fi

# Pass only the local runner's dependencies and throwaway credentials to Node and its Next child.
runner_env=(PATH="$PATH" ACD_PHASE1_DATABASE_URL="$database_url")
if [[ -n ${ACD_LOCAL_CHROMIUM:-} ]]; then runner_env+=(ACD_LOCAL_CHROMIUM="$ACD_LOCAL_CHROMIUM"); fi
if [[ -n ${ACD_LOCAL_PLAYWRIGHT:-} ]]; then runner_env+=(ACD_LOCAL_PLAYWRIGHT="$ACD_LOCAL_PLAYWRIGHT"); fi
env -i "${runner_env[@]}" node --import tsx tools/acd/backend/local-release.ts "${runner_args[@]}" &
runner_pid=$!
status=0
wait "$runner_pid" || status=$?
runner_pid=
exit "$status"
