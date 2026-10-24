@echo off
REM Double-click to run Royalman Cloud on this PC (no server, no Docker needed).
REM Opens three windows: API (:8080 admin, :8090 customer), admin dashboard (:3000), storefront (:3100).
REM Close those windows to stop. Demo data resets on every restart.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)

if not exist dashboard\api\node_modules (echo Installing API packages... & pushd dashboard\api & call npm ci & popd)
if not exist dashboard\web\node_modules (echo Installing dashboard packages... & pushd dashboard\web & call npm ci & popd)
if not exist portal\web\node_modules (echo Installing storefront packages... & pushd portal\web & call npm ci & popd)

start "Royalman API (8080 admin / 8090 customers)" cmd /k "cd /d %~dp0dashboard\api && npm start"
start "Royalman Admin Dashboard (3000)" cmd /k "cd /d %~dp0dashboard\web && npm run dev"
start "Royalman Storefront (3100)" cmd /k "cd /d %~dp0portal\web && npm run dev"

echo Waiting for everything to start...
timeout /t 20 /nobreak >nul
start "" http://localhost:3100
start "" http://localhost:3000/login
echo.
echo  Storefront (what customers see):  http://localhost:3100
echo  Admin dashboard:                  http://localhost:3000   (your admin login + authenticator code)
echo.
pause
