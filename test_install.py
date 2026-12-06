import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

import hardware as hw
import install


class SetupTests(unittest.TestCase):
    def test_gpu(self):
        for cc, mb, expected in [('8.6', 24576, 'int4'), ('8.9', 24576, 'int4'),
                                 ('12.0', 8192, 'int4'), ('12.0', 16384, 'nvfp4')]:
            self.assertEqual(hw.recommend(dict(cc=cc, mb=mb)), expected)
        self.assertEqual(hw.budget(8192), '8gb')
        self.assertEqual(hw.quant('nvfp4', 'high'), 'nvfp4a8')

    def test_catalog(self):
        files = install.plan(hw.FAMILIES, hw.MODES, hw.ADAPTERS)
        self.assertCountEqual(files, hw.LOCK)
        for item in hw.LOCK.values():
            self.assertEqual(len(bytes.fromhex(item['sha256'])), 32)
            urls = install.model_urls(item, 'modelscope')
            self.assertEqual('modelscope.cn' in urls[0], bool(item['modelscope']))
        with self.assertRaises(ValueError):
            install.plan(['int4'], ['fl2va'], ['pika_ref2va'])

    def test_reference_only_install(self):
        files = install.plan(["nvfp4"], ["ref2va"], ["turbo4_ref2va", "turbo8_ref2va"])
        weights = [f for f in files if f.startswith("loras/")]
        self.assertEqual(len(weights), 2)
        for f in weights:
            self.assertIn("_ref2v_turbo_", f)
            self.assertEqual(hw.LOCK[f]["repo"], "lightx2v/Minimax-h3-Turbo")

    def test_failed_checksum_and_resume(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'model'
            target.write_bytes(b'old')
            part = target.with_suffix('.part')
            digest = hashlib.sha256(b'new').hexdigest()

            def corrupt(cmd):
                part.write_bytes(b'bad')
                return SimpleNamespace(returncode=0)

            with patch.object(install.subprocess, 'run', corrupt), self.assertRaises(RuntimeError):
                install.fetch(target, 3, digest, ['https://a/model'])
            self.assertEqual(target.read_bytes(), b'old')
            part.write_bytes(b'n')

            def resume(cmd):
                self.assertIn('--continue-at', cmd)
                if cmd[-1].startswith('https://b/'):
                    part.write_bytes(part.read_bytes() + b'ew')
                    return SimpleNamespace(returncode=0)
                return SimpleNamespace(returncode=22)

            with patch.object(install.subprocess, 'run', resume):
                install.fetch(target, 3, digest, ['https://a/model', 'https://b/model'])
            self.assertEqual(target.read_bytes(), b'new')
            install.fetch(target, 3, digest, [], offline=True)
