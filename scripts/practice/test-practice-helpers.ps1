$ErrorActionPreference = 'Stop'
$helperSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$helperCopy = Join-Path $helperSource 'scripts/practice/copy-practice-source.ps1'
$helperStart = Join-Path $helperSource 'scripts/practice/start-practice-api.ps1'
$helperTarget = Join-Path ([IO.Path]::GetTempPath()) ('smartflow-practice-course-' + [guid]::NewGuid().ToString('N'))
$helperChecks = 0
function Assert-Practice([bool]$condition, [string]$label) {
    if (-not $condition) { throw $label }
    $script:helperChecks++
}
function Refuses-Practice([scriptblock]$action, [string]$label) {
    $refused = $false
    try { & $action | Out-Null } catch { $refused = $true }
    Assert-Practice $refused $label
}
try {
    foreach ($helper in @($helperCopy, $helperStart)) {
        $syntaxErrors = $null
        [System.Management.Automation.Language.Parser]::ParseFile($helper, [ref]$null, [ref]$syntaxErrors) | Out-Null
        Assert-Practice (@($syntaxErrors).Count -eq 0) 'PowerShell syntax'
    }
    Refuses-Practice { & $helperCopy -Part web -DestinationRoot $helperSource -ConfirmIsolatedRoot } 'refuse original checkout'
    Refuses-Practice { & $helperCopy -Part web -DestinationRoot (Join-Path $helperSource 'unsafe') -ConfirmIsolatedRoot } 'refuse source child'
    Refuses-Practice { & $helperCopy -Part web -DestinationRoot $helperTarget -ConfirmIsolatedRoot:$false } 'explicit isolated-root choice'
    foreach ($part in @('backend','web','mobile')) {
        & $helperCopy -Part $part -DestinationRoot $helperTarget -ConfirmIsolatedRoot | Out-Null
        $entries = Get-Content -LiteralPath (Join-Path $helperTarget ('.practice-' + $part + '-files.json')) -Raw | ConvertFrom-Json
        Assert-Practice ($entries.Count -gt 0) ($part + ' files copied')
        foreach ($entry in $entries) {
            Assert-Practice ((Get-FileHash -LiteralPath (Join-Path $helperTarget $entry.path)).Hash -eq $entry.sha256) 'copy hash'
        }
        Refuses-Practice { & $helperCopy -Part $part -DestinationRoot $helperTarget -ConfirmIsolatedRoot } ($part + ' existing part refused')
    }
    Assert-Practice (-not (Test-Path -LiteralPath (Join-Path $helperTarget 'backend/backend/api/.env'))) 'no live environment copy'
    Assert-Practice (-not (Test-Path -LiteralPath (Join-Path $helperTarget 'backend/backend/api/.qr-secret'))) 'no QR key copy'
    Assert-Practice (-not (Test-Path -LiteralPath (Join-Path $helperTarget 'mobile/flutter/android/local.properties'))) 'no machine SDK config copy'
    Refuses-Practice { & $helperStart -DestinationRoot $helperTarget } 'refuse start without practice env'
    $testEnv = Join-Path $helperTarget 'backend/backend/api/.env'
    @('DB_HOST=127.0.0.1','DB_NAME=smartflow','APP_ENV=development','ALLOW_DEV_TOOLS=false') | Set-Content -LiteralPath $testEnv
    Refuses-Practice { & $helperStart -DestinationRoot $helperTarget } 'refuse operational DB name'
    @('DB_HOST=remote.example.test','DB_NAME=smartflow_group_test_test','APP_ENV=development','ALLOW_DEV_TOOLS=false') | Set-Content -LiteralPath $testEnv
    Refuses-Practice { & $helperStart -DestinationRoot $helperTarget } 'refuse remote DB host'
    # A synthetic no-op launcher verifies dispatch without a server or database connection.
    Set-Content -LiteralPath (Join-Path $helperTarget 'scripts/start-api-dev.ps1') -Value 'param($Port,$Php,[switch]$Foreground) Write-Output "PRACTICE-LAUNCH-$Port-$Foreground"'
    @('DB_HOST=127.0.0.1','DB_NAME=smartflow_group_test_test','APP_ENV=development','ALLOW_DEV_TOOLS=false') | Set-Content -LiteralPath $testEnv
    $launch = & $helperStart -DestinationRoot $helperTarget -Port 8123 -Foreground
    Assert-Practice ($launch -eq 'PRACTICE-LAUNCH-8123-True') 'validated launch delegated'
    Write-Output ("Passed {0} practice helper checks. No database connection, import or real server launch." -f $helperChecks)
} finally {
    $cleanupTarget = [IO.Path]::GetFullPath($helperTarget)
    $cleanupParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
    if (-not $cleanupTarget.StartsWith($cleanupParent, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $cleanupTarget) -notmatch '^smartflow-practice-course-[a-f0-9]{32}$') { throw 'Refused cleanup outside owned temp folder.' }
    if (Test-Path -LiteralPath $cleanupTarget) { Remove-Item -LiteralPath $cleanupTarget -Recurse -Force }
}
