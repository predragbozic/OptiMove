#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
node -e 'if (+process.versions.node.split(".")[0] < 20) process.exit(1)'
: "${DATABASE_URL:?Set the URL of an isolated loopback rehearsal cluster}"
node -e 'const u=new URL(process.env.DATABASE_URL); if (!["localhost","127.0.0.1","[::1]"].includes(u.hostname)) { console.error("Use an isolated loopback PostgreSQL cluster."); process.exit(1); }'
: "${OPTIMOVE_SOURCES_PARTICIPANTS_PREVIOUS_SERVER:?Set the exact previous build checkout path}"
cd "$root"
OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT=1 node --test --test-name-pattern="Sources draft" backend/tests/manual-values-st4.test.mjs
printf "%s\n" "RESULT: PASS"
