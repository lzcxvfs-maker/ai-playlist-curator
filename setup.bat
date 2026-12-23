@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
powershell -NoLogo -NoProfile -Command "$lang = if ($env:TUNESEEK_LANG) { $env:TUNESEEK_LANG } else { $PSUICulture }; if ($lang -like 'zh*') { exit 1 }"
if errorlevel 1 (set "SETUP_UI=zh") else (set "SETUP_UI=en")
echo.
echo ============================================================
if "%SETUP_UI%"=="zh" (
  echo   TuneSeek 一键环境安装程序（支持空白 Windows 电脑）
  echo   无需预先安装 Python / Node / FFmpeg，自动使用国内镜像直连
  echo   如中途网络中断，直接重新双击本文件即可断点续传
) else (
  echo   TuneSeek setup for Windows
  echo   Setup installs Python, Node.js and FFmpeg if needed.
  echo   Run setup.bat again to resume interrupted downloads.
)
echo ============================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
if errorlevel 1 (
  echo.
  if "%SETUP_UI%"=="zh" (
    echo [TuneSeek] 安装未能完成。可检查上方报错信息后直接重新双击 setup.bat 续传重试。
  ) else (
    echo [TuneSeek] Setup did not finish. Check the errors above and run setup.bat again to resume.
  )
  echo.
  pause
  exit /b 1
)
echo.
if "%SETUP_UI%"=="zh" (
  echo [TuneSeek] 全部步骤已完成，按任意键关闭此窗口，然后双击 start.bat 启动应用。
) else (
  echo [TuneSeek] Setup complete. Press any key to close, then double-click start.bat to open TuneSeek.
)
echo.
pause
