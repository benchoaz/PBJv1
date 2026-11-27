$Host.UI.RawUI.WindowTitle = "PBJ SAE - Launcher"

function Wait-TcpPort {
    param(
        [string[]]$HostNames = @("127.0.0.1", "::1"),
        [int]$Port,
        [int]$TimeoutSeconds = 20
    )
    for ($i = 0; $i -lt $TimeoutSeconds; $i++) {
        foreach ($h in $HostNames) {
            $client = $null
            try {
                $ip = [System.Net.IPAddress]::Parse($h)
                $client = New-Object System.Net.Sockets.TcpClient($ip.AddressFamily)
                $async = $client.BeginConnect($ip, $Port, $null, $null)
                if ($async.AsyncWaitHandle.WaitOne(500, $false) -and $client.Connected) {
                    $client.EndConnect($async)
                    return $true
                }
            } catch {
                # Port belum siap
            } finally {
                if ($client) { $client.Dispose() }
            }
        }
        Start-Sleep -Seconds 1
    }
    return $false
}

function Fail-And-Pause {
    param([string]$Message)
    Write-Host ""
    Write-Host "[ERROR] $Message" -ForegroundColor Red
    Write-Host ""
    Read-Host "Tekan Enter untuk menutup jendela ini"
    exit 1
}

$hasWarning = $false

try {
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "   Menjalankan Sistem Manajemen PBJ..." -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

# 1. Pastikan WSL & podman-machine-default aktif (penting saat WSL belum menyala)
Write-Host "[1/4] Memeriksa & menyalakan WSL (podman-machine-default)..." -ForegroundColor Yellow

$wslCmd = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (-not $wslCmd) {
    Fail-And-Pause "wsl.exe tidak ditemukan. Pastikan WSL2 sudah terpasang di Windows."
}

$distrosRaw = (& wsl.exe -l -q 2>&1 | Out-String) -replace "`0", ""
if ($distrosRaw -notmatch "podman-machine-default") {
    Fail-And-Pause "Distro WSL 'podman-machine-default' tidak ditemukan. Jalankan 'podman machine init' terlebih dahulu."
}

$runningRaw = (& wsl.exe -l --running -q 2>&1 | Out-String) -replace "`0", ""
if ($runningRaw -notmatch "podman-machine-default") {
    Write-Host "      WSL belum aktif. Menyalakan podman-machine-default (cold start)..." -ForegroundColor DarkYellow
    $podmanWin = Get-Command podman.exe -ErrorAction SilentlyContinue
    if ($podmanWin) {
        $pmOut = & podman.exe machine start podman-machine-default 2>&1
        if ($LASTEXITCODE -ne 0) {
            # Fallback jika machine sudah dalam proses start atau butuh start default
            $pmOut2 = & podman.exe machine start 2>&1
            if ($LASTEXITCODE -ne 0 -and ($pmOut2 -notmatch "already running")) {
                Write-Host "      Info podman machine: $pmOut2" -ForegroundColor DarkYellow
            }
        }
    }

    # Pastikan WSL2 podman-machine-default benar-benar merespons
    $wslReady = $false
    for ($i = 0; $i -lt 15; $i++) {
        & wsl.exe -d podman-machine-default -u root -- true 2>$null
        if ($LASTEXITCODE -eq 0) {
            $wslReady = $true
            break
        }
        Start-Sleep -Seconds 1
    }
    if (-not $wslReady) {
        Fail-And-Pause "WSL 'podman-machine-default' gagal dinyalakan. Coba jalankan 'wsl --shutdown' lalu ulangi."
    }
    Write-Host "      WSL podman-machine-default aktif!" -ForegroundColor Green
} else {
    Write-Host "      WSL podman-machine-default sudah aktif." -ForegroundColor Green
}

# 2. Nyalakan container backend secara berurutan (DB dulu, baru API & service lain)
Write-Host "[2/4] Menyalakan container backend (PostgreSQL, Go API, Puppeteer, DPA Parser)..." -ForegroundColor Yellow

$existingContainersRaw = (& wsl.exe -d podman-machine-default -u root -- podman ps -a --format "{{.Names}}" 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) {
    Fail-And-Pause "Gagal mengakses Podman di dalam WSL: $existingContainersRaw"
}
$existingContainers = $existingContainersRaw -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }

# Start database (& redis jika ada) terlebih dahulu
[string[]]$infraContainers = @(@("pbj-db", "pbj-redis", "redis") | Where-Object { $existingContainers -contains $_ })
if ($infraContainers.Count -gt 0) {
    $infraArg = $infraContainers -join " "
    $infraOut = & wsl.exe -d podman-machine-default -u root -- sh -c "podman start $infraArg" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Fail-And-Pause "Gagal menyalakan database ($($infraContainers -join ', ')): $infraOut"
    }
}

if ($existingContainers -contains "pbj-db") {
    Write-Host "      Menunggu PostgreSQL siap di port 5432..." -ForegroundColor DarkYellow
    if (-not (Wait-TcpPort -Port 5432 -TimeoutSeconds 25)) {
        Fail-And-Pause "PostgreSQL (pbj-db) tidak merespons di port 5432 setelah 25 detik."
    }
}

