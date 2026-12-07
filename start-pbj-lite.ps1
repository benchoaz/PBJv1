param(
    [switch]$Minimal,
    [switch]$SkipUpdateCheck
)

$ErrorActionPreference = "Stop"
$Host.UI.RawUI.WindowTitle = "PBJ System - Launcher Mode Ringan"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoDir

function Write-UpdateLog {
    param([string]$Message)
    $logFile = Join-Path $RepoDir "logs\updater.log"
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -Path $logFile -Value "[$ts] $Message" -Encoding UTF8 -ErrorAction SilentlyContinue
}

function Invoke-GitWithTimeout {
    param(
        [string[]]$Arguments,
        [int]$TimeoutMs = 6000
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "git"
    $psi.Arguments = ($Arguments -join " ")
    $psi.WorkingDirectory = $RepoDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $psi.EnvironmentVariables["GIT_TERMINAL_PROMPT"] = "0"

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    $finished = $proc.WaitForExit($TimeoutMs)
    if (-not $finished) {
        try { $proc.Kill() } catch {}
        return @{ TimedOut = $true; ExitCode = -1; StdOut = ""; StdErr = "Timeout" }
    }
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    return @{ TimedOut = $false; ExitCode = $proc.ExitCode; StdOut = $stdout.Trim(); StdErr = $stderr.Trim() }
}

function Stop-PbjLiteServices {
    param([string]$PgRootPath, [string]$PgDataPath, [string]$PidsFilePath)
    if (Test-Path $PidsFilePath) {
        try {
            $p = Get-Content $PidsFilePath -Raw | ConvertFrom-Json
            $p.PSObject.Properties | ForEach-Object {
                Stop-Process -Id $_.Value -Force -ErrorAction SilentlyContinue
            }
        } catch {}
        Remove-Item $PidsFilePath -Force -ErrorAction SilentlyContinue
    }
    $pgCtl = Join-Path $PgRootPath "bin\pg_ctl.exe"
    if ((Test-Path $pgCtl) -and (Test-Path $PgDataPath)) {
        & $pgCtl -D $PgDataPath stop -m fast 2>$null | Out-Null
    }
}

function Backup-LocalData {
    param([string]$PgDataPath)
    $backupsRoot = Join-Path $RepoDir "backups"
    New-Item -ItemType Directory -Force -Path $backupsRoot | Out-Null
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $targetDir = Join-Path $backupsRoot "backup-$stamp"
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

    $envFile = Join-Path $RepoDir ".env"
    if (Test-Path $envFile) {
        Copy-Item $envFile (Join-Path $targetDir ".env") -Force
    }
    if (Test-Path $PgDataPath) {
        Copy-Item $PgDataPath (Join-Path $targetDir "pgdata-lite") -Recurse -Force
    }

    # Simpan maksimal 5 backup terbaru agar hemat disk
    $oldBackups = Get-ChildItem -Path $backupsRoot -Directory -Filter "backup-*" |
        Sort-Object Name -Descending |
        Select-Object -Skip 5
    foreach ($old in $oldBackups) {
        Remove-Item $old.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-UpdateLog "Backup lokal tersimpan di $targetDir"
}

function Sync-EnvFile {
    $envExample = Join-Path $RepoDir ".env.example"
    $envFile = Join-Path $RepoDir ".env"
    if (-not (Test-Path $envExample) -or -not (Test-Path $envFile)) { return }

    $existingKeys = @{}
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^\s*([^#][^=]+)=') {
            $existingKeys[$matches[1].Trim()] = $true
        }
    }

    $added = @()
    Get-Content $envExample | ForEach-Object {
        if ($_ -match '^\s*([^#][^=]+)=(.*)$') {
            $k = $matches[1].Trim()
            if (-not $existingKeys.ContainsKey($k)) {
                $added += $_
            }
        }
    }
    if ($added.Count -gt 0) {
        Add-Content -Path $envFile -Value ("`n# Ditambahkan otomatis saat update`n" + ($added -join "`n")) -Encoding UTF8
        Write-UpdateLog "Menambahkan key baru ke .env: $($added.Count) item"
    }
}

function Ensure-GitUpdaterReady {
    param([string]$RepoUrl = "https://github.com/benchoaz/PBJv1.git")
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $false }

    $gitDir = Join-Path $RepoDir ".git"
    if (-not (Test-Path $gitDir)) {
        Write-Host "  Menyiapkan pembaruan otomatis..." -ForegroundColor DarkCyan
        Write-UpdateLog "Folder .git tidak ditemukan. Menginisialisasi auto-updater dari $RepoUrl..."
        $initRes = Invoke-GitWithTimeout -Arguments @("init", "-q") -TimeoutMs 5000
        if ($initRes.TimedOut -or $initRes.ExitCode -ne 0) { return $false }

        [void](Invoke-GitWithTimeout -Arguments @("remote", "add", "origin", $RepoUrl) -TimeoutMs 3000)
        $fetchRes = Invoke-GitWithTimeout -Arguments @("fetch", "origin", "--depth=1", "--quiet") -TimeoutMs 8000
        if ($fetchRes.TimedOut -or $fetchRes.ExitCode -ne 0) {
            Write-UpdateLog "Gagal menghubungkan ke server update saat setup awal (offline?)."
            return $false
        }

        $branch = "main"
        $checkMain = Invoke-GitWithTimeout -Arguments @("rev-parse", "--verify", "origin/main") -TimeoutMs 3000
        if ($checkMain.ExitCode -ne 0) {
            $checkMaster = Invoke-GitWithTimeout -Arguments @("rev-parse", "--verify", "origin/master") -TimeoutMs 3000
            if ($checkMaster.ExitCode -eq 0) { $branch = "master" }
        }

        $pgRootLocal = Join-Path $RepoDir "lite-runtime\pgsql"
        $pgDataLocal = Join-Path $RepoDir "pgdata-lite"
        $pidsFileLocal = Join-Path $RepoDir "lite-runtime\pids.json"
        Stop-PbjLiteServices -PgRootPath $pgRootLocal -PgDataPath $pgDataLocal -PidsFilePath $pidsFileLocal
        Backup-LocalData -PgDataPath $pgDataLocal

        [void](Invoke-GitWithTimeout -Arguments @("checkout", "-B", $branch) -TimeoutMs 5000)
        $resetRes = Invoke-GitWithTimeout -Arguments @("reset", "--hard", "origin/$branch") -TimeoutMs 15000
        if ($resetRes.ExitCode -eq 0) {
            Write-UpdateLog "Auto-updater berhasil diaktifkan pada branch $branch."
        }
        return $true
    }

    $remoteRes = Invoke-GitWithTimeout -Arguments @("remote", "get-url", "origin") -TimeoutMs 3000
    if ($remoteRes.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($remoteRes.StdOut)) {
        [void](Invoke-GitWithTimeout -Arguments @("remote", "add", "origin", $RepoUrl) -TimeoutMs 3000)
        Write-UpdateLog "Remote origin ditambahkan otomatis: $RepoUrl"
    }
    return $true
}

function Invoke-PreLaunchUpdate {
    if ($SkipUpdateCheck) { return }
    $repoUrl = if ($env:PBJ_UPDATE_REPO) { $env:PBJ_UPDATE_REPO } else { "https://github.com/benchoaz/PBJv1.git" }
    if (-not (Ensure-GitUpdaterReady -RepoUrl $repoUrl)) { return }

    Write-Host "Memeriksa pembaruan aplikasi..." -ForegroundColor DarkCyan
    Write-UpdateLog "Memeriksa pembaruan dari remote..."

    $branchRes = Invoke-GitWithTimeout -Arguments @("rev-parse", "--abbrev-ref", "HEAD") -TimeoutMs 3000
    if ($branchRes.TimedOut -or $branchRes.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($branchRes.StdOut)) {
        Write-UpdateLog "Gagal membaca branch aktif; cek update dilewati."
        return
    }
    $branch = $branchRes.StdOut
    if ($branch -eq "HEAD") { $branch = "main" }

    $fetchRes = Invoke-GitWithTimeout -Arguments @("fetch", "origin", $branch, "--quiet") -TimeoutMs 6000
    if ($fetchRes.TimedOut -or $fetchRes.ExitCode -ne 0) {
        Write-Host "  Mode offline: menjalankan versi yang terpasang." -ForegroundColor DarkGray
        Write-UpdateLog "Fetch gagal/timeout ($($fetchRes.StdErr)); lanjut versi lokal."
        return
    }

    $behindRes = Invoke-GitWithTimeout -Arguments @("rev-list", "--count", "HEAD..origin/$branch") -TimeoutMs 3000
    if ($behindRes.TimedOut -or $behindRes.ExitCode -ne 0) { return }

    $behindCount = 0
    [void][int]::TryParse($behindRes.StdOut, [ref]$behindCount)
    if ($behindCount -le 0) {
        Write-Host "  Aplikasi sudah versi terbaru." -ForegroundColor Green
        Write-UpdateLog "Sudah versi terbaru."
        return
    }

    Write-Host "  Tersedia pembaruan baru ($behindCount update). Memperbarui aplikasi, mohon tunggu..." -ForegroundColor Yellow
    Write-UpdateLog "Ditemukan $behindCount pembaruan pada branch $branch."

    $pgRootLocal = Join-Path $RepoDir "lite-runtime\pgsql"
    $pgDataLocal = Join-Path $RepoDir "pgdata-lite"
    $pidsFileLocal = Join-Path $RepoDir "lite-runtime\pids.json"

    Stop-PbjLiteServices -PgRootPath $pgRootLocal -PgDataPath $pgDataLocal -PidsFilePath $pidsFileLocal
    Backup-LocalData -PgDataPath $pgDataLocal

    $oldHead = (Invoke-GitWithTimeout -Arguments @("rev-parse", "HEAD") -TimeoutMs 3000).StdOut
    $pullRes = Invoke-GitWithTimeout -Arguments @("pull", "--ff-only", "origin", $branch) -TimeoutMs 30000
    if ($pullRes.TimedOut -or $pullRes.ExitCode -ne 0) {
        Write-UpdateLog "git pull --ff-only gagal ($($pullRes.StdErr)); menyinkronkan ke origin/$branch setelah backup."
        $resetRes = Invoke-GitWithTimeout -Arguments @("reset", "--hard", "origin/$branch") -TimeoutMs 15000
        if ($resetRes.TimedOut -or $resetRes.ExitCode -ne 0) {
            Write-Host "  Gagal mengunduh pembaruan. Menjalankan versi saat ini." -ForegroundColor DarkYellow
            Write-UpdateLog "Reset ke origin/$branch gagal: $($resetRes.StdErr)"
            return
        }
    }

    $newHead = (Invoke-GitWithTimeout -Arguments @("rev-parse", "HEAD") -TimeoutMs 3000).StdOut
    Write-UpdateLog "Berhasil pull dari $oldHead ke $newHead."

    Sync-EnvFile

    $diffRes = Invoke-GitWithTimeout -Arguments @("diff", "--name-only", $oldHead, $newHead) -TimeoutMs 5000
    $changedFiles = @()
    if (-not $diffRes.TimedOut -and $diffRes.ExitCode -eq 0 -and $diffRes.StdOut) {
        $changedFiles = $diffRes.StdOut -split "`r?`n"
    }

    $updaterLog = Join-Path $RepoDir "logs\updater.log"

    $frontendChanged = $changedFiles | Where-Object { $_ -like "frontend/*" }
    if ($frontendChanged) {
        Write-Host "  Memperbarui tampilan aplikasi..." -ForegroundColor Yellow
        Push-Location (Join-Path $RepoDir "frontend")
        if (($changedFiles -contains "frontend/package.json") -or ($changedFiles -contains "frontend/package-lock.json") -or -not (Test-Path "node_modules")) {
            & npm install --no-audit --no-fund *>> $updaterLog
        }
        $env:NODE_OPTIONS = "--max-old-space-size=1536"
        & npm run build *>> $updaterLog
        Remove-Item Env:\NODE_OPTIONS -ErrorAction SilentlyContinue
        Pop-Location
        Write-UpdateLog "Frontend berhasil di-rebuild."
    }

    $backendChanged = $changedFiles | Where-Object { $_ -like "backend/*" }
    if ($backendChanged) {
        Write-Host "  Memperbarui mesin aplikasi..." -ForegroundColor Yellow
        Push-Location (Join-Path $RepoDir "backend")
        & go build -ldflags="-s -w" -o "$RepoDir\pbj-api.exe" ./cmd/server *>> $updaterLog
        Pop-Location
        Write-UpdateLog "Backend Go berhasil di-rebuild."
    }

    if (($changedFiles -contains "dpa-parser/requirements-lite.txt") -and (Test-Path "$RepoDir\venv-lite\Scripts\pip.exe")) {
        Write-Host "  Memperbarui modul DPA Parser..." -ForegroundColor Yellow
        & "$RepoDir\venv-lite\Scripts\python.exe" -m pip install --no-cache-dir --only-binary=:all: -r "$RepoDir\dpa-parser\requirements-lite.txt" --quiet *>> $updaterLog
        Write-UpdateLog "Dependensi DPA Parser diperbarui."
    }

    if (($changedFiles -contains "survey-service/package.json") -or ($changedFiles -contains "survey-service/package-lock.json")) {
        Write-Host "  Memperbarui modul Survey Service..." -ForegroundColor Yellow
        Push-Location (Join-Path $RepoDir "survey-service")
        $browserExe = Find-WindowsBrowser
        if ($browserExe) { $env:PUPPETEER_SKIP_DOWNLOAD = "true" }
        & npm install --omit=dev --no-audit --no-fund *>> $updaterLog
        Remove-Item Env:\PUPPETEER_SKIP_DOWNLOAD -ErrorAction SilentlyContinue
        Pop-Location
        Write-UpdateLog "Dependensi Survey Service diperbarui."
    }

    Write-Host "  Pembaruan selesai! Menjalankan aplikasi..." -ForegroundColor Green
    Write-UpdateLog "Update selesai."

    if ($changedFiles -contains "start-pbj-lite.ps1") {
        $restartArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "$RepoDir\start-pbj-lite.ps1", "-SkipUpdateCheck")
        if ($Minimal) { $restartArgs += "-Minimal" }
        & powershell.exe @restartArgs
        exit $LASTEXITCODE
    }
}

