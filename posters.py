"""Local on-demand cover cache. Decode only a few frames, never an entire movie."""
import hashlib
import io
import os
import subprocess
import threading
import uuid
from pathlib import Path

from PIL import Image, ImageFilter, ImageStat

_slots = threading.Semaphore(2)


def cache_key(path, stat):
    return hashlib.sha256(f"{path}:{stat.st_size}:{stat.st_mtime_ns}".encode()).hexdigest()


def cover(path: Path, tools: Path, cache: Path):
    key = cache_key(path, path.stat())
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / (key + ".webp")
    with _slots:
        if target.exists():
            return target
        def run(*args):
            return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=20,
                                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        duration = float(run(tools / "ffprobe.exe" if os.name=="nt" else "ffprobe", "-v", "error", "-show_entries",
                             "format=duration", "-of", "csv=p=0", path))
        candidates = []
        for ratio in (.30, .60, .12):
            data = run(tools / "ffmpeg.exe" if os.name=="nt" else "ffmpeg", "-v", "error", "-ss", str(duration * ratio),
                       "-i", path, "-frames:v", "1", "-vf", "scale=960:960:force_original_aspect_ratio=decrease",
                       "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "2", "-")
            if not data:
                continue
            im = Image.open(io.BytesIO(data)).convert("RGB")
            small = im.convert("L")
            small.thumbnail((240, 240))
            light = ImageStat.Stat(small).mean[0]
            edges = ImageStat.Stat(small.filter(ImageFilter.FIND_EDGES)).mean[0]
            candidates.append((edges if 10 < light < 246 else -1, im))
            if candidates[-1][0] > 9:
                break
        if not candidates:
            raise ValueError("没有可用画面")
        tmp = cache / (uuid.uuid4().hex + ".tmp")
        try:
            max(candidates, key=lambda pair: pair[0])[1].save(tmp, "WEBP", quality=87)
            tmp.replace(target)
        finally:
            tmp.unlink(missing_ok=True)
    return target
