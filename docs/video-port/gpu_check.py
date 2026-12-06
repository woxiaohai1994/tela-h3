"""Explicit local GPU smoke test. Only synthetic media is used."""

import json
import sys
import tempfile
from pathlib import Path
from threading import Event

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
import native_edit as edit


def main():
    with tempfile.TemporaryDirectory() as tmp:
        edit.tr.OUTPUT_DIR = Path(tmp)
        source = Path(tmp) / "source.mp4"
        edit.c._tool(
            "ffmpeg",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x360:rate=25:duration=8",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=8",
            "-g",
            150,
            "-c:v",
            "libx264",
            source,
        )
        index = edit.probe(source)
        for direction, a, b, insert in [
            ("before", 0, 0, False),
            ("after", 200, 200, False),
            ("middle", 100, 100, True),
            ("middle", 80, 120, False),
            ("replace", 50, 100, False),
        ]:
            video = direction == "replace"
            p = dict(
                version=index["version"],
                direction=direction,
                start=a,
                end=b,
                insert=insert,
                reference="video" if video else "image",
                engine="ref2va" if video else "fl2va",
                frames=39,
                seed=42,
                family="nvfp4",
                lora="turbo4",
                fidelity="fast",
                audio="none",
                refs=[],
                bindings={},
                original_prompt="Continue the moving colored geometric test pattern smoothly.",
            )
            result = edit.render(source, p, [], print, Event())
            if not result.ok:
                raise RuntimeError(result.error)
            assert edit.version(source) == index["version"]
            print(
                json.dumps(
                    {
                        k: p[k]
                        for k in [
                            "direction",
                            "insert",
                            "anchors",
                            "duration_us",
                            "output_cuts",
                        ]
                    }
                )
            )


if __name__ == "__main__":
    main()
