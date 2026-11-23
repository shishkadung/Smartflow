# Prepares the files for the public download page from a built release APK. Nothing is uploaded and no running system is touched.
# Output (default .runtime/download-release/): SmartFlow-<version>.apk, SmartFlow.apk (same file, "always the newest"), version.json.
# Put the page itself (web/public/download/index.html and .htaccess) on the host with the normal web build.
# Usage: powershell -File scripts/make-download-release.ps1 [-Apk path] [-OutDir path]
[CmdletBinding()]
param(
    [string]$Apk,
    [string]$OutDir,
    [string]$AndroidSdk = (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
    [string]$JavaHome = 'C:\Program Files\Android\Android Studio\jbr'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not $Apk) { $Apk = Join-Path $root 'mobile\flutter\build\app\outputs\flutter-apk\app-phone-release.apk' }
if (-not $OutDir) { $OutDir = Join-Path $root '.runtime\download-release' }
if (-not (Test-Path -LiteralPath $Apk -PathType Leaf)) { throw "APK not found: $Apk" }

$pubspec = Get-Content -LiteralPath (Join-Path $root 'mobile\flutter\pubspec.yaml') -Raw
if ($pubspec -notmatch '(?m)^version:\s*(\d+\.\d+\.\d+)\+(\d+)\s*$') { throw 'pubspec.yaml has no version like 1.1.0+3' }
$version = $Matches[1]; $build = [int]$Matches[2]

$releases = @(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'download-releases.json') -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
$latest = $releases | Where-Object { $_.version -eq $version -and [int]$_.build -eq $build } | Select-Object -First 1
if (-not $latest) { throw "scripts/download-releases.json has no entry for $version+$build. Add one first (what is new, in plain words)." }
if ($releases[0].version -ne $version) { throw 'The newest release must be the first entry in scripts/download-releases.json.' }

# The APK itself must agree with pubspec and be signed with the release key, not a debug key.
$bt = Get-ChildItem (Join-Path $AndroidSdk 'build-tools') -Directory | Sort-Object { [version]($_.Name -replace '[^\d.].*$','') } | Select-Object -Last 1
$ErrorActionPreference = 'Continue'
$badging = & (Join-Path $bt.FullName 'aapt2.exe') dump badging $Apk 2>&1 | Out-String
$ErrorActionPreference = 'Stop'
if ($badging -notmatch "versionCode='(\d+)' versionName='([^']+)'") { throw 'Could not read the APK version.' }
if ([int]$Matches[1] -ne $build -or $Matches[2] -ne $version) { throw "The APK is $($Matches[2])+$($Matches[1]) but pubspec says $version+$build. Rebuild the APK." }
$minAndroid = @{ 24='7.0'; 25='7.1'; 26='8.0'; 27='8.1'; 28='9'; 29='10'; 30='11'; 31='12'; 33='13'; 34='14' }
if ($badging -notmatch "sdkVersion:'(\d+)'") { throw 'Could not read the minimum Android version.' }
$minSdk = [int]$Matches[1]
$min = if ($minAndroid.ContainsKey($minSdk)) { $minAndroid[$minSdk] } else { "(API $minSdk)" }

$env:JAVA_HOME = $JavaHome
$ErrorActionPreference = 'Continue' # Java prints a harmless warning on stderr
$certs = & (Join-Path $bt.FullName 'apksigner.bat') verify --print-certs $Apk 2>&1 | Out-String
$ErrorActionPreference = 'Stop'
if ($certs -notmatch 'certificate DN: CN=SmartFlow') { throw 'The APK is not signed with the SmartFlow release key.' }
if ($certs -notmatch 'certificate SHA-256 digest: ([0-9a-f]{64})') { throw 'Could not read the signing certificate.' }
$signer = $Matches[1]

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$versioned = Join-Path $OutDir "SmartFlow-$version.apk"
Copy-Item -LiteralPath $Apk -Destination $versioned -Force
Copy-Item -LiteralPath $Apk -Destination (Join-Path $OutDir 'SmartFlow.apk') -Force
$sha = (Get-FileHash -LiteralPath $versioned -Algorithm SHA256).Hash.ToLower()

$json = [ordered]@{
    version = $version
    build = $build
    released = $latest.date
    page = 'https://smartflowurbiztondo.com/download/'
    apk = "/download/SmartFlow-$version.apk"
    sizeBytes = (Get-Item -LiteralPath $versioned).Length
    sha256 = $sha
    signerSha256 = $signer
    minAndroid = $min
    notes = @($latest.notes)
    history = @($releases | Select-Object -Skip 1 | ForEach-Object { [ordered]@{ version = $_.version; date = $_.date; notes = @($_.notes) } })
}
$out = Join-Path $OutDir 'version.json'
[IO.File]::WriteAllText($out, ($json | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false))
Write-Host "Prepared $version (build $build) in $OutDir"
Write-Host "  SmartFlow-$version.apk and SmartFlow.apk: $([math]::Round((Get-Item $versioned).Length/1MB,1)) MB, SHA-256 $($sha.Substring(0,16))..."
Write-Host "  version.json: minimum Android $min, signed by $($signer.Substring(0,16))..."
Write-Host 'Nothing was uploaded.'
