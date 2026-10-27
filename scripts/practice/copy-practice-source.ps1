[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('web', 'mobile', 'backend')][string]$Part,
    [Parameter(Mandatory = $true)][string]$DestinationRoot,
    [Parameter(Mandatory = $true)][switch]$ConfirmIsolatedRoot
)

# Copies public tracked source only. Never reads the working API environment or database.
$ErrorActionPreference = 'Stop'
if (-not $ConfirmIsolatedRoot) { throw 'Choose a separate practice root and supply -ConfirmIsolatedRoot.' }
$practiceSource = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\', '/')
$practiceTarget = [IO.Path]::GetFullPath($DestinationRoot).TrimEnd('\', '/')
if (-not [IO.Path]::IsPathRooted($DestinationRoot)) { throw 'DestinationRoot must be an absolute path.' }
if ($practiceTarget.Length -le 3 -or $practiceTarget -eq $practiceSource -or
    $practiceTarget.StartsWith($practiceSource + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or
    $practiceSource.StartsWith($practiceTarget + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use a new practice folder outside the original checkout, not a parent of it or a drive root.'
}

# Reject links/junctions anywhere along the target path before creating files.
$practiceAncestor = $practiceTarget
while ($practiceAncestor) {
    if (Test-Path -LiteralPath $practiceAncestor) {
        $practiceItem = Get-Item -LiteralPath $practiceAncestor -Force
        if (($practiceItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'The practice path must not contain a link or junction.' }
        if (-not $practiceItem.PSIsContainer) { throw 'The practice root and its parents must be directories.' }
    }
    $practiceParent = Split-Path -Path $practiceAncestor -Parent
    if ($practiceParent -eq $practiceAncestor) { break }
    $practiceAncestor = $practiceParent
}

$practiceMarker = Join-Path $practiceTarget '.smartflow-practice-root.json'
if (Test-Path -LiteralPath $practiceTarget) {
    if (Test-Path -LiteralPath $practiceMarker -PathType Leaf) {
        $practiceIdentity = Get-Content -LiteralPath $practiceMarker -Raw | ConvertFrom-Json
        if ($practiceIdentity.format -ne 'smartflow-practice-v1' -or $practiceIdentity.source -ne $practiceSource) {
            throw 'This folder is not a practice root created from this checkout.'
        }
    } elseif (@(Get-ChildItem -LiteralPath $practiceTarget -Force).Count -ne 0) {
        throw 'The destination already contains files. Choose a new empty practice root.'
    }
}

$practicePrimary = @{ web = 'web'; mobile = 'mobile/flutter'; backend = 'backend/backend' }[$Part]
if (Test-Path -LiteralPath (Join-Path $practiceTarget $practicePrimary)) { throw 'This part already exists. Choose another new practice root; existing files are never replaced.' }
$practiceSpecs = @($practicePrimary)
if ($Part -eq 'backend') {
    $practiceSpecs = @('backend/backend/api', 'backend/backend/api-schema.sql',
        'scripts/import-group-test-baseline.php', 'scripts/export-group-test-baseline.php',
        'scripts/start-api-dev.ps1', 'scripts/dev-router.php', 'uat/group-testing/database')
}
$practiceTracked = @(& git -C $practiceSource ls-files -- @practiceSpecs)
if ($LASTEXITCODE -ne 0 -or $practiceTracked.Count -eq 0) { throw 'Cannot enumerate the public source. Run this helper from the original Git checkout.' }
$practiceFiles = @($practiceTracked | Where-Object {
    $_ -notmatch '(^|/)(node_modules|build|dist|\.dart_tool|\.gradle|\.vite-cache|logs|cache|uploads|backups)(/|$)' -and
    $_ -notmatch '(^|/)(\.env|\.env\.local|\.qr-secret|local\.properties|key\.properties|keystore\.properties)$' -and
    $_ -notmatch '\.(jks|keystore|log)$'
})
if ($Part -eq 'backend') { $practiceFiles += 'scripts/practice/start-practice-api.ps1' }
if (@($practiceFiles | Where-Object { $_ -match '(^|/)\.env(\.|$)' -and $_ -notmatch '\.example$' }).Count) { throw 'A private environment path was rejected.' }

# Preflight every file and destination before writing any part.
foreach ($practiceRelative in $practiceFiles) {
    if ($practiceRelative -match '(^|/)\.\.(/|$)' -or [IO.Path]::IsPathRooted($practiceRelative)) { throw 'Unsafe relative source path.' }
    $practiceInput = Join-Path $practiceSource $practiceRelative
    $practiceFile = Get-Item -LiteralPath $practiceInput -Force
    if ($practiceFile.PSIsContainer -or ($practiceFile.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Only regular public source files can be copied.' }
    if (Test-Path -LiteralPath (Join-Path $practiceTarget $practiceRelative)) { throw 'A destination file already exists; nothing was copied.' }
}
New-Item -ItemType Directory -Path $practiceTarget -Force | Out-Null
if (-not (Test-Path -LiteralPath $practiceMarker)) {
    @{ format = 'smartflow-practice-v1'; source = $practiceSource } | ConvertTo-Json | Set-Content -LiteralPath $practiceMarker -Encoding utf8
}
$practiceManifest = @()
foreach ($practiceRelative in $practiceFiles) {
    $practiceInput = Join-Path $practiceSource $practiceRelative
    $practiceOutput = Join-Path $practiceTarget $practiceRelative
    New-Item -ItemType Directory -Path (Split-Path -Path $practiceOutput -Parent) -Force | Out-Null
    # File.Copy without overwrite remains fail-closed if another process creates a target.
    [IO.File]::Copy($practiceInput, $practiceOutput, $false)
    $practiceManifest += [pscustomobject]@{ path = $practiceRelative; sha256 = (Get-FileHash -LiteralPath $practiceOutput -Algorithm SHA256).Hash }
}
$practiceManifest | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $practiceTarget ('.practice-' + $Part + '-files.json')) -Encoding utf8
Write-Output ("Copied {0} {1} source files into {2}. No environment, database, account or session was copied." -f $practiceFiles.Count, $Part, $practiceTarget)
