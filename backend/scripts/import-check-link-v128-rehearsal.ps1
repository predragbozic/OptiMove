$ErrorActionPreference = 'Stop'
& node -e @'
const raw=process.env.DATABASE_URL;
if (+process.versions.node.split(".")[0]<20 || !raw) process.exit(1);
try {
  const url=new URL(raw);
  if (!["postgres:","postgresql:"].includes(url.protocol) ||
    !["127.0.0.1","localhost","[::1]"].includes(url.hostname) ||
    ["host","hostaddr","service"].some(key=>url.searchParams.has(key))) process.exit(1);
} catch { process.exit(1); }
'@
if ($LASTEXITCODE -ne 0) { throw 'Use Node 20+ and an isolated loopback DATABASE_URL.' }
Push-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
try {
    & node scripts/test-runner.mjs --project backend --kind disposable --file import-check-link-hidden-seed.test.mjs --file import-check-link-overlap-disposable.test.mjs
    if ($LASTEXITCODE -ne 0) { throw "Rehearsal failed with exit code $LASTEXITCODE." }
    Write-Output 'RESULT: PASS'
} finally { Pop-Location }
