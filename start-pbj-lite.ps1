param(
    [switch]$Minimal
)

$ErrorActionPreference = "Stop"
$Host.UI.RawUI.WindowTitle = "PBJ System - Launcher Mode Ringan"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoDir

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

New-Item -ItemType Directory -Force -Path "$RepoDir\logs" | Out-Null
New-Item -ItemType Directory -Force -Path "$RepoDir\frontend\public\screenshots" | Out-Null

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "   Menjalankan Sistem Manajemen PBJ (Mode Ringan)..." -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Cyan

# 1. Start PostgreSQL Portable
Write-Host "[1/4] Menyalakan PostgreSQL Portable (port $pgPort)..." -ForegroundColor Yellow
if (-not (Wait-TcpPort -Port $pgPort -TimeoutSeconds 1)) {
    & "$pgRoot\bin\pg_ctl.exe" -D $pgData -l "$RepoDir\logs\postgres-lite.log" -o "-p $pgPort" start | Out-Null
    if (-not (Wait-TcpPort -Port $pgPort -TimeoutSeconds 15)) {
        throw "PostgreSQL gagal menyala di port $pgPort. Cek logs\postgres-lite.log"
    }
}

# 2. Start DPA Parser (Python ringan, single worker hemat RAM)
if (-not $Minimal) {
    Write-Host "[2/4] Menyalakan DPA Parser (port 8000)..." -ForegroundColor Yellow
    if (-not (Wait-TcpPort -Port 8000 -TimeoutSeconds 1)) {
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
