# TuneSeek · 拾音

**简体中文** · [English](README.en.md)　|　[英文演示](README.en.md#watch-the-demo) · [MIT 许可证](LICENSE)

**[下载 Windows 安装器（.exe）](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe)**　 ·　**[音频分析与评分说明](TECHNICAL_REPORT.md)**

**从 [v1.1.0](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/tag/v1.1.0) 起，Windows 安装器和应用都支持简体中文和英文。** 应用首次打开跟随浏览器语言，在首页、设置或新手引导中点 **English** 或 **中文** 即可切换，之后会记住选择。切换时会刷新页面，请先保存编辑。[英文首页](docs/media/TuneSeek-Home-EN.png) · [英文筛选工作台](docs/media/TuneSeek-Filters-EN.png)

说说想听的感觉，或者指定几首喜欢和想避开的歌。拾音在本机分析音乐，按匹配度排列候选曲目，还能直接回听影响评分的片段。

**手动筛选本地文件**无需网易云账号或对话 API 密钥。想使用每日推荐、在线搜索或云歌单时，再选择是否登录网易云音乐。

https://github.com/user-attachments/assets/fe5ce517-3226-4da1-ae16-d87c8c10a22b

<sub>配乐　[Elektronomia — Sky High](https://ncs.io/skyhigh) · NCS</sub>

[查看版本和文件校验值](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest) · [安装与验收指南](AGENTS.md)

## 在 Windows 上安装

1. 在 **Windows 10 / 11 x64** 上下载并打开 `TuneSeek-Setup.exe`，可在安装器内选择「简体中文」或「English」。请使用空文件夹。如果原来装过 v1.0.0，请保留旧目录和数据，另选空目录安装。首次安装需联网，五个模型权重共约 5.14 GiB，建议给程序、运行库和缓存预留至少 20 GB。
2. 点击「开始安装」。默认自动检测显卡，可勾选「仅使用 CPU」。窗口会显示当前步骤与下载输出。网络中断后，重新打开同一版安装器，选回原目录重试。镜像访问困难时可勾选「优先使用官方源」。
3. 完成后点击「打开 TuneSeek」。以后双击桌面快捷方式或安装目录中的 `start.bat`。退出后台服务请双击 `stop.bat`。

安装器内含这一版程序源码，使用 Windows 自带的 PowerShell 调用[安装脚本](setup.ps1)，无需手动输入命令。尚未使用代码签名证书。下载时请核对[发布页](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest)的文件名和 SHA-256。如果你的电脑限制运行程序或脚本，请遵循本机管理要求。

<details>
<summary>源码 ZIP、命令行与 Agent 安装指南</summary>

[下载源码 ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) · [Agent 安装与验收指南](AGENTS.md) · [安装器源码](scripts/WindowsInstaller.cs)

完整解压 ZIP，双击 `setup.bat`，完成后双击 `start.bat`。使用 Git 时也可以在可写目录运行下面的 PowerShell 命令。

```powershell
git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek; if ($LASTEXITCODE -eq 0) { .\TuneSeek\setup.bat }
```

脚本优先检测 Python 3.11 / 3.12、Node.js 22+、FFmpeg 和 FFprobe，缺少的工具装到项目内，Python 依赖使用独立的 `.venv`。运行 `.\setup.bat -UseOfficial` 可切换主要下载源，`.\setup.bat -TorchVariant cpu` 可指定 [CPU 轻量分析](TECHNICAL_REPORT.md#音频分析)。网页默认地址为 [127.0.0.1:8765](http://127.0.0.1:8765/)，端口被占用时以启动器输出为准。

</details>

## 第一次试用

1. 点击「选择歌曲」→「导入本地音乐」，选择几首有权使用的 MP3、FLAC、WAV 或 M4A。导入会把音乐复制到本机的 `data/audio`。
2. 在「筛选条件」里输入“安静的器乐”，降低鼓点和人声偏好，点击「开始筛选」。打开一首入选曲和一首临界曲，对照人声占比、速度和试听片段。
3. 只改入选线，再查看结果。有效缓存可以复用，改分线无需重新分析音频。把想保留的曲目存到本地歌单，或把条件存成可复用的配方。分享导出的 M3U8 前，请先检查其中的本地文件路径和平台链接。
4. 如需对话式选歌，可在设置中接入兼容 Chat Completions 的服务。可自行部署本机服务或使用远端服务。安装器不附带大型对话模型。选用远端服务前，请确认愿意发送对话、附件及相关曲目上下文。

## 反馈问题

欢迎[提交 Issue](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues/new)。请注明版本、Windows 版本、CPU 或 GPU 模式、复现步骤和预期结果。遇到筛选偏差时，可附上筛选条件和相关片段的时间点。请隐去个人路径、账号、Cookie 和密钥，只分享你有权分发的音频。

## 开源许可与上游项目

拾音的原创源代码采用 [MIT 许可证](LICENSE)。第三方依赖、工具、模型权重、标志、图片、音乐和演示媒体不在这份代码许可的范围内，使用时请分别遵守各自的授权条件。

### 上游开源项目

**音乐平台连接层**使用社区维护的 [NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)。扫码登录、搜索、每日推荐、获取播放地址和歌单操作均通过[本地网关](bridge/server.cjs)调用该 SDK。详情见[连接层说明](TECHNICAL_REPORT.md#平台连接层)。

通用界面图标采用 [Lucide](https://github.com/lucide-icons/lucide)。两个每日推荐入口共用随文字颜色变化的单色 SVG。

**本地分析**使用 [MuQ](https://github.com/tencent-ailab/MuQ) 与 [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) 编码音乐和文字，配合 [XLM-R](https://huggingface.co/FacebookAI/xlm-roberta-base)、[HDemucs](https://github.com/facebookresearch/demucs)、[Beat This!](https://github.com/CPJKU/beat_this) 和 [librosa](https://github.com/librosa/librosa) 测量听感。详见[模型版本、用途与许可](TECHNICAL_REPORT.md#本地模型与依赖)。MuQ 两个模型卡标注 CC BY-NC 4.0，使用前请分别核对权重、代码与音乐内容的许可。

平台能力取决于用户授权、账号权益和接口可用性。登录与创建云歌单均应由使用者本人确认。公开仓库提供[前端](frontend/)、[后端](backend/)、[本地桥接](bridge/)和安装所需文件。用户的音频文件、账号、历史记录、个人配方和模型权重均不随源码分发。
