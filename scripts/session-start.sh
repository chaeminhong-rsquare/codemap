#!/usr/bin/env bash
# Claude Code SessionStart hook: ensure the codemap daemon is up and surface
# a viewer URL for the session's project directory (ad-hoc path mode).
#
# Idempotent: if the daemon is already listening it just prints the URL;
# only a freshly-started daemon opens a browser tab (avoids tab spam on
# every resume/clear).
set -uo pipefail

CODEMAP_ROOT="/Users/hongchaemin/Company/projects/codemap"
PORT="${CODEMAP_PORT:-7878}"
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
HEALTH="http://127.0.0.1:${PORT}/healthz"

is_up() { curl -fsS "$HEALTH" >/dev/null 2>&1; }

started=0
if ! is_up; then
  mkdir -p "$CODEMAP_ROOT/.codemap"
  (
    cd "$CODEMAP_ROOT/packages/server" || exit 1
    nohup node_modules/.bin/tsx src/main.ts --port "$PORT" \
      > "$CODEMAP_ROOT/.codemap/daemon.log" 2>&1 &
  )
  started=1
  for _ in $(seq 1 20); do
    is_up && break
    sleep 0.2
  done
fi

# percent-encode the path for the query string; node is guaranteed present
# inside the codemap repo, fall back to python3, then raw.
encode() {
  if command -v node >/dev/null 2>&1; then
    node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import sys,urllib.parse; sys.stdout.write(urllib.parse.quote(sys.argv[1], safe=""))' "$1"
  else
    printf '%s' "$1"
  fi
}

URL="http://127.0.0.1:${PORT}/viewer/?path=$(encode "$PROJECT_DIR")"

if [ "$started" -eq 1 ]; then
  if is_up; then
    command -v open >/dev/null 2>&1 && open "$URL" >/dev/null 2>&1 || true
    echo "codemap: daemon started — viewer at $URL"
  else
    echo "codemap: daemon failed to start (see $CODEMAP_ROOT/.codemap/daemon.log)"
  fi
else
  echo "codemap: viewer at $URL"
fi
