@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dir = '%~dp0'; $dir = $dir.TrimEnd('\');" ^
  "$pidsFile = Join-Path $dir 'lite-runtime\pids.json';" ^
  "if (Test-Path $pidsFile) { $p = Get-Content $pidsFile | ConvertFrom-Json; $p.PSObject.Properties | ForEach-Object { Stop-Process -Id $_.Value -Force -ErrorAction SilentlyContinue }; Remove-Item $pidsFile -Force -ErrorAction SilentlyContinue };" ^
  "$pgCtl = Join-Path $dir 'lite-runtime\pgsql\bin\pg_ctl.exe'; $pgData = Join-Path $dir 'pgdata-lite';" ^
  "if ((Test-Path $pgCtl) -and (Test-Path $pgData)) { & $pgCtl -D $pgData stop -m fast | Out-Null };" ^
  "Write-Host 'Semua layanan PBJ Mode Ringan telah dihentikan.' -ForegroundColor Green;"
pause
