@echo off
chcp 65001 >nul
title Cai may chu Goi An len Cloudflare
cd /d "%~dp0"
set WRANGLER_SEND_METRICS=false
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Chua co Node.js. Hay cai Node.js LTS tu https://nodejs.org roi chay lai file nay.
  echo.
  pause
  exit /b
)
echo.
echo  [1/4] Dang nhap Cloudflare (trinh duyet se mo ra, bam Allow)...
call npx -y wrangler@4 login
echo.
echo  [2/4] Dua may chu len Cloudflare...
call npx -y wrangler@4 deploy
echo.
echo  [3/4] Dan "Turn Token ID" roi Enter:
call npx -y wrangler@4 secret put TURN_KEY_ID
echo.
echo  [4/4] Dan "API Token" cua TURN roi Enter:
call npx -y wrangler@4 secret put TURN_KEY_TOKEN
echo.
echo  XONG. Copy dia chi dang  https://edge-relay.xxxx.workers.dev  o phia tren.
echo  Dang xuat Cloudflare khoi may nay:
call npx -y wrangler@4 logout
echo.
pause
