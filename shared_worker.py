"""Start the shared Windows worker independently of either UI."""
import argparse, json, os, socket, subprocess, sys, time, urllib.request, webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
def listening(port=8080):
    try:
        with socket.create_connection(("127.0.0.1",port),.5):
            return True
    except OSError:
        return False

def acquire():
    # Hold until process exit, including queue restore and shutdown.
    import msvcrt
    handle = (ROOT/".worker.lock").open("a+b")
    handle.seek(0)
    try:
        msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
    except OSError:
        handle.close()
        raise SystemExit("Tela worker already running for this installation")
    return handle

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

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--open",action="store_true")
    parser.add_argument("--lan",action="store_true")
    args=parser.parse_args()
    if not listening():
        host="0.0.0.0" if args.lan else "127.0.0.1"
        subprocess.Popen([sys.executable,"-X","utf8","server.py","--listen",host+":8080"],
            cwd=ROOT,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
            creationflags=subprocess.DETACHED_PROCESS|subprocess.CREATE_NEW_PROCESS_GROUP)
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(90):
        try:
            with opener.open("http://127.0.0.1:8080/api/queue/state",timeout=2) as response:
                if "paused" not in json.load(response):
                    raise SystemExit("Port 8080 is occupied by another application")
            if args.lan and not listening_on_lan():
                print("Existing service is loopback only. LAN access was not enabled.")
            if args.open:
                webbrowser.open("http://127.0.0.1:8080/")
            return
        except (OSError,ValueError):
            time.sleep(.5)
    raise SystemExit("Tela did not become ready on port 8080")

def listening_on_lan():
    try:
        with socket.create_connection((socket.gethostbyname(socket.gethostname()),8080),.5):
            return True
    except OSError:
        return False

if __name__=="__main__":
    main()
