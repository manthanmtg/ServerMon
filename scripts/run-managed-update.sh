#!/usr/bin/env bash
set -euo pipefail

umask 077

if [ "$#" -lt 4 ]; then
  echo "Usage: $0 <run_dir> <run_id> -- <command> [args...]" >&2
  exit 64
fi

RUN_DIR="$1"
RUN_ID="$2"
shift 2

if [ "$1" != "--" ]; then
  echo "Expected '--' separator before updater command" >&2
  exit 64
fi
shift

if [ "$#" -eq 0 ]; then
  echo "Missing updater command" >&2
  exit 64
fi

if [[ ! "$RUN_ID" =~ ^[0-9A-Za-z_-]{1,64}$ ]]; then
  echo "Invalid run ID: $RUN_ID" >&2
  exit 64
fi

mkdir -p "$RUN_DIR"

BASE_PATH="${RUN_DIR}/servermon_update_${RUN_ID}"
LOCK_FILE="${RUN_DIR}/servermon_update.lock"
ADMISSION_FILE="${BASE_PATH}.admission.json"
OUTCOME_FILE="${BASE_PATH}.outcome.json"

now_iso() {
  date -u +"%Y-%m-%dT%H:%M:%SZ"
}

write_atomic_json() {
  local target="$1"
  local content="$2"
  local tmp="${target}.tmp.$$"
  printf '%s\n' "$content" > "$tmp"
  mv -f "$tmp" "$target"
}

read_boot_id() {
  if [ -r /proc/sys/kernel/random/boot_id ]; then
    tr -d ' \t\r\n' < /proc/sys/kernel/random/boot_id 2>/dev/null || true
  fi
}

read_start_time_ticks() {
  local pid="$1"
  local stat_file="/proc/${pid}/stat"
  if [ -r "$stat_file" ]; then
    local raw
    raw=$(cat "$stat_file" 2>/dev/null || true)
    if [ -n "$raw" ]; then
      local after_comm="${raw##*) }"
      awk '{print $20}' <<< "$after_comm" 2>/dev/null || true
    fi
  fi
}

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  RECORDED_AT="$(now_iso)"
  write_atomic_json "$ADMISSION_FILE" "{\"runId\":\"${RUN_ID}\",\"admitted\":false,\"reason\":\"busy\",\"recordedAt\":\"${RECORDED_AT}\"}"
  exit 75
fi

WRAPPER_PID="$$"
BOOT_ID="$(read_boot_id)"
START_TICKS="$(read_start_time_ticks "$WRAPPER_PID")"
ADMITTED_AT="$(now_iso)"

IDENTITY_JSON="{\"pid\":${WRAPPER_PID}"
if [ -n "$START_TICKS" ]; then
  IDENTITY_JSON="${IDENTITY_JSON},\"startTimeTicks\":\"${START_TICKS}\""
fi
if [ -n "$BOOT_ID" ]; then
  IDENTITY_JSON="${IDENTITY_JSON},\"bootId\":\"${BOOT_ID}\""
fi
IDENTITY_JSON="${IDENTITY_JSON}}"

write_atomic_json "$ADMISSION_FILE" "{\"runId\":\"${RUN_ID}\",\"admitted\":true,\"admittedAt\":\"${ADMITTED_AT}\",\"wrapperIdentity\":${IDENTITY_JSON}}"

set +e
"$@" 9>&-
EXIT_CODE=$?
set -e

FINISHED_AT="$(now_iso)"
if [ "$EXIT_CODE" -eq 0 ]; then
  STATUS="completed"
else
  STATUS="failed"
fi

write_atomic_json "$OUTCOME_FILE" "{\"runId\":\"${RUN_ID}\",\"status\":\"${STATUS}\",\"exitCode\":${EXIT_CODE},\"finishedAt\":\"${FINISHED_AT}\"}"

exec 9>&-
exit "$EXIT_CODE"
