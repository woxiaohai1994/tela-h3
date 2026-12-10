@echo off
rem Menu launcher for the local Tela H3 workbench: open / restart / stop.
rem restart always converges to exactly one backend instance, which avoids the
rem duplicated 0.0.0.0:8080 listener that breaks rendering (tela exit code 5,
rem ffmpeg win32 error 109).
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "PATH=%~dp0bin\bin;%PATH%"
set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo Python environment not found. Run setup.bat first.
  pause
  exit /b 1
)
"%PY%" -X utf8 manage.py %*
if errorlevel 1 pause
