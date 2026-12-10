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
if exist shared_worker.py (
  set "LAN="
  if /i "%~1"=="lan-share" (
    "%PY%" -X utf8 shared_worker.py --open --lan-share
  ) else if /i "%~1"=="lan" (
    "%PY%" -X utf8 shared_worker.py --open --lan
  ) else (
    "%PY%" -X utf8 shared_worker.py --open
  )
) else (
  start "" http://127.0.0.1:8080
  if /i "%~1"=="lan" (
    "%PY%" -X utf8 server.py --listen 0.0.0.0:8080
  ) else (
    "%PY%" -X utf8 server.py --listen 127.0.0.1:8080
  )
)
if errorlevel 1 pause
