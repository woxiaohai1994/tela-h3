"""Contract and decoded media tests for edit_version 2."""

import json
import shutil
import tempfile
import unittest
from array import array
from pathlib import Path
from threading import Event
from unittest.mock import patch

import native_edit as edit
from test_continuation_range import binary, Splice as _Media

ffmpeg = _Media.ffmpeg
del _Media
V = json.loads((Path(__file__).parent / "docs/video-port/vectors.json").read_text())
INDEX = dict(
    frames=list(range(0, 8000000, 40000)),
    duration=8000000,
    width=144,
    height=32,
    version="source",
)


def request(case):
    return dict(
        direction=case["direction"],
        start=case["a"],
        end=case["b"],
        insert=case.get("insert", False),
        reference=case["reference"],
        engine="fl2va" if case["hardFrames"] else "ref2va",
        frames=V["generated"]["frames"],
        original_prompt="保持连续",
        refs=[],
        bindings={},
        version="source",
        family="nvfp4",
        lora="turbo4",
        seed=1,
        fidelity="fast",
        audio="none",
    )


class Native(unittest.TestCase):
    ffmpeg = ffmpeg

    def test_contract(self):
        for case in V["cases"]:
            with self.subTest(case=case["id"]):
                p = request(case)
                edit.prepare(INDEX, p, [])
                self.assertEqual([[i, k] for k, i in p["anchors"]], case["guides"])
                self.assertEqual([p["skipFirst"], p["skipLast"]], case["skip"])
                self.assertEqual(p["total_frames"], case["outputFrames"])
                self.assertEqual(p["output_cuts"][-1], case["outputFrames"])

    def test_invalid(self):
        p = request(V["cases"][4])
        for change in [
            dict(version="changed"),
            dict(start=-1),
            dict(end=201),
            dict(insert=False),
            dict(reference="video"),
            dict(frames=2),
            dict(cuts=[0, 1, 1, 200]),
            dict(refs=["missing"]),
            dict(locations=["missing"]),
        ]:
            with self.assertRaises(ValueError):
                edit.prepare(INDEX, {**p, **change}, [])
        with self.assertRaises(ValueError):
            edit.prepare(INDEX, request(V["cases"][-2]), [], dict(min=3))

    def test_direction_and_short_sources(self):
        p = request(V["cases"][0])
        p.update(frames=39, original_prompt="【镜头1】开始\n【镜头2】结束")
        edit.prepare(INDEX, p, [])
        self.assertIn("final frame of [Shot 2] at 1.58 seconds", p["prompt"])
        for n in (1, 2, 3):
            index = dict(INDEX, frames=INDEX["frames"][:n], duration=n * 40000)
            for d in ("before", "after", "replace"):
                edit.prepare(
                    index,
                    dict(
                        p,
                        direction=d,
                        start=0,
                        end=n,
                        reference="video",
                        engine="ref2va",
                    ),
                    [],
                )
            if n == 1:
                with self.assertRaises(ValueError):
                    edit.prepare(
                        index,
                        dict(p, direction="middle", start=1, end=1, insert=True),
                        [],
                    )

    @unittest.skipUnless(
        shutil.which(binary("ffmpeg")) and shutil.which(binary("ffprobe")),
        "FFmpeg required",
    )
    def test_variable_rate_silent_nonzero_origin(self):
        with tempfile.TemporaryDirectory() as tmp:
            base, src, raw, out = [
                Path(tmp) / name
                for name in ("base.mp4", "src.mp4", "raw.mp4", "out.mp4")
            ]
            self.movie(base, 10, 0, False)
            self.movie(raw, 5, 256, False)
            self.ffmpeg(
                "-i",
                base,
                "-vf",
                "settb=1/25,setpts=PTS+50+floor(N/2)",
                "-enc_time_base",
                "1:25",
                "-fps_mode",
                "passthrough",
                "-video_track_timescale",
                12800,
                "-bsf:v",
                "setts=duration=512",
                "-bf",
                0,
                src,
            )
            index = edit.probe(src)
            self.assertEqual(index["frames"][:4], [0, 40000, 120000, 160000])
            p = dict(
                request(V["cases"][5]),
                version=index["version"],
                start=2,
                end=6,
                frames=39,
            )
            edit.prepare(index, p, [])
            edit.assemble(src, index, raw, edit.probe(raw), p, out)
            self.assertEqual(self.numbers(out), [0, 1, 257, 258, 259, 6, 7, 8, 9])
            self.assertFalse(edit.probe(out)["audio"])
            self.assertEqual(p["output_cuts"], [0, 2, 5, 9])

    def movie(self, path, count, offset, sound):
        # Nine binary stripes encode source identity and frame number, robust to H.264.
        raw = b"".join(
            b"".join(
                bytes([235 if (i + offset) >> bit & 1 else 16]) * 16 for bit in range(9)
            )
            * 32
            for i in range(count)
        )
        audio = (
            [
                "-f",
                "lavfi",
                "-i",
                "aevalsrc=0.1*sin(2*PI*(300+100*floor(t))*t):s=48000:d=8",
                "-c:a",
                "aac",
            ]
            if sound
            else []
        )
        self.ffmpeg(
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-s",
            "144x32",
            "-r",
            25,
            "-i",
            "-",
            *audio,
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            path,
            data=raw
        )

    def numbers(self, path):
        raw = self.ffmpeg(
            "-i",
            path,
            "-an",
            "-vf",
            "scale=9:1",
            "-fps_mode",
            "passthrough",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "-",
        )
        return [
            sum((x > 128) << j for j, x in enumerate(raw[i : i + 9]))
            for i in range(0, len(raw), 9)
        ]

    @unittest.skipUnless(
        shutil.which(binary("ffmpeg")) and shutil.which(binary("ffprobe")),
        "FFmpeg required",
    )
    def test_media(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            edit.tr, "OUTPUT_DIR", Path(tmp)
        ):
            src, raw = Path(tmp) / "src.mp4", Path(tmp) / "raw.mp4"
            self.movie(src, 200, 0, True)
            self.movie(raw, 125, 256, False)
            version = edit.version(src)

            def fake(prompt, *args, **kw):
                if args:
                    self.assertTrue(all(Path(x).is_file() for x in args[0]))
                else:
                    self.assertEqual(
                        {
                            k: self.numbers(kw[k])[0]
                            for k in ("first_frame", "last_frame")
                            if k in kw
                        },
                        {role: i for i, role in case["guides"]},
                    )
                shutil.copyfile(raw, kw["out_path"])
                return edit.tr.RenderResult(ok=True)

            with patch.object(edit.tr, "run_fl2va_keyframes", fake), patch.object(
                edit.tr, "run_ref2va", fake
            ):
                for case in V["cases"]:
                    with self.subTest(case=case["id"]):
                        p = dict(request(case), version=version)
                        result = edit.render(src, p, [], lambda _: None, Event())
                        a, b = case["a"], case["b"]
                        first, last = case["skip"]
                        generated = list(range(256 + first, 381 - last))
                        expected = list(range(a)) + generated + list(range(b, 200))
                        self.assertEqual(self.numbers(result.out_path), expected)
                        self.assertEqual(edit.version(src), version)
                        self.assertEqual(p["duration_us"], len(expected) * 40000)
                        pcm = array(
                            "h",
                            self.ffmpeg(
                                "-i",
                                result.out_path,
                                "-vn",
                                "-ac",
                                1,
                                "-ar",
                                48000,
                                "-f",
                                "s16le",
                                "-",
                            ),
                        )
                        self.assertLess(abs(len(pcm) - 1920 * len(expected)), 1025)
                        pad = max(0, len(generated) - (b - a))
                        lo = (
                            a
                            if p["direction"] == "before"
                            else a + len(generated) - pad
                        )
                        for i in range(len(expected)):
                            block = pcm[i * 1920 + 480 : i * 1920 + 1440]
                            peak = max(map(abs, block))
                            self.assertEqual(
                                peak > 200,
                                not lo <= i < lo + pad,
                                (case["id"], i, peak),
                            )
                            if peak > 200:
                                delta = len(generated) - (b - a)
                                original = (
                                    i
                                    if i < a
                                    else (
                                        i - delta
                                        if i >= a + len(generated)
                                        or p["direction"] == "before"
                                        else i
                                    )
                                )
                                cycles = sum(
                                    x <= 0 < y for x, y in zip(block, block[1:])
                                )
                                self.assertLessEqual(
                                    abs(cycles - (6 + 2 * (original // 25))),
                                    1,
                                    (case["id"], i),
                                )

    @unittest.skipUnless(
        shutil.which(binary("ffmpeg")) and shutil.which(binary("ffprobe")),
        "FFmpeg required",
    )
    def test_cancel_and_storage_failure_never_publish(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            edit.tr, "OUTPUT_DIR", Path(tmp)
        ):
            src = Path(tmp) / "src.mp4"
            self.movie(src, 3, 0, False)
            p = dict(request(V["cases"][0]), version=edit.version(src))
            cancel = Event()
            cancel.set()
            with patch.object(edit.tr, "run_fl2va_keyframes") as run:
                self.assertFalse(edit.render(src, p, [], lambda _: None, cancel).ok)
                run.assert_not_called()
            cancel.clear()

            def fake(prompt, **kw):
                shutil.copyfile(src, kw["out_path"])
                return edit.tr.RenderResult(ok=True)

            with patch.object(edit.tr, "run_fl2va_keyframes", fake), patch.object(
                edit, "assemble", side_effect=OSError("disk full")
            ):
                with self.assertRaises(OSError):
                    edit.render(src, p, [], lambda _: None, cancel)
            self.assertEqual(list(Path(tmp).iterdir()), [src])


if __name__ == "__main__":
    unittest.main()
