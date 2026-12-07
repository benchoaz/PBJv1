param(
    [string]$RepoDir = (Split-Path -Parent $MyInvocation.MyCommand.Path),
    [switch]$SkipBuildIfPresent
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Host.UI.RawUI.WindowTitle = "PBJ System - Installer Mode Ringan"

function Download-FileClean {
    param(
        [string]$Url,
        [string]$OutFile,
        [string]$Label = "file"
    )
    if (Test-Path $OutFile) {
        Remove-Item $OutFile -Force -ErrorAction SilentlyContinue
    }
    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        & curl.exe -L --retry 5 --retry-delay 3 --connect-timeout 30 --progress-bar -o $OutFile $Url
        if ($LASTEXITCODE -ne 0) {
            Remove-Item $OutFile -Force -ErrorAction SilentlyContinue
            throw "Gagal mengunduh $Label (koneksi terputus/reset). Silakan periksa koneksi internet lalu jalankan ulang installer."
        }
    } else {
        Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
    }
}

function Expand-ZipClean {
    param(
        [string]$ZipPath,
        [string]$DestPath,
        [string]$Label = "paket"
    )
    Write-Host "  [EXTRACT] Mengekstrak $Label, mohon tunggu..." -ForegroundColor DarkYellow
    if (Get-Command tar.exe -ErrorAction SilentlyContinue) {
        & tar.exe -xf $ZipPath -C $DestPath
        if ($LASTEXITCODE -ne 0) {
            throw "Gagal mengekstrak $Label."
        }
    } else {
        Expand-Archive -Path $ZipPath -DestinationPath $DestPath -Force
    }
}

function Refresh-EnvPath {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

function Ensure-WingetPackage {
    param(
        [string]$CommandName,
        [string]$WingetId,
        [string]$DisplayName
    )
    if (Get-Command $CommandName -ErrorAction SilentlyContinue) {
        Write-Host "  [OK] $DisplayName sudah terpasang." -ForegroundColor Green
        return
    }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "$DisplayName belum terpasang dan 'winget' tidak tersedia di Windows ini. Silakan pasang $DisplayName secara manual lalu jalankan ulang."
    }
    Write-Host "  [INSTALL] Memasang $DisplayName via winget..." -ForegroundColor Yellow
    winget install -e --id $WingetId --silent --accept-package-agreements --accept-source-agreements | Out-Null
    Refresh-EnvPath
    if (-not (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
        throw "$DisplayName gagal terpasang otomatis atau belum masuk PATH. Silakan tutup lalu jalankan ulang install-pbj-lite.bat."
    }
    Write-Host "  [OK] $DisplayName berhasil dipasang." -ForegroundColor Green
}

function Ensure-GoPortable {
    $portableGoRoot = "$RepoDir\lite-runtime\go"
    $portableGoBin = "$portableGoRoot\bin"
    if ((Test-Path "$portableGoBin\go.exe") -and (Test-Path "$portableGoRoot\src\net\http")) {
        $env:GOROOT = $portableGoRoot
        $env:Path = "$portableGoBin;$env:Path"
        Write-Host "  [OK] Go Portable sudah terpasang." -ForegroundColor Green
        return
    }
    if (Test-Path $portableGoRoot) {
        Remove-Item $portableGoRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (Get-Command go -ErrorAction SilentlyContinue) {
        Write-Host "  [OK] Go sudah terpasang." -ForegroundColor Green
        return
    }
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Ensure-WingetPackage -CommandName "go" -WingetId "GoLang.Go" -DisplayName "Go"
        return
    }

    Write-Host "  [INSTALL] Mengunduh Go Portable (tanpa winget)..." -ForegroundColor Yellow
    $goVer = "go1.25.0"
    try {
        $verText = (Invoke-WebRequest -Uri "https://go.dev/VERSION?m=text" -UseBasicParsing -TimeoutSec 10).Content
        $firstLine = ($verText -split "`r?`n")[0].Trim()
        if ($firstLine -match "^go\d+\.\d+") { $goVer = $firstLine }
    } catch {}

    $goZip = "$RepoDir\lite-runtime\go.zip"
    $goUrl = "https://go.dev/dl/$goVer.windows-amd64.zip"
    Download-FileClean -Url $goUrl -OutFile $goZip -Label "Go Portable ($goVer)"
    Expand-ZipClean -ZipPath $goZip -DestPath "$RepoDir\lite-runtime" -Label "Go Portable ($goVer)"
    Remove-Item $goZip -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path "$portableGoBin\go.exe") -or -not (Test-Path "$portableGoRoot\src\net\http")) {
        throw "Gagal menyiapkan Go Portable secara lengkap."
    }
    $env:GOROOT = $portableGoRoot
    $env:Path = "$portableGoBin;$env:Path"
    Write-Host "  [OK] Go Portable ($goVer) berhasil dipasang." -ForegroundColor Green
}

