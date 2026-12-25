#!/usr/bin/env bash
# Runs the pretend OpenBot stand-in beside a built t3-forge checkout, and points
# the mod's server part at it with <data-dir>/pretend.json.
# Usage: mods/openbot/test/run-stand-in.sh [built-checkout] [data-dir]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
checkout="${1:-$repo/t3code}"
data="${2:-${T3_FORGE_HOME:-$HOME/.t3-forge}/data/openbot}"

if [ ! -d "$checkout/.openbot-src/packages/team-client/src" ]; then
  echo "No built checkout at $checkout (expected .openbot-src/packages/team-client/src)." >&2
  echo "Build it first: node mods/openbot/build.mjs [checkout]" >&2
  exit 1
fi
for tool in bun openssl node; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Needs $tool on PATH." >&2; exit 1; }
done

src="$checkout/.openbot-src"
team="$src/packages/team-client/src"
work="$(mktemp -d "${TMPDIR:-/tmp}/openbot-stand-XXXXXX")"
pid=""
cleaned=0
cleanup() {
  [ "$cleaned" = 1 ] && return 0
  cleaned=1
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  if [ -f "$work/pretend.json.bak" ]; then
    cp "$work/pretend.json.bak" "$data/pretend.json"
  else
    rm -f "$data/pretend.json"
  fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The same layout the checks used: copy the stand-in where ./team-relay and @openbot/contracts/* resolve.
cp "$here/pretend.ts" "$team/t3-try-host.ts"
cp "$here/pretend-more.ts" "$here/pretend-pictures.ts" "$team/"

# A throwaway TLS pair for the stand-in's loopback secure listener.
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" -days 2 -subj "/CN=localhost" >/dev/null 2>&1

(cd "$src" && exec bun packages/team-client/src/t3-try-host.ts "$work/key.pem" "$work/cert.pem") >"$work/out" 2>"$work/err" &
pid=$!

ports=""
for _ in $(seq 1 150); do
  if grep -q '^{' "$work/out" 2>/dev/null; then
    ports="$(grep -m1 '^{' "$work/out")"
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "The stand-in stopped before it was ready:" >&2
    cat "$work/err" >&2
    exit 1
  fi
  sleep 0.1
done
[ -n "$ports" ] || { echo "The stand-in gave no ports. Its log:" >&2; cat "$work/err" >&2; exit 1; }

read -r service secure plain <<< "$(node -e 'const p = JSON.parse(process.argv[1]); process.stdout.write(`${p.service} ${p.secure} ${p.plain}`);' "$ports")"

mkdir -p "$data"
if [ -f "$data/pretend.json" ]; then cp "$data/pretend.json" "$work/pretend.json.bak"; fi
printf '{"api":"http://127.0.0.1:%s","signal":"ws://127.0.0.1:%s"}\n' "$service" "$plain" > "$data/pretend.json"

echo "Stand-in running (service http://127.0.0.1:$service, signal ws://127.0.0.1:$plain, secure https://127.0.0.1:$secure)."
echo "Wrote $data/pretend.json."
echo "Start (or restart) T3 Code with t3-forge now, open the mod and sign in with any e-mail and any code (a code containing WRNG shows the wrong-code error)."
echo "Ctrl+C ends the stand-in and removes pretend.json."

wait "$pid"
