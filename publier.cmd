@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo === MetalFlix : publication sur GitHub ===
echo.

where git >nul 2>nul || (echo [ERREUR] Git n'est pas installe. & pause & exit /b 1)
where npm >nul 2>nul || (echo [ERREUR] Node.js / npm n'est pas installe. & pause & exit /b 1)

if not exist node_modules (
  echo -- Installation des dependances...
  call npm install || (echo [ERREUR] npm install a echoue. & pause & exit /b 1)
)

rem Recette GitHub qui fabrique l'appli TV (MetalFlix-TV.apk) : mise en place la premiere fois.
if not exist ".github\workflows\tv-apk.yml" (
  mkdir ".github\workflows" 2>nul
  copy /y "tv-app\tv-apk.yml" ".github\workflows\tv-apk.yml" >nul && echo -- Recette de l'appli TV ajoutee.
)

echo -- Mise a jour de la liste des films et series turcs (TMDB)...
call node scripts/turc.mjs

echo -- Verification du build avant de publier...
call npm run build || (echo [ERREUR] Le build a echoue : rien n'a ete publie. & pause & exit /b 1)

echo.
echo -- Envoi des sources sur la branche main...
git add -A
git diff --cached --quiet && (echo    Aucune modification a commiter.) || (
  git commit -m "Mise a jour MetalFlix" || (echo [ERREUR] Commit impossible. & pause & exit /b 1)
)
git push origin main || (echo [ERREUR] git push a echoue. Verifie ta connexion GitHub. & pause & exit /b 1)

echo.
echo -- Mise a jour du site github.io (branche gh-pages)...
call npm run deploy || (echo [ERREUR] Le deploiement a echoue. & pause & exit /b 1)

echo.
echo -- Mise a jour du relais (Cloudflare Worker)...
if exist "proxy\worker.js" (
  pushd proxy
  call npx wrangler deploy
  if errorlevel 1 (
    popd
    echo [ERREUR] Le relais n'a pas pu etre mis a jour : lance proxy\deployer.cmd une fois connecte a Cloudflare.
    pause
    exit /b 1
  )
  popd

  echo -- Verification du relais deploye...
  call node scripts\smoke-worker.mjs
  if errorlevel 1 (
    echo [ERREUR] Le relais deploye ne sert pas MetalFlix-3 : le site resterait muet.
    pause
    exit /b 1
  )
)

echo.
echo === Termine ! Le site sera a jour dans 1 a 2 minutes : ===
echo     https://yutsioff.github.io/metalflix/
echo     (fais Ctrl+F5 pour vider le cache si tu vois encore l'ancien style)
echo.
pause
