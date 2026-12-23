param(
  [switch]$UseOfficial,
  [switch]$SkipModels,
  [switch]$RebuildFrontend,
  [string]$TorchVariant = ''
)

$uiLanguage = if ($env:TUNESEEK_LANG) { $env:TUNESEEK_LANG } else { $PSUICulture }
function Get-TuneSeekText([string]$Chinese, [string]$English) {
  if ($uiLanguage -like 'zh*') { return $Chinese }
  return $English
}

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location -LiteralPath $PSScriptRoot

$env:PYTHONUTF8 = '1'
$env:PIP_CACHE_DIR = Join-Path $PSScriptRoot '.cache\pip'
$env:npm_config_cache = Join-Path $PSScriptRoot '.cache\npm'
$env:PIP_DISABLE_PIP_VERSION_CHECK = '1'

$tmpRoot = Join-Path $PSScriptRoot '.cache\tmp'
$dlRoot = Join-Path $PSScriptRoot '.cache\downloads'
$toolsRoot = Join-Path $PSScriptRoot '.tools'
New-Item -ItemType Directory -Force -Path $tmpRoot, $dlRoot, $toolsRoot | Out-Null
$env:TEMP = $tmpRoot
$env:TMP = $tmpRoot

# Live-verified domestic China mirrors (direct without VPN/proxy)
$PYTHON_URL_CN = 'https://registry.npmmirror.com/-/binary/python-build-standalone/20261208/cpython-3.11.18+20261208-x86_64-pc-windows-msvc-install_only.tar.gz'
$PYTHON_URL_OFFICIAL = 'https://github.com/astral-sh/python-build-standalone/releases/download/20261208/cpython-3.11.18%2B20261208-x86_64-pc-windows-msvc-install_only.tar.gz'
$PYTHON_HASH = '9a4d936b6e4a476bb389c05dc4b09bdc5af438dc9324fc0f780a8060d1449141'
$NODE_HASH = 'bb819d6eb8f5bfda294bbc83a7e4ec6539da67c4233d54b0d655b9248b15e29d'
$NODE_URL_CN = 'https://registry.npmmirror.com/-/binary/node/v22.20.0/node-v22.20.0-win-x64.zip'
$NODE_URL_OFFICIAL = 'https://nodejs.org/dist/v22.20.0/node-v22.20.0-win-x64.zip'
$FFMPEG_URL_CN = 'https://registry.npmmirror.com/-/binary/ffmpeg-builds/v8.1.4/ffmpeg-8.1.4-win32-x64-gpl-shared.tar.xz'
$FFMPEG_HASH = 'ca2260598a5292494b94ca83ec68aa9b3505c42339589b39979a4c5e3ad88169'
$FFMPEG_URL_FALLBACK = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-16-13-58/ffmpeg-N-130073-g2a475454f8-win64-gpl.zip'
$FFMPEG_BACKUP_HASH = '6fb2f10776fca7cf66e2cd7f6a42b6a437a0f5034448cfcc249b41094b8d50fc'

$PYPI_TSINGHUA = 'https://pypi.tuna.tsinghua.edu.cn/simple'
$PYPI_ALIYUN = 'https://mirrors.aliyun.com/pypi/simple/'
$PYPI_OFFICIAL = 'https://pypi.org/simple'

$NPM_CN = 'https://registry.npmmirror.com'
$NPM_OFFICIAL = 'https://registry.npmjs.org'

$TORCH_SJTU_BASE = 'https://mirror.sjtu.edu.cn/pytorch-wheels'
$TORCH_ALIYUN_BASE = 'https://mirrors.aliyun.com/pytorch-wheels'
$TORCH_OFFICIAL_BASE = 'https://download.pytorch.org/whl'

if ($UseOfficial) {
  $pypiPrimary = $PYPI_OFFICIAL
  $pypiFallback = $PYPI_TSINGHUA
  $npmRegistry = $NPM_OFFICIAL
  $npmFallback = $NPM_CN
} else {
  $pypiPrimary = $PYPI_TSINGHUA
  $pypiFallback = $PYPI_ALIYUN
  $npmRegistry = $NPM_CN
  $npmFallback = $NPM_OFFICIAL
}

function Write-Step([string]$Message) {
  Write-Host ''
  Write-Host "============================================================" -ForegroundColor Cyan
  Write-Host "[TuneSeek] $Message" -ForegroundColor Cyan
  Write-Host "============================================================" -ForegroundColor Cyan
}

function Check-Exit([string]$Context = (Get-TuneSeekText '命令执行失败' 'Command failed')) {
  if ($LASTEXITCODE -ne 0) {
    throw (Get-TuneSeekText "$Context (退出码: $LASTEXITCODE)" "$Context (exit code $LASTEXITCODE)")
  }
}