function Find-WindowsBrowser {
    $candidates = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    return $null
}

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "   PBJ System - Installer Mode Ringan (Native Windows)" -ForegroundColor Cyan
Write-Host "   Folder: $RepoDir" -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host ""

Set-Location $RepoDir
New-Item -ItemType Directory -Force -Path "$RepoDir\logs" | Out-Null
New-Item -ItemType Directory -Force -Path "$RepoDir\lite-runtime" | Out-Null

# 1. Cek Prasyarat Dasar
Write-Host "[1/6] Memeriksa prasyarat (Git, Node.js, Python, Go)..." -ForegroundColor Yellow
Ensure-WingetPackage -CommandName "git" -WingetId "Git.Git" -DisplayName "Git"
Ensure-WingetPackage -CommandName "node" -WingetId "OpenJS.NodeJS.LTS" -DisplayName "Node.js LTS"
Ensure-WingetPackage -CommandName "python" -WingetId "Python.Python.3.11" -DisplayName "Python 3.11"
Ensure-GoPortable

# Sinkronkan kode terbaru dari Git (jika terhubung ke internet & merupakan repo Git)
if (Test-Path "$RepoDir\.git") {
    Write-Host "  Memeriksa pembaruan kode terbaru (git pull)..." -ForegroundColor DarkYellow
    Push-Location $RepoDir
    $prevErrorAction = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $branch = (& git rev-parse --abbrev-ref HEAD 2>$null)
        if ($branch) {
            & git pull --ff-only origin $branch 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                Write-Host "  [OK] Kode terbaru sudah disinkronkan." -ForegroundColor Green
            } else {
                Write-Host "  [INFO] Melewati sinkronisasi Git (offline atau ada perubahan lokal)." -ForegroundColor DarkYellow
            }
        }
    } finally {
        $ErrorActionPreference = $prevErrorAction
        Pop-Location
    }
}

# 2. Siapkan .env
Write-Host "[2/6] Menyiapkan konfigurasi .env..." -ForegroundColor Yellow
$envPath = "$RepoDir\.env"
if (-not (Test-Path $envPath)) {
    if (Test-Path "$RepoDir\.env.example") {
        Copy-Item "$RepoDir\.env.example" $envPath
    } else {
        @(
            "DB_USER=postgres",
            "DB_PASSWORD=postgres",
            "DB_NAME=pbj",
            "DB_PORT=5433",
            "JWT_SECRET=pbj-lite-secret-key-2026",
            "JWT_EXPIRES_IN=7d"
        ) | Set-Content -Path $envPath -Encoding UTF8
    }
    Write-Host "  [OK] File .env dibuat." -ForegroundColor Green
} else {
    Write-Host "  [OK] File .env sudah ada." -ForegroundColor Green
}

