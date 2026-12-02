param(
    [string]$RepoDir = (Split-Path -Parent $MyInvocation.MyCommand.Path),
    [switch]$Silent
)

$ErrorActionPreference = "Stop"
$Host.UI.RawUI.WindowTitle = "PBJ System - Uninstaller Mode Ringan"

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "   PBJ System - Uninstaller Mode Ringan" -ForegroundColor Cyan
Write-Host "   Folder: $RepoDir" -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host ""

$removeData = $false
$removeFullFolder = $false

if (-not $Silent) {
    $confirm = Read-Host "Apakah Anda yakin ingin meng-uninstall Sistem Manajemen PBJ? (y/N)"
    if ($confirm -notmatch "^[Yy]") {
        Write-Host "Uninstall dibatalkan." -ForegroundColor Yellow
        exit 0
    }

    $dataConfirm = Read-Host "Hapus juga seluruh data database (pgdata-lite), .env, dan backup? (y/N)"
    if ($dataConfirm -match "^[Yy]") {
        $removeData = $true
    }

    $fullConfirm = Read-Host "Hapus seluruh folder aplikasi '$RepoDir' beserta source code-nya? (y/N)"
    if ($fullConfirm -match "^[Yy]") {
        $removeFullFolder = $true
        $removeData = $true
    }
}

Write-Host ""
Write-Host "[1/4] Menghentikan semua layanan PBJ yang berjalan..." -ForegroundColor Yellow
$pidsFile = Join-Path $RepoDir "lite-runtime\pids.json"
if (Test-Path $pidsFile) {
    try {
        $p = Get-Content $pidsFile -Raw | ConvertFrom-Json
        $p.PSObject.Properties | ForEach-Object {
            Stop-Process -Id $_.Value -Force -ErrorAction SilentlyContinue
        }
    } catch {}
    Remove-Item $pidsFile -Force -ErrorAction SilentlyContinue
}
$pgCtl = Join-Path $RepoDir "lite-runtime\pgsql\bin\pg_ctl.exe"
$pgData = Join-Path $RepoDir "pgdata-lite"
if ((Test-Path $pgCtl) -and (Test-Path $pgData)) {
    & $pgCtl -D $pgData stop -m fast 2>$null | Out-Null
}
Get-Process -Name "pbj-api" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

Write-Host "[2/4] Menghapus shortcut Desktop & Start Menu..." -ForegroundColor Yellow
$desktop = [Environment]::GetFolderPath("Desktop")
Remove-Item (Join-Path $desktop "Sistem Manajemen PBJ.lnk") -Force -ErrorAction SilentlyContinue

$startMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "Sistem Manajemen PBJ"
if (Test-Path $startMenuDir) {
    Remove-Item $startMenuDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "[3/4] Menghapus pendaftaran dari Windows Apps & Features..." -ForegroundColor Yellow
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PBJSystemLite"
if (Test-Path $regPath) {
    Remove-Item $regPath -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "[4/4] Membersihkan file runtime dan instalasi..." -ForegroundColor Yellow
if ($removeFullFolder) {
    # Jadwalkan penghapusan folder setelah script PowerShell keluar
    $tempCmd = "ping 127.0.0.1 -n 3 >nul & rmdir /s /q `"$RepoDir`""
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c $tempCmd" -WindowStyle Hidden
    Write-Host ""
    Write-Host "=========================================================" -ForegroundColor Green
    Write-Host "   UNINSTALL SELESAI!" -ForegroundColor Green
    Write-Host "   Seluruh folder aplikasi akan dibersihkan otomatis." -ForegroundColor Green
    Write-Host "=========================================================" -ForegroundColor Green
} else {
    $runtimeTargets = @(
        "lite-runtime",
        "venv-lite",
        "pbj-api.exe",
        "start-pbj-lite.bat",
        "stop-pbj-lite.bat",
        "logs",
        "frontend\dist",
        "frontend\node_modules",
        "survey-service\node_modules"
    )
    if ($removeData) {
        $runtimeTargets += @("pgdata-lite", "backups", ".env")
    }

    foreach ($rel in $runtimeTargets) {
        $full = Join-Path $RepoDir $rel
        if (Test-Path $full) {
            Remove-Item $full -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    Write-Host ""
    Write-Host "=========================================================" -ForegroundColor Green
    Write-Host "   UNINSTALL SELESAI!" -ForegroundColor Green
    if (-not $removeData) {
        Write-Host "   Data database (pgdata-lite), .env, dan backups tetap disimpan." -ForegroundColor Gray
    }
    Write-Host "=========================================================" -ForegroundColor Green
}

if (-not $Silent) {
    Write-Host ""
    Read-Host "Tekan Enter untuk menutup"
}