function Prepend-ToolsPath {
  foreach ($rel in @('.tools\python\Scripts', '.tools\python', '.tools\node', '.tools\ffmpeg\bin')) {
    $dir = Join-Path $PSScriptRoot $rel
    if (Test-Path -LiteralPath $dir) {
      $parts = @($env:PATH -split ';') | Where-Object { $_ -ne '' }
      $exists = $false
      foreach ($p in $parts) {
        if ($p.TrimEnd('\').Equals($dir.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) {
          $exists = $true
          break
        }
      }
      if (-not $exists) {
        $env:PATH = "$dir;$env:PATH"
      }
    }
  }
}

function Download-Archive {
  param(
    [Parameter(Mandatory = $true)][string[]]$Urls,
    [Parameter(Mandatory = $true)][string]$DestPath,
    [Parameter(Mandatory = $true)][string]$Sha256,
    [Parameter(Mandatory = $true)][string]$Label
  )
  if (Test-Path -LiteralPath $DestPath -PathType Leaf) {
    if ((Get-FileHash -LiteralPath $DestPath -Algorithm SHA256).Hash -eq $Sha256) {
      Write-Host (Get-TuneSeekText "[缓存] 已验证 $Label 安装包：$DestPath" "[Cache] Verified $Label at $DestPath")
      return $DestPath
    }
    Write-Warning (Get-TuneSeekText "$Label 缓存校验失败，正在重新下载。" "The cached $Label package failed verification. Downloading it again.")
  }
  $partPath = "$DestPath.part"
  $curlCmd = Get-Command 'curl.exe' -ErrorAction SilentlyContinue
  $lastError = $null
  foreach ($url in $Urls) {
    Write-Host (Get-TuneSeekText "[下载] $Label <- $url" "[Download] $Label <- $url")
    try {
      if ($curlCmd) {
        & $curlCmd.Source -fL --retry 3 --retry-delay 2 --connect-timeout 25 -C - -o $partPath $url
        if ($LASTEXITCODE -ne 0) {
          Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
          & $curlCmd.Source -fL --retry 3 --retry-delay 2 --connect-timeout 25 -o $partPath $url
        }
        if ($LASTEXITCODE -ne 0) {
          throw (Get-TuneSeekText "curl.exe 下载失败 (退出码: $LASTEXITCODE)" "curl.exe could not download the file (exit code $LASTEXITCODE).")
        }
      } else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $prevProgress = $ProgressPreference
        try {
          $ProgressPreference = 'SilentlyContinue'
          Invoke-WebRequest -Uri $url -OutFile $partPath -UseBasicParsing
        } finally {
          $ProgressPreference = $prevProgress
        }
      }
      if (-not (Test-Path -LiteralPath $partPath) -or ((Get-Item -LiteralPath $partPath).Length -eq 0)) {
        throw (Get-TuneSeekText '下载结果为空文件' 'Downloaded file is empty.')
      }
      if ((Get-FileHash -LiteralPath $partPath -Algorithm SHA256).Hash -ne $Sha256) {
        throw (Get-TuneSeekText "$Label 下载内容的 SHA-256 校验失败" "The SHA-256 checksum for $Label does not match.")
      }
      Move-Item -LiteralPath $partPath -Destination $DestPath -Force
      return $DestPath
    } catch {
      $lastError = $_
      Write-Warning (Get-TuneSeekText "下载源失败 ($url): $_" "Download from $url failed. $_")
      Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
    }
  }
  throw (Get-TuneSeekText "无法下载 $Label：$lastError" "Could not download $Label. $lastError")
}

function Get-PythonMinorVersion([string]$PythonExe) {
  if (-not $PythonExe -or -not (Test-Path -LiteralPath $PythonExe)) { return $null }
  if ($PythonExe -match 'WindowsApps\\python(\d+(\.\d+)?)?\.exe$') { return $null }
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $out = & $PythonExe -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) {
      $ver = ($out | Select-Object -First 1).ToString().Trim()
      if ($ver -match '^\d+\.\d+$') { return $ver }
    }
  } catch {
    return $null
  } finally {
    $ErrorActionPreference = $prevEap
  }
  return $null
}

