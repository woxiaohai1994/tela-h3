"""Frame-level splice regression tests. Only generation is substituted."""
from array import array
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

import continuation as c
import tela_runner as tr


class RangePlan(unittest.TestCase):
    def test_adjacent_and_replacement(self):
        self.assertEqual(c.plan(100, 171, 1, 1), c.plan(100, 171, 1, 1, 1))
        self.assertEqual(c.plan(100, 95, 1, 1, 9), (3, 5))
        self.assertEqual(c.plan(100, 112, 1, 1, 9), (20, 22))
        with self.assertRaises(ValueError):
            c.plan(100, 100, 1, 1, 9)

    def test_native_stops_and_shared_anchors(self):
        self.assertEqual(c.RENDER_STOPS, tuple(range(5, 601, 17)))
        for n in c.RENDER_STOPS:
            self.assertEqual(c.plan(100, 100+n, 2), (n, n))
            self.assertEqual(c.plan(100, 100+n-1, 1), (n-1, n))
            self.assertEqual(c.plan(100, 100+n-2, 1, 1), (n-2, n))

    def test_invalid_boundaries_or_length(self):
        for args in [(10, 10, 1, 5, 4), (10, 10, 1, 1, 10),
                     (10, 10, 1, None, 3), (10, 2, 1, 1, 9),
                     (10, 10, 2, 1, 9), (700, 700, 1, 1, 699)]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                c.plan(*args)


def binary(name):
    return str(tr.TELA_EXE.parent / (name + ".exe")) if os.name == "nt" else name


@unittest.skipUnless(all(shutil.which(binary(n)) for n in ("ffmpeg", "ffprobe")), "requires FFmpeg")
class Splice(unittest.TestCase):
    def ffmpeg(self, *args, data=None):
        return subprocess.run([binary("ffmpeg"), "-v", "error", *map(str, args)], input=data,
                              stdout=subprocess.PIPE, check=True, timeout=30).stdout

    def make(self, path, levels, hz):
        audio = ["-f", "lavfi", "-i", f"sine=frequency={hz}:sample_rate=48000",
                 "-t", str(len(levels) / 24), "-c:a", "aac"] if hz else []
        self.ffmpeg("-f", "rawvideo", "-pix_fmt", "gray", "-s", "64x64", "-r", 24, "-i", "-",
                    *audio, "-c:v", "libx264", "-crf", 10, "-pix_fmt", "yuv420p", path,
                    data=b"".join(bytes([level]) * 4096 for level in levels))

    def levels(self, path):
        return list(self.ffmpeg("-i", path, "-an", "-vf", "scale=1:1", "-pix_fmt", "gray",
                                "-f", "rawvideo", "-"))

    def check_edit(self, split, resume, count, audio):
        with tempfile.TemporaryDirectory() as tmp, patch.object(tr, "OUTPUT_DIR", Path(tmp)):
            source = Path(tmp) / "original.mp4"
            levels = [25 + 9*i for i in range(16)]
            self.make(source, levels, 440 if audio else None)
            original = source.read_bytes()
            total = len(levels) - (resume - split) + count

            generated = [175 + 3*i for i in range(count)]

            def generate(prompt, **kw):
                self.assertEqual(kw["frames"], count + 2)
                self.assertAlmostEqual(self.levels(kw["first_frame"])[0], levels[split-1], delta=3)
                self.assertAlmostEqual(self.levels(kw["last_frame"])[0], levels[resume], delta=3)
                # Distinct endpoints expose any accidentally repeated anchor.
                self.make(kw["out_path"], [5] + generated + [250], 880 if audio else None)
                return tr.RenderResult(ok=True, out_path=kw["out_path"])

            with patch.object(tr, "run_fl2va_keyframes", side_effect=generate):
                result = c.render(source, len(levels), total, 1, "middle", "", lambda _: None,
                                  split=split, resume=resume, cancel_flag=threading.Event())
            self.assertNotEqual(Path(result.out_path), source)
            self.assertEqual(source.read_bytes(), original)
            expected = levels[:split] + generated + levels[resume:]
            actual = self.levels(result.out_path)
            self.assertEqual(len(actual), total)
            for got, want in zip(actual, expected):
                self.assertAlmostEqual(got, want, delta=3)
            self.assertEqual(c.inspect(result.out_path).audio, audio)
            if audio:
                samples = array("h", self.ffmpeg("-i", result.out_path, "-vn", "-ac", 1, "-ar", 48000,
                                                 "-f", "s16le", "-"))
                self.assertLess(abs(len(samples) - total*2000), 1024)
                for frame, hz in [(0,440), (split + count//2,880), (split + count,440)]:
                    part = samples[frame*2000+200:frame*2000+1800]
                    crossings = sum(a <= 0 < b for a,b in zip(part, part[1:]))
                    self.assertAlmostEqual(crossings*30, hz, delta=55)

    def test_native_length_first_to_tenth(self):
        self.check_edit(1, 9, 20, True)

    def test_shorten_through_last_anchor(self):
        self.check_edit(3, 15, 3, True)

    def test_lengthen_silent(self):
        self.check_edit(4, 6, 20, False)

    def test_adjacent(self):
        self.check_edit(5, 5, 20, True)

    def test_shortest_native_stop_between_first_and_last(self):
        self.check_edit(1, 15, 3, True)

    def test_edge_splices_keep_every_non_anchor_frame(self):
        for direction, overlap in (("before", 0), ("after", 0), ("before", 2), ("after", 2)):
            with (self.subTest(direction=direction, overlap=overlap), tempfile.TemporaryDirectory() as tmp,
                  patch.object(tr, "OUTPUT_DIR", Path(tmp))):
                source = Path(tmp) / "original.mp4"
                original = [30, 50, 70, 90, 110]
                generated = [130, 150, 170, 190, 210]
                self.make(source, original, None)
                untouched = source.read_bytes()

                def generate(prompt, **kw):
                    self.assertEqual(kw["frames"], 5)
                    self.make(kw["out_path"], generated, None)
                    return tr.RenderResult(ok=True, out_path=kw["out_path"])

                with patch.object(tr, "run_fl2va_keyframes", side_effect=generate):
                    result = c.render(source, 5, 9 - overlap, 1, direction, "", lambda _: None, overlap=overlap,
                                      cancel_flag=threading.Event())
                self.assertEqual(source.read_bytes(), untouched)
                expected = (generated[:-1] + original[overlap:] if direction == "before"
                            else original[:5 - overlap] + generated[1:])
                actual = self.levels(result.out_path)
                self.assertEqual(len(actual), len(expected))
                for got, want in zip(actual, expected):
                    self.assertAlmostEqual(got, want, delta=3)
