"""Authenticated studio adapter. All submissions enter the existing Tela worker."""
import hashlib, hmac, os, re, threading, time, tempfile
from contextvars import ContextVar
from pathlib import Path
from fastapi import APIRouter, Depends, Header, Request, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import ValidationError

external_id = ContextVar("studio_task", default=None)
lock = threading.Lock()
keyfile = Path.home()/".tela-studio-key"

def authorize(x_local_video_key: str = Header("")):
    key = os.getenv("MINIMAX_H3_LOCAL_KEY")
    if not key and keyfile.is_file():
        key = keyfile.read_text().strip()
    if not x_local_video_key:
        raise HTTPException(401)
    if not key or not hmac.compare_digest(key.encode(), x_local_video_key.encode()):
        raise HTTPException(403, "Forbidden")

def checked(value):
    if not re.fullmatch("[a-f0-9]{64}", value):
        raise HTTPException(400, "Invalid id")
    return value

def summary(q, *, internal=False):
    # Match scheduling.next_index: ordinary ready jobs precede idle jobs.
    with q._lock:
        running = [t for t in q._tasks.values() if t.status == "running"]
        pending = [q._tasks[i] for i in q._queue]
        now = time.time()
        def conditional(t):
            return bool(t.scheduled_at > now or t.params.get("idle_minutes") or t.params.get("release_vram"))
        ready = [t for t in pending if not conditional(t)]
        deferred = [t for t in pending if conditional(t)]
        rows = []
        total = None if q._paused else 0
        for t in running + ready + deferred:
            active = t.status == "running"
            delayed = not active and conditional(t)
            seconds = t.eta_seconds() if active else (t.submission or {}).get("mid")
            if active and t.stage == "step" and not t.forecast:
                seconds = None
            row = dict(source="主站" if len(t.id)==64 else "Tela", running=active,
                       conditional=delayed, wait=None if active or delayed else total,
                       ahead=None if delayed else len(rows), seconds=seconds,
                       progress=round(t.pct*100) if active else None)
            if internal and len(t.id)==64:
                row["task"]=t.id
            rows.append(row)
            if not delayed:
                total = None if total is None or seconds is None else total+max(0,round(seconds))
        return dict(paused=q._paused, rows=rows, wait=total, ahead=len(running)+len(ready),
                    deferred=len(deferred))

