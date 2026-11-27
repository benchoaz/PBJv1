@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\acer\PBJv1\start-pbj.ps1"
if errorlevel 1 (
    echo.
    echo Gagal menjalankan launcher PBJ.
    pause
)
