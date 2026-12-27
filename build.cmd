@echo off
rem Gets the latest code, builds the program and puts "Readacross <version>.exe" next to this file.
rem Can be started with a double click. Needs git and Node.js.
setlocal
cd /d "%~dp0"
title Readacross build

rem git may replace this very file, so it starts itself again after the update.
if not "%~1"=="go" ( git pull --ff-only && "%~f0" go || goto failed )

rem Packages are installed again only when their list has changed.
fc /b package-lock.json node_modules\.installed.json >nul 2>&1
if not errorlevel 1 goto build
call npm ci || goto failed
copy /y package-lock.json node_modules\.installed.json >nul

:build
if exist dist\Readacross.exe del dist\Readacross.exe
call npm run dist -- --publish never || goto failed
if not exist dist\Readacross.exe goto failed

set "version="
for /f %%v in ('node -p "require('./package.json').version"') do set "version=%%v"
if not defined version goto failed
move /y dist\Readacross.exe "Readacross %version%.exe" >nul || goto busy
rem The rest of dist is only needed while building.
rd /s /q dist 2>nul

echo.
echo Done: %cd%\Readacross %version%.exe
pause
exit /b 0

:busy
echo.
echo Could not replace "Readacross %version%.exe". Close the program and start build.cmd again.
pause
exit /b 1

:failed
echo.
echo The build has failed. The reason is above.
pause
exit /b 1
