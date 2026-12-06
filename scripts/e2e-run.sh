#!/usr/bin/env bash
# Runs Playwright end-to-end cases against a deployed environment (AIDH_SERVICE_WEB_URL) in its own copy of the
# checkout, so several of these commands (and the smoke set) can run at the same time in one execution environment
# (TD-1108):
#   - own copy with its own `npm ci` (npm ci deletes node_modules, which another command may be using);
#   - own TMPDIR (globalSetup writes the fake-microphone WAVs under os.tmpdir());
#   - own Xvfb display, searched upward from the given number (xvfb-run -a -n <number>).
# Test output is copied back to test-results/e2e-run-<number>/. Exits with Playwright's exit code.
#
# Usage: bash scripts/e2e-run.sh <display number> <playwright test arguments...>
# Example: AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 151 tests/e2e/captionFlow.spec.ts -g "FIN-1"
# Optional E2E_CONFIG selects the Playwright configuration (default playwright.functional.config.ts), e.g.
#   E2E_CONFIG=playwright.load.config.ts bash scripts/e2e-run.sh 211 tests/e2e/meetingLoad.load.ts
set -euo pipefail

usage() {
  echo "usage: bash scripts/e2e-run.sh <display number> <playwright test arguments...>" >&2
  exit 2
}

[[ $# -ge 2 ]] || usage
display="$1"
shift
[[ "$display" =~ ^[0-9]+$ ]] || usage

if [[ -z "${AIDH_SERVICE_WEB_URL:-}" ]]; then
  echo "e2e-run.sh 只对已部署的环境运行：请设置 AIDH_SERVICE_WEB_URL" >&2
  exit 2
fi

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

config="${E2E_CONFIG:-playwright.functional.config.ts}"
if [[ ! "$config" =~ ^playwright(\.[a-z]+)?\.config\.ts$ || ! -f "$repo/$config" ]]; then
  echo "e2e-run.sh: E2E_CONFIG 必须是仓库根目录下存在的 playwright[.<名称>].config.ts" >&2
  exit 2
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/rtmt-e2e-${display}-XXXXXX")"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT

# Copy of the checkout without dependencies, build output and earlier results.
tar -C "$repo" \
  --exclude=./node_modules --exclude=./dist --exclude=./test-results --exclude=./playwright-report --exclude=./.git \
  -cf - . | tar -C "$work" -xf -
mkdir -p "$work/.tmp"

cd "$work"
echo "e2e-run.sh [$display]: installing dependencies in $work"
npm ci --no-audit --no-fund --loglevel=error

echo "e2e-run.sh [$display]: running playwright test $*"
set +e
TMPDIR="$work/.tmp" xvfb-run -a -n "$display" --server-args="-screen 0 1920x1080x24" \
  npx playwright test -c "$config" "$@"
status=$?
set -e

if [[ -d "$work/test-results" ]]; then
  mkdir -p "$repo/test-results/e2e-run-$display"
  cp -R "$work/test-results/." "$repo/test-results/e2e-run-$display/"
fi
echo "e2e-run.sh [$display]: playwright exited with $status"
exit "$status"