function Wait-TcpPort {
    param([int]$Port, [int]$TimeoutSeconds = 20)
    for ($i = 0; $i -lt $TimeoutSeconds; $i++) {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($conn) { return $true }
        Start-Sleep -Seconds 1
    }
    return $false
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
    return ""
}

New-Item -ItemType Directory -Force -Path "$RepoDir\logs" | Out-Null
New-Item -ItemType Directory -Force -Path "$RepoDir\frontend\public\screenshots" | Out-Null

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "   Menjalankan Sistem Manajemen PBJ (Mode Ringan)..." -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Cyan

$portableGoRoot = Join-Path $RepoDir "lite-runtime\go"
$portableGoBin = Join-Path $portableGoRoot "bin"
if (Test-Path (Join-Path $portableGoBin "go.exe")) {
    $env:GOROOT = $portableGoRoot
    $env:Path = "$portableGoBin;$env:Path"
}

# 0. Cek Update Otomatis sebelum layanan dijalankan
Invoke-PreLaunchUpdate

# Baca .env sederhana
$envVars = @{
    DB_USER = "postgres"
    DB_PASSWORD = "postgres"
    DB_NAME = "pbj"
    DB_PORT = "5433"
    JWT_SECRET = "pbj-lite-secret-key-2026"
    JWT_EXPIRES_IN = "7d"
}
if (Test-Path "$RepoDir\.env") {
    Get-Content "$RepoDir\.env" | ForEach-Object {
        if ($_ -match '^\s*([^#][^=]+)=(.*)$') {
            $envVars[$matches[1].Trim()] = $matches[2].Trim()
        }
    }
}

