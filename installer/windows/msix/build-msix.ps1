<#
.SYNOPSIS
    Packages the release Tauri binary into an unsigned .msix ready for Microsoft Partner Center upload.
.DESCRIPTION
    1. Reads version from backend/tauri.conf.json and formats it as Major.Minor.Patch.0.
    2. Stages emvect.exe, AppxManifest.xml, and resized Store logo assets.
    3. Invokes Windows SDK makeappx.exe to create backend/target/release/bundle/msix/Emvect_<version>_x64.msix.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File installer/windows/msix/build-msix.ps1
#>

param(
    [switch]$SkipBuild,
    [string]$Version = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$TauriConfPath = Join-Path $RepoRoot "backend\tauri.conf.json"
$ManifestTemplatePath = Join-Path $PSScriptRoot "AppxManifest.xml"
$SourceIconPath = Join-Path $RepoRoot "installer\icons\icon.png"
$ExePath = Join-Path $RepoRoot "backend\target\release\emvect.exe"

if (-not $SkipBuild) {
    Write-Host "Building frontend and Tauri release binary (custom-protocol embedded assets)..." -ForegroundColor Cyan
    Push-Location $RepoRoot
    try {
        npm --prefix frontend run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
        cargo build --release --manifest-path backend/Cargo.toml --features tauri/custom-protocol
        if ($LASTEXITCODE -ne 0) { throw "Rust release build failed." }
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path $ExePath)) {
    throw "Release executable not found at $ExePath. Run without -SkipBuild first."
}

$TauriConf = Get-Content -Raw -Path $TauriConfPath | ConvertFrom-Json
$RawVersion = if ($Version) { $Version } else { [string]$TauriConf.version }
$BaseVersion = ($RawVersion -split "-")[0]
$Parts = $BaseVersion.Split(".")
while ($Parts.Count -lt 3) { $Parts += "0" }
# Microsoft Store reserves the 4th (revision) digit and requires it to be 0.
$MsixVersion = "$($Parts[0]).$($Parts[1]).$($Parts[2]).0"

Write-Host "Packaging Emvect MSIX version $MsixVersion..." -ForegroundColor Cyan

$OutputDir = Join-Path $RepoRoot "backend\target\release\bundle\msix"
$StageDir = Join-Path $OutputDir "staging"
$AssetsDir = Join-Path $StageDir "Assets"

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $AssetsDir | Out-Null

Copy-Item -Path $ExePath -Destination (Join-Path $StageDir "emvect.exe") -Force

$ManifestContent = (Get-Content -Raw -Path $ManifestTemplatePath).Replace("__VERSION__", $MsixVersion)
[System.IO.File]::WriteAllText((Join-Path $StageDir "AppxManifest.xml"), $ManifestContent, (New-Object System.Text.UTF8Encoding($false)))

# Generate required MSIX logo assets from installer/icons/icon.png
Add-Type -AssemblyName System.Drawing
function Save-ResizedPng {
    param([string]$Src, [string]$Dst, [int]$Width, [int]$Height)
    $img = [System.Drawing.Image]::FromFile($Src)
    try {
        $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.Clear([System.Drawing.Color]::Transparent)
        $side = [Math]::Min($Width, $Height)
        $x = [int](($Width - $side) / 2)
        $y = [int](($Height - $side) / 2)
        $g.DrawImage($img, $x, $y, $side, $side)
        $g.Dispose()
        $bmp.Save($Dst, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
    } finally {
        $img.Dispose()
    }
}

Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "StoreLogo.png") -Width 50 -Height 50
Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Square44x44Logo.png") -Width 44 -Height 44
Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Square150x150Logo.png") -Width 150 -Height 150
Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Wide310x150Logo.png") -Width 310 -Height 150

# Unplated target-size icons prevent Windows from drawing an accent-colored square plate behind the taskbar icon
foreach ($sz in @(16, 24, 32, 48, 256)) {
    Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Square44x44Logo.targetsize-$sz.png") -Width $sz -Height $sz
    Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Square44x44Logo.altform-unplated_targetsize-$sz.png") -Width $sz -Height $sz
    Save-ResizedPng -Src $SourceIconPath -Dst (Join-Path $AssetsDir "Square44x44Logo.altform-lightunplated_targetsize-$sz.png") -Width $sz -Height $sz
}

# Locate makeappx.exe from Windows SDK
$MakeAppx = Get-ChildItem -Path "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $MakeAppx) {
    $cmd = Get-Command makeappx.exe -ErrorAction SilentlyContinue
    if ($cmd) { $MakeAppx = $cmd.Source }
}

if (-not $MakeAppx) {
    throw "makeappx.exe not found. Install the Windows 10/11 SDK (via Visual Studio Installer or winget install Microsoft.WindowsSDK)."
}

$OutMsix = Join-Path $OutputDir "Emvect_${MsixVersion}_x64.msix"
if (Test-Path $OutMsix) { Remove-Item -Force $OutMsix }

& $MakeAppx pack /d $StageDir /p $OutMsix /o
if ($LASTEXITCODE -ne 0) {
    throw "makeappx pack failed with exit code $LASTEXITCODE."
}

Write-Host "`nMSIX package created successfully:" -ForegroundColor Green
Write-Host "  $OutMsix" -ForegroundColor White
Write-Host "Upload this unsigned .msix directly to Microsoft Partner Center (Microsoft signs it during Store certification)." -ForegroundColor DarkGray
