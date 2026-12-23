<div align="center">

<img src="frontend/public/icon-192.png" width="76" alt="">

# 拾音 · TuneSeek

**在本机识别音乐特征，按听感把曲目分到不同歌单。**

**简体中文** · [English](README.md)

[**下载 Windows 版**](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe)　·　[版本与校验值](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest)　·　[上手示例](#做一张夜驾歌单)　·　[评分原理](docs/audio-analysis.md)　·　[反馈问题](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues)

</div>

拾音从录音中识别节奏，估算人声、鼓和贝斯等声部的相对强度。你可以用一句话描述想要的歌单，选几首歌作为参考，或直接调节听感。

针对每张歌单，拾音把候选曲目分为 **推荐入选**、**边缘待选** 和 **暂不推荐** 三档。你可以对比声部占比，点击波形试听，选好后保存为本地歌单或导出 M3U8。

**Windows 10 / 11 x64 · 简体中文与英文。** 手动筛选本地音乐无需登录，也无需对话 API 密钥。

https://github.com/user-attachments/assets/fe5ce517-3226-4da1-ae16-d87c8c10a22b

<sub>[33 秒英文演示](README.md#watch-the-demo) · [首页截图](docs/media/TuneSeek-Home-EN.png) · [筛选界面](docs/media/TuneSeek-Filters-EN.png)　｜　配乐 [Elektronomia — Sky High](https://ncs.io/skyhigh)，由 NoCopyrightSounds 提供</sub>

## 在 Windows 上安装

**Windows 10 / 11 x64** · 建议预留 **20 GB**，另计音乐文件。首次安装需要联网下载运行库和五个模型文件，模型共约 **5.14 GiB**。仅使用 CPU 也需要这些模型。

1. 下载 [TuneSeek-Setup.exe](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe)。安装器尚未签名，运行前请与[发布页](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest)上的 SHA-256 核对。
2. 选择空文件夹，点击 **开始安装**。默认检测 NVIDIA 显卡，也可选 **仅使用 CPU**。如果装过旧版，请保留旧目录和数据，另选空目录安装。
3. 点击 **打开 TuneSeek**。下次用桌面快捷方式或 `start.bat` 启动。要停止后台服务，运行 `stop.bat`。

<details>
<summary>校验下载、恢复安装与切换语言</summary>

在安装器所在目录打开 PowerShell，运行下面的命令，将输出的 Hash 与同一版本的发布页对照。

```powershell
Get-FileHash .\TuneSeek-Setup.exe -Algorithm SHA256
```

- 下载中断时，重新打开同一版安装器并选回原目录。镜像连接失败时，可勾选 **优先使用官方源**。
- 应用首次启动跟随浏览器语言。在首页、设置或新手引导中点 **English** 或 **中文** 切换，应用会记住选择。切换会刷新页面，请先保存编辑。

</details>

## 做一张夜驾歌单

> 想要鼓点清晰、低音厚实的电子乐，开车时听，尽量少一点人声。

1. **导入音乐。** 打开 **选择歌曲 → 导入本地音乐**，选几首 MP3、FLAC、WAV 或 M4A。拾音会把文件复制到 `data/audio` 并开始分析。
2. **设定听感。** 在 **筛选条件 → 筛选描述** 输入上面的句子。把 **人声比重** 调向 **偏纯音乐**，展开 **更多维度** 调整鼓点和低频，然后点 **开始筛选**。
3. **比较两首歌。** 在 **筛选结果** 里挑两首分数接近的歌，打开 **匹配依据** 对比人声占比。哪怕整首歌的人声很少，副歌也可能有一段演唱。点曲目旁的波形，听一听再决定。
4. **保存歌单。** 至少有一首歌入选时，点 **保存为歌单 → 确认保存**。进入 **已存歌单 → 更多操作 → 导出**，即可生成 M3U8 文件，供其他播放器读取。

| 你听到的结果 | 可以怎么调 |
| --- | --- |
| 氛围不太对，很难用文字描述 | 在 **更像这几首** 和 **避开这几首** 中各加一首参考曲。 |
| 整体很合适，只有一首例外 | 用曲目旁的 **更多操作 → 固定入选** 或 **不选此曲**。 |
| 排序合适，但入选的歌太少 | 降低入选线。只改分数线时，拾音会复用有效的分析缓存。 |
| 另一批歌也想按同样的条件筛选 | 在 **筛选条件** 点 **保存配方**，下次从 **已存配方** 打开。 |

<details>
<summary>查看筛选工作台和九项听感调节</summary>

![拾音英文筛选界面，显示参考曲、节奏、张力、人声和入选线](docs/media/TuneSeek-Filters-EN.png)

默认显示节奏快慢、松弛与张力、人声比重。展开 **更多维度** 可调音色明暗、层次饱满、鼓点律动、低频厚度、情绪氛围和空间感。

</details>

## 本地数据与可选服务

- **本地文件**　单曲时长限 1 秒至 30 分钟，大小上限为 300 MiB。M3U8 只记录曲目信息、本机路径或平台链接。分享前请检查路径是否包含个人信息。
- **音乐服务**　[本地网关](bridge/server.cjs)在启动时可能连接音乐服务，即使未登录也可能联网。本地歌单需要你主动选择发布才会写入云端。发布前请查看[联网说明](docs/audio-analysis.md#可选的联网服务)并核对曲目。
- **对话选歌**　在 **设置 → 对话模型** 接入兼容 Chat Completions 的本地或远程服务。安装器不含对话模型。远程服务可能收到消息、附图和相关曲目信息。

## 匹配分是怎么算的

[音频引擎](backend/engine.py)用 MuQ 和 MuQ-MuLan 比较文字描述与音乐片段，通过 HDemucs 估算人声和乐器的相对强度，用 Beat This! 估计节拍。CPU 轻量模式只分析部分片段，可能漏掉短暂的人声。

[分类器](backend/classifier.py)综合音频特征、文字描述、正负参考曲和听感偏好打分。分数表示歌曲与**当前歌单条件**的匹配程度。同一首歌可能适合夜间驾驶，却达不到安静阅读歌单的入选线。参考曲也在候选范围内时，拾音会跳过它与自身的比较。

[分析流程、缓存与局限](docs/audio-analysis.md) · [模型下载清单](scripts/download_models.py) · [结果界面](frontend/src/components/workspace/TrackList.tsx)

## 从源码运行

在 Windows 的可写目录用 PowerShell 执行以下命令，或完整解压[源码 ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) 后双击 `setup.bat`。

```powershell
git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek
Set-Location TuneSeek
.\setup.bat
```

安装成功后运行 `.\start.bat`。用 `.\start.bat --browser` 可在浏览器中打开，默认地址为 [127.0.0.1:8765](http://127.0.0.1:8765/)，实际端口以启动器输出为准。

<details>
<summary>依赖、安装参数与模型校验</summary>

[安装脚本](setup.ps1)检查 Python 3.11 / 3.12、Node.js 22+、FFmpeg 和 FFprobe，可将缺少的工具安装到项目内。Python 依赖使用独立的 `.venv`。

- `.\setup.bat -TorchVariant cpu` 选择 CPU 模式。
- `.\setup.bat -UseOfficial` 优先使用官方源。
- 安装前可用 `$env:TUNESEEK_LANG = 'zh'` 或 `'en'` 指定安装脚本语言。
- 安装后用 `.\.venv\Scripts\python.exe -B scripts\verify_models.py --no-write-report` 校验权重。

[安装与验收指南](AGENTS.md) · [图形安装器源码](https://github.com/lzcxvfs-maker/ai-playlist-curator/blob/main/scripts/WindowsInstaller.cs)

</details>

## 参与开发

[React 工作台](frontend/src/layout/StudioView.tsx) · [FastAPI 接口](backend/main.py) · [SQLite 数据库](backend/db.py) · [后台分析任务](backend/jobs.py)

在源码根目录使用 Python 3.11 或 3.12 和 Node.js 22.6+ 运行[语言与播放限制测试](https://github.com/lzcxvfs-maker/ai-playlist-curator/tree/main/tests)，无需下载音乐模型。

```powershell
python -B -m unittest discover -s tests
node --experimental-strip-types --test tests/locale.test.mjs
```

遇到问题请[提交 Issue](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues/new)，附上拾音版本、Windows 版本、CPU 或 GPU 模式、复现步骤和预期结果。反馈筛选偏差时，写明条件和片段时间点就很有帮助。请隐去账号、路径、Cookie 和密钥，只分享有权分发的音频。

## 许可与致谢

拾音原创代码采用 [MIT 许可证](LICENSE)。第三方依赖、模型权重、图标、音乐和演示素材各自保留原许可。[MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) 和 [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) 的模型卡标注权重采用 **CC BY-NC 4.0**，商用前请单独核对。

感谢 [MuQ](https://github.com/tencent-ailab/MuQ)、[XLM-RoBERTa](https://huggingface.co/FacebookAI/xlm-roberta-base)、[HDemucs](https://github.com/facebookresearch/demucs)、[Beat This!](https://github.com/CPJKU/beat_this)、[librosa](https://github.com/librosa/librosa) 和 [Lucide](https://github.com/lucide-icons/lucide)。