function Ensure-PortablePython {
  $portablePy = Join-Path $PSScriptRoot '.tools\python\python.exe'
  $ver = Get-PythonMinorVersion $portablePy
  if ($ver -in @('3.11', '3.12')) {
    Write-Host (Get-TuneSeekText "[就绪] 使用项目便携 Python $ver ($portablePy)" "[Ready] Using portable Python $ver ($portablePy)")
    return $portablePy
  }

  $sysPy = Get-Command 'python' -ErrorAction SilentlyContinue
  if ($sysPy) {
    $sysVer = Get-PythonMinorVersion $sysPy.Source
    if ($sysVer -in @('3.11', '3.12')) {
      Write-Host (Get-TuneSeekText "[就绪] 检测到兼容系统 Python $sysVer ($($sysPy.Source))" "[Ready] Found compatible Python $sysVer ($($sysPy.Source))")
      return $sysPy.Source
    }
  }

  $pyLauncher = Get-Command 'py' -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    foreach ($tag in @('-3.11', '-3.12')) {
      $prevEap = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        $exe = & $pyLauncher.Source $tag -c "import sys; print(sys.executable)" 2>$null
        if ($LASTEXITCODE -eq 0 -and $exe) {
          $candidate = ($exe | Select-Object -First 1).ToString().Trim()
          $candVer = Get-PythonMinorVersion $candidate
          if ($candVer -in @('3.11', '3.12')) {
            Write-Host (Get-TuneSeekText "[就绪] 检测到系统 Python $candVer ($candidate)" "[Ready] Found Python $candVer ($candidate)")
            return $candidate
          }
        }
      } catch {
      } finally {
        $ErrorActionPreference = $prevEap
      }
    }
  }

  Write-Host (Get-TuneSeekText '[准备] 未检测到 Python 3.11/3.12，正在下载便携版 Python 3.11.18...' '[Setup] Python 3.11 or 3.12 was not found. Downloading portable Python 3.11.18…')
  $archive = Join-Path $dlRoot 'cpython-3.11.18-win64.tar.gz'
  $urls = if ($UseOfficial) { @($PYTHON_URL_OFFICIAL, $PYTHON_URL_CN) } else { @($PYTHON_URL_CN, $PYTHON_URL_OFFICIAL) }
  Download-Archive -Urls $urls -Sha256 $PYTHON_HASH -DestPath $archive -Label (Get-TuneSeekText 'Python 3.11.18 便携版' 'Portable Python 3.11.18') | Out-Null

  $extractDir = Join-Path $tmpRoot 'extract-python'
  if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

  $tarCmd = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
  if (-not $tarCmd) { throw (Get-TuneSeekText '未找到系统内置 tar.exe，无法解压便携 Python。' 'Cannot extract portable Python. Windows tar.exe was not found.') }
  & $tarCmd.Source -xzf $archive -C $extractDir
  Check-Exit (Get-TuneSeekText '解压便携 Python 失败' 'Could not extract portable Python.')

  $foundExe = Get-ChildItem -LiteralPath $extractDir -Filter 'python.exe' -Recurse -Depth 2 | Select-Object -First 1
  if (-not $foundExe) { throw (Get-TuneSeekText '解压后的 Python 包中未找到 python.exe' 'The extracted Python package does not contain python.exe.') }

  $destDir = Join-Path $PSScriptRoot '.tools\python'
  if (Test-Path -LiteralPath $destDir) { Remove-Item -LiteralPath $destDir -Recurse -Force }
  Move-Item -LiteralPath $foundExe.Directory.FullName -Destination $destDir
  Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue

  $ver = Get-PythonMinorVersion $portablePy
  if (-not $ver) { throw (Get-TuneSeekText '便携 Python 验证失败' 'Portable Python failed verification.') }
  Write-Host (Get-TuneSeekText "[完成] 便携 Python $ver 已就绪 ($portablePy)" "[Ready] Portable Python $ver ($portablePy)")
  return $portablePy
}

function Get-NodeMajorVersion([string]$NodeExe) {
  if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe)) { return 0 }
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $out = & $NodeExe -p "process.versions.node.split('.')[0]" 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) {
      $major = 0
      if ([int]::TryParse(($out | Select-Object -First 1).ToString().Trim(), [ref]$major)) {
        return $major
      }
    }
  } catch {
    return 0
  } finally {
    $ErrorActionPreference = $prevEap
  }
  return 0
}

function Ensure-PortableNode {
  $portableNode = Join-Path $PSScriptRoot '.tools\node\node.exe'
  $portableCli = Join-Path $PSScriptRoot '.tools\node\node_modules\npm\bin\npm-cli.js'
  $portableNpm = Join-Path $PSScriptRoot '.tools\node\npm.cmd'
  if ((Get-NodeMajorVersion $portableNode) -ge 22 -and ((Test-Path -LiteralPath $portableCli) -or (Test-Path -LiteralPath $portableNpm))) {
    Write-Host (Get-TuneSeekText "[就绪] 使用项目便携 Node.js ($portableNode)" "[Ready] Using portable Node.js ($portableNode)")
    return
  }

  $sysNode = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if (-not $sysNode) { $sysNode = Get-Command 'node' -ErrorAction SilentlyContinue }
  $sysCli = if ($sysNode) { Join-Path (Split-Path -Parent $sysNode.Source) 'node_modules\npm\bin\npm-cli.js' } else { $null }
  $sysNpm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
  if (-not $sysNpm) { $sysNpm = Get-Command 'npm' -ErrorAction SilentlyContinue }
  if ($sysNode -and (($sysCli -and (Test-Path -LiteralPath $sysCli)) -or $sysNpm)) {
    $major = Get-NodeMajorVersion $sysNode.Source
    if ($major -ge 22) {
      Write-Host (Get-TuneSeekText "[就绪] 检测到兼容系统 Node.js v$major ($($sysNode.Source))" "[Ready] Found compatible Node.js v$major ($($sysNode.Source))")
      return
    }
  }

  Write-Host (Get-TuneSeekText '[准备] 未检测到 Node.js 22+，正在下载便携版 Node.js 22.20.0...' '[Setup] Node.js 22 or later was not found. Downloading portable Node.js 22.20.0…')
  $archive = Join-Path $dlRoot 'node-v22.20.0-win-x64.zip'
  $urls = if ($UseOfficial) { @($NODE_URL_OFFICIAL, $NODE_URL_CN) } else { @($NODE_URL_CN, $NODE_URL_OFFICIAL) }
  Download-Archive -Urls $urls -Sha256 $NODE_HASH -DestPath $archive -Label (Get-TuneSeekText 'Node.js 22.20.0 LTS 便携版' 'Portable Node.js 22.20.0 LTS') | Out-Null

  $extractDir = Join-Path $tmpRoot 'extract-node'
  if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

  $tarCmd = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
  $extracted = $false
  if ($tarCmd) {
    & $tarCmd.Source -xf $archive -C $extractDir
    if ($LASTEXITCODE -eq 0) { $extracted = $true }
  }
  if (-not $extracted) {
    Expand-Archive -LiteralPath $archive -DestinationPath $extractDir -Force
  }

  $foundNode = Get-ChildItem -LiteralPath $extractDir -Filter 'node.exe' -Recurse -Depth 2 | Select-Object -First 1
  if (-not $foundNode) { throw (Get-TuneSeekText '解压后的 Node.js 包中未找到 node.exe' 'The extracted Node.js package does not contain node.exe.') }

  $destDir = Join-Path $PSScriptRoot '.tools\node'
  if (Test-Path -LiteralPath $destDir) { Remove-Item -LiteralPath $destDir -Recurse -Force }
  Move-Item -LiteralPath $foundNode.Directory.FullName -Destination $destDir
  Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue

  $major = Get-NodeMajorVersion $portableNode
  if ($major -lt 22) { throw (Get-TuneSeekText '便携 Node.js 验证失败' 'Portable Node.js failed verification.') }
  Write-Host (Get-TuneSeekText "[完成] 便携 Node.js v$major 已就绪 ($portableNode)" "[Ready] Portable Node.js v$major ($portableNode)")
}

