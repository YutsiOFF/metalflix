@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo === MetalFlix : mise a jour du relais (Cloudflare Worker) ===
echo.

where npm >nul 2>nul || (echo [ERREUR] Node.js / npm n'est pas installe. & pause & exit /b 1)

echo -- Envoi du relais sur Cloudflare...
call npx wrangler deploy || (echo [ERREUR] Le deploiement a echoue. Verifie ta connexion a Cloudflare. & pause & exit /b 1)

echo -- Verification du relais deploye...
call node "%~dp0..\scripts\smoke-worker.mjs" || (echo [ERREUR] Le relais deploye ne sert pas MetalFlix-3. & pause & exit /b 1)

echo.
echo === Termine ! Le relais est a jour. ===
echo.
pause
