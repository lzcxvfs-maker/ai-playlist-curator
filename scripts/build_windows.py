"""Build the Windows installer from the Git index using the system .NET compiler."""
import hashlib
import io
import os
from pathlib import Path
import struct
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '.cache' / 'windows'
OUTPUT = OUT / 'TuneSeek-Setup.exe'


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def main():
    if os.name != 'nt':
        raise SystemExit('Build on Windows x64 with .NET Framework 4.7.2 or later.')
    if git('diff', '--name-only'):
        raise SystemExit('Stage or finish local changes before building.')
    OUT.mkdir(parents=True, exist_ok=True)
    tree = git('write-tree').decode().strip()
    source = git('archive', '--format=zip', tree, '--', 'backend', 'bridge', 'frontend',
                 'scripts/download_models.py', 'scripts/launcher.py', 'scripts/verify_models.py',
                 'setup.bat', 'setup.ps1', 'start.bat', 'start.ps1', 'stop.bat',
                 'package.json', 'package-lock.json', 'requirements.txt',
                 'LICENSE', 'README.md', 'README.zh-CN.md', 'docs/media/tuneseek-en.jpg',
                 'docs/media/TuneSeek-Home-EN.png', 'docs/media/TuneSeek-Filters-EN.png',
                 'docs/audio-analysis.md', 'AGENTS.md', '.gitignore')
    ico = OUT / 'TuneSeek.ico'
    app = OUT / 'app.zip'
    with zipfile.ZipFile(io.BytesIO(source)) as src, zipfile.ZipFile(app, 'w', zipfile.ZIP_DEFLATED) as dst:
        png = src.read('frontend/public/icon-192.png')
        ico.write_bytes(struct.pack('<HHHBBBBHHII', 0, 1, 1, 192, 192, 0, 0, 1, 32, len(png), 22) + png)
        for name in src.namelist():
            if name.endswith('/'):
                continue
            if set(Path(name).parts) & {'.env', 'node_modules', '.cache', 'data', 'models', '.venv'}:
                raise SystemExit('Unexpected file in release: ' + name)
            dst.writestr(name, src.read(name))
        dst.write(ico, 'TuneSeek.ico')
    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([str(compiler), '/nologo', '/optimize+', '/target:winexe', '/platform:x64',
                    '/codepage:65001', '/r:System.IO.Compression.dll', '/r:System.Windows.Forms.dll',
                    '/r:System.Drawing.dll', '/r:Microsoft.CSharp.dll', '/out:' + str(OUTPUT),
                    '/resource:' + str(app) + ',app.zip', '/win32icon:' + str(ico),
                    str(ROOT / 'scripts/WindowsInstaller.cs')], cwd=ROOT, check=True)
    print('Git tree:', tree)
    print(OUTPUT, hashlib.sha256(OUTPUT.read_bytes()).hexdigest())


if __name__ == '__main__':
    main()