function Ensure-PortableFFmpeg([string]$PythonExe) {
  $portableFfmpeg = Join-Path $PSScriptRoot '.tools\ffmpeg\bin\ffmpeg.exe'
  $portableFfprobe = Join-Path $PSScriptRoot '.tools\ffmpeg\bin\ffprobe.exe'
  if ((Test-Path -LiteralPath $portableFfmpeg) -and (Test-Path -LiteralPath $portableFfprobe)) {
    Write-Host (Get-TuneSeekText "[就绪] 使用项目便携 FFmpeg ($portableFfmpeg)" "[Ready] Using portable FFmpeg ($portableFfmpeg)")
    return
  }

  $sysFfmpeg = Get-Command 'ffmpeg' -ErrorAction SilentlyContinue
  $sysFfprobe = Get-Command 'ffprobe' -ErrorAction SilentlyContinue
  if ($sysFfmpeg -and $sysFfprobe) {
    Write-Host (Get-TuneSeekText "[就绪] 检测到系统 FFmpeg ($($sysFfmpeg.Source))" "[Ready] Found FFmpeg ($($sysFfmpeg.Source))")
    return
  }

  Write-Host (Get-TuneSeekText '[准备] 未检测到 FFmpeg/ffprobe，正在从国内镜像下载便携版 FFmpeg 8.1.4...' '[Setup] FFmpeg or ffprobe was not found. Downloading portable FFmpeg 8.1.4…')
  $extractDir = Join-Path $tmpRoot 'extract-ffmpeg'
  if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

  $tarXzPath = Join-Path $dlRoot 'ffmpeg-8.1.4-win32-x64-gpl-shared.tar.xz'
  $zipPath = Join-Path $dlRoot 'ffmpeg-win64-gpl.zip'
  $archive = $null
  $isTarXz = $true
  try {
    $archive = Download-Archive -Urls @($FFMPEG_URL_CN) -Sha256 $FFMPEG_HASH -DestPath $tarXzPath -Label (Get-TuneSeekText 'FFmpeg 8.1.4 便携版' 'Portable FFmpeg 8.1.4')
    $isTarXz = $true
  } catch {
    Write-Warning (Get-TuneSeekText "FFmpeg 主镜像下载失败，切换备用源：$FFMPEG_URL_FALLBACK" "The primary FFmpeg download failed. Trying $FFMPEG_URL_FALLBACK")
    $archive = Download-Archive -Urls @($FFMPEG_URL_FALLBACK) -Sha256 $FFMPEG_BACKUP_HASH -DestPath $zipPath -Label (Get-TuneSeekText 'FFmpeg 备用便携版' 'Portable FFmpeg (fallback)')
    $isTarXz = $false
  }

  Write-Host (Get-TuneSeekText '[解压] 正在通过 Python 解压 FFmpeg（自动保留全部共享库 DLL）...' '[Extract] Unpacking FFmpeg with Python, including all shared libraries…')
  $extractScript = @'
import sys, tarfile, zipfile
from pathlib import Path
archive = Path(sys.argv[1])
dest = Path(sys.argv[2])
mode = sys.argv[3]
dest.mkdir(parents=True, exist_ok=True)
if mode == 'tarxz':
    with tarfile.open(archive, 'r:xz') as tf:
        if hasattr(tarfile, 'data_filter'):
            tf.extractall(dest, filter='data')
        else:
            tf.extractall(dest)
else:
    with zipfile.ZipFile(archive, 'r') as zf:
        zf.extractall(dest)
'@
  $modeArg = if ($isTarXz) { 'tarxz' } else { 'zip' }
  & $PythonExe -c $extractScript $archive $extractDir $modeArg
  Check-Exit (Get-TuneSeekText '解压便携 FFmpeg 失败' 'Could not extract portable FFmpeg.')

  $foundFfmpeg = Get-ChildItem -LiteralPath $extractDir -Filter 'ffmpeg.exe' -Recurse -Depth 3 | Select-Object -First 1
  if (-not $foundFfmpeg) { throw (Get-TuneSeekText '解压后的 FFmpeg 包中未找到 ffmpeg.exe' 'The extracted FFmpeg package does not contain ffmpeg.exe.') }

  $destDir = Join-Path $PSScriptRoot '.tools\ffmpeg'
  if (Test-Path -LiteralPath $destDir) { Remove-Item -LiteralPath $destDir -Recurse -Force }
  if ($foundFfmpeg.Directory.Name -ieq 'bin') {
    Move-Item -LiteralPath $foundFfmpeg.Directory.Parent.FullName -Destination $destDir
  } else {
    New-Item -ItemType Directory -Force -Path (Join-Path $destDir 'bin') | Out-Null
    Move-Item -Path (Join-Path $foundFfmpeg.Directory.FullName '*') -Destination (Join-Path $destDir 'bin')
  }
  Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue

  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $portableFfmpeg -version >$null 2>&1
    $ffCode = $LASTEXITCODE
    & $portableFfprobe -version >$null 2>&1
    $fpCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($ffCode -ne 0 -or $fpCode -ne 0) {
    throw (Get-TuneSeekText "便携 FFmpeg/ffprobe 校验失败 (ffmpeg=$ffCode, ffprobe=$fpCode)" "FFmpeg verification failed (ffmpeg=$ffCode, ffprobe=$fpCode).")
  }
  Write-Host (Get-TuneSeekText "[完成] 便携 FFmpeg + ffprobe 已就绪 ($portableFfmpeg)" "[Ready] Portable FFmpeg and ffprobe ($portableFfmpeg)")
}

