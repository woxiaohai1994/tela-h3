import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import resume_concat as rc
from tela_runner import check_encoder_layout, TelaError


class EncoderTests(unittest.TestCase):
    def test_layout(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "encoder")
            header = b'{"x":{"data_offsets":[0,4]}}'
            data = len(header).to_bytes(8, "little") + header + b"abcd"
            p.write_bytes(data)
            check_encoder_layout(p)
            for bad in (data[:-1], data + b"dup", b""):
                p.write_bytes(bad)
                with self.assertRaises(TelaError):
                    check_encoder_layout(p)

    def test_resume(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "encoder")
            expected = b"prefix01234567"
            p.write_bytes(b"prefix012")
            parts = [Path(f"{p}.part{i}") for i in range(8)]
            for i, part in enumerate(parts):
                part.write_bytes(str(i).encode())
            with patch.multiple(rc, TARGET=p, TOTAL=len(expected),
                                SHA256=hashlib.sha256(expected).hexdigest()):
                parts[4].write_bytes(b"x")
                with self.assertRaises(ValueError):
                    rc.main()
                self.assertEqual(p.read_bytes(), b"prefix012")
                parts[4].write_bytes(b"4")
                rc.main()
                self.assertEqual(p.read_bytes(), expected)
                self.assertTrue(all(part.exists() for part in parts))
                rc.main()
