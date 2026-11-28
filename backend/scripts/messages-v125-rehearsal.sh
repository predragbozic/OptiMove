#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
node -e 'if (+process.versions.node.split(".")[0] < 20) process.exit(1)'
: "${DATABASE_URL:?Set the URL of an isolated loopback rehearsal cluster}"
node -e 'const u=new URL(process.env.DATABASE_URL); if (!["localhost","127.0.0.1","[::1]"].includes(u.hostname)) { console.error("Use an isolated loopback PostgreSQL cluster."); process.exit(1); }'
: "${OPTIMOVE_MESSAGES_SCOPED_PREVIOUS_SERVER:?Set the exact preceding deployed server checkout path}"
cd "$root"
node scripts/test-runner.mjs --project backend --kind disposable --file messages-scoped-send-http-disposable.test.mjs --file messages-scoped-send-prior-disposable.test.mjs --file messages-send-hidden-roles-disposable.test.mjs
printf "%s\n" "RESULT: PASS"
