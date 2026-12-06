"""Isolated browser fixture. Run from the repository root with the project Python."""

from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
import tela_runner as tr
import continuation as c
import uvicorn
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

with tempfile.TemporaryDirectory() as tmp:
    tr.ROOT = Path(tmp)
    tr.OUTPUT_DIR = tr.ROOT / "output"
    tr.UPLOAD_DIR = tr.ROOT / "uploads"
    tr.LOG_DIR = tr.ROOT / "logs"
    import server

    server.queue.set_paused(True)
    server.app.router.routes[:] = [
        r for r in server.app.routes if getattr(r, "path", None) not in ("/ui", "/")
    ]
    server.app.mount("/ui", StaticFiles(directory=root / "ui"))

    @server.app.get("/")
    def home():
        return FileResponse(root / "ui/index.html")

    bars = ["drawbox=x=0:y=0:w=256:h=32:color=black:t=fill"]
    bars.extend(
        f"drawbox=x={32*i}:y=0:w=32:h=32:color=white:t=fill:enable='bitand(n,{2**i})'"
        for i in range(8)
    )
    for name in ("source", "numbered"):
        c._tool(
            "ffmpeg",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x360:rate=25:duration=8",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=8",
            "-vf",
            ",".join(bars) if name == "numbered" else "null",
            "-g",
            150,
            "-c:v",
            "libx264",
            tr.OUTPUT_DIR / (name + ".mp4"),
        )
    c._tool(
        "ffmpeg",
        "-i",
        tr.OUTPUT_DIR / "source.mp4",
        "-vf",
        "transpose=1",
        "-an",
        tr.OUTPUT_DIR / "portrait.mp4",
    )
    uvicorn.run(server.app, host="127.0.0.1", port=18761)