# Start container aplikasi setelah DB siap
[string[]]$appContainers = @(@("pbj-api", "pbj-survey-service", "pbj-dpa-parser") | Where-Object { $existingContainers -contains $_ })
if ($appContainers.Count -eq 0) {
    Fail-And-Pause "Container backend (pbj-api, pbj-survey-service, pbj-dpa-parser) tidak ditemukan di Podman."
}

$appArg = $appContainers -join " "
$appOut = & wsl.exe -d podman-machine-default -u root -- sh -c "podman start $appArg" 2>&1
if ($LASTEXITCODE -ne 0) {
    Fail-And-Pause "Gagal menyalakan container aplikasi ($($appContainers -join ', ')): $appOut"
}

if ($appContainers -contains "pbj-api") {
    Write-Host "      Menunggu Go API siap di port 8081..." -ForegroundColor DarkYellow
    if (-not (Wait-TcpPort -Port 8081 -TimeoutSeconds 20)) {
        $apiStatus = (& wsl.exe -d podman-machine-default -u root -- podman inspect -f "{{.State.Status}}" pbj-api 2>&1 | Out-String).Trim()
        if ($apiStatus -ne "running") {
            $apiLogs = (& wsl.exe -d podman-machine-default -u root -- podman logs --tail 15 pbj-api 2>&1 | Out-String).Trim()
            Fail-And-Pause "Container pbj-api tidak berjalan (status: $apiStatus). Log terakhir:`n$apiLogs"
        }
        Write-Host "      Peringatan: Container pbj-api running, tetapi port 8081 belum merespons di Windows." -ForegroundColor DarkYellow
        $psTable = (& wsl.exe -d podman-machine-default -u root -- podman ps -a --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" 2>&1 | Out-String).Trim()
        $wslPorts = (& wsl.exe -d podman-machine-default -u root -- sh -c "ss -tln | grep -E '5432|8080|8081|3001|8000' || true" 2>&1 | Out-String).Trim()
        if ($psTable) {
            Write-Host "      Status container:" -ForegroundColor DarkYellow
            Write-Host $psTable -ForegroundColor Gray
        }
        if ($wslPorts) {
            Write-Host "      Port aktif di dalam WSL:" -ForegroundColor DarkYellow
            Write-Host $wslPorts -ForegroundColor Gray
        }
        $hasWarning = $true
    } else {
        Write-Host "      Backend siap!" -ForegroundColor Green
    }
}

# 3. Cek apakah frontend Vite di port 3000 benar-benar aktif merespons HTTP
$frontendActive = $false
try {
    $check3000 = Invoke-WebRequest -Uri "http://localhost:3000" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    if ($check3000.StatusCode -eq 200) {
        $frontendActive = $true
    }
} catch {
    $frontendActive = $false
}

if (-not $frontendActive) {
    Write-Host "[3/4] Menjalankan Frontend Vite di port 3000..." -ForegroundColor Yellow

    $frontendDir = "C:\Users\acer\PBJv1\frontend"
    if (-not (Test-Path $frontendDir)) {
        Fail-And-Pause "Folder frontend tidak ditemukan di $frontendDir"
    }

    $npmPath = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npmPath -and (Test-Path "C:\Program Files\nodejs\npm.cmd")) {
        $npmPath = "C:\Program Files\nodejs\npm.cmd"
    }
    if (-not $npmPath) {
        Fail-And-Pause "npm.cmd tidak ditemukan. Pastikan Node.js sudah terpasang."
    }

    Start-Process -FilePath $npmPath -ArgumentList "run", "dev" -WorkingDirectory $frontendDir -WindowStyle Minimized

    # Tunggu hingga port 3000 siap (maksimal 30 detik)
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        try {
            $resp = Invoke-WebRequest -Uri "http://localhost:3000" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($resp.StatusCode -eq 200) {
                $ready = $true
                break
            }
        } catch {
            # Masih startup
        }
    }
    if ($ready) {
        Write-Host "      Frontend siap!" -ForegroundColor Green
    } else {
        Fail-And-Pause "Frontend Vite gagal merespons di http://localhost:3000 dalam 30 detik."
    }
} else {
    Write-Host "[3/4] Frontend Vite sudah aktif di port 3000." -ForegroundColor Green
}

# 4. Buka aplikasi di browser default
Write-Host "[4/4] Membuka http://localhost:3000 di browser..." -ForegroundColor Yellow
Start-Process "http://localhost:3000"

Write-Host ""
if ($hasWarning) {
    Write-Host "Aplikasi dibuka dengan peringatan (lihat pesan di atas)." -ForegroundColor Yellow
    Read-Host "Tekan Enter untuk menutup jendela ini"
} else {
    Write-Host "Aplikasi PBJ aktif! Jendela ini akan tertutup otomatis dalam 3 detik." -ForegroundColor Green
    Start-Sleep -Seconds 3
}
} catch {
    Fail-And-Pause "Terjadi error tak terduga: $($_.Exception.Message)"
}