# 3. Unduh & Inisialisasi PostgreSQL Portable
Write-Host "[3/6] Menyiapkan PostgreSQL Portable..." -ForegroundColor Yellow
$pgRoot = "$RepoDir\lite-runtime\pgsql"
$pgData = "$RepoDir\pgdata-lite"
if (-not (Test-Path "$pgRoot\bin\pg_ctl.exe")) {
    $pgZip = "$RepoDir\lite-runtime\pgsql.zip"
    $pgUrl = "https://get.enterprisedb.com/postgresql/postgresql-17.2-1-windows-x64-binaries.zip"
    Write-Host "  Mengunduh PostgreSQL 17 Portable (~250 MB)..." -ForegroundColor DarkYellow
    Download-FileClean -Url $pgUrl -OutFile $pgZip -Label "PostgreSQL 17 Portable"
    Expand-ZipClean -ZipPath $pgZip -DestPath "$RepoDir\lite-runtime" -Label "PostgreSQL 17 Portable"
    Remove-Item $pgZip -Force -ErrorAction SilentlyContinue
}
if (-not (Test-Path "$pgData\PG_VERSION")) {
    Write-Host "  Menginisialisasi database pgdata-lite (tuning hemat RAM)..." -ForegroundColor DarkYellow
    & "$pgRoot\bin\initdb.exe" -D $pgData -U postgres -A trust -E UTF8 --locale=C | Out-Null
    $pgConf = Join-Path $pgData "postgresql.conf"
    if (Test-Path $pgConf) {
        Add-Content -Path $pgConf -Value "`n# Low-spec RAM tuning`nshared_buffers = 64MB`nwork_mem = 2MB`nmaintenance_work_mem = 32MB`neffective_cache_size = 128MB`nmax_connections = 30`n"
    }
}
Write-Host "  [OK] PostgreSQL Portable siap." -ForegroundColor Green

# Pastikan DB 'pbj' ada
Write-Host "  Memeriksa database 'pbj'..." -ForegroundColor DarkYellow
$pgPort = 5433
$pgRunning = Get-NetTCPConnection -LocalPort $pgPort -State Listen -ErrorAction SilentlyContinue
if (-not $pgRunning) {
    Start-Process -FilePath "$pgRoot\bin\pg_ctl.exe" -ArgumentList "-D `"$pgData`" -l `"$RepoDir\logs\postgres-lite.log`" -o `"-p $pgPort`" start" -WindowStyle Hidden -Wait
    Start-Sleep -Seconds 2
}
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $dbExists = (& "$pgRoot\bin\psql.exe" -h 127.0.0.1 -p $pgPort -U postgres -d postgres -w -tAc "SELECT 1 FROM pg_database WHERE datname='pbj'" 2>$null)
} finally {
    $ErrorActionPreference = $prevErrorAction
}
if ($dbExists -ne "1") {
    & "$pgRoot\bin\createdb.exe" -h 127.0.0.1 -p $pgPort -U postgres -w pbj | Out-Null
    Write-Host "  [OK] Database 'pbj' dibuat." -ForegroundColor Green
} else {
    Write-Host "  [OK] Database 'pbj' sudah ada." -ForegroundColor Green
}

# 4. Build Frontend & Backend Go (hemat RAM dengan NODE_OPTIONS & opsi skip)
Write-Host "[4/6] Membangun Frontend & Backend Go (pbj-api.exe)..." -ForegroundColor Yellow
if ($SkipBuildIfPresent -and (Test-Path "$RepoDir\frontend\dist\index.html")) {
    Write-Host "  [SKIP] frontend\dist sudah tersedia." -ForegroundColor Green
} else {
    Push-Location "$RepoDir\frontend"
    if (-not (Test-Path "node_modules\.bin\vite.cmd")) {
        npm install --no-audit --no-fund
    }
    $env:NODE_OPTIONS = "--max-old-space-size=1536"
    npm run build
    $buildErr = $LASTEXITCODE
    Remove-Item Env:\NODE_OPTIONS -ErrorAction SilentlyContinue
    Pop-Location
    if ($buildErr -ne 0) { throw "Gagal membangun Frontend (npm run build)." }
}

