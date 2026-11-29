param([Parameter(Mandatory)][ValidateSet('preflight','postcheck')][string] $Mode)
$ErrorActionPreference='Stop'
$path=Join-Path $PSScriptRoot ($Mode+'.sql')
$psqlArgs=@('--no-psqlrc','--no-password','--single-transaction','--quiet','--no-align','--tuples-only',
  '--field-separator=|','--set=ON_ERROR_STOP=1','--command=SET TRANSACTION READ ONLY',('--file='+$path))
$values=@(& psql @psqlArgs)
if($LASTEXITCODE -ne 0){throw "Imports Approve $Mode SQL failed"}
$expected=if($Mode -eq 'preflight'){4}else{8}
if($values.Count -ne 1 -or ($values[0] -split '\|').Count -ne $expected -or
  ($values[0] -split '\|' | Where-Object {$_ -cne 't'})){
  throw "Imports Approve $Mode contains a failed or missing check: $($values -join ' ')"
}
"Imports Approve $Mode passed $expected/$expected read-only checks."
