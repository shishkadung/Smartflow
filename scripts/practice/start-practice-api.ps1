[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$DestinationRoot,
    [ValidateRange(1024, 65535)][int]$Port = 8000,
    [string]$Php = 'C:\xampp\php\php.exe',
    [switch]$Foreground
)

$ErrorActionPreference = 'Stop'
$practiceRoot = [IO.Path]::GetFullPath($DestinationRoot)
$practiceMarker = Join-Path $practiceRoot '.smartflow-practice-root.json'
if (-not (Test-Path -LiteralPath $practiceMarker -PathType Leaf)) { throw 'Use a separate root created by copy-practice-source.ps1.' }
$practiceIdentity = Get-Content -LiteralPath $practiceMarker -Raw | ConvertFrom-Json
if ($practiceIdentity.format -ne 'smartflow-practice-v1') { throw 'Unknown practice root format.' }
$practiceSettingsFile = Join-Path $practiceRoot 'backend/backend/api/.env'
if (-not (Test-Path -LiteralPath $practiceSettingsFile -PathType Leaf)) { throw 'Create the practice API .env first. The working API environment is never used.' }
$practiceSettings = @{}
foreach ($practiceLine in Get-Content -LiteralPath $practiceSettingsFile) {
    if ($practiceLine.TrimStart().StartsWith('#') -or $practiceLine -notmatch '=') { continue }
    $practicePair = $practiceLine -split '=', 2
    $practiceSettings[$practicePair[0].Trim()] = $practicePair[1].Trim()
}
if ($practiceSettings['DB_NAME'] -notmatch '^smartflow_group_test_[A-Za-z0-9_]{1,40}$' -or
    $practiceSettings['DB_HOST'] -notin @('localhost', '127.0.0.1') -or
    $practiceSettings['APP_ENV'] -ne 'development' -or
    $practiceSettings['ALLOW_DEV_TOOLS'] -ne 'false') {
    throw 'The practice API requires a local smartflow_group_test_ database, APP_ENV=development and ALLOW_DEV_TOOLS=false.'
}
$practiceLauncher = Join-Path $practiceRoot 'scripts/start-api-dev.ps1'
if (-not (Test-Path -LiteralPath $practiceLauncher -PathType Leaf)) { throw 'Copy the backend part into this root first.' }
& $practiceLauncher -Port $Port -Php $Php -Foreground:$Foreground