if ($SkipBuildIfPresent -and (Test-Path "$RepoDir\pbj-api.exe")) {
    Write-Host "  [SKIP] pbj-api.exe sudah tersedia." -ForegroundColor Green
} else {
    Push-Location "$RepoDir\backend"
    go build -ldflags="-s -w" -o "$RepoDir\pbj-api.exe" ./cmd/server
    $goErr = $LASTEXITCODE
    Pop-Location
    if ($goErr -ne 0) { throw "Gagal membangun Backend Go (pbj-api.exe)." }
}
Write-Host "  [OK] Frontend dist & pbj-api.exe selesai disiapkan." -ForegroundColor Green

# 5. Siapkan Python DPA Parser (Mode Ringan tanpa PaddleOCR) & Survey Service
Write-Host "[5/6] Menyiapkan DPA Parser (Ringan) & Survey Service..." -ForegroundColor Yellow
$venvDir = "$RepoDir\venv-lite"
if (-not (Test-Path "$venvDir\Scripts\python.exe")) {
    python -m venv $venvDir
}
& "$venvDir\Scripts\python.exe" -m pip install --no-cache-dir --upgrade pip --quiet
& "$venvDir\Scripts\python.exe" -m pip install --no-cache-dir --only-binary=:all: -r "$RepoDir\dpa-parser\requirements-lite.txt" --quiet
if ($LASTEXITCODE -ne 0) { throw "Gagal memasang dependensi Python DPA Parser." }

$browserPath = Find-WindowsBrowser
Push-Location "$RepoDir\survey-service"
if ($browserPath) {
    Write-Host "  [OK] Menggunakan browser Windows: $browserPath" -ForegroundColor Green
    $env:PUPPETEER_SKIP_DOWNLOAD = "true"
    npm install --omit=dev --no-audit --no-fund
} else {
    Write-Host "  [INFO] Edge/Chrome tidak ditemukan, mengunduh Chromium Puppeteer..." -ForegroundColor DarkYellow
    Remove-Item Env:\PUPPETEER_SKIP_DOWNLOAD -ErrorAction SilentlyContinue
    npm install --omit=dev --no-audit --no-fund
}
Pop-Location

# 6. Buat Launcher (start & stop) & Shortcut Profesional (Desktop + Start Menu)
Write-Host "[6/6] Membuat Launcher & Shortcut Aplikasi..." -ForegroundColor Yellow

