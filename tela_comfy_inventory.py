"""Optional, read-only ComfyUI integration for the local Tela workstation."""
from aiohttp import web
from comfy import model_management
from server import PromptServer

NODE_CLASS_MAPPINGS = {}


@PromptServer.instance.routes.get("/tela/local-models")
async def local_models(request):
    if request.remote not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
        raise web.HTTPForbidden()
    models = []
    for patcher in model_management.loaded_models():
        device = str(getattr(patcher, "load_device", "未知设备"))
        label = type(patcher.model).__name__ + " · " + device
        try:
            label += f" · 已加载权重约 {patcher.loaded_size()/2**30:.2f} GiB"
        except (AttributeError, TypeError, RuntimeError):
            pass
        models.append(label)
    return web.json_response({"models": models})
