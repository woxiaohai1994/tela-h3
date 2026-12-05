@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where py >nul 2>nul
if errorlevel 1 goto python
py -3 -X utf8 install.py %*
goto done
:python
python -X utf8 install.py %*
:done
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
