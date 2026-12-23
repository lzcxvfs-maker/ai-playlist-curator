<div align="center">

<img src="frontend/public/icon-192.png" width="76" alt="">

# TuneSeek · 拾音

**Analyze your music locally and sort tracks into playlists by sound.**

**English** · [简体中文](README.zh-CN.md)

[**Download for Windows**](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe) · [Releases & checksums](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest) · [Quick start](#make-a-night-drive-playlist) · [How it works](#how-it-works) · [Issues](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues)

</div>

TuneSeek recognizes musical features in your recordings, including tempo and the relative strength of vocals, drums and bass. Describe the playlist you want, pick reference tracks, or adjust the sound controls.

For each playlist, TuneSeek sorts tracks into **Recommended**, **Borderline** and **Not recommended**. Compare the vocal and instrument mix, click a waveform to listen and save your choices as a playlist or export them as M3U8.

**Windows 10/11 x64 · English and Simplified Chinese.** Local filtering works without an account or a chat API key.

## Watch the demo

[![Watch the illustrated demo of TuneSeek building a three-track Night Drive playlist](docs/media/tuneseek-en.jpg)](https://github.com/lzcxvfs-maker/ai-playlist-curator/raw/refs/heads/main/docs/media/TuneSeek-English.mp4)

[English walkthrough (MP4, 33 s, 7.4 MiB)](https://github.com/lzcxvfs-maker/ai-playlist-curator/raw/refs/heads/main/docs/media/TuneSeek-English.mp4) · [Chinese demo](README.zh-CN.md) · [Home screenshot](docs/media/TuneSeek-Home-EN.png) · [Filters screenshot](docs/media/TuneSeek-Filters-EN.png)

<sub>Soundtrack · [Sky High by Elektronomia](https://ncs.io/skyhigh), provided by NoCopyrightSounds.</sub>

<a name="在-windows-上安装"></a>

## Install on Windows

Use **Windows 10 or 11 x64** with at least **20 GB free** plus space for imported music. First-time setup downloads the runtime dependencies and five model files. The models total **5.14 GiB**, including in CPU mode.

1. Download [TuneSeek-Setup.exe](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest/download/TuneSeek-Setup.exe). The installer is unsigned. Compare its SHA-256 with the [release notes](https://github.com/lzcxvfs-maker/ai-playlist-curator/releases/latest) before running it.
2. Choose **English**, select an empty folder and click **Install**. Setup detects compatible NVIDIA hardware. You can also select **CPU only**. Keep any earlier installation and its data in a separate folder.
3. Click **Open TuneSeek**. Use the desktop shortcut or `start.bat` next time. Run `stop.bat` to stop the background services.

<details>
<summary>Verify the download, resume setup or change languages</summary>

In the folder containing the installer, run this PowerShell command and compare the hash with the one published for the same release.

```powershell
Get-FileHash .\TuneSeek-Setup.exe -Algorithm SHA256
```

- If a download stops, run the same installer again and choose the same folder. Try **Prefer official sources** if a mirror is unavailable.
- The app follows your browser language on first launch. Select **English** or **中文** on Home, in Settings or during the welcome tour. TuneSeek remembers your choice. Save your edits first because switching languages reloads the app.

</details>

## Make a night drive playlist

> Electronic music for a night drive, with crisp drums, deep bass and very little singing.

1. **Import a few tracks.** Go to **Select tracks → Import local music** and pick a few MP3, FLAC, WAV or M4A files. TuneSeek copies them into `data/audio` and queues them for analysis.
2. **Describe the sound.** Paste the example into **Filters → Description**. Move **Vocals** toward **Instrumental**. Open **More controls** to adjust **Drums** and **Bass**, then click **Start filtering**.
3. **Compare two close matches.** In **Results**, open **Match details** for two tracks near the cutoff. A track can have very little singing overall and still have a vocal hook in the chorus. Click the waveform to hear that part before you decide.
4. **Save and export.** With at least one track selected, click **Save as playlist → Save**. To use the list in another player, go to **Saved playlists → More options → Export** for an M3U8 file.

| What you hear | What to try |
| --- | --- |
| The mood is off, but you can't put it into words | Add a reference to **More like these** and another to **Avoid these**. |
| You disagree with one result | Open **More options** on that track and select **Pin track** or **Exclude track**. |
| The order sounds right, but the list is too short | Lower the cutoff. TuneSeek reuses valid cached features without analyzing the audio again. |
| You want the same sound from a different set of tracks | Click **Save recipe** in **Filters** and reopen it from **Saved recipes**. |

<details>
<summary>View the Filters workspace and find all nine sound controls</summary>

![TuneSeek filters showing reference tracks, tempo, energy, vocals and the cutoff](docs/media/TuneSeek-Filters-EN.png)

Tempo, Energy and Vocals are visible by default. **More controls** reveals Brightness, Texture, Drums, Bass, Mood and Space.

</details>

## Local data and optional services

- **Local files.** Each recording must be between 1 second and 30 minutes long and at most 300 MiB. An M3U8 export lists track metadata and local paths or platform links. The audio stays on your computer. Check the paths for personal information before sharing.
- **Music services.** The [local bridge](bridge/server.cjs) may contact a music service at startup, even when signed out. Local playlists stay on your computer unless you choose to publish them. Review the [connection details](docs/audio-analysis.md#music-service-connection) and track list before publishing.
- **Chat.** Connect a local or remote Chat Completions service under **Settings → Chat model**. The installer does not include a chat model. A remote provider may receive messages, attached images and relevant track information.

## How it works

The [audio engine](backend/engine.py) uses MuQ and MuQ-MuLan to compare descriptions with short passages of music. HDemucs estimates the mix of vocals and instruments. Beat This! estimates the tempo. CPU mode samples fewer passages and can miss brief vocals.

The [classifier](backend/classifier.py) combines those features with your description, reference tracks and preferences. Each score measures how well a track fits **this playlist**. The same recording might fit a night drive and fall below the cutoff for quiet reading. If a reference track is also a candidate, TuneSeek skips the comparison with itself.

[Analysis and caching (中文)](docs/audio-analysis.md) · [Model manifest](scripts/download_models.py) · [Results view](frontend/src/components/workspace/TrackList.tsx)

## Run from source

In a writable directory on Windows, run the following in PowerShell. You can also extract the [source ZIP](https://github.com/lzcxvfs-maker/ai-playlist-curator/archive/refs/heads/main.zip) and double-click `setup.bat`.

```powershell
git clone https://github.com/lzcxvfs-maker/ai-playlist-curator.git TuneSeek
Set-Location TuneSeek
.\setup.bat
```

After setup succeeds, run `.\start.bat` or use `.\start.bat --browser` to open a browser tab. The default address is [127.0.0.1:8765](http://127.0.0.1:8765/). If that port is busy, use the address printed by the launcher.

<details>
<summary>Dependencies, setup options and model verification</summary>

[Setup](setup.ps1) checks for Python 3.11 or 3.12, Node.js 22+, FFmpeg and FFprobe. It can install missing tools inside the project and keeps Python packages in `.venv`.

- `.\setup.bat -TorchVariant cpu` selects CPU mode.
- `.\setup.bat -UseOfficial` prioritizes official download sources.
- Set `$env:TUNESEEK_LANG = 'en'` or `'zh'` before setup to override the installer language.
- Run `.\.venv\Scripts\python.exe -B scripts\verify_models.py --no-write-report` to verify the downloaded weights.

[Installation checks (中文)](AGENTS.md) · [Windows installer source](https://github.com/lzcxvfs-maker/ai-playlist-curator/blob/main/scripts/WindowsInstaller.cs)

</details>

## Contributing

[React workspace](frontend/src/layout/StudioView.tsx) · [FastAPI routes](backend/main.py) · [SQLite storage](backend/db.py) · [Analysis jobs](backend/jobs.py)

Run the [language and playback restriction tests](https://github.com/lzcxvfs-maker/ai-playlist-curator/tree/main/tests) from the repository root with Python 3.11 or 3.12 and Node.js 22.6+. These tests run without model downloads.

```powershell
python -B -m unittest discover -s tests
node --experimental-strip-types --test tests/locale.test.mjs
```

[Open an issue](https://github.com/lzcxvfs-maker/ai-playlist-curator/issues/new) with the TuneSeek and Windows versions, CPU or GPU mode, steps to reproduce and the expected result. For a surprising match, include the filters and a timestamp. Remove personal paths, account details, cookies and keys. Only share audio you have permission to distribute.

## License and credits

TuneSeek's original source code uses the [MIT License](LICENSE). Third-party dependencies, weights, icons, music and demo assets retain their own terms. The [MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) and [MuQ-MuLan](https://huggingface.co/OpenMuQ/MuQ-MuLan-large) model cards specify **CC BY-NC 4.0** for their weights. Check those terms before commercial use.

Built with [MuQ](https://github.com/tencent-ailab/MuQ), [XLM-RoBERTa](https://huggingface.co/FacebookAI/xlm-roberta-base), [HDemucs](https://github.com/facebookresearch/demucs), [Beat This!](https://github.com/CPJKU/beat_this), [librosa](https://github.com/librosa/librosa) and [Lucide](https://github.com/lucide-icons/lucide).
