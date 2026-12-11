#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -sm)" == "Darwin arm64" ]]; then
  resources=$(cd "$(dirname "$0")/../../.." && pwd)
  runtime="$resources/uwork-expert-runtime"
  if [[ ! -d "$runtime" && -n "${LOBSTERAI_ELECTRON_PATH:-}" ]]; then
    runtime="$(dirname "$LOBSTERAI_ELECTRON_PATH")/../Resources/uwork-expert-runtime"
  fi
  export PLAYWRIGHT_BROWSERS_PATH="$runtime/browsers"
  export PLAYWRIGHT_MCP_EXECUTABLE_PATH="$runtime/chromium/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
  exec "$runtime/bin/node" "$runtime/playwright-core/lib/tools/cli-client/cli.js" "$@"
fi

has_session_flag="false"
for arg in "$@"; do
  case "$arg" in
    --session|--session=*)
      has_session_flag="true"
      break
      ;;
  esac
done

cmd=(npx --yes --package @playwright/cli playwright-cli)
if [[ "${has_session_flag}" != "true" && -n "${PLAYWRIGHT_CLI_SESSION:-}" ]]; then
  cmd+=(--session "${PLAYWRIGHT_CLI_SESSION}")
fi
cmd+=("$@")

exec "${cmd[@]}"
