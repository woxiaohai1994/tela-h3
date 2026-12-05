"""Local model servers only. Never follow redirects, terminate processes or delete files."""
import http.client
import json
import os


def request(port, path, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=0.25)
    try:
        try:
            conn.connect()
        except TimeoutError as exc:
            raise ConnectionRefusedError() from exc
        conn.sock.settimeout(3)
        conn.request("GET" if body is None else "POST", path,
                     None if body is None else json.dumps(body),
                     {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        raw = response.read(4_194_305)
        if len(raw) > 4_194_304:
            raise ValueError("response too large")
        return json.loads(raw) if raw else {}
    finally:
        conn.close()


def ports():
    for app, defaults in (("ComfyUI", "8188,8000"), ("Ollama", "11434"), ("LM Studio", "1234")):
        for value in os.getenv("TELA_" + app.upper().replace(" ", "_") + "_PORTS", defaults).split(","):
            if value.strip().isdigit() and 0 < int(value) <= 65535:
                yield app, int(value)


def inventory(call=request, targets=None):
    rows = []
    for app, port in ports() if targets is None else targets:
        row = dict(app=app, port=port, state="offline", models=[])
        rows.append(row)
        try:
            if app == "ComfyUI":
                q = call(port, "/queue")
                if not isinstance(q, dict) or not all(isinstance(q.get(k), list) for k in ("queue_running","queue_pending")):
                    row["state"] = "unknown"
                    continue
                row["state"] = "busy" if q["queue_running"] or q["queue_pending"] else "available"
                try:
                    models = call(port, "/tela/local-models")["models"]
                    if isinstance(models, list) and all(isinstance(m, str) for m in models):
                        row.update(models=models, detailed=True)
                except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
                    pass
                continue
            path = "/api/ps" if app == "Ollama" else "/api/v1/models"
            models = call(port, path)["models"]
            if not isinstance(models, list):
                raise ValueError()
            if app == "Ollama":
                for m in models:
                    if m.get("size_vram") == 0:
                        continue
                    name = m.get("name") or m["model"]
                    row["models"].append(name)
                    row.setdefault("details", []).append(name + (f' · {m["size_vram"]/2**30:.1f} GiB 显存'
                        if isinstance(m.get("size_vram"), int) else " · 显存未知"))
            else:
                row["models"] = [i["id"] for m in models for i in m["loaded_instances"]]
            if not all(isinstance(m, str) and m for m in row["models"]):
                raise ValueError()
            row["state"] = "available"
        except ConnectionRefusedError:
            pass
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError):
            row["state"] = "unknown"
    return rows


def release(rows, allowed, call=request):
    """Return a status and whether another attempt is needed."""
    sent, wait = [], []
    if any(row["state"] == "busy" for row in rows):
        return "ComfyUI 有运行中或待处理的任务", True
    for row in rows:
        app, port = row["app"], row["port"]
        label = f"{app} {port}"
        if row["state"] != "available":
            continue
        try:
            if app == "ComfyUI":
                q = call(port, "/queue")
                if q["queue_running"] != [] or q["queue_pending"] != []:
                    wait.append(label + " 有任务")
                    continue
                if not allowed():
                    return "等待显卡空闲", True
                call(port, "/free", {"unload_models": True, "free_memory": True})
                sent.append(label)
            else:
                for name in row["models"]:
                    if not allowed():
                        return "等待显卡空闲", True
                    if app == "Ollama":
                        # Empty request with zero keep-alive expires the runner.
                        call(port, "/api/generate", {"model": name, "keep_alive": 0, "stream": False})
                    elif app == "LM Studio":
                        call(port, "/api/v1/models/unload", {"instance_id": name})
                    sent.append(label + " " + name)
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
            wait.append(label + " 卸载请求失败")
    if wait:
        return "、".join(wait), True
    return ("已请求释放 " + "、".join(sent) if sent else "未发现可卸载的模型"), False
