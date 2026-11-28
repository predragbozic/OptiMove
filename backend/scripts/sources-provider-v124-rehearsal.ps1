[CmdletBinding()]
param([ValidateRange(1,65535)][int]$Port = 55470, [string]$User = 'postgres')

$ErrorActionPreference = 'Stop'
$originalUrl = $env:DATABASE_URL
$originalDraft = $env:OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT
$secret = [IntPtr]::Zero
try {
    if (-not $env:OPTIMOVE_SOURCES_PARTICIPANTS_PREVIOUS_SERVER) { throw 'Set OPTIMOVE_SOURCES_PARTICIPANTS_PREVIOUS_SERVER to the exact previous build checkout.' }
    & node -e 'if (+process.versions.node.split(".")[0] < 20) process.exit(1)'
    if ($LASTEXITCODE -ne 0) { throw 'Node 20 or newer is required.' }
    if (-not $env:DATABASE_URL) {
        $password = $env:PGPASSWORD
        if ($null -eq $password) {
            $secure = Read-Host -AsSecureString "Password for $User on local port $Port (leave blank for trust)"
            $secret = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
            $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secret)
        }
        $login = [uri]::EscapeDataString($User)
        if ($password) { $login += ':' + [uri]::EscapeDataString($password) }
        $env:DATABASE_URL = "postgresql://$login@127.0.0.1:$Port/postgres"
        Remove-Variable password -ErrorAction SilentlyContinue
    }
    $uri = [uri]$env:DATABASE_URL
    if ($uri.Host -notin @('localhost','127.0.0.1','[::1]','::1')) { throw 'Use an isolated loopback PostgreSQL cluster.' }
    Push-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
    try {
        $env:OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT = "1"
        & node --test --test-name-pattern="Sources draft" backend/tests/manual-values-st4.test.mjs
        if ($LASTEXITCODE -ne 0) { throw "Rehearsal failed with exit code $LASTEXITCODE." }
        Write-Output "RESULT: PASS"
    } finally { Pop-Location }
} finally {
    if ($secret -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secret) }
    $env:DATABASE_URL = $originalUrl
    $env:OPTIMOVE_SOURCES_UNDO_CHECK_DRAFT = $originalDraft
}
