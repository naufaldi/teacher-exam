#!/usr/bin/env bash
# Runs the real Wrangler binary with the rehearsal's disposable synthetic config only.
# Strips caller-supplied config/cwd/env-file flags, refuses remote/env selection, and clears
# shell-exported Cloudflare/Wrangler overrides so a developer's environment cannot change the
# rehearsal's Worker vars, service targets or D1 target.
set -euo pipefail

: "${REHEARSAL_REAL_WRANGLER:?REHEARSAL_REAL_WRANGLER is required}"
: "${REHEARSAL_WRANGLER_CONFIG:?REHEARSAL_WRANGLER_CONFIG is required}"
: "${REHEARSAL_WRANGLER_CWD:?REHEARSAL_WRANGLER_CWD is required}"
: "${REHEARSAL_WRANGLER_ENV_FILE:?REHEARSAL_WRANGLER_ENV_FILE is required}"

args=()
skip=0
for arg in "$@"; do
  if [ "$skip" = 1 ]; then
    skip=0
    continue
  fi
  case "$arg" in
    --config|-c|--cwd|--env-file)
      skip=1
      ;;
    --config=*|-c=*|--cwd=*|--env-file=*)
      ;;
    --remote|--remote=*|--env|-e|--env=*|-e=*)
      printf 'wrangler-isolated: refusing %s; the rehearsal is local and uses its synthetic config only\n' "$arg" >&2
      exit 2
      ;;
    *)
      args+=("$arg")
      ;;
  esac
done

exec env \
  -u CLOUDFLARE_ENV \
  -u CLOUDFLARE_INCLUDE_PROCESS_ENV \
  -u CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV \
  -u CLOUDFLARE_ACCOUNT_ID \
  -u CLOUDFLARE_API_TOKEN \
  -u CLOUDFLARE_API_KEY \
  -u CLOUDFLARE_EMAIL \
  -u CLOUDFLARE_API_BASE_URL \
  -u WRANGLER_CI_OVERRIDE_NAME \
  -u WRANGLER_BUILD_CONDITIONS \
  -u WRANGLER_BUILD_PLATFORM \
  -u WRANGLER_LOG \
  -u WRANGLER_LOG_PATH \
  -u NODE_ENV \
  WRANGLER_SEND_METRICS=false \
  WRANGLER_SEND_ERROR_REPORTS=false \
  "$REHEARSAL_REAL_WRANGLER" \
  ${args[@]+"${args[@]}"} \
  --config="$REHEARSAL_WRANGLER_CONFIG" \
  --cwd="$REHEARSAL_WRANGLER_CWD" \
  --env-file="$REHEARSAL_WRANGLER_ENV_FILE"
