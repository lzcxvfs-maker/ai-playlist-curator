param(
  [switch]$NoBrowser,
  [switch]$Browser,
  [switch]$Rebuild,
  [int]$Port = 0,
  [int]$BridgePort = 0
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location -LiteralPath $PSScriptRoot
$env:PYTHONUTF8 = '1'
foreach ($rel in @('.tools\python\Scripts', '.tools\python', '.tools\node', '.tools\ffmpeg\bin')) {
  $dir = Join-Path $PSScriptRoot $rel
  if (Test-Path -LiteralPath $dir) {
    $env:PATH = "$dir;$env:PATH"
  }
}
$venvPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $venvPython)) {
  $uiLanguage = if ($env:TUNESEEK_LANG) { $env:TUNESEEK_LANG } else { $PSUICulture }
  if ($uiLanguage -notlike 'zh*') {
    throw 'Cannot find .venv\Scripts\python.exe. Run setup.bat or setup.ps1 before starting TuneSeek.'
  }
  throw '尚未完成环境安装（未找到 .venv\Scripts\python.exe），请先运行 setup.bat 或 setup.ps1。'
}
$launchArgs = @('scripts/launcher.py', 'start')
if ($NoBrowser) { $launchArgs += '--no-browser' }
if ($Browser) { $launchArgs += '--browser' }
if ($Rebuild) { $launchArgs += '--rebuild' }
if ($Port -gt 0) { $launchArgs += @('--port', "$Port") }
if ($BridgePort -gt 0) { $launchArgs += @('--bridge-port', "$BridgePort") }
& $venvPython @launchArgs
exit $LASTEXITCODE