@(
    "@echo off",
    "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"%~dp0start-pbj-lite.ps1`"",
    "if errorlevel 1 (",
    "    echo.",
    "    echo Gagal menjalankan PBJ Mode Ringan.",
    "    pause",
    ")"
) | Set-Content -Path "$RepoDir\start-pbj-lite.bat" -Encoding ASCII

@(
    "@echo off",
    "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^",
    "  `"`$dir = '%~dp0'; `$dir = `$dir.TrimEnd('\');`" ^",
    "  `"`$pidsFile = Join-Path `$dir 'lite-runtime\pids.json';`" ^",
    "  `"if (Test-Path `$pidsFile) { `$p = Get-Content `$pidsFile | ConvertFrom-Json; `$p.PSObject.Properties | ForEach-Object { Stop-Process -Id `$_.Value -Force -ErrorAction SilentlyContinue }; Remove-Item `$pidsFile -Force -ErrorAction SilentlyContinue };`" ^",
    "  `"`$pgCtl = Join-Path `$dir 'lite-runtime\pgsql\bin\pg_ctl.exe'; `$pgData = Join-Path `$dir 'pgdata-lite';`" ^",
    "  `"if ((Test-Path `$pgCtl) -and (Test-Path `$pgData)) { & `$pgCtl -D `$pgData stop -m fast | Out-Null };`" ^",
    "  `"Write-Host 'Semua layanan PBJ Mode Ringan telah dihentikan.' -ForegroundColor Green;`"",
    "pause"
) | Set-Content -Path "$RepoDir\stop-pbj-lite.bat" -Encoding ASCII

$wsh = New-Object -ComObject WScript.Shell
$iconFile = if (Test-Path "$RepoDir\pbj.ico") { "$RepoDir\pbj.ico" } else { $null }

function New-AppShortcut {
    param([string]$ShortcutPath, [string]$TargetPath, [string]$Description, [string]$Arguments = "")
    $sc = $wsh.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $TargetPath
    if ($Arguments) { $sc.Arguments = $Arguments }
    $sc.WorkingDirectory = $RepoDir
    if ($iconFile) { $sc.IconLocation = $iconFile }
    $sc.Description = $Description
    $sc.Save()
}

# Shortcut Desktop
$desktop = [Environment]::GetFolderPath("Desktop")
New-AppShortcut -ShortcutPath (Join-Path $desktop "Sistem Manajemen PBJ.lnk") -TargetPath "$RepoDir\start-pbj-lite.bat" -Description "Jalankan Sistem Manajemen PBJ"

# Shortcut Start Menu (Start, Stop & Uninstall)
$startMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "Sistem Manajemen PBJ"
New-Item -ItemType Directory -Force -Path $startMenuDir | Out-Null
New-AppShortcut -ShortcutPath (Join-Path $startMenuDir "Sistem Manajemen PBJ.lnk") -TargetPath "$RepoDir\start-pbj-lite.bat" -Description "Jalankan Sistem Manajemen PBJ"
New-AppShortcut -ShortcutPath (Join-Path $startMenuDir "Hentikan Sistem PBJ.lnk") -TargetPath "$RepoDir\stop-pbj-lite.bat" -Description "Hentikan Layanan Background Sistem Manajemen PBJ"
if (Test-Path "$RepoDir\uninstall-pbj-lite.ps1") {
    New-AppShortcut -ShortcutPath (Join-Path $startMenuDir "Uninstall Sistem PBJ.lnk") -TargetPath "powershell.exe" -Arguments "-NoProfile -ExecutionPolicy Bypass -File `"$RepoDir\uninstall-pbj-lite.ps1`"" -Description "Uninstall Sistem Manajemen PBJ"
}

# Daftarkan di Windows Settings > Apps > Installed Apps (tanpa butuh Admin)
$uninstallReg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PBJSystemLite"
New-Item -Path $uninstallReg -Force | Out-Null
Set-ItemProperty -Path $uninstallReg -Name "DisplayName" -Value "Sistem Manajemen PBJ"
Set-ItemProperty -Path $uninstallReg -Name "Publisher" -Value "PBJ System"
Set-ItemProperty -Path $uninstallReg -Name "InstallLocation" -Value $RepoDir
Set-ItemProperty -Path $uninstallReg -Name "UninstallString" -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$RepoDir\uninstall-pbj-lite.ps1`""
Set-ItemProperty -Path $uninstallReg -Name "NoModify" -Value 1 -Type DWord
Set-ItemProperty -Path $uninstallReg -Name "NoRepair" -Value 1 -Type DWord
if ($iconFile) {
    Set-ItemProperty -Path $uninstallReg -Name "DisplayIcon" -Value $iconFile
}

Write-Host ""
Write-Host "=========================================================" -ForegroundColor Green
Write-Host "   INSTALASI SELESAI!" -ForegroundColor Green
Write-Host "   Launcher 'start-pbj-lite.bat' & Shortcut Desktop siap." -ForegroundColor Green
Write-Host "   Menu Start > Sistem Manajemen PBJ juga tersedia." -ForegroundColor Green
Write-Host "=========================================================" -ForegroundColor Green
Write-Host ""
$launch = Read-Host "Jalankan aplikasi sekarang? (Y/n)"
if ($launch -eq "" -or $launch -match "^[Yy]") {
    Start-Process -FilePath "$RepoDir\start-pbj-lite.bat" -WorkingDirectory $RepoDir
}