def install(s):
    api = APIRouter(prefix="/integration/v1", dependencies=[Depends(authorize)])
    q = s.queue

    @s.app.get("/api/shared-queue")
    def shared():
        return summary(q)
    @api.get("/queue")
    def queue_info():
        return summary(q, internal=True)

    @api.get("/resources")
    def resources():
        import psutil
        memory = psutil.virtual_memory()
        gpu = s.scheduling.read_gpu()
        with q._lock:
            busy = any(t.status in ("queued", "running") for t in q._tasks.values())
        return dict(managed=os.getenv("TELA_STUDIO_MANAGED") == "1", busy=busy,
                    memoryAvailable=memory.available, memoryTotal=memory.total,
                    gpuBudget=s.hw.managed_budget(s.tr.GPU["mb"]),
                    gpuFree=gpu["free_mb"] * 1024 ** 2 if gpu else None)

    @api.post("/estimate")
    def estimate(body:dict):
        try:
            forecast = s.predictor.estimate(body)
        except (ValueError, KeyError, TypeError):
            forecast = None
        return dict(forecast={k:forecast.get(k) for k in ("lo","mid","hi","rough","count","phases")} if forecast else None)


    @api.get("/capabilities")
    def capabilities():
        hw = s.hw.installed(s.tr.MODELS_DIR,s.tr.GPU)
        return dict(version=1,ready=not hw["missing"] and any(hw["models"].values()),
                    models=hw["models"],adapters=hw["adapters"],sizes=s.tr.SIZE_PRESETS,
                    frames=s.tr.VALID_FRAMES,edit_frames=s.continuation.RENDER_STOPS,
                    timeline_frames=True,edge_range=True,whole_edit=True,ref2va_turbo=True)

    @api.put("/media/{aid}")
    def media(aid:str,file:UploadFile):
        checked(aid)
        ext=Path(file.filename or "").suffix.lower()
        if not s.kind_of("ref"+ext):
            raise HTTPException(400,"不支持的素材")
        with tempfile.NamedTemporaryFile(dir=s.UPLOAD_DIR,delete=False,suffix=".part") as f:
            tmp=Path(f.name)
        try:
            digest=hashlib.sha256()
            with tmp.open("wb") as out:
                while block:=file.file.read(1024*1024):
                    if out.tell()+len(block)>512*1024**2:
                        raise HTTPException(413,"素材过大")
                    digest.update(block)
                    out.write(block)
            if digest.hexdigest()!=aid:
                raise HTTPException(400,"素材校验失败")
            with lock:
                dst=s.UPLOAD_DIR/(aid+ext)
                if not dst.exists():
                    tmp.replace(dst)
                s.assets.add(dst,"reference"+ext)
            return dict(id=aid)
        finally:
            tmp.unlink(missing_ok=True)

    def record(tid):
        r=q.detail(checked(tid))
        if not r:
            raise HTTPException(404,"任务不存在")
        return r

    @api.get("/tasks/{tid}")
    def status(tid:str):
        r=record(tid)
        p=r["params"]
        return dict(id=tid,status=r["status"],progress=(r.get("prog") or {}).get("pct",0),
                    executedPrompt=p.get("prompt"),error="本地生成失败，请在 Tela 查看任务",
                    **{k:p.get(k) for k in ("frames","size","family","lora","fidelity","seed")})

    @api.post("/tasks/{tid}/cancel")
    def cancel(tid:str):
        record(tid)
        q.cancel(tid)
        return status(tid)

    @api.get("/tasks/{tid}/result")
    def result(tid:str):
        r=record(tid)
        if not r["output_available"]:
            raise HTTPException(404,"成片不可用")
        return FileResponse(r["result"]["path"],media_type="video/mp4")

    def edit(b):
        item=s.assets.get(checked(b["source"]))
        if not item or item["kind"]!="video":
            raise ValueError("缺少原片")
        src=Path(item["path"])
        name="studio_"+b["source"]+".mp4"
        dst=s.OUTPUT_DIR/name
        if not dst.exists():
            with tempfile.TemporaryDirectory(dir=s.OUTPUT_DIR) as directory:
                staged=Path(directory)/"source.mp4"
                s.continuation._tool("ffmpeg", "-i", src, "-map", "0:v:0", "-map", "0:a:0?",
                                     "-vf", "fps=24", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                                     "-c:a", "aac", staged, timeout=300)
                s.continuation.inspect(staged)
                staged.replace(dst)
        clip=s.continuation.inspect(dst)
        fps=s.continuation.FPS
        a=min(clip.frames,round(b["start_us"]*fps/1_000_000))
        end=min(clip.frames,round(b["end_us"]*fps/1_000_000))
        d=b["direction"]
        if d=="whole":
            a,end=0,clip.frames
        elif d=="before" and not b.get("edge_range"):
            a,end=0,min(24,clip.frames-1)
        elif d=="after":
            if not b.get("edge_range"):
                a=max(1,clip.frames-24)
            elif not end:
                a=clip.frames
            end=clip.frames
        elif d=="middle":
            end=a
        keep_length=b.get("render_frames") is None and d in ("whole","replace")
        wanted=end-a if keep_length else round(b["duration"]*fps)
        if d in ("before","after"):
            wanted+=end-a
        if b["engine"]=="fl2va":
            wanted+=int(a>0)+int(end<clip.frames)
        stops=s.continuation.RENDER_STOPS
        frames=b.get("render_frames") or next((n for n in stops if n>=wanted),None)
        if frames not in stops:
            raise HTTPException(400,"编辑时长超过本地模型支持的范围")
        s.submit_edit(s.EditReq(**dict(b, source=name, start=a, end=end, frames=frames, keep_length=keep_length)))

    @api.put("/generate/{tid}")
    @api.put("/edit/{tid}")
    def submit(tid:str,body:dict,request:Request):
        checked(tid)
        with lock:
            if q.detail(tid):
                return status(tid)
            token=external_id.set(tid)
            try:
                if request.url.path.startswith("/integration/v1/edit/"):
                    edit(body)
                else:
                    s.submit(s.SubmitReq(**dict(body, scheduled_at=None, idle_minutes=0, release_vram=False)))
            except (ValueError,KeyError,TypeError,ValidationError) as exc:
                raise HTTPException(400,"请检查视频参数和参考范围") from exc
            finally:
                external_id.reset(token)
            return status(tid)
    s.app.state.studio_api = api
    s.app.include_router(api)
