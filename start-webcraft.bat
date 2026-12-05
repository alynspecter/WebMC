@echo off
setlocal
title WebCraft launcher
cd /d "%~dp0"

echo === WebCraft launcher ===
echo.

rem --- 1. Tools -----------------------------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo [error] Node.js was not found. Install Node.js 20+ from https://nodejs.org and run this again.
  goto :fail
)

rem --- 2. Dependencies (first run only) -----------------------------------------------------
if not exist "node_modules\" (
  echo [setup] Installing dependencies ^(first run, takes a minute^)...
  call npm install
  if errorlevel 1 (
    echo [error] npm install failed.
    goto :fail
  )
)

rem --- 4. Bridge config (first run only) ----------------------------------------------------
if not exist "bridge.config.json" (
  echo [setup] Creating bridge.config.json from bridge.config.example.json
  copy /y "bridge.config.example.json" "bridge.config.json" >nul
)

rem --- 4b. Game assets (textures, data) from your own Minecraft 26.3 JAR (first run only) -----
rem WebCraft does not ship Mojang's files: they are copied from the game you already have.
rem Exit codes of --check: 0 present, 1 missing but the JAR was found, 2 missing and no JAR found.
call npm run --silent import-assets -- --check >nul 2>nul
if errorlevel 2 goto :ask_jar
if errorlevel 1 (
  echo [setup] Importing textures and data from your Minecraft 26.3 JAR...
  call npm run --silent import-assets
  if errorlevel 1 echo [warn ] Import failed; blocks and items will show the missing texture. Run: npm run import-assets
)
goto :assets_done

:ask_jar
echo.
echo [setup] WebCraft needs the textures from your own Minecraft 26.3 game files.
echo         26.3.jar was not found in the default launcher folder:
echo         %APPDATA%\.minecraft\versions\26.3\26.3.jar
echo         Run 26.3 once with the official launcher, or paste the full path to a 26.3.jar
echo         (press Enter to skip; blocks and items then show the missing texture).
set "JAR="
set /p "JAR=Path to 26.3.jar: "
if not defined JAR goto :assets_done
set "JAR=%JAR:"=%"
call npm run --silent import-assets -- --jar "%JAR%"
if errorlevel 1 (
  echo [warn ] Could not import from "%JAR%". You can retry later with:
  echo         npm run import-assets -- --jar "C:\path\to\26.3.jar"
)

:assets_done

rem Read the token from bridge.config.json (falls back to the example token).
set "TOKEN="
for /f "usebackq delims=" %%t in (`powershell -NoProfile -Command "try { (Get-Content -Raw 'bridge.config.json' | ConvertFrom-Json).token } catch { '' }"`) do set "TOKEN=%%t"
if "%TOKEN%"=="" (
  echo [error] bridge.config.json has no "token". Add one, e.g. "token": "dev-local-token".
  goto :fail
)

rem --- 5. Start the bridge and the client (each in its own window), unless already running --
call :listening 8787
if errorlevel 1 (
  echo [start] Bridge  ^(ws://127.0.0.1:8787^)
  start "WebCraft bridge - keep open" cmd /k npm run bridge
) else (
  echo [skip ] Bridge is already running on port 8787
)

call :listening 5173
if errorlevel 1 (
  echo [start] Client  ^(http://127.0.0.1:5173^)
  start "WebCraft client - keep open" cmd /k npm run dev
) else (
  echo [skip ] Client is already running on port 5173
)

rem --- 6. Wait for both, then open the browser ----------------------------------------------
echo [wait ] Waiting for the bridge and client to come up...
powershell -NoProfile -Command "$deadline=(Get-Date).AddSeconds(60); foreach($p in 8787,5173){ while(-not (Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue)){ if((Get-Date) -gt $deadline){ exit 1 }; Start-Sleep -Milliseconds 300 } }; exit 0"
if errorlevel 1 (
  echo [error] The bridge or client did not start within 60 s. Check their windows for errors.
  goto :fail
)

rem In LAN mode the bridge replaces the example token on its first start: read it again.
for /f "usebackq delims=" %%t in (`powershell -NoProfile -Command "try { (Get-Content -Raw 'bridge.config.json' | ConvertFrom-Json).token } catch { '' }"`) do set "TOKEN=%%t"

rem The URL contains "&", so it is only ever used inside quotes (never echoed bare).
set "URL=http://127.0.0.1:5173/#bridge=ws://127.0.0.1:8787&token=%TOKEN%"
echo [open ] http://127.0.0.1:5173/ ^(bridge and token filled in^)
if not "%WEBCRAFT_NO_BROWSER%"=="1" start "" "%URL%"
rem LAN mode ("lan": true in bridge.config.json): show the address other PCs on the network open.
set "LAN="
for /f "usebackq delims=" %%l in (`powershell -NoProfile -Command "try { if ((Get-Content -Raw 'bridge.config.json' | ConvertFrom-Json).lan -eq $true) { 'yes' } } catch { }"`) do set "LAN=%%l"
if "%LAN%"=="yes" (
  echo.
  echo [lan  ] Other PCs on your network can play too. On each, open one of:
  for /f "usebackq delims=" %%a in (`powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { $_.IPAddress }"`) do echo         "http://%%a:5173/#bridge=ws://%%a:8787&token=%TOKEN%"
  echo         If they cannot connect, allow Node.js through the Windows firewall for the network type this PC uses, private or public.
)
echo.
echo WebCraft is running. Keep the "WebCraft bridge" and "WebCraft client" windows open while you play.
echo To stop: close those two windows (or press Ctrl+C in them).
timeout /t 8 >nul
exit /b 0

rem Returns errorlevel 0 if something is listening on port %1, 1 otherwise.
:listening
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %1 -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
exit /b %errorlevel%

:fail
echo.
pause
exit /b 1
