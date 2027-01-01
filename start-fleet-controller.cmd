@echo off
REM Start the Fleet Controller page in the background.
REM Restart it with C:\claude\aIOS\startup\restart-fleet-controller.cmd
setlocal
set "PORT=8880"
if defined FLEET_CONTROLLER_PORT set "PORT=%FLEET_CONTROLLER_PORT%"

for /f "tokens=5" %%p in ('netstat -ano -p TCP ^| findstr /c:":%PORT% " ^| findstr "LISTENING"') do (
    echo Port %PORT% is already in use ^(PID %%p^). Nothing was started.
    exit /b 0
)

REM Keep the full path to server.mjs: the restart script only stops a server started that way.
set "FC_SERVER=%~dp0server.mjs"
set "FC_DIR=%~dp0."
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $p = Start-Process -FilePath node -ArgumentList ([char]34 + $env:FC_SERVER + [char]34) -WorkingDirectory $env:FC_DIR -WindowStyle Hidden -PassThru; foreach ($i in 1..30) { Start-Sleep -Milliseconds 500; if ($p.HasExited) { exit 1 }; try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ('http://127.0.0.1:' + $env:PORT + '/'); exit 0 } catch {} }; exit 1"
if errorlevel 1 (
    echo Fleet Controller did not start on port %PORT%.
    exit /b 1
)
echo Fleet Controller is running: http://127.0.0.1:%PORT%
exit /b 0