$pgPort = 5433
$liteDbUser = "postgres"
$liteDbPass = "postgres"
$liteDbName = "pbj"
$pgRoot = "$RepoDir\lite-runtime\pgsql"
$pgData = "$RepoDir\pgdata-lite"
$pidsFile = "$RepoDir\lite-runtime\pids.json"
$pids = @{}

# 1. Start PostgreSQL Portable
Write-Host "[1/4] Menyalakan PostgreSQL Portable (port $pgPort)..." -ForegroundColor Yellow
if (-not (Wait-TcpPort -Port $pgPort -TimeoutSeconds 1)) {
    Start-Process -FilePath "$pgRoot\bin\pg_ctl.exe" -ArgumentList "-D `"$pgData`" -l `"$RepoDir\logs\postgres-lite.log`" -o `"-p $pgPort`" start" -WindowStyle Hidden -Wait
    if (-not (Wait-TcpPort -Port $pgPort -TimeoutSeconds 15)) {
        throw "PostgreSQL gagal menyala di port $pgPort. Cek logs\postgres-lite.log"
    }
}

# 2. Start DPA Parser (Python ringan, single worker hemat RAM)
if (-not $Minimal) {
    Write-Host "[2/4] Menyalakan DPA Parser (port 8000)..." -ForegroundColor Yellow
    if (-not (Wait-TcpPort -Port 8000 -TimeoutSeconds 1)) {
        $env:PYTHONIOENCODING = "utf-8"
        $env:PYTHONUTF8 = "1"
        $pyExe = "$RepoDir\venv-lite\Scripts\python.exe"
        $pDpa = Start-Process -FilePath $pyExe -ArgumentList "-m uvicorn main:app --host 127.0.0.1 --port 8000 --workers 1 --limit-concurrency 10" `
            -WorkingDirectory "$RepoDir\dpa-parser" -WindowStyle Hidden `
            -RedirectStandardOutput "$RepoDir\logs\dpa-parser.log" -RedirectStandardError "$RepoDir\logs\dpa-parser.err.log" -PassThru
        $pids["dpaParser"] = $pDpa.Id
    }

    # 3. Start Survey Service (Node hemat RAM + Edge/Chrome Windows)
    Write-Host "[3/4] Menyalakan Survey Service (port 3001)..." -ForegroundColor Yellow
    if (-not (Wait-TcpPort -Port 3001 -TimeoutSeconds 1)) {
        $browserExe = Find-WindowsBrowser
        if ($browserExe) { $env:PUPPETEER_EXECUTABLE_PATH = $browserExe }
        $env:PORT = "3001"
        $env:NODE_OPTIONS = "--max-old-space-size=384"
        $env:SCREENSHOT_DIR = "$RepoDir\frontend\public\screenshots"
        $pSurvey = Start-Process -FilePath "node" -ArgumentList "server.js" `
            -WorkingDirectory "$RepoDir\survey-service" -WindowStyle Hidden `
            -RedirectStandardOutput "$RepoDir\logs\survey-service.log" -RedirectStandardError "$RepoDir\logs\survey-service.err.log" -PassThru
        $pids["surveyService"] = $pSurvey.Id
    }
} else {
    Write-Host "[2-3/4] Mode Minimal aktif: DPA Parser & Survey Service dilewati (hemat RAM)." -ForegroundColor DarkYellow
}

