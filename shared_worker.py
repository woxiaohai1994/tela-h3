"""Start the shared Windows worker independently of either UI."""
import argparse, ipaddress, json, os, socket, subprocess, sys, time, urllib.error, urllib.request, webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODE_FILE = ROOT / ".lan-mode"
MODES = ("local", "lan", "lan-share")


def read_mode():
    try:
        mode = MODE_FILE.read_text(encoding="utf-8").strip().lower()
    except OSError:
        return "local"
    return mode if mode in MODES else "local"


def write_mode(mode):
    if mode not in MODES:
        raise ValueError(mode)
    MODE_FILE.write_text(mode, encoding="utf-8")


def listening(port=8080, host="127.0.0.1"):
    try:
        with socket.create_connection((host,port),.5):
            return True
    except OSError:
        return False

def acquire():
    # Hold until process exit, including queue restore and shutdown.
    # A mode switch restarts the worker, so the previous process may still be
    # releasing the lock for a moment; retry briefly instead of giving up.
    import msvcrt
    handle = (ROOT/".worker.lock").open("a+b")
    handle.seek(0)
    for attempt in range(40):
        try:
            msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
            return handle
        except OSError:
            if attempt == 39:
                handle.close()
                raise SystemExit("Tela worker already running for this installation")
            time.sleep(.2)

def wait_for_renderer(binary):
    # A render subprocess may outlive an interrupted server. Never start the
    # restored queue while that copy of the native renderer is still running.
    import psutil
    expected = Path(binary).resolve()
    while True:
        busy = False
        for proc in psutil.process_iter(["name"]):
            if (proc.info["name"] or "").lower() != expected.name.lower():
                continue
            try:
                if Path(proc.exe()).resolve() == expected and "render" in proc.cmdline()[1:2]:
                    busy = True
                    break
            except psutil.NoSuchProcess:
                continue
            except psutil.AccessDenied:
                busy = True
                break
        if not busy:
            return
        time.sleep(2)

def lock_held():
    """True when another process owns the single-instance worker lock."""
    import msvcrt
    try:
        handle = (ROOT/".worker.lock").open("a+b")
    except OSError:
        return False
    try:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:
            return True
        handle.seek(0)
        msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)
        return False
    finally:
        handle.close()

def server_log():
    path = ROOT/"logs"/"server.out"
    path.parent.mkdir(exist_ok=True)
    return path

def server_log_tail(limit=1500):
    try:
        text = server_log().read_text(encoding="utf-8",errors="replace")
    except OSError:
        return ""
    return text.strip()[-limit:]

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--open",action="store_true")
    parser.add_argument("--lan",action="store_true")
    parser.add_argument("--lan-share",action="store_true")
    args=parser.parse_args()
    if not (args.lan or args.lan_share):
        # No explicit flag: honour the mode last chosen in 工作台设置 → 局域网接入.
        saved = read_mode()
        args.lan = saved == "lan"
        args.lan_share = saved == "lan-share"
    occupied = listening()
    # A live worker holds .worker.lock even while it is still booting. Launching
    # a second one would just die on the lock and look like start.bat did nothing.
    locked = lock_held()
    if locked and not occupied:
        for _ in range(24):
            occupied = listening()
            if occupied:
                break
            time.sleep(.5)
    if not occupied and not locked:
        host="0.0.0.0" if args.lan or args.lan_share else "127.0.0.1"
        env={**os.environ,"TELA_STUDIO_LAN_SHARE":"1" if args.lan_share else "0"}
        # Keep the child's output on disk: a detached crash is otherwise invisible
        # and the launcher just looks like it silently did nothing.
        log = server_log().open("a",encoding="utf-8",errors="replace")
        log.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} server.py --listen {host}:8080 ===\n")
        log.flush()
        subprocess.Popen([sys.executable,"-X","utf8","server.py","--listen",host+":8080"],
            cwd=ROOT,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,
            env=env,creationflags=subprocess.DETACHED_PROCESS|subprocess.CREATE_NEW_PROCESS_GROUP)
        log.close()
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(90):
        try:
            with opener.open("http://127.0.0.1:8080/api/queue/state",timeout=2) as response:
                if "paused" not in json.load(response):
                    raise SystemExit("Port 8080 is occupied by another application")
            if args.lan_share:
                try:
                    with opener.open("http://127.0.0.1:8080/integration/v1/capabilities",timeout=2) as response:
                        shared=json.load(response).get("lan_share") is True
                except urllib.error.HTTPError:
                    shared=False
                if not shared:
                    raise SystemExit("现有 H3 后台未启用局域网共享。请等队列空闲，退出后台后重新运行 start.bat lan-share。")
            if args.lan or args.lan_share:
                addresses = listening_lan_urls(8080)
                if not addresses:
                    mode = "lan-share" if args.lan_share else "lan"
                    raise SystemExit(f"当前没有能连接 H3 的局域网 IPv4 地址。请检查网卡连接，确认旧后台退出后重新运行 start.bat {mode}。")
                for address in addresses:
                    print(f"局域网接入地址  {address}")
            if args.open:
                webbrowser.open("http://127.0.0.1:8080/")
            return
        except (OSError,ValueError):
            time.sleep(.5)
    tail = server_log_tail()
    if locked and not occupied:
        raise SystemExit(
            "有一个残留的 H3 后台进程占着运行锁，但 8080 端口没有起来。\n"
            "双击安装目录里的 stop.bat 清理后，再双击 start.bat。\n"
            + (f"\n最近的后台日志（logs\\server.out）：\n{tail}" if tail else ""))
    if occupied:
        raise SystemExit(
            "端口 8080 上有一个没有响应的旧后台（进程残留）。\n"
            "双击安装目录里的 stop.bat 清理后，再双击 start.bat。\n"
            + (f"\n最近的后台日志（logs\\server.out）：\n{tail}" if tail else ""))
    raise SystemExit(
        "Tela 没有在 8080 端口就绪。\n"
        + (f"最近的后台日志（logs\\\\server.out）：\n{tail}" if tail else "后台没有输出，请检查 bin\\bin\\tela.exe 是否存在。"))