function Select-TuneSeekCuda([int]$Major,[int]$Minor,[int]$Capability) {
  $level = 10 * $Major + $Minor
  if ($level -lt 126 -or ($Capability -gt 0 -and $Capability -lt 50)) { return 'cpu' }
  if ($Capability -ge 100 -and $level -lt 128) { return 'cpu' }
  if ($Capability -gt 0 -and $Capability -lt 75) { return 'cu126' }
  if ($level -ge 130) { return 'cu130' }
  if ($level -ge 128) { return 'cu128' }
  return 'cu126'
}

function Detect-TorchVariant {
  $override = $TorchVariant
  if (-not $override -and $env:TUNESEEK_TORCH_VARIANT) {
    $override = $env:TUNESEEK_TORCH_VARIANT
  }
  if ($override) {
    $clean = $override.Trim().ToLowerInvariant()
    if ($clean -notin @('cu130', 'cu128', 'cu126', 'cpu')) {
      throw (Get-TuneSeekText "不支持的 PyTorch 变体：$override（可选值：cu130, cu128, cu126, cpu）" "Unsupported PyTorch build $override. Choose cu130, cu128, cu126 or cpu.")
    }
    Write-Host (Get-TuneSeekText "[配置] 使用指定的 PyTorch 版本变体：$clean" "[Setup] Using the selected PyTorch build ($clean).")
    return $clean
  }

  $smiCmd = Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue
  $smiPath = if ($smiCmd) { $smiCmd.Source } elseif (Test-Path -LiteralPath 'C:\Windows\System32\nvidia-smi.exe') { 'C:\Windows\System32\nvidia-smi.exe' } else { $null }
  if (-not $smiPath) {
    Write-Host (Get-TuneSeekText '[检测] 未发现 NVIDIA 驱动，将使用 CPU 轻量分析。' '[Detect] No NVIDIA driver found. Using lightweight CPU analysis.')
    return 'cpu'
  }

  $prevEap = $ErrorActionPreference
  $smiOutput = ''
  $smiExit = 1
  try {
    $ErrorActionPreference = 'Continue'
    $smiOutput = (& $smiPath 2>&1) -join "`n"
    $smiExit = $LASTEXITCODE
  } catch {
    $smiExit = 1
  } finally {
    $ErrorActionPreference = $prevEap
  }

  if ($smiExit -eq 0 -and $smiOutput -match 'CUDA Version:\s*(\d+)\.(\d+)') {
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    Write-Host (Get-TuneSeekText "[检测] 检测到 NVIDIA 显卡，驱动支持 CUDA $major.$minor" "[Detect] NVIDIA GPU found. The driver supports CUDA $major.$minor.")
    $sm = 0
    try {
      $cap = & $smiPath --query-gpu=compute_cap --format=csv,noheader 2>$null | Select-Object -First 1
      if ($cap -match '^\s*(\d+)\.(\d+)') { $sm = 10 * [int]$Matches[1] + [int]$Matches[2] }
    } catch { $sm = 0 }
    $choice = Select-TuneSeekCuda $major $minor $sm
    if ($choice -eq 'cpu') { Write-Warning (Get-TuneSeekText '当前显卡与驱动组合不支持本包的 GPU 版本。建议更新 NVIDIA 驱动后重试。' 'The current GPU and driver do not support this GPU build. Update the NVIDIA driver and try again.') }
    Write-Host (Get-TuneSeekText "[检测] GPU 架构 SM $sm，选择 PyTorch $choice" "[Detect] GPU architecture SM $sm. Using PyTorch $choice.")
    return $choice
  }

  Write-Host (Get-TuneSeekText '[检测] 未检测到可用 NVIDIA GPU，将自动安装 CPU 版 PyTorch。' '[Detect] No compatible NVIDIA GPU found. Installing PyTorch for CPU.')
  return 'cpu'
}

