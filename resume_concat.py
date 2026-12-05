"""安全续接指定版本的 H3 文本编码器。保留分片，验证后才替换主文件。"""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile

TARGET = Path(__file__).resolve().parent / "models/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors"
# https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/text_encoders
TOTAL = 27141342152
SHA256 = "bc2ced0fbea64757fa9acddccfc0b3f4819d1dcf1da6c124d690d368be283923"


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(8388608), b""):
            h.update(block)
    return h.hexdigest()


def main():
    size = TARGET.stat().st_size
    if size == TOTAL and digest(TARGET) == SHA256:
        print("文件已通过官方 SHA-256 校验，无需续接。")
        return
    parts = [Path(f"{TARGET}.part{i}") for i in range(8)]
    prefix = TOTAL - sum(p.stat().st_size for p in parts)
    if not 0 <= prefix <= size:
        raise ValueError("主文件前缀或分片不完整")
    if shutil.disk_usage(TARGET.parent).free < TOTAL:
        raise OSError("安全拼接需要额外 27.15 GB 空闲空间")
    with tempfile.NamedTemporaryFile(dir=TARGET.parent, delete=False) as out:
        tmp = Path(out.name)
    try:
        with tmp.open("wb") as out, TARGET.open("rb") as src:
            while prefix:
                block = src.read(min(prefix, 8388608))
                if not block:
                    raise EOFError("主文件前缀不完整")
                out.write(block)
                prefix -= len(block)
            for part in parts:
                with part.open("rb") as src:
                    shutil.copyfileobj(src, out, 8388608)
        if tmp.stat().st_size != TOTAL or digest(tmp) != SHA256:
            raise ValueError("校验失败，主文件和分片均保留")
        os.replace(tmp, TARGET)
        print("拼接成功，已通过官方 SHA-256 校验。分片已保留。")
    finally:
        tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
