@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo === MetalFlix : installation des comptes (Cloudflare, gratuit) ===
echo.
echo Ce script cree la base des comptes sur TON compte Cloudflare,
echo met l API en ligne et branche le site dessus. A faire une seule fois.
echo (Tu peux le relancer sans risque : rien n est efface.)
echo.

where node >nul 2>nul || (echo [ERREUR] Node.js n est pas installe. & pause & exit /b 1)

call node scripts/setup-accounts.mjs || (echo. & echo [ERREUR] L installation n a pas abouti. Envoie une capture de cette fenetre. & pause & exit /b 1)

echo.
pause
