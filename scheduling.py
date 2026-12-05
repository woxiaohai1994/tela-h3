"""Session-local input inactivity and queue eligibility. No input content is read."""
import ctypes
import sys
import subprocess
import threading
import time
from ctypes import wintypes


class LastInput(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]


def idle_seconds():
    if sys.platform != "win32":
        return None
    info = LastInput()
    info.cbSize = ctypes.sizeof(info)
    try:
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
            return None
        # Both tick counters wrap at 2**32 milliseconds.
        ticks = (ctypes.windll.kernel32.GetTickCount() - info.dwTime) & 0xffffffff
        return ticks // 1000
    except (AttributeError, OSError):
        return None


def next_index(tasks, now, idle, *, gpu_ready, prepared=None):
    """FIFO within each class. Ready normal jobs take priority over idle jobs."""
    fallback = None
    for index, task in enumerate(tasks):
        if not task or task.status != "queued" or task.scheduled_at > now:
            continue
        if task.params.get("release_vram") and task is not prepared:
            continue
        minutes = task.params.get("idle_minutes", 0)
        if not minutes:
            return index
        if gpu_ready and fallback is None and idle is not None and idle >= minutes * 60:
            fallback = index
    return fallback


def read_gpu():
    fields = "name,memory.total,memory.used,memory.free,utilization.gpu,utilization.encoder,utilization.decoder"
    try:
        result = subprocess.run(
            ["nvidia-smi", "--id=0", "--query-gpu=" + fields, "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3, check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        name, *values = result.stdout.strip().split(",")
        total, used, free, gpu, enc, dec = map(int, values)
        if not (total > 0 and 0 <= used <= total and 0 <= free <= total
                and all(0 <= x <= 100 for x in (gpu, enc, dec))):
            return {}
        return dict(name=name, total_mb=total, used_mb=used, free_mb=free,
                    gpu=gpu, encoder=enc, decoder=dec)
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}


class GpuGate:
    """Share samples across the worker and UI. Never count gaps as quiet time."""
    interval = 3
    quiet_seconds = 30
    load_limit = 20
    memory_limit = 25

    def __init__(self, probe=read_gpu, clock=time.monotonic):
        self.probe, self.clock = probe, clock
        self.lock = threading.Lock()
        self.last = float("-inf")
        self.since = None
        self.compute_since = None
        self.snapshot = {}

    def sample(self):
        with self.lock:
            if self.clock() - self.last < self.interval:
                return self.snapshot
            data = self.probe()
            now = self.clock()
            blocked = []
            if not data:
                blocked.append("unknown")
            else:
                blocked.extend(k for k in ("gpu", "encoder", "decoder")
                               if data[k] >= self.load_limit)
                if data["used_mb"] * 100 > data["total_mb"] * self.memory_limit:
                    blocked.append("memory")
            if blocked or now - self.last > 2 * self.interval:
                self.since = None
            if not blocked and self.since is None:
                self.since = now
            elapsed = 0 if self.since is None else int(now - self.since)
            # Resident weights may fill memory while compute is idle.
            if any(k != "memory" for k in blocked):
                self.compute_since = None
            elif self.compute_since is None or now - self.last > 2*self.interval:
                self.compute_since = now
            quiet = 0 if self.compute_since is None else int(now-self.compute_since)
            self.last = now
            self.snapshot = dict(data, compute_ready=quiet >= self.quiet_seconds, compute_wait=max(0,self.quiet_seconds-quiet), blocked=blocked, ready=elapsed >= self.quiet_seconds,
                                 remaining=max(0, self.quiet_seconds - elapsed),
                                 quiet_seconds=self.quiet_seconds, load_limit=self.load_limit,
                                 memory_limit=self.memory_limit)
            return self.snapshot


gpu_gate = GpuGate()
