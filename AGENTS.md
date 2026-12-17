# TuneSeek 安装与验收指南

只需下载安装时，可在 Windows 10 / 11 x64 上直接使用[图形安装器](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe)。同一版本可以在原目录重试。新版本请另选空目录，保留旧安装和数据。只需查看报告可[在线阅读](TECHNICAL_REPORT.md)或[下载离线版](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Technical-Report.html)。

以下流程适用于从 [TuneSeek 公开仓库](https://github.com/lzcxvfs-maker/ai-playlist-curator) 安装 Windows 源码版的 Agent。[用户安装入口](README.md) · [技术报告](TECHNICAL_REPORT.md) · [课程仓库](https://github.com/lzcxvfs-maker/deep-learning-course)

## 安装前先确认位置

- 使用普通用户权限的 Windows 10 / 11 x64、PowerShell 5.1 或更高版本。确认有 `tar.exe`、联网条件和可写空间。默认五个模型权重合计约 5.14 GiB，Python、PyTorch、Node 依赖、缓存和音乐另占空间。
- 若已在正确仓库，先检查 `setup.bat`、`setup.ps1`、`package-lock.json`、`backend\main.py`、`frontend\src` 和 `bridge\server.cjs`。确认使用者要操作的目录。存在安装时在原处继续，不覆盖本地修改、数据或正在运行的服务。
- 新安装从[这个 ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) 获取，在新目录完整解压，进入含 `setup.bat` 的那一层。也可以在可写父目录用 `git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek` 后进入 `TuneSeek`。两种来源选一种即可。有 Git 时记录 `git rev-parse HEAD`，使用 ZIP 时记录来源和下载日期。
- 不把课程仓库当作程序目录。使用仓库附带的安装脚本，不向全局 Python 环境安装库，不替换显卡驱动或系统 CUDA。

## 安装

在项目根目录运行下列命令。直接调用 PowerShell 入口可避免批处理结束时等待按键。若执行策略受组织管理，请遵循本机管理要求。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
if ($LASTEXITCODE -ne 0) { throw 'TuneSeek setup failed' }
```

脚本检测或下载便携工具，创建 `.venv`，选择 PyTorch 运行库，安装 Python / Node 依赖，下载并校验权重，最后编译网页。默认检测 NVIDIA 驱动。未安装合适的 GPU 运行环境时可加 `-TorchVariant cpu`。GPU 检测失败时如出现交互提示，请记录原因和实际选择的运行模式。

| 情况 | 处理方式 |
| --- | --- |
| 安装中断 | 在同一目录重跑，保留 `.cache`、已有权重和续传文件。 |
| 主要镜像不可用 | 加 `-UseOfficial`，检查具体失败项。便携工具和部分模型仍有各自的下载地址。 |
| 已有旧网页构建 | 加 `-RebuildFrontend`。单独调试网页时使用 `npm.cmd ci`、`npm.cmd run build`，需先确保正确的 Node 在 PATH 中。 |
| 只需排查界面 | `-SkipModels` 可临时跳过权重。此时只能报告网页检查结果，之后需去掉该参数重新安装。 |
| 权重校验不通过 | 对照 [下载清单](scripts/download_models.py) 的文件名、字节数和 SHA-256 核查具体文件。不要移除整个模型目录或跳过校验后宣布成功。 |

## 核对安装结果

以下步骤从项目根目录执行。启动前先检查是否有相同安装的实例在运行，避免重复启动或误停其他工作目录中的服务。

```powershell
.\.venv\Scripts\python.exe -B scripts\verify_models.py --no-write-report
if ($LASTEXITCODE -ne 0) { throw 'Model verification failed' }
.\.venv\Scripts\python.exe -B -c "import torch, torchaudio, muq, beat_this; print(torch.__version__, torch.cuda.is_available())"
if ($LASTEXITCODE -ne 0) { throw 'Model imports failed' }
if (!(Test-Path .\frontend\dist\index.html)) { throw 'Frontend build missing' }
.\start.bat --no-browser
```

读取启动器实际输出的本机地址。默认后端端口为 8765，桥接端口为 8766。端口冲突时用实际分配值替换以下示例端口。

```powershell
$h = Invoke-RestMethod 'http://127.0.0.1:8765/api/health'
if (!$h.ok -or $h.application -ne 'TuneSeek') { throw 'Unexpected service' }
$h.engine
```

1. 用浏览器打开同一地址，确认能进入工作台。首页「每日推荐」悬停可预览，点击进入独立页。未登录时不要求出现个人推荐。
2. 只有在用户提供并允许使用音乐时才进行音频验收。选少量授权曲目，执行一次筛选，核对分析状态、实际使用的设备、试听与分数。仅改入选线，确认可用缓存被复用。没有授权音频时明确写明这一步未测。
3. 若仅为验证而启动，用同一目录的 `.\stop.bat` 停止本次实例。若是为用户安装并启动，保留应用并交付实际网址和启动路径。

## 权限边界与故障定位

- 只用本机回环地址。启动桥接会尝试初始化平台 SDK。初始化失败时检查网络及 `logs\bridge.log`，本地分析可独立排查。后端和启动器分别看 `logs\backend.log` 与 `logs\launcher.log`。只引用脱敏错误摘要。
- 不代替用户登录、扫码、填写令牌、创建或删除云歌单。不要把 `data`、模型、日志、音乐和个人设置加入版本控制。对话服务为可选项，安装脚本不会部署对话大模型。
- 最终报告安装位置、源码版本或下载日期、CPU / GPU、模型校验、网页状态、实际端口、已测与未测范围。模型文件校验通过、页面打开和真实音频分析是三个独立结论。
