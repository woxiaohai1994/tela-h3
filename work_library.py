"""Move only registered, local output videos. Keep generation history for restoration."""
import json
import threading
from pathlib import Path

from fastapi import HTTPException

from posters import cache_key

_lock = threading.Lock()


def entries(history: Path, output: Path):
    root = output.resolve()
    trash = root / ".trash"
    if trash.resolve() != trash:
        raise HTTPException(409, "回收站路径异常")
    if not history.exists():
        return {}
    records = {}
    for line in history.read_text(encoding="utf8", errors="replace").splitlines():
        try:
            row = json.loads(line)
            path = Path(row["result"]["path"])
            if (path.parent.resolve() != root or path.suffix.lower() != ".mp4"
                    or path.name != row["result"]["name"] or ":" in path.name):
                continue
            src, dst = root / path.name, trash / path.name
            if src.resolve() != src or dst.resolve() != dst:
                continue
            records[row["id"]] = (row, src, dst)
        except (ValueError, TypeError, KeyError, OSError):
            continue
    return records


def deleted(history, output):
    with _lock:
        return [dict(id=r["id"], name=src.name, prompt=r["params"].get("original_prompt") or r["params"]["prompt"],
                     size=dst.stat().st_size) for r, src, dst in reversed(list(entries(history, output).values()))
                if dst.is_file()]


def change(history, output, ids, action):
    if action not in ("trash", "restore", "purge") or not ids:
        raise HTTPException(400, "请选择作品和操作")
    done, failed = [], []
    with _lock:
        records = entries(history, output)
        for key in dict.fromkeys(ids):
            try:
                if key not in records:
                    raise ValueError("找不到作品")
                _, src, dst = records[key]
                if action == "purge":
                    if src.exists() or not dst.is_file():
                        raise ValueError("只能永久删除回收站内的作品")
                    cache = output / ".covers" / (cache_key(src, dst.stat()) + ".webp")
                    if cache.parent.resolve() == output.resolve() / ".covers":
                        cache.unlink(missing_ok=True)
                    dst.unlink()
                else:
                    source, target = (src, dst) if action == "trash" else (dst, src)
                    if not source.is_file() or target.exists():
                        raise ValueError("源文件不存在或目标位置已有同名文件")
                    target.parent.mkdir(exist_ok=True)
                    source.rename(target)
                done.append(key)
            except (OSError, ValueError) as exc:
                failed.append(dict(id=key, error=str(exc)))
    return dict(done=done, failed=failed)
