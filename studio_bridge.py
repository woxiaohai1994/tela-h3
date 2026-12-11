"""Authenticated studio adapter. All submissions enter the existing Tela worker."""
import hashlib, hmac, os, re, shutil, threading, time, bisect
from contextvars import ContextVar
from pathlib import Path
from fastapi import APIRouter, Depends, Header, Request, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import ValidationError

external_id = ContextVar("studio_task", default=None)
lock = threading.Lock()
lan_lock = threading.Lock()
lan_cache = {"at": 0.0, "port": None, "urls": []}
keyfile = Path.home()/".tela-studio-key"
lan_share = os.getenv("TELA_STUDIO_LAN_SHARE") == "1"
owner = None


def share_on():
    """主站共享是运行期开关：优先看工作台当前模式，取不到才退回启动参数。"""
    probe = getattr(owner, "sharing", None)
    if callable(probe):
        try:
            return bool(probe())
        except Exception:
            return lan_share
    return lan_share


def authorize(x_local_video_key: str = Header("")):
    if share_on():
        return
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
                row.update(step=t.step,steps=t.steps)
            rows.append(row)
            if not delayed:
                total = None if total is None or seconds is None else total+max(0,round(seconds))
        return dict(paused=q._paused, rows=rows, wait=total, ahead=len(running)+len(ready),
                    deferred=len(deferred))

def install(s):
    global owner
    owner = s
    api = APIRouter(prefix="/integration/v1", dependencies=[Depends(authorize)])
    q = s.queue

    @s.app.get("/api/shared-queue")
    def shared():
        return summary(q)

    @s.app.get("/api/lan-share")
    def share_status(request: Request):
        from shared_worker import listening_lan_urls
        port = (request.scope.get("server") or (None,8080))[1]
        probe = getattr(s, "access_mode", None)
        mode = probe() if callable(probe) else (
            "lan-share" if lan_share
            else "lan" if getattr(s, "listen_host", "127.0.0.1") == "0.0.0.0" else "local")
        if mode == "local":
            return dict(enabled=False, shared=False, mode="local", addresses=[])
        # Adapter probing costs a PowerShell launch; keep the last good result
        # briefly so reopening the drawer does not stall on every request.
        with lan_lock:
            if (time.time() - lan_cache["at"] < 20 and lan_cache["urls"]
                    and lan_cache["port"] == port):
                return dict(enabled=True, shared=share_on(), mode=mode,
                            addresses=list(lan_cache["urls"]))
            urls = listening_lan_urls(port)
            if urls:
                lan_cache["urls"], lan_cache["at"], lan_cache["port"] = urls, time.time(), port
            return dict(enabled=True, shared=share_on(), mode=mode, addresses=urls)

    @api.get("/queue")
    def queue_info():
        return dict(summary(q, internal=True), adaptive_vram=True)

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
        return dict(version=1,lan_share=share_on(),ready=not hw["missing"] and any(hw["models"].values()),
                    models=hw["models"],adapters=hw["adapters"],sizes=s.tr.SIZE_PRESETS,
                    frames=s.tr.VALID_FRAMES,edit_frames=s.continuation.RENDER_STOPS,
                    timeline_frames=True,edge_range=True,whole_edit=True,ref2va_turbo=bool(s.hw.reference_turbo(hw)),
                    ref2va_turbo_steps=s.hw.reference_turbo(hw))

    @api.put("/media/{aid}")
    def media(aid:str,file:UploadFile):
        checked(aid)
        ext=Path(file.filename or "").suffix.lower()
        if not s.kind_of("ref"+ext):
            raise HTTPException(400,"不支持的素材")
        import tempfile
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
                    executedPrompt=p.get("prompt"),
                    error="本地生成失败，请在 Tela 查看任务" if r["status"]=="failed" else None,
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
            try:
                os.link(src,dst)
            except OSError:
                shutil.copyfile(src,dst)
        index=s.native_edit.probe(dst)
        times=index["frames"]+[index["duration"]]
        def boundary(us):
            if us is None or not 0<=us<=times[-1]+50000:
                raise ValueError("选区超出原片")
            i=min(len(times)-1,bisect.bisect_left(times,us))
            return i-1 if i and us-times[i-1]<times[i]-us else i
        d=b["direction"]
        a,bend=boundary(b.get("start_us") or 0),boundary(b.get("end_us") or 0)
        n=len(times)-1
        if d=="whole": a,bend=0,n
        if d=="after" and bend==0: a=bend=n
        frames=b.get("render_frames") or min(s.continuation.RENDER_STOPS,key=lambda x:abs(x-24*b["duration"]))
        args=dict(b,source=name,start=a,end=bend,frames=frames)
        if d!="whole":
            args.update(edit_version=2,version=index["version"],reference="video" if d=="replace" else "image",
                        insert=d=="middle" and a==bend,start_us=times[a],end_us=times[bend])
        s.submit_edit(s.EditReq(**args))

    @api.put("/generate/{tid}")
    @api.put("/edit/{tid}")
    def submit(tid:str,body:dict,request:Request):
        checked(tid)
        with lock:
            if q.detail(tid):
                return status(tid)
            reserve = max(512, min(65536, int(body.pop("studio_reserve_mb", 3072))))
            budget_token=s.tr.studio_reserve.set(reserve)
            token=external_id.set(tid)
            try:
                if request.url.path.startswith("/integration/v1/edit/"):
                    edit(body)
                else:
                    s.submit(s.SubmitReq(**body))
            except (ValueError,KeyError,TypeError,ValidationError) as exc:
                raise HTTPException(400,"请检查视频参数和参考范围") from exc
            finally:
                external_id.reset(token)
                s.tr.studio_reserve.reset(budget_token)
            return status(tid)
    s.app.state.studio_api = api
    s.app.include_router(api)
