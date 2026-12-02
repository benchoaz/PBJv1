@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-pbj.ps1"
if errorlevel 1 (
    echo.
    echo Gagal menjalankan launcher PBJ.
    pause
)