def windows_lan_addresses():
    command = (
        "$ErrorActionPreference = 'Stop'; "
        "$adapters = @(Get-NetAdapter -Physical | Where-Object Status -eq 'Up'); "
        "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { "
        "$_.InterfaceIndex -in $adapters.ifIndex -and $_.AddressState -eq 'Preferred' } | "
        "Select-Object -ExpandProperty IPAddress"
    )
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="ascii", errors="ignore",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=True, timeout=8,
    )
    return result.stdout.splitlines()


_VIRTUAL_HINTS = ("vmware","virtualbox","vbox","hyper-v","vethernet","wsl","docker",
                  "loopback","tap","tailscale","zerotier","radmin","hamachi","npcap","bluetooth")

def guessed_lan_addresses():
    # Fallback when PowerShell is unavailable or blocked by the shell that
    # launched the worker: the primary outbound interface plus any adapter
    # psutil still reports as up and not obviously virtual.
    found = []
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.168.0.1", 9))
        found.append(probe.getsockname()[0])
    except OSError:
        pass
    finally:
        probe.close()
    try:
        import psutil
        stats = psutil.net_if_stats()
        for name, nic_list in psutil.net_if_addrs().items():
            if any(hint in name.lower() for hint in _VIRTUAL_HINTS):
                continue
            if name in stats and not stats[name].isup:
                continue
            for nic in nic_list:
                if nic.family == socket.AF_INET and nic.address:
                    found.append(nic.address)
    except Exception:
        pass
    return found


def lan_addresses():
    networks = [ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
    if sys.platform == "win32":
        try:
            addresses = windows_lan_addresses()
        except (OSError, subprocess.SubprocessError):
            addresses = guessed_lan_addresses()
    else:
        try:
            addresses = socket.gethostbyname_ex(socket.gethostname())[2]
        except OSError:
            addresses = []
    result = []
    for address in dict.fromkeys(value.strip() for value in addresses):
        try:
            parsed = ipaddress.IPv4Address(address)
        except ipaddress.AddressValueError:
            continue
        if any(parsed in network for network in networks):
            result.append(address)
    if not result and sys.platform == "win32":
        for address in dict.fromkeys(value.strip() for value in guessed_lan_addresses()):
            try:
                parsed = ipaddress.IPv4Address(address)
            except ipaddress.AddressValueError:
                continue
            if any(parsed in network for network in networks):
                result.append(address)
    return result


def listening_lan_urls(port):
    return [f"http://{address}:{port}" for address in lan_addresses() if listening(port, host=address)]


if __name__=="__main__":
    main()
