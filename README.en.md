# TuneSeek · 拾音

**English** · [简体中文](README.md)　|　[Windows installer](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe) · [Releases and checksums](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest) · [How scoring works (中文)](TECHNICAL_REPORT.md)

**Build a playlist from your own music library.** Describe a sound, pick a few reference tracks, or adjust the balance of vocals, drums and bass. TuneSeek analyzes the audio on your computer, ranks the tracks you choose and lets you listen to the passages behind each score.

Try *“music for a night drive, with punchy drums and very little singing.”* If a track scores well but has a vocal break, jump to the relevant passage and decide whether to keep it. Adjust the cutoff to change the shortlist using the cached audio features.

## Watch the demo

[![TuneSeek builds a three-track Night Drive playlist](docs/media/tuneseek-en.jpg)](https://github.com/lzcxvfs-maker/ai-playlist-curator/raw/refs/heads/main/docs/media/TuneSeek-English.mp4)

[Download the English demo (MP4, 33 s, 7.4 MiB)](https://github.com/lzcxvfs-maker/ai-playlist-curator/raw/refs/heads/main/docs/media/TuneSeek-English.mp4) · [Original Chinese demo](README.md)

This illustrated walkthrough uses English labels. The Windows app and installer currently use Simplified Chinese. The steps below include the labels you’ll see on screen.

<sub>[Elektronomia — Sky High](https://ncs.io/skyhigh) (NCS Release) · Music provided by NoCopyrightSounds.</sub>

## Install on Windows

Use **Windows 10 or 11 (x64)**. Plan for at least **20 GB of free space** plus room for imported music. The first setup needs an internet connection and downloads five model weights totaling about **5.14 GiB**, even in CPU mode.

1. Download [TuneSeek-Setup.exe](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe). The installer is unsigned. Compare its SHA-256 with the [release notes](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest) before running it.
2. Choose an empty destination and click **开始安装** (Install). Setup detects compatible NVIDIA hardware. Select **仅使用 CPU** for CPU mode. If interrupted, rerun the same installer and choose the same location.
3. Click **打开 TuneSeek** (Open TuneSeek). For subsequent sessions, use the desktop shortcut or `start.bat`. Run `stop.bat` in the same folder to stop the background services.

<details>
<summary>Install from source with PowerShell</summary>

Clone the repository in a writable directory. Alternatively, extract the [source ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) and open the folder containing `setup.bat`.

```powershell
git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek
Set-Location TuneSeek
.\setup.bat
```

When setup finishes successfully, run `.\start.bat` or `.\start.bat --browser`. The app normally listens at [127.0.0.1:8765](http://127.0.0.1:8765/). If the port is busy, use the address printed by the launcher.

[Setup](setup.ps1) checks for Python 3.11 or 3.12, Node.js 22+, FFmpeg and FFprobe. It can install missing tools in the project directory and keeps Python packages in `.venv`.

- `.\setup.bat -TorchVariant cpu` selects CPU mode. It samples fewer sections per track and may miss brief events.
- `.\setup.bat -UseOfficial` prioritizes official download sources where supported.
- To verify the downloaded weights, run `.\.venv\Scripts\python.exe -B scripts\verify_models.py --no-write-report`. See the [installation checks (中文)](AGENTS.md) for troubleshooting.

</details>

## Make your first playlist

You can filter local files manually **without a NetEase account or a chat API key**.

| Step | In the app |
| --- | --- |
| Choose tracks | Open **选择歌曲** → **导入本地音乐**. Import a few MP3, FLAC, WAV or M4A files you have permission to use. The app copies imported audio into `data/audio`. |
| Set a goal | In **筛选条件** → **筛选描述**, enter a short description in English or Chinese. Optionally add tracks to **更像这几首** (more like these) or **避开这几首** (avoid these). |
| Listen | Click **开始筛选**. In **筛选结果**, open **匹配依据** and use the waveform to compare a strong match with one near the cutoff. |
| Refine | Move the cutoff, then use **固定入选** to keep a track or **不选此曲** to leave it out. Use **保存配方** to reuse the same criteria later. |
| Save | Select **保存为歌单** → **确认保存**. When sharing an exported M3U8 playlist, check for local file paths and platform links first. |

## How the ranking works

- [Audio analysis](backend/engine.py) uses [MuQ and MuQ-MuLan](https://github.com/tencent-ailab/MuQ) to compare text, recordings and reference tracks. HDemucs estimates instrument and vocal levels. [Beat This!](https://github.com/CPJKU/beat_this) estimates the beat, with [librosa](https://github.com/librosa/librosa) as a fallback.
- [Scoring](backend/classifier.py) combines text similarity, positive and negative references, and acoustic preferences. A score measures how well the track fits your current request. Short vocal passages and unusual instrumentation can be hard to classify.
- The [React workspace](frontend/src/layout/StudioView.tsx) displays the results. A [FastAPI service](backend/main.py) and [SQLite database](backend/db.py) manage the library and playlists. Cached audio features let you rerank a library without repeating expensive analysis while the cache remains valid.

## Optional connections and privacy

**NetEase Cloud Music.** The [local bridge](bridge/server.cjs) initializes the community [Enhanced SDK](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) at startup and may contact the service. Sign in if you want to use platform search, daily recommendations or cloud playlists. Availability depends on your region and account permissions. Review the track list before confirming a cloud write.

**Chat.** You can connect a local or remote Chat Completions service in **设置** → **对话模型**. The installer does not include a chat model. A remote provider may receive your messages, attached images and relevant track information.

## Report a problem

[Open an issue](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues/new) with your TuneSeek version, Windows version, CPU or GPU mode, steps to reproduce, and what you expected to hear or see. For ranking problems, include the criteria and the timestamp of the passage. Remove personal paths, account details, cookies and keys. Only share audio you have permission to distribute.

## License and credits

TuneSeek’s original source code is available under the [MIT License](LICENSE).

Third-party libraries, tools, model weights, logos, artwork, music and demo media are outside this code license. They retain their respective terms. The [MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) and [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) model cards specify **CC BY-NC 4.0** for the weights. Check those terms before commercial use. See the [model inventory](TECHNICAL_REPORT.md#本地模型与依赖) and [download manifest](scripts/download_models.py) for exact versions. Interface icons include [Lucide](https://github.com/lucide-icons/lucide).
