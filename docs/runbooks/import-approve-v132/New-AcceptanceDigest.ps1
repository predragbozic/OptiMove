param(
  [Parameter(Mandatory)][string] $ObservationsJson,
  [Parameter(Mandatory)][string] $FullGateJson,
  [Parameter(Mandatory)][string] $StaleWriterProof,
  [Parameter(Mandatory)][string] $GitCheckout,
  [Parameter(Mandatory)][string] $OutputJson
)
$ErrorActionPreference='Stop'
$observed=Get-Content -LiteralPath $ObservationsJson -Raw | ConvertFrom-Json -AsHashtable -DateKind String
$gate=Get-Content -LiteralPath $FullGateJson -Raw | ConvertFrom-Json -AsHashtable -DateKind String
foreach($key in 'previousLiveCommit','previousHealthCommit','activationCandidateTree') {
  if($observed[$key] -cnotmatch '^[a-f0-9]{40}$'){throw "Missing or invalid $key"}
}
if($observed.previousDeployStatus -cne 'live' -or $observed.service -cne 'optimove-eu' -or
  $observed.previousLiveCommit -cne $observed.previousHealthCommit -or
  $observed.previousDeployId -cnotmatch '^dep-[a-z0-9]+$' -or
  $observed.renderStartCommand -cne 'npm start' -or
  $observed.migrationAndRuntimeConnectionConfig -cne 'one inherited DATABASE_URL' -or
  $observed.v131MigrationFile -cne 'migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql' -or
  $observed.v131MigrationSha256 -cnotmatch '^[a-f0-9]{64}$' -or
  $observed.independentReviewReference -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,199}$' -or
  $gate.head -cnotmatch '^[a-f0-9]{40}$') {throw 'Incomplete or inconsistent live deployment evidence'}
if(!$gate.Contains('differences') -or @($gate.differences).Count -ne 0 -or
  !$gate.Contains('unresolved') -or @($gate.unresolved).Count -ne 0 -or
  $gate.counts.files -ne 268 -or $gate.counts.pass -ne 3964 -or
  $gate.counts.fail -ne 16 -or $gate.counts.skipped -ne 9){
  throw 'The dormant release report must match the complete rerun of the reviewed v131 backend baseline'
}
$cleanup=@($gate.leftovers)
if($cleanup.Count -ne 4 -or
  (($cleanup.shard | Sort-Object -Unique) -join ',') -cne '0,1,2,3'){
  throw 'Expected cleanup evidence for exactly four disposable shards'
}
foreach($shard in $cleanup){
  if($shard.databases -isnot [array] -or $shard.databases.Count -ne 0){
    throw "Incomplete or nonempty disposable cleanup in shard $($shard.shard)"
  }
}
$timezoneFile='tests-athlete-device-timezone.test.mjs'
$timezoneTest="13. the worker's occurrence-generation phase catches an ahead athlete's occurrence in its very next cycle, well before the 5-minute interval would even repeat"
$delta=@($gate.historicalDifferences)
$control=@($gate.overlays)
if($delta.Count -ne 1 -or $delta[0].file -cne $timezoneFile -or
  $delta[0].before[0] -cne 'pass' -or $delta[0].before[2] -ne 26 -or
  $delta[0].after[0] -cne 'xfail' -or $delta[0].after[2] -ne 25 -or
  $delta[0].after[3] -ne 1 -or @($delta[0].after[7]).Count -ne 1 -or
  $delta[0].after[7][0] -cne $timezoneTest -or $control.Count -ne 1 -or
  $control[0].file -cne $timezoneFile -or $control[0].baseHead -cne $gate.baseline -or
  $control[0].rawLog -cne $delta[0].log -or
  @($control[0].baseLog,$control[0].candidateLog,$control[0].rawLog | Sort-Object -Unique).Count -ne 3){
  throw 'Missing independently reproduced timezone #13 historical difference'
}
$timezoneProof=[ordered]@{}
foreach($lane in 'baseLog','candidateLog','rawLog'){
  $log=$control[0][$lane]
  $events=@(Get-Content -LiteralPath $log | Where-Object {$_ -like '@@optimove-test@@ *'} |
    ForEach-Object {$_.Substring('@@optimove-test@@ '.Length) | ConvertFrom-Json -AsHashtable})
  $failures=@($events | Where-Object {$_.e -ceq 'fail'})
  $summaries=@($events | Where-Object {$_.e -ceq 'summary'})
  if($failures.Count -ne 1 -or $failures[0].name -cne $timezoneTest -or
    $summaries.Count -ne 1 -or $summaries[0].counts.tests -ne 26 -or
    $summaries[0].counts.passed -ne 25 -or $summaries[0].counts.failed -ne 1){
    throw "Timezone #13 evidence differs in $lane"
  }
  $timezoneProof[$lane]=(Get-FileHash -LiteralPath $log -Algorithm SHA256).Hash.ToLowerInvariant()
}
foreach($key in 'migratorOwnerMatchesSupabaseInspector','effectiveOwnerAclVerified','closedV131CatalogExact') {
  if($observed[$key] -isnot [bool] -or !$observed[$key]){throw "Missing verified boolean $key"}
}
$utc=[DateTimeOffset]::ParseExact($observed.observedAt,'yyyy-MM-ddTHH:mm:ss.fffZ',
  [Globalization.CultureInfo]::InvariantCulture,
  [Globalization.DateTimeStyles]::AssumeUniversal)
