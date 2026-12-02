@echo off
setlocal
title PBJ System - Installer Mode Ringan (4GB RAM Friendly)

set "SCRIPT_DIR=%~dp0"
set "TARGET_DIR=C:\PBJv1"

if exist "%SCRIPT_DIR%install-pbj-lite.ps1" (
    set "TARGET_DIR=%SCRIPT_DIR:~0,-1%"
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%install-pbj-lite.ps1" -RepoDir "%TARGET_DIR%"
    goto :end
)

echo =========================================================
echo   PBJ System - Auto Installer dari GitHub (Mode Lite)
echo =========================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [1/2] Git belum terpasang. Menginstall Git via winget...
    winget install -e --id Git.Git --silent --accept-package-agreements --accept-source-agreements
    set "PATH=%PATH%;C:\Program Files\Git\cmd"
)

if not exist "%TARGET_DIR%\.git" (
    echo [2/2] Mengunduh PBJv1 dari GitHub ke %TARGET_DIR%...
    git clone https://github.com/benchoaz/PBJv1.git "%TARGET_DIR%"
) else (
    echo [2/2] Memperbarui PBJv1 di %TARGET_DIR%...
    pushd "%TARGET_DIR%"
    git pull origin main
    popd
)

if not exist "%TARGET_DIR%\install-pbj-lite.ps1" (
    echo [ERROR] install-pbj-lite.ps1 tidak ditemukan di %TARGET_DIR%.
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%TARGET_DIR%\install-pbj-lite.ps1" -RepoDir "%TARGET_DIR%"

:end
if errorlevel 1 (
    echo.
    echo Instalasi mengalami kendala. Periksa pesan error di atas.
    pause
)