# 4. Start Go Backend + Static Frontend (port 3000, batas memori Go 256MB)
Write-Host "[4/4] Menyalakan Server PBJ Utama (port 3000)..." -ForegroundColor Yellow
if (-not (Wait-TcpPort -Port 3000 -TimeoutSeconds 1)) {
    $env:PORT = "3000"
    $env:GOMEMLIMIT = "256MiB"
    $env:GOGC = "50"
    $env:FRONTEND_DIST = "$RepoDir\frontend\dist"
    $env:SURVEY_SERVICE_URL = "http://127.0.0.1:3001"
    $env:DPA_PARSER_URL = "http://127.0.0.1:8000"
    $env:JWT_SECRET = $envVars["JWT_SECRET"]
    $env:JWT_EXPIRES_IN = $envVars["JWT_EXPIRES_IN"]
    $env:DATABASE_URL = "host=127.0.0.1 port=$pgPort user=$liteDbUser password=$liteDbPass dbname=$liteDbName sslmode=disable"

    $pApi = Start-Process -FilePath "$RepoDir\pbj-api.exe" `
        -WorkingDirectory "$RepoDir\backend" -WindowStyle Hidden `
        -RedirectStandardOutput "$RepoDir\logs\pbj-api.log" -RedirectStandardError "$RepoDir\logs\pbj-api.err.log" -PassThru
    $pids["pbjApi"] = $pApi.Id
}