function Invoke-Npm {
  param(
    [Parameter(Mandatory = $true)][string[]]$NpmArgs,
    [string]$ProjectRoot = $PSScriptRoot
  )
  # Invoke node.exe + npm-cli.js directly (with npm.cmd fallback) to bypass
  # Windows npm.ps1 argument-slicing bugs (e.g. "& npm ci" -> Unknown command: "pm")
  # and cmd.exe batch parsing under chcp 65001 + Chinese directory paths.
  if (-not $ProjectRoot) { $ProjectRoot = (Get-Location).Path }
  $hasNativePref = Test-Path 'Variable:PSNativeCommandUseErrorActionPreference'
  if ($hasNativePref) {
    $prevNativePref = $PSNativeCommandUseErrorActionPreference
    $PSNativeCommandUseErrorActionPreference = $false
  }
  try {
    $portableNode = Join-Path $ProjectRoot '.tools\node\node.exe'
    $portableCli = Join-Path $ProjectRoot '.tools\node\node_modules\npm\bin\npm-cli.js'
    if ((Test-Path -LiteralPath $portableNode) -and (Test-Path -LiteralPath $portableCli)) {
      & $portableNode $portableCli @NpmArgs
      return
    }

    $sysNode = Get-Command 'node.exe' -ErrorAction SilentlyContinue
    if ($sysNode) {
      $sysCli = Join-Path (Split-Path -Parent $sysNode.Source) 'node_modules\npm\bin\npm-cli.js'
      if (Test-Path -LiteralPath $sysCli) {
        & $sysNode.Source $sysCli @NpmArgs
        return
      }
    }

    $npmCmd = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
    if ($npmCmd) {
      & $npmCmd.Source @NpmArgs
      return
    }

    throw (Get-TuneSeekText '未找到可用的 npm.cmd 或 npm-cli.js，请重新运行 setup.bat 准备便携 Node.js。' 'Could not find npm.cmd or npm-cli.js. Run setup.bat again to install portable Node.js.')
  } finally {
    if ($hasNativePref) {
      $PSNativeCommandUseErrorActionPreference = $prevNativePref
    }
  }
}

function Invoke-PipWithFallback {
  param(
    [Parameter(Mandatory = $true)][string]$PythonExe,
    [Parameter(Mandatory = $true)][string[]]$PipArgs,
    [Parameter(Mandatory = $true)][string]$Label
  )
  Write-Host (Get-TuneSeekText "[pip] $Label (主镜像: $pypiPrimary)" "[pip] $Label (primary source $pypiPrimary)")
  & $PythonExe -m pip @PipArgs -i $pypiPrimary
  if ($LASTEXITCODE -eq 0) { return }
  Write-Warning (Get-TuneSeekText "$Label 主镜像失败，正在切换备用镜像：$pypiFallback" "The primary source failed for $Label. Trying $pypiFallback")
  & $PythonExe -m pip @PipArgs -i $pypiFallback
  Check-Exit (Get-TuneSeekText "$Label 失败" "$Label failed.")
}

function Test-TuneSeekTorch([string]$PythonExe, [string]$Variant) {
  # A successful import alone also matches a CPU-only installation.
  $check = @'
import sys
try:
    import torch, torchvision, torchaudio
    if sys.argv[1] != 'cpu':
        if not torch.cuda.is_available():
            raise RuntimeError('CUDA unavailable')
        torch.ones(1, device='cuda').add_(1).item()
        print('GPU:', torch.cuda.get_device_name(0), '| PyTorch', torch.__version__)
    else:
        print('PyTorch', torch.__version__)
except Exception as exc:
    print('PyTorch:', str(exc)[:250])
    sys.exit(1)
'@
  & $PythonExe -c $check $Variant | Out-Host
  return ($LASTEXITCODE -eq 0)
}

