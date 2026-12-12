"""Tela H3 启动菜单：打开 / 重启 / 关闭。

双击 ctl.bat 会调用本脚本弹出一行菜单；也可以直接命令行使用：

    python manage.py            # 交互菜单
    python manage.py open       # 已在运行则只打开网页，否则启动后打开
    python manage.py restart    # 先彻底关闭（含残留渲染进程），再启动并打开
    python manage.py stop       # 关闭后台与残留渲染进程
    python manage.py status     # 打印当前状态

设计目标：无论之前留下多少个后台实例，这三个动作都会把状态收敛成
「要么只有一个干净实例在跑，要么完全停掉」，避免 8080 被重复绑定导致
渲染退出码 5 / ffmpeg win32 error 109。
"""

import os
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PY = sys.executable
PORT = 8080


def _utf8_stdout():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
        except (AttributeError, ValueError):
            pass


def listening(host="127.0.0.1", port=PORT, timeout=0.5):
    try:
        with socket.create_connection((host, port), timeout):
            return True
    except OSError:
        return False


def _protected():
    """自己以及自己的父进程链：venv 的 python.exe 是转发层，杀掉会连带终止本脚本。"""
    import psutil

    keep = {os.getpid()}
    try:
        keep.update(parent.pid for parent in psutil.Process(os.getpid()).parents())
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        pass
    return keep


def backend_processes():
    """工作目录就是本安装目录的 python 进程（即本项目的后台）。"""
    import psutil

    keep = _protected()
    found = []
    for proc in psutil.process_iter(["pid", "name"]):
        if proc.pid in keep:
            continue
        if not (proc.info.get("name") or "").lower().startswith("python"):
            continue
        try:
            cwd = proc.cwd()
        except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
            continue
        try:
            if Path(cwd).resolve() == ROOT:
                found.append(proc)
        except OSError:
            continue
    return found


def renderer_processes():
    """本安装目录下的 tela.exe 渲染进程；后台退出后可能残留并占着显卡。"""
    import psutil

    keep = _protected()
    found = []
    binary = (ROOT / "bin" / "bin" / "tela.exe").resolve()
    for proc in psutil.process_iter(["pid", "name"]):
        if proc.pid in keep:
            continue
        if (proc.info.get("name") or "").lower() != binary.name.lower():
            continue
        try:
            if Path(proc.exe()).resolve() == binary:
                found.append(proc)
        except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
            continue
    return found


def mode_label():
    try:
        import shared_worker

        mode = shared_worker.read_mode()
    except Exception:
        mode = "local"
    return {"local": "仅本机", "lan": "局域网", "lan-share": "局域网共享"}.get(mode, mode)


def lan_urls():
    try:
        import shared_worker

        return shared_worker.listening_lan_urls(PORT)
    except Exception:
        return []


def describe():
    backends = backend_processes()
    renderers = renderer_processes()
    up = listening()
    if up:
        head = f"运行中 · 端口 {PORT} 已就绪 · 模式 {mode_label()}"
    elif backends:
        head = "异常 · 有后台进程但端口没有响应（建议「重启」）"
    else:
        head = "已停止"
    lines = [head]
    if backends:
        pids = "、".join(str(proc.pid) for proc in backends)
        lines.append(f"后台进程 {len(backends)} 个：{pids}")
        if len(backends) > 2:
            lines.append("注意：多余实例会抢 8080 与显卡，建议「重启」收敛成一个。")
    if renderers:
        pids = "、".join(str(proc.pid) for proc in renderers)
        lines.append(f"渲染进程 {len(renderers)} 个：{pids}（关闭时会一并清理）")
    if up:
        lines.append(f"本机地址 http://127.0.0.1:{PORT}")
        for url in lan_urls():
            lines.append(f"局域网地址 {url}")
    return lines


def _kill(procs, killed):
    for proc in procs:
        try:
            if os.name == "nt":
                # Windows 上 proc.kill() 只杀父进程，uvicorn 的 worker 会残留并继续
                # 用旧代码应答（会让人以为改动没生效），所以要连整棵进程树一起结束。
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                               capture_output=True, creationflags=0x08000000)
            else:
                proc.kill()
            killed.append(proc.pid)
        except Exception:
            pass


def do_stop(quiet=False):
    if not quiet:
        print("正在关闭后台……")
    # 先结束后台，避免它在退出过程中重新拉起渲染进程。
    killed = []
    _kill(backend_processes(), killed)
    deadline = time.time() + 15
    while time.time() < deadline and (listening() or backend_processes()):
        time.sleep(0.3)
    _kill(renderer_processes(), killed)
    # 端口若仍被占，说明有本目录之外的进程（例如手工启动的副本）。
    if listening():
        print(f"警告：8080 仍被占用，但占用者不是本目录的后台。用 netstat -ano | findstr :{PORT} 查找。")
    if killed:
        print(f"已结束 {len(killed)} 个进程：{'、'.join(str(pid) for pid in killed)}")
    elif not quiet:
        print("没有发现需要结束的进程。")
    return not listening()


def do_open():
    """启动（或复用）后台并打开网页。交给 shared_worker 保证单实例锁。"""
    if do_stop(quiet=True) is False:
        print("8080 被本目录之外的进程占用，无法启动。")
        return False
    print("正在启动后台……（首次加载引擎需要几秒）")
    code = subprocess.call(
        [PY, "-X", "utf8", "shared_worker.py", "--open"],
        cwd=str(ROOT),
    )
    if code != 0:
        print(f"启动失败（退出码 {code}）。可查看 logs/server.out。")
        return False
    for line in describe():
        print(line)
    if not listening():
        webbrowser.open(f"http://127.0.0.1:{PORT}/")
    return True


def do_restart():
    print("== 重启 ==")
    if do_stop() is False:
        return False
    return do_open()


ACTIONS = {
    "open": ("打开", do_open),
    "restart": ("重启", do_restart),
    "stop": ("关闭", do_stop),
    "status": ("状态", lambda: [print(line) for line in describe()] or True),
}


def menu():
    while True:
        print()
        for line in describe():
            print(line)
        print()
        print("  1) 打开      已在运行则只打开网页")
        print("  2) 重启      先彻底关闭再启动（推荐，能清掉重复实例）")
        print("  3) 关闭      结束后台与残留渲染进程")
        print("  0) 退出")
        try:
            choice = input("\n请输入数字后回车：").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        table = {
            "1": do_open,
            "2": do_restart,
            "3": do_stop,
            "0": None,
            "": None,
        }
        if choice not in table:
            print("没有这个选项，请重新输入。")
            continue
        action = table[choice]
        if action is None:
            return 0
        print()
        action()
        print()
        try:
            input("按回车退出……")
        except (EOFError, KeyboardInterrupt):
            pass
        return 0


def main(argv):
    _utf8_stdout()
    if len(argv) < 2:
        return menu()
    command = argv[1].strip().lower()
    if command not in ACTIONS:
        print("用法：python manage.py [open|restart|stop|status]")
        return 2
    return 0 if ACTIONS[command][1]() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
