@echo off
rem Publie le service LooStream (port 7000) sur Internet, en HTTPS.
rem Un telephone ne peut pas joindre 127.0.0.1 : il lui faut cette adresse publique.
rem L'adresse change a chaque demarrage : ouvrez le site une fois avec ?ls=ADRESSE.
setlocal
set CLOUDFLARED=%TEMP%\cloudflared.exe

curl -s -m 3 -o nul http://127.0.0.1:7000/health
if errorlevel 1 (
  echo.
  echo ATTENTION : le service ne repond pas sur http://127.0.0.1:7000
  echo Lancez d'abord l'addon ^(7002^) puis : cd loostream ^&^& set PORT=7000 ^&^& node --env-file=.env server.mjs
  echo.
)

if not exist "%CLOUDFLARED%" (
  echo Telechargement de cloudflared...
  powershell -NoProfile -Command "Invoke-WebRequest -Uri https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe -OutFile '%CLOUDFLARED%'"
)

echo.
echo Service LooStream publie. L'adresse https://....trycloudflare.com s'affiche ci-dessous.
echo Ouvrez le site avec cette adresse :
echo    https://yutsioff.github.io/metalflix/?ls=ADRESSE
echo L'adresse est retenue par le navigateur : une seule fois par appareil.
echo Laissez cette fenetre ouverte pendant la lecture. Ctrl+C pour arreter.
echo.
"%CLOUDFLARED%" tunnel --url http://127.0.0.1:7000 --no-autoupdate
