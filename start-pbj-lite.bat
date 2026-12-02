@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-pbj-lite.ps1"
if errorlevel 1 (
    echo.
    echo Gagal menjalankan PBJ Mode Ringan.
    pause
)