# 5. Start Bot Telegram Service (port 3002 untuk config AI)
if ((Test-Path "$RepoDir\bot-service\src\index.js") -and (-not (Wait-TcpPort -Port 3002 -TimeoutSeconds 1))) {
    Write-Host "[5/5] Menyalakan Bot Telegram Service..." -ForegroundColor Yellow
    $pBot = Start-Process -FilePath "node" -ArgumentList "src/index.js" `
        -WorkingDirectory "$RepoDir\bot-service" -WindowStyle Hidden `
        -RedirectStandardOutput "$RepoDir\logs\bot-service.log" -RedirectStandardError "$RepoDir\logs\bot-service.err.log" -PassThru
    $pids["botService"] = $pBot.Id
}

$pids | ConvertTo-Json | Set-Content -Path $pidsFile -Encoding UTF8

if (Wait-TcpPort -Port 3000 -TimeoutSeconds 15) {
    Write-Host ""
    Write-Host "[SIAP] Membuka http://localhost:3000 ..." -ForegroundColor Green
    Start-Process "http://localhost:3000"
    Write-Host "Gunakan stop-pbj-lite.bat jika ingin mematikan layanan di background." -ForegroundColor Gray
    Start-Sleep -Seconds 2
} else {
    throw "Server PBJ gagal merespons di port 3000. Cek logs\pbj-api.err.log"
}
