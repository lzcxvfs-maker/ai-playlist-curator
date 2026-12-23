"""Windows loopback service supervisor. All runtime state stays in this project."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
import psutil

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT/'data'
LOGS = ROOT/'logs'
STOP = DATA/'server-stop-request'
STATE = DATA/'server-processes.json'
DEFAULT_BACKEND_PORT = 8765
DEFAULT_BRIDGE_PORT = 8766
PORT_SCAN_RANGE = 100
URL = f'http://127.0.0.1:{DEFAULT_BACKEND_PORT}'
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def _use_chinese():
    language = os.getenv('TUNESEEK_LANG')
    if language:
        return language.lower().startswith('zh')
    if os.name == 'nt':
        from ctypes import windll
        # The primary language ID is shared by Chinese display-language variants.
        return (windll.kernel32.GetUserDefaultUILanguage() & 0x3FF) == 0x04
    import locale
    return (locale.getlocale()[0] or '').lower().startswith('zh')


_CHINESE = _use_chinese()


def message(zh, en):
    return zh if _CHINESE else en


def _hidden_startupinfo():
    if os.name != 'nt':
        return None
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = subprocess.SW_HIDE
    return info


def _windowless_python(executable=None):
    exe = Path(sys.executable if executable is None else executable)
    if os.name == 'nt' and exe.name.lower() == 'python.exe':
        pythonw = exe.with_name('pythonw.exe')
        if pythonw.is_file():
            return str(pythonw)
    return str(exe)


def portable_tool_dirs(root=ROOT):
    root = Path(root)
    candidates = [
        root / '.tools' / 'ffmpeg' / 'bin',
        root / '.tools' / 'node',
        root / '.tools' / 'python',
        root / '.tools' / 'python' / 'Scripts',
    ]
    return [str(p) for p in candidates if p.is_dir()]


def build_runtime_env(base_env=None, root=ROOT):
    env = dict(os.environ if base_env is None else base_env)
    env.setdefault('PYTHONUTF8', '1')
    tool_dirs = portable_tool_dirs(root)
    if tool_dirs:
        existing_parts = [p for p in env.get('PATH', '').split(os.pathsep) if p]
        existing_norm = {os.path.normcase(os.path.normpath(p)) for p in existing_parts}
        prepend = [d for d in tool_dirs if os.path.normcase(os.path.normpath(d)) not in existing_norm]
        if prepend:
            env['PATH'] = os.pathsep.join([*prepend, *existing_parts])
    return env


def resolve_npm_command(root=ROOT, env=None):
    """Prefer [node.exe, npm-cli.js] to bypass Windows npm.cmd/npm.ps1 batch traps."""
    root = Path(root)
    env_path = (os.environ if env is None else env).get('PATH', '')

    portable_node = root / '.tools' / 'node' / 'node.exe'
    portable_cli = root / '.tools' / 'node' / 'node_modules' / 'npm' / 'bin' / 'npm-cli.js'
    if portable_node.is_file() and portable_cli.is_file():
        return [str(portable_node), str(portable_cli)]

    node_exe = shutil.which('node.exe', path=env_path) or shutil.which('node', path=env_path)
    if node_exe:
        node_path = Path(node_exe)
        for candidate in (
            node_path.parent / 'node_modules' / 'npm' / 'bin' / 'npm-cli.js',
            node_path.parent.parent / 'lib' / 'node_modules' / 'npm' / 'bin' / 'npm-cli.js',
        ):
            if candidate.is_file():
                return [str(node_path), str(candidate)]

    npm_cmd = shutil.which('npm.cmd', path=env_path) or shutil.which('npm', path=env_path)
    if npm_cmd:
        if os.name == 'nt' and npm_cmd.lower().endswith(('.cmd', '.bat')):
            return ['cmd.exe', '/d', '/c', 'call', npm_cmd]
        return [npm_cmd]
    return None


def should_rebuild_frontend(root=ROOT, force_rebuild=False):
    dist = Path(root) / 'frontend' / 'dist' / 'index.html'
    return bool(force_rebuild) or not dist.is_file()


def service_url(port=DEFAULT_BACKEND_PORT):
    return f'http://127.0.0.1:{int(port)}'


def find_app_browser():
    if sys.platform != 'win32':
        return None
    for exe, vendor, product in [('msedge.exe', 'Microsoft', 'Edge'), ('chrome.exe', 'Google', 'Chrome')]:
        on_path = shutil.which(exe)
        if on_path:
            return on_path
        for location in ('ProgramFiles(x86)', 'ProgramFiles', 'LocalAppData'):
            root = os.environ.get(location)
            if root:
                candidate = Path(root) / vendor / product / 'Application' / exe
                if candidate.is_file():
                    return str(candidate)
    return None


def open_browser(url, *, regular=False):
    exe = None if regular else find_app_browser()
    if exe:
        profile = DATA / 'app-profile'
        try:
            profile.mkdir(parents=True, exist_ok=True)
            subprocess.Popen(
                [exe, f'--app={url}', '--window-size=1360,860', f'--user-data-dir={profile}',
                 '--no-first-run', '--no-default-browser-check', '--disable-background-mode'],
                creationflags=getattr(subprocess, 'DETACHED_PROCESS', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0),
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except OSError as exc:
            print(message(
                f'独立窗口启动失败，将使用默认浏览器（{exc}）。',
                f'Could not open the desktop window ({exc}). Trying your default browser.',
            ))
        else:
            print(message(f'已以独立桌面窗口打开 TuneSeek：{url}', f'Opened TuneSeek in a desktop window at {url}'))
            return
    if webbrowser.open(url):
        print(message(f'已在默认浏览器打开 TuneSeek：{url}', f'Opened TuneSeek in your default browser at {url}'))
    else:
        print(message(f'请在浏览器打开 TuneSeek：{url}', f'Open TuneSeek in a browser at {url}'))


def health(port=DEFAULT_BACKEND_PORT):
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
            f'{service_url(port)}/api/health', timeout=3
        ) as r:
            return json.load(r).get('application') in {'TuneSeek', 'tingxu'}
    except Exception:
        return False


def port_listening(port, timeout=0.2):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        return sock.connect_ex(('127.0.0.1', int(port))) == 0


def free_port(port):
    port = int(port)
    # 1. Verify exclusive bind on 127.0.0.1 (catches IPv4 listeners, bound sockets,
    #    and Windows Hyper-V/WinNAT excluded port ranges).
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            sock.bind(('127.0.0.1', port))
    except OSError:
        return False
    # 2. Verify no dual-stack or IPv6 wildcard listener (e.g. ::) answers on loopback.
    if port_listening(port, timeout=0.15):
        return False
    try:
        with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as sock6:
            sock6.settimeout(0.08)
            if sock6.connect_ex(('::1', port)) == 0:
                return False
    except OSError:
        pass
    return True


def parse_port_value(raw, label):
    try:
        port = int(str(raw).strip())
    except (TypeError, ValueError) as exc:
        raise RuntimeError(message(
            f'{label}={raw!r} 不是有效的端口号。',
            f'{label}={raw!r} is not a valid port number.',
        )) from exc
    if not (1 <= port <= 65535):
        raise RuntimeError(message(
            f'{label}={port} 超出有效端口范围（1-65535）。',
            f'{label}={port} is outside the valid port range (1–65535).',
        ))
    return port


def resolve_preferred_ports(cli_port=None, cli_bridge_port=None, env=None):
    source = os.environ if env is None else env
    if cli_port is not None:
        backend_port = parse_port_value(cli_port, '--port')
    else:
        backend_port = DEFAULT_BACKEND_PORT
        for name in ('TUNESEEK_PORT', 'CURATOR_PORT', 'PORT'):
            raw = source.get(name)
            if raw is not None and str(raw).strip() != '':
                backend_port = parse_port_value(raw, message(f'环境变量 {name}', f'Environment variable {name}'))
                break

    if cli_bridge_port is not None:
        bridge_port = parse_port_value(cli_bridge_port, '--bridge-port')
    else:
        bridge_port = DEFAULT_BRIDGE_PORT
        for name in ('TUNESEEK_BRIDGE_PORT', 'CURATOR_BRIDGE_PORT', 'BRIDGE_PORT'):
            raw = source.get(name)
            if raw is not None and str(raw).strip() != '':
                bridge_port = parse_port_value(raw, message(f'环境变量 {name}', f'Environment variable {name}'))
                break
    return backend_port, bridge_port


def find_free_port(preferred, *, exclude=(), max_scan=PORT_SCAN_RANGE, is_free=None):
    checker = free_port if is_free is None else is_free
    preferred = int(preferred)
    excluded = {int(p) for p in exclude}
    end = min(65535, preferred + max(0, int(max_scan)))
    for port in range(preferred, end + 1):
        if port in excluded:
            continue
        if checker(port):
            return port
    raise RuntimeError(message(
        f'端口 {preferred}–{end} 均不可用，请释放空闲端口或通过 TUNESEEK_PORT 指定端口后重试。',
        f'All ports from {preferred} to {end} are busy. Free a port or set TUNESEEK_PORT and try again.',
    ))


def allocate_ports(
    preferred_backend=DEFAULT_BACKEND_PORT,
    preferred_bridge=DEFAULT_BRIDGE_PORT,
    *,
    max_scan=PORT_SCAN_RANGE,
    is_free=None,
):
    preferred_backend = int(preferred_backend)
    preferred_bridge = int(preferred_bridge)
    # Keep preferred_bridge reserved for the bridge when backend shifts away from its default.
    backend_exclude = {preferred_bridge} if preferred_bridge != preferred_backend else set()
    backend_port = find_free_port(preferred_backend, exclude=backend_exclude, max_scan=max_scan, is_free=is_free)
    bridge_port = find_free_port(preferred_bridge, exclude={backend_port}, max_scan=max_scan, is_free=is_free)
    return backend_port, bridge_port


def identity(pid):
    process = psutil.Process(pid)
    return {'pid': pid, 'created': process.create_time()}


def _same_root(recorded_root, root=ROOT):
    if not recorded_root:
        return False
    try:
        return Path(recorded_root).resolve() == Path(root).resolve()
    except OSError:
        return False


def owned_process(record, root=ROOT):
    try:
        process = psutil.Process(record['pid'])
        if abs(process.create_time() - record['created']) < .01 and _same_root(process.cwd(), root):
            return process
    except (psutil.Error, KeyError, OSError):
        pass
    return None


def _terminate_process_tree(process):
    children = process.children(recursive=True)
    for p in [*reversed(children), process]:
        try:
            p.terminate()
        except psutil.NoSuchProcess:
            pass
    _, alive = psutil.wait_procs([process, *children], timeout=10)
    for p in alive:
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass


def stop_owned_tree(record, root=ROOT):
    process = owned_process(record, root=root)
    if process is None:
        return
    _terminate_process_tree(process)


def find_unmanaged_repo_services(root=ROOT):
    """Find backend/bridge processes running out of this repository without a state file."""
    root_resolved = Path(root).resolve()
    current_pid = os.getpid()
    found = []
    for proc in psutil.process_iter(['pid', 'cmdline', 'cwd']):
        try:
            if proc.pid == current_pid:
                continue
            cwd = proc.info.get('cwd')
            if not cwd or Path(cwd).resolve() != root_resolved:
                continue
            cmdline = proc.info.get('cmdline') or []
            if not cmdline:
                continue
            lowered = [arg.replace('\\', '/').lower() for arg in cmdline]
            if any('pytest' in arg or 'e2e_server.py' in arg or '--test' == arg for arg in lowered):
                continue
            if 'backend.main:app' in lowered and any('uvicorn' in arg for arg in lowered):
                port_hint = None
                for i, arg in enumerate(cmdline):
                    if arg == '--port' and i + 1 < len(cmdline):
                        port_hint = cmdline[i + 1]
                        break
                    if arg.startswith('--port='):
                        port_hint = arg.split('=', 1)[1]
                        break
                found.append((proc, 'backend', port_hint))
            elif any(arg.endswith('bridge/server.cjs') for arg in lowered):
                found.append((proc, 'bridge', None))
        except (psutil.Error, OSError):
            continue
    return found


def active_managed_instance():
    if not STATE.exists():
        return None
    try:
        state = json.loads(STATE.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(state, dict) or not _same_root(state.get('root')):
        return None
    supervisor = state.get('supervisor')
    if not isinstance(supervisor, dict):
        return None
    if owned_process(supervisor) is None:
        for record in state.get('children', []):
            stop_owned_tree(record)
        STATE.unlink(missing_ok=True)
        STOP.unlink(missing_ok=True)
        return None
    return state


def build_service_env(base_env=None, root=ROOT, *, backend_port=DEFAULT_BACKEND_PORT, bridge_port=DEFAULT_BRIDGE_PORT):
    env = build_runtime_env(base_env=base_env, root=root)
    backend_port = int(backend_port)
    bridge_port = int(bridge_port)
    env.update(
        PYTHONUTF8='1',
        PYTHONUNBUFFERED='1',
        TUNESEEK_PORT=str(backend_port),
        CURATOR_PORT=str(backend_port),
        CURATOR_BRIDGE_PORT=str(bridge_port),
        CURATOR_BRIDGE_URL=service_url(bridge_port),
    )
    return env


def supervise(backend_port=None, bridge_port=None):
    children, handles = [], []
    STOP.unlink(missing_ok=True)
    runtime_env = build_runtime_env(root=ROOT)
    if backend_port is None or bridge_port is None:
        pref_be, pref_br = resolve_preferred_ports(backend_port, bridge_port, env=runtime_env)
        alloc_be, alloc_br = allocate_ports(pref_be, pref_br)
        backend_port = alloc_be if backend_port is None else int(backend_port)
        bridge_port = alloc_br if bridge_port is None else int(bridge_port)
    else:
        backend_port = int(backend_port)
        bridge_port = int(bridge_port)
    url = service_url(backend_port)
    env = build_service_env(base_env=runtime_env, root=ROOT, backend_port=backend_port, bridge_port=bridge_port)
    # Keep auxiliary caches inside the workspace, including subprocess temp files.
    temp = ROOT / '.cache' / 'tmp'
    temp.mkdir(parents=True, exist_ok=True)
    env.update(TEMP=str(temp), TMP=str(temp))
    node_exe = shutil.which('node', path=env.get('PATH'))
    if not node_exe:
        raise RuntimeError(message(
            '未找到 node，请先双击 setup.bat 完成环境安装。',
            'Node.js was not found. Double-click setup.bat to finish setup.',
        ))
    try:
        commands = [
            ('bridge', [node_exe, 'bridge/server.cjs']),
            ('backend', [
                _windowless_python(ROOT / '.venv/Scripts/python.exe'),
                '-m', 'uvicorn', 'backend.main:app',
                '--host', '127.0.0.1', '--port', str(backend_port),
            ]),
        ]
        startupinfo = _hidden_startupinfo()
        for name, command in commands:
            log = (LOGS / f'{name}.log').open('ab')
            handles.append(log)
            children.append(subprocess.Popen(
                command, cwd=ROOT, env=env,
                stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                creationflags=HIDDEN,
                startupinfo=startupinfo,
            ))
        STATE.write_text(json.dumps({
            'supervisor': identity(os.getpid()),
            'children': [identity(p.pid) for p in children],
            'root': str(ROOT),
            'backend_port': backend_port,
            'bridge_port': bridge_port,
            'url': url,
        }, ensure_ascii=False), encoding='utf-8')
        while not STOP.exists() and all(p.poll() is None for p in children):
            time.sleep(1)
    finally:
        for p in children:
            if p.poll() is None:
                if os.name == 'nt':
                    # venv's Windows redirector has a real Python child. Terminate
                    # only the process tree that this supervisor created.
                    subprocess.run(
                        ['taskkill', '/PID', str(p.pid), '/T', '/F'],
                        capture_output=True,
                        creationflags=HIDDEN,
                        startupinfo=_hidden_startupinfo(),
                    )
                else:
                    p.terminate()
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    p.kill()
        for log in handles:
            log.close()
        STATE.unlink(missing_ok=True)
        STOP.unlink(missing_ok=True)


def stop_service(force=False):
    if not STATE.exists():
        unmanaged = find_unmanaged_repo_services(ROOT)
        if not unmanaged:
            print(message(
                '没有由启动器管理的服务。开发终端请使用 Ctrl+C 结束。',
                'No services are running under this launcher. Press Ctrl+C in the development terminal to stop a manual session.',
            ))
            return
        desc = ', '.join(
            f'{role}(PID {proc.pid}' + (message(f', 端口 {port}', f', port {port}') if port else '') + ')'
            for proc, role, port in unmanaged
        )
        if force:
            for proc, _, _ in unmanaged:
                try:
                    _terminate_process_tree(proc)
                except psutil.Error:
                    pass
            print(message(
                f'已强制停止本仓库残留 TuneSeek 进程：{desc}。音乐、分类标准和模型均已保留。',
                f'Stopped the remaining TuneSeek processes for this installation ({desc}). Your music, filters and models are unchanged.',
            ))
            return
        print(
            message(
                f'没有由启动器管理的服务，但检测到本仓库仍有未托管的 TuneSeek 进程运行中：{desc}。\n'
                '如为开发终端请在对应窗口按 Ctrl+C 结束；如为后台残留进程，可运行 "stop.bat --force" 仅清理本仓库残留服务。',
                f'Found TuneSeek processes outside this launcher ({desc}).\n'
                'Press Ctrl+C in the original terminal. To stop only leftover services for this installation, run "stop.bat --force".',
            )
        )
        return
    state = json.loads(STATE.read_text(encoding='utf-8'))
    if not _same_root(state.get('root')):
        raise RuntimeError(message(
            '进程记录不属于本项目，未停止任何进程。',
            'This process record belongs to a different installation. No processes were stopped.',
        ))
    if not isinstance(state.get('supervisor'), dict):
        raise RuntimeError(message(
            '旧版启动记录，请关闭旧开发终端后重新启动。',
            'This record was created by an earlier launcher. Close the old development terminal and restart TuneSeek.',
        ))
    stopped_url = state.get('url') or (
        service_url(state['backend_port']) if state.get('backend_port') else ''
    )
    if owned_process(state['supervisor']) is None:
        for record in state.get('children', []):
            stop_owned_tree(record)
        STATE.unlink(missing_ok=True)
        STOP.unlink(missing_ok=True)
        suffix = message(f'（{stopped_url}）', f' ({stopped_url})') if stopped_url else ''
        print(message(f'已停止本项目遗留服务{suffix}。', f'Stopped leftover services for this installation{suffix}.'))
        return
    STOP.touch()
    for _ in range(30):
        if not STATE.exists():
            suffix = message(f'（{stopped_url}）', f' ({stopped_url})') if stopped_url else ''
            print(message(
                f'TuneSeek 服务已停止{suffix}。音乐、分类标准和模型均已保留。',
                f'Stopped TuneSeek{suffix}. Your music, filters and models are unchanged.',
            ))
            return
        time.sleep(1)
    raise RuntimeError(message(
        '停止超时，请查看 logs/；不会结束其他 Python/Node 进程。',
        'Timed out waiting for shutdown. Check logs/. Other Python and Node processes will be left running.',
    ))


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['start', 'stop', 'supervise'], nargs='?', default='start')
    window_mode = parser.add_mutually_exclusive_group()
    window_mode.add_argument('--no-browser', action='store_true')
    window_mode.add_argument('--browser', action='store_true', help=message('在默认浏览器中打开', 'Open in your default browser'))
    parser.add_argument('--rebuild', action='store_true')
    parser.add_argument('--port', type=int, default=None)
    parser.add_argument('--bridge-port', type=int, default=None)
    parser.add_argument('--force', action='store_true')
    args = parser.parse_args(argv)
    runtime_env = build_runtime_env(root=ROOT)
    os.environ['PATH'] = runtime_env.get('PATH', os.environ.get('PATH', ''))
    DATA.mkdir(exist_ok=True)
    LOGS.mkdir(exist_ok=True)
    if args.action == 'supervise':
        supervise(backend_port=args.port, bridge_port=args.bridge_port)
        return
    if args.action == 'stop':
        stop_service(force=args.force)
        return

    active = active_managed_instance()
    if active is not None:
        running_backend = int(active.get('backend_port') or DEFAULT_BACKEND_PORT)
        running_bridge = int(active.get('bridge_port') or DEFAULT_BRIDGE_PORT)
        running_url = active.get('url') or service_url(running_backend)
        if health(running_backend) and port_listening(running_bridge):
            print(message(f'TuneSeek 已在运行：{running_url}', f'TuneSeek is already running at {running_url}'))
            if not args.no_browser:
                open_browser(running_url, regular=args.browser)
            return
        raise RuntimeError(
            message(
                f'检测到启动器托管的 TuneSeek 进程仍在运行（{running_url}），但健康检查未通过；请稍候或先运行 stop.bat 后重试。',
                f'TuneSeek is running at {running_url} but did not pass its health check. Wait a moment, or run stop.bat and try again.',
            )
        )

    for command in ['node', 'ffmpeg', 'ffprobe']:
        if not shutil.which(command, path=runtime_env.get('PATH')):
            raise RuntimeError(message(
                f'未找到 {command}，请先双击 setup.bat 安装便携运行环境，或参见 AGENTS.md。',
                f'Could not find {command}. Double-click setup.bat to install the runtime or see AGENTS.md.',
            ))
    npm_cmd = resolve_npm_command(ROOT, env=runtime_env)
    if not npm_cmd:
        raise RuntimeError(message(
            '未找到 npm，请先双击 setup.bat 安装便携运行环境，或参见 AGENTS.md。',
            'Could not find npm. Double-click setup.bat to install the runtime or see AGENTS.md.',
        ))

    pref_backend, pref_bridge = resolve_preferred_ports(args.port, args.bridge_port, env=runtime_env)
    backend_port, bridge_port = allocate_ports(pref_backend, pref_bridge)
    url = service_url(backend_port)
    if backend_port != pref_backend:
        if health(pref_backend):
            print(
                message(
                    f'提示：端口 {pref_backend} 上已有未由当前启动器托管的 TuneSeek 实例；'
                    '同时运行多个实例会额外占用约 3GB 显存并共用本地数据库，如需关闭旧实例请结束对应终端。',
                    f'Another TuneSeek instance is running on port {pref_backend}. '
                    'Running both uses about 3 GB of extra GPU memory and shares the local database. Close the original terminal to stop the other instance.',
                )
            )
        print(message(f'端口 {pref_backend} 已被占用，已自动分配新端口 {url}', f'Port {pref_backend} is busy. Using {url} instead.'))
    if bridge_port != pref_bridge:
        print(message(
            f'网易云桥端口 {pref_bridge} 已被占用，已自动分配新端口 127.0.0.1:{bridge_port}',
            f'NetEase bridge port {pref_bridge} is busy. Using 127.0.0.1:{bridge_port} instead.',
        ))

    if should_rebuild_frontend(ROOT, force_rebuild=args.rebuild):
        subprocess.run(
            [*npm_cmd, 'run', 'build'],
            cwd=ROOT,
            env=runtime_env,
            check=True,
            creationflags=HIDDEN,
            startupinfo=_hidden_startupinfo(),
        )

    launch_env = build_service_env(base_env=runtime_env, root=ROOT, backend_port=backend_port, bridge_port=bridge_port)
    # Never combine CREATE_NO_WINDOW with DETACHED_PROCESS on Windows (mutually exclusive
    # on CreateProcess and can cause Windows Terminal / venv redirectors to flash a console).
    flags = (
        HIDDEN
        | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
        | getattr(subprocess, 'CREATE_BREAKAWAY_FROM_JOB', 0)
    )
    supervise_cmd = [
        _windowless_python(sys.executable),
        str(Path(__file__).resolve()),
        'supervise',
        '--port', str(backend_port),
        '--bridge-port', str(bridge_port),
    ]
    with (LOGS / 'launcher.log').open('ab') as log:
        kwargs = dict(
            cwd=ROOT,
            env=launch_env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=log,
            startupinfo=_hidden_startupinfo(),
        )
        try:
            child = subprocess.Popen(supervise_cmd, creationflags=flags, **kwargs)
        except PermissionError:
            child = subprocess.Popen(
                supervise_cmd,
                creationflags=flags & ~getattr(subprocess, 'CREATE_BREAKAWAY_FROM_JOB', 0),
                **kwargs,
            )
    for _ in range(60):
        if health(backend_port) and port_listening(bridge_port):
            print(message(
                f'TuneSeek 已启动：{url}\n网易云桥：127.0.0.1:{bridge_port}\n日志：{LOGS}\n停止服务：双击 stop.bat',
                f'TuneSeek is running at {url}\nNetEase bridge: 127.0.0.1:{bridge_port}\nLogs: {LOGS}\nDouble-click stop.bat to stop the services.',
            ))
            if not args.no_browser:
                open_browser(url, regular=args.browser)
            return
        if child.poll() is not None:
            raise RuntimeError(message(
                '启动进程退出，请查看 logs/launcher.log、logs/backend.log 和 logs/bridge.log。',
                'The launcher stopped. Check logs/launcher.log, logs/backend.log and logs/bridge.log.',
            ))
        time.sleep(1)
    raise RuntimeError(message('服务启动超时，请查看 logs/。', 'Timed out waiting for startup. Check logs/.'))

if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(message(f'启动器：{exc}', f'Launcher: {exc}'), file=sys.stderr)
        raise SystemExit(1)
