@echo off
setlocal
rem Double-click for a desktop window. Use start.bat --browser for a browser tab.
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
if exist "%~dp0.tools\python\Scripts" set "PATH=%~dp0.tools\python\Scripts;%PATH%"
if exist "%~dp0.tools\python" set "PATH=%~dp0.tools\python;%PATH%"
if exist "%~dp0.tools\node" set "PATH=%~dp0.tools\node;%PATH%"
if exist "%~dp0.tools\ffmpeg\bin" set "PATH=%~dp0.tools\ffmpeg\bin;%PATH%"
if not exist ".venv\Scripts\python.exe" (
  powershell -NoLogo -NoProfile -Command "$lang = if ($env:TUNESEEK_LANG) { $env:TUNESEEK_LANG } else { $PSUICulture }; if ($lang -like 'zh*') { exit 1 }"
  if errorlevel 1 (
    echo [TuneSeek] 请先双击 setup.bat 完成安装，随后双击 start.bat。
  ) else (
    echo [TuneSeek] Run setup.bat to install TuneSeek, then double-click start.bat.
  )
  echo.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" scripts\launcher.py start %*
if errorlevel 1 pause