function Install-PyTorch([string]$PythonExe, [string]$Variant) {
  # Pin the build tag too. A fallback index may otherwise supply a CPU wheel.
  $pkgs = @("torch==2.11.0+$Variant", "torchvision==0.26.0+$Variant", "torchaudio==2.11.0+$Variant")
  $attempts = if ($UseOfficial) {
    @(
      @{ Name = (Get-TuneSeekText "PyTorch 官方源 ($Variant)" "Official PyTorch source ($Variant)"); Args = @('install') + $pkgs + @('--index-url', "$TORCH_OFFICIAL_BASE/$Variant") },
      @{ Name = (Get-TuneSeekText "上海交大镜像 ($Variant)" "SJTU mirror ($Variant)"); Args = @('install') + $pkgs + @('--index-url', "$TORCH_SJTU_BASE/$Variant", '--extra-index-url', $pypiPrimary) },
      @{ Name = (Get-TuneSeekText "阿里云镜像 ($Variant)" "Alibaba Cloud mirror ($Variant)"); Args = @('install') + $pkgs + @('-f', "$TORCH_ALIYUN_BASE/$Variant/", '-i', $pypiPrimary) }
    )
  } else {
    @(
      @{ Name = (Get-TuneSeekText "上海交大镜像 ($Variant)" "SJTU mirror ($Variant)"); Args = @('install') + $pkgs + @('--index-url', "$TORCH_SJTU_BASE/$Variant", '--extra-index-url', $pypiPrimary) },
      @{ Name = (Get-TuneSeekText "阿里云镜像 ($Variant)" "Alibaba Cloud mirror ($Variant)"); Args = @('install') + $pkgs + @('-f', "$TORCH_ALIYUN_BASE/$Variant/", '-i', $pypiPrimary) },
      @{ Name = (Get-TuneSeekText "PyTorch 官方源 ($Variant)" "Official PyTorch source ($Variant)"); Args = @('install') + $pkgs + @('--index-url', "$TORCH_OFFICIAL_BASE/$Variant") }
    )
  }

  foreach ($attempt in $attempts) {
    Write-Host (Get-TuneSeekText "[PyTorch] 正在尝试通过 $($attempt.Name) 安装..." "[PyTorch] Installing from $($attempt.Name)…")
    & $PythonExe -m pip @($attempt.Args)
    if ($LASTEXITCODE -eq 0) {
      if (-not (Test-TuneSeekTorch $PythonExe $Variant)) {
        throw (Get-TuneSeekText "PyTorch ($Variant) 无法运行。请检查 NVIDIA 驱动后重试。" "PyTorch ($Variant) could not run. Check the NVIDIA driver and try again.")
      }
      Write-Host (Get-TuneSeekText "[完成] PyTorch ($Variant) 已安装并通过运行检测。" "[Ready] PyTorch ($Variant) is installed and working.")
      return
    }
    Write-Warning (Get-TuneSeekText "$($attempt.Name) 安装失败 (退出码: $LASTEXITCODE)，尝试下一个镜像源..." "Installation from $($attempt.Name) failed (exit code $LASTEXITCODE). Trying the next source…")
  }
  throw (Get-TuneSeekText "PyTorch ($Variant) 所有镜像源均安装失败，请检查网络连接后重试 setup.bat。" "All sources failed for PyTorch ($Variant). Check your connection and run setup.bat again.")
}

# ============================================================================
# Step 1: 准备便携运行时工具 (Python 3.11 / Node.js 22 / FFmpeg 8.1)
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 1/7：检查并准备 Python 3.11、Node.js 22 与 FFmpeg 运行环境' 'Step 1/7 - Checking Python, Node.js and FFmpeg')
Prepend-ToolsPath
$basePython = Ensure-PortablePython
Ensure-PortableNode
Ensure-PortableFFmpeg -PythonExe $basePython
Prepend-ToolsPath

# ============================================================================
# Step 2: 创建项目隔离虚拟环境 .venv 并升级 pip
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 2/7：初始化项目独立 Python 虚拟环境 (.venv)' 'Step 2/7 - Setting up the Python virtual environment')
$projectPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $projectPython)) {
  Write-Host (Get-TuneSeekText "[创建] 正在使用 $basePython 创建 .venv..." "[Setup] Creating .venv with $basePython…")
  & $basePython -m venv .venv
  Check-Exit (Get-TuneSeekText '创建 .venv 失败' 'Could not create .venv.')
} else {
  Write-Host (Get-TuneSeekText "[就绪] 已存在项目虚拟环境：$projectPython" "[Ready] Found an existing virtual environment at $projectPython")
}
Invoke-PipWithFallback -PythonExe $projectPython -PipArgs @('install', '--upgrade', 'pip') -Label (Get-TuneSeekText '升级 pip' 'Upgrade pip')

# ============================================================================
# Step 3: 自动检测显卡并安装 PyTorch
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 3/7：检测显卡/CUDA 并安装 PyTorch' 'Step 3/7 - Checking GPU support and installing PyTorch')
$variant = Detect-TorchVariant
if (-not (Test-TuneSeekTorch $projectPython $variant)) {
  try {
    Install-PyTorch -PythonExe $projectPython -Variant $variant
  } catch {
    if ($variant -eq 'cpu' -or $TorchVariant -or $env:TUNESEEK_TORCH_VARIANT) { throw }
    Write-Warning $_.Exception.Message
    if ([Environment]::GetCommandLineArgs() -contains '-NonInteractive') {
      throw (Get-TuneSeekText 'GPU 安装或检测未通过。请检查网络和显卡驱动，或勾选“仅使用 CPU”后重试。' 'GPU setup or verification failed. Check your connection and graphics driver, or select CPU only and retry.')
    }
    if ((Read-Host (Get-TuneSeekText 'GPU 环境未就绪。输入 CPU 可改用轻量分析，直接回车退出后重试 GPU' 'GPU setup failed. Type CPU for lightweight analysis or press Enter to quit and retry GPU setup later')) -ne 'CPU') { throw }
    $variant = 'cpu'
    Install-PyTorch -PythonExe $projectPython -Variant $variant
  }
}

