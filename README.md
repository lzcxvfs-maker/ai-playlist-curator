# TuneSeek · 拾音

从自己的音乐里挑一张歌单。输入想听的感觉，或指定几首喜欢和想避开的歌，TuneSeek 会在本机分析录音、排列候选曲目，并给出可以试听核对的片段。

[下载源码 ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) · [技术报告](TECHNICAL_REPORT.md) · [给安装 Agent 的指南](AGENTS.md) · [四个课程实验与报告](https://github.com/lzcxvfs-maker/deep-learning-course)

## Windows 一键下载安装

在 **Windows 10 / 11 x64 的 PowerShell** 中执行下面一行。无需 Git。命令从本仓库下载 main 分支，解压到当前用户的 `%LOCALAPPDATA%\TuneSeek` 下，运行 [setup.bat](setup.bat)。目标目录已存在时会停止，以免覆盖原来的安装。

```powershell
& { $ErrorActionPreference='Stop'; $d=Join-Path $env:LOCALAPPDATA 'TuneSeek'; if(Test-Path -LiteralPath $d){throw 'TuneSeek already exists'}; $z=Join-Path $env:TEMP "$(New-Guid).zip"; try { Invoke-WebRequest -UseBasicParsing 'https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip' -OutFile $z; Expand-Archive -LiteralPath $z -DestinationPath $d } finally { if(Test-Path -LiteralPath $z){Remove-Item -LiteralPath $z -ErrorAction Stop} }; & "$d\ai-playlist-curator-main\setup.bat" }
```

安装完成后，按任意键结束安装程序。双击安装目录中的 `start.bat`，也可以在 PowerShell 中运行下面一行。

```powershell
& "$env:LOCALAPPDATA\TuneSeek\ai-playlist-curator-main\start.bat" --browser
```

已有 Git 也可以在可写目录执行这一行，安装位置为当前目录下的 `TuneSeek`。

```powershell
git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek; if ($LASTEXITCODE -eq 0) { .\TuneSeek\setup.bat }
```

- **手动下载**可以直接[下载 ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) 并完整解压，再双击其中的 `setup.bat`。请先阅读[安装脚本](setup.ps1)，只运行自己信任的版本。
- **首次安装**需要联网。脚本优先检测 Python 3.11 / 3.12、Node.js 22+、FFmpeg 和 FFprobe，缺少的工具装入项目目录。Python 依赖使用独立的 `.venv`。请为五个默认权重预留约 5.14 GiB，另留出运行库、下载缓存和音乐所需的空间。
- **网络中断**后回到已经解压的目录再运行 `.\setup.bat`。默认优先使用国内镜像，`.\setup.bat -UseOfficial` 可切换主要包源。没有合适的 NVIDIA 环境可选择 `.\setup.bat -TorchVariant cpu`，分析覆盖范围见[技术报告](TECHNICAL_REPORT.md#音频分析)。
- **启动与退出**使用同目录的 `start.bat` 和 `stop.bat`。网页默认地址是 [127.0.0.1:8765](http://127.0.0.1:8765/)，若端口已被占用，以启动器输出为准。关闭网页后后台服务可能仍在运行。

## 第一次试用

1. 进入工作台，导入几首自己有权使用的本地音乐，选定候选范围。手动筛选无需平台账号或对话 API 密钥。
2. 试试“安静的器乐”。降低鼓点和人声偏好，开始分析。打开一首入选曲和一首临界曲，对照人声占比、速度和试听片段。
3. 只改入选线，再查看结果。有效缓存可以复用，改分线无需重新分析音频。把想保留的曲目存到本地歌单，或把条件存成可复用的配方。
4. 如需对话式选歌，可在设置中接入兼容 Chat Completions 的服务。可自行部署本机服务或使用远端服务。安装器不附带大型对话模型。选用远端服务前，请确认愿意发送对话、附件及相关曲目上下文。

## 上游开源项目

**音乐平台连接层**使用社区项目 [NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) 接入选定的网易云音乐接口。独立的[网易云音乐 CLI](https://www.npmjs.com/package/@music163/ncm-cli) 用于官方配置流程。两条路径的职责见[连接层说明](TECHNICAL_REPORT.md#平台连接层)。每日推荐的两个入口使用 [Lucide](https://github.com/lucide-icons/lucide) 的日历 SVG。

**本地分析**使用 [MuQ](https://github.com/tencent-ailab/MuQ) 与 [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) 编码音乐和文字，配合 [XLM-R](https://huggingface.co/FacebookAI/xlm-roberta-base)、[HDemucs](https://github.com/facebookresearch/demucs)、[Beat This!](https://github.com/CPJKU/beat_this) 和 [librosa](https://github.com/librosa/librosa) 测量听感。详见[模型版本、用途与许可](TECHNICAL_REPORT.md#本地模型与依赖)。MuQ 两个模型卡标注 CC BY-NC 4.0，使用前请分别核对权重、代码与音乐内容的许可。

本项目为独立课程作品，平台能力取决于用户授权、账号权益和接口可用性。登录与创建云歌单均应由使用者本人确认。公开仓库提供[前端](frontend/)、[后端](backend/)、[本地桥接](bridge/)和安装所需文件。音乐、账号、历史记录、个人配方、模型权重和桌面可执行文件均不随源码分发。
