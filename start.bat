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

rem 无参数：打开菜单（启动 / 重启 / 关闭 / 打开网页 / 查看状态）
if "%~1"=="" (
  "%PY%" -X utf8 launcher.py menu
  exit /b 0
)

rem 兼容旧用法：start.bat lan / lan-share / local 直接按该模式启动
if /i "%~1"=="lan-share" (
  "%PY%" -X utf8 launcher.py start --mode lan-share --open
  goto :done
)
if /i "%~1"=="lan" (
  "%PY%" -X utf8 launcher.py start --mode lan --open
  goto :done
)
if /i "%~1"=="local" (
  "%PY%" -X utf8 launcher.py start --mode local --open
  goto :done
)

rem 其余参数透传：start / stop / restart / open / status
"%PY%" -X utf8 launcher.py %*

:done
if errorlevel 1 pause
