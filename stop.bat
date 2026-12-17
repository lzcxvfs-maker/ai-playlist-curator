@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
if exist "%~dp0.tools\python\Scripts" set "PATH=%~dp0.tools\python\Scripts;%PATH%"
if exist "%~dp0.tools\python" set "PATH=%~dp0.tools\python;%PATH%"
if exist "%~dp0.tools\node" set "PATH=%~dp0.tools\node;%PATH%"
if exist "%~dp0.tools\ffmpeg\bin" set "PATH=%~dp0.tools\ffmpeg\bin;%PATH%"
if not exist ".venv\Scripts\python.exe" (
  echo [TuneSeek] 未找到 .venv\Scripts\python.exe，没有运行中的服务。
  pause
  exit /b 0
)
".venv\Scripts\python.exe" scripts\launcher.py stop %*
if errorlevel 1 pause
