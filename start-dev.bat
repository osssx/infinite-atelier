@echo off
setlocal
title Infinite Atelier Web Dev

set "WEB_DIR=%~dp0web"

if not exist "%WEB_DIR%\package.json" (
    echo [ERROR] web\package.json was not found:
    echo         %WEB_DIR%\package.json
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH.
    echo         Install Node.js, then reopen this command prompt.
    pause
    exit /b 1
)

cd /d "%WEB_DIR%"
if errorlevel 1 (
    echo [ERROR] Could not switch to the web directory:
    echo         %WEB_DIR%
    pause
    exit /b 1
)

echo Starting Infinite Atelier web development server...
npm run dev
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo Infinite Atelier web development server exited with code %EXIT_CODE%.
    pause
)

exit /b %EXIT_CODE%
