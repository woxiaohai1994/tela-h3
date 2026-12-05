@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo Creating the Python environment. Run setup.bat for engine and model downloads.
  call setup.bat --env-only --yes
  if errorlevel 1 exit /b 1
)
if not exist bin\bin\tela.exe (
  echo Run setup.bat first.
  pause
  exit /b 1
)
set "LISTEN=127.0.0.1:8080"
if /i "%~1"=="lan" set "LISTEN=0.0.0.0:8080"
start "" http://127.0.0.1:8080
"%PY%" -X utf8 server.py --listen %LISTEN%
if errorlevel 1 pause