if($utc -gt [DateTimeOffset]::UtcNow){throw 'Deployment observations are in the future'}

function Resolve-Tree([string]$commit){
  $tree=git -C $GitCheckout rev-parse --verify "$commit^{tree}"
  if($LASTEXITCODE -ne 0 -or $tree -cnotmatch '^[a-f0-9]{40}$'){throw 'Exact local Git commit is missing'}
  $tree.Trim()
}
if((Resolve-Tree $observed.previousLiveCommit) -cne (Resolve-Tree $gate.head)){
  throw 'The dormant production tree differs from its reconciled full gate'
}
$activationTree=git -C $GitCheckout rev-parse --verify "$($observed.activationCandidateTree)^{tree}"
if($LASTEXITCODE -ne 0 -or $activationTree -cne $observed.activationCandidateTree){
  throw 'The reviewed unpinned activation tree is missing'
}
$installedHash=git -C $GitCheckout rev-parse --verify "$($observed.previousLiveCommit):$($observed.v131MigrationFile)"
if($LASTEXITCODE -ne 0 -or $installedHash -cnotmatch '^[a-f0-9]{40}$'){
  throw 'The v131 migration file is absent from the verified live commit'
}
$start=[Diagnostics.ProcessStartInfo]::new("git")
$start.WorkingDirectory=(Resolve-Path -LiteralPath $GitCheckout).Path
$start.UseShellExecute=$false
$start.RedirectStandardOutput=$true
foreach($arg in @('cat-file','blob',$installedHash)){$start.ArgumentList.Add($arg)}
$process=[Diagnostics.Process]::Start($start)
$sha=[Security.Cryptography.SHA256]::Create()
try {
  $blobHash=[Convert]::ToHexString($sha.ComputeHash($process.StandardOutput.BaseStream)).ToLowerInvariant()
  $process.WaitForExit()
  if($process.ExitCode -ne 0 -or $blobHash -cne $observed.v131MigrationSha256){
    throw 'The supplied v131 registry checksum differs from the exact live Git blob'
  }
} finally {
  $sha.Dispose()
  $process.Dispose()
}
if(-not (Test-Path -LiteralPath $StaleWriterProof -PathType Leaf)){
  throw 'Exact stale-writer rehearsal evidence is missing'
}

$packet=[ordered]@{
  schema='optimove.imports.approve.activation.v1'
  service=$observed.service
  previousLiveCommit=$observed.previousLiveCommit
  previousDeployId=$observed.previousDeployId
  previousDeployStatus=$observed.previousDeployStatus
  previousHealthCommit=$observed.previousHealthCommit
  observedAt=$observed.observedAt
  renderStartCommand=$observed.renderStartCommand
  migrationAndRuntimeConnectionConfig=$observed.migrationAndRuntimeConnectionConfig
  v131MigrationFile=$observed.v131MigrationFile
  v131MigrationSha256=$observed.v131MigrationSha256
  migratorOwnerMatchesSupabaseInspector=$observed.migratorOwnerMatchesSupabaseInspector
  effectiveOwnerAclVerified=$observed.effectiveOwnerAclVerified
  closedV131CatalogExact=$observed.closedV131CatalogExact
  staleWriterFenceProofSha256=(Get-FileHash -LiteralPath $StaleWriterProof -Algorithm SHA256).Hash.ToLowerInvariant()
  fullGateEvidenceSha256=(Get-FileHash -LiteralPath $FullGateJson -Algorithm SHA256).Hash.ToLowerInvariant()
  timezoneProofSha256=$timezoneProof
  activationCandidateTree=$observed.activationCandidateTree
  independentReviewReference=$observed.independentReviewReference
}
$stream=[IO.File]::Open($OutputJson,[IO.FileMode]::CreateNew)
try {
  $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($packet | ConvertTo-Json -Depth 3 -Compress))
  $stream.Write($bytes,0,$bytes.Length)
} finally { $stream.Dispose() }
(Get-FileHash -LiteralPath $OutputJson -Algorithm SHA256).Hash.ToLowerInvariant()
