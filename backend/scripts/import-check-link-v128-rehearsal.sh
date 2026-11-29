#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
node <<'JS' || { printf '%s\n' 'Use Node 20+ and an isolated loopback DATABASE_URL.' >&2; exit 1; }
const raw=process.env.DATABASE_URL;
if (+process.versions.node.split(".")[0]<20 || !raw) process.exit(1);
try {
  const url=new URL(raw);
  if (!["postgres:","postgresql:"].includes(url.protocol) ||
    !["127.0.0.1","localhost","[::1]"].includes(url.hostname) ||
    ["host","hostaddr","service"].some(key=>url.searchParams.has(key))) process.exit(1);
} catch { process.exit(1); }
JS
# Git Bash's tar treats native drive-letter archives as remote. The archived
# server helper uses native Windows paths, so select the Windows tar there.
case "$(uname -s)" in
  MINGW*|MSYS*)
    export PATH="$(cygpath -u "${SystemRoot:-C:/Windows}")/System32:$PATH"
    ;;
esac
cd "$root"
node scripts/test-runner.mjs --project backend --kind disposable --file import-check-link-hidden-seed.test.mjs --file import-check-link-overlap-disposable.test.mjs
printf '%s\n' 'RESULT: PASS'