# ============================================================================
# Step 4: 安装 Python 依赖与节拍模型运行时包
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 4/7：安装 Python 依赖及 Beat This! 运行库' 'Step 4/7 - Installing Python packages and Beat This!')
Invoke-PipWithFallback -PythonExe $projectPython -PipArgs @('install', '-r', 'requirements.txt') -Label (Get-TuneSeekText '安装 requirements.txt' 'Install packages from requirements.txt')
Invoke-PipWithFallback -PythonExe $projectPython -PipArgs @('install', '--no-deps', 'beat-this==1.1.0', 'rotary-embedding-torch==0.9.2') -Label (Get-TuneSeekText '安装 beat-this 与 rotary-embedding-torch' 'Install beat-this and rotary-embedding-torch')

$checkLabel = Get-TuneSeekText '[校验] Python 核心依赖正常：torch' '[Check] Python packages ready. Torch'
& $projectPython -c "import torch, torchaudio, muq, beat_this; print('$checkLabel', torch.__version__, '| CUDA:', torch.cuda.is_available())"
Check-Exit (Get-TuneSeekText 'Python 核心依赖导入校验失败' 'Could not import the required Python packages.')
if ($variant -ne 'cpu' -and -not (Test-TuneSeekTorch $projectPython $variant)) {
  throw (Get-TuneSeekText 'GPU 检测未通过，请检查 NVIDIA 驱动并重新运行安装程序。' 'GPU verification failed. Check the NVIDIA driver and run the installer again.')
}

# ============================================================================
# Step 5: 安装 Node.js 依赖 (npm ci)
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 5/7：安装 Node.js 依赖' 'Step 5/7 - Installing Node.js dependencies')
Write-Host "[npm] npm ci --registry=$npmRegistry"
Invoke-Npm -NpmArgs @('ci', '--no-audit', '--no-fund', "--registry=$npmRegistry")
if ($LASTEXITCODE -ne 0) {
  Write-Warning (Get-TuneSeekText "主 npm 镜像失败，尝试切换备用源：$npmFallback" "The primary npm registry failed. Trying $npmFallback")
  Invoke-Npm -NpmArgs @('ci', '--no-audit', '--no-fund', "--registry=$npmFallback")
  Check-Exit (Get-TuneSeekText 'npm ci 安装失败' 'npm ci failed.')
}

# ============================================================================
# Step 6: 下载并校验 AI 模型（约 5.14 GiB，支持断点续传）
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 6/7：下载并离线校验 AI 模型（约 5.14 GiB，支持断点续传）' 'Step 6/7 - Downloading and verifying models (5.14 GiB)')
if ($SkipModels) {
  Write-Host (Get-TuneSeekText '[跳过] 已指定 -SkipModels，跳过模型下载与校验。' '[Skip] -SkipModels skips model downloads and verification.')
} else {
  if (-not $env:HF_ENDPOINT) {
    $env:HF_ENDPOINT = if ($UseOfficial) { 'https://huggingface.co' } else { 'https://hf-mirror.com' }
  }
  Write-Host (Get-TuneSeekText "[模型] HF 源：$env:HF_ENDPOINT（直连，如已配置 MODEL_PROXY 将自动遵循）" "[Models] Using $env:HF_ENDPOINT (direct connection unless MODEL_PROXY is set).")
  & $projectPython scripts/download_models.py
  Check-Exit (Get-TuneSeekText 'AI 模型下载失败（可重新双击 setup.bat 断点续传）' 'Model download failed. Run setup.bat again to resume.')
  & $projectPython scripts/verify_models.py --no-write-report
  Check-Exit (Get-TuneSeekText 'AI 模型完整性校验失败' 'Model integrity check failed.')
}

# ============================================================================
# Step 7: 按需构建前端静态资源
# ============================================================================
Write-Step (Get-TuneSeekText '步骤 7/7：检查前端页面资源' 'Step 7/7 - Checking the web interface')
$distIndex = Join-Path $PSScriptRoot 'frontend\dist\index.html'
if ($RebuildFrontend -or -not (Test-Path -LiteralPath $distIndex)) {
  Write-Host (Get-TuneSeekText '[构建] 正在编译前端界面 (npm run build)...' '[Build] Building the web interface (npm run build)…')
  Invoke-Npm -NpmArgs @('run', 'build')
  Check-Exit (Get-TuneSeekText '前端构建失败' 'Could not build the web interface.')
} else {
  Write-Host (Get-TuneSeekText '[就绪] 已存在预构建前端 (frontend/dist/index.html)，跳过重复编译。' '[Ready] Found the built interface at frontend/dist/index.html. Skipping the build.')
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host (Get-TuneSeekText '安装完成！以后可双击安装目录中的 start.bat 启动。' 'Setup complete. Double-click start.bat to launch TuneSeek.') -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
