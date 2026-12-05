import json
import tempfile
import unittest
from pathlib import Path

from work_library import change, deleted


class LibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.output = self.root / "output"
        self.output.mkdir()
        self.history = self.root / "history.jsonl"
        records = []
        for name, folder in (("a",self.output),("b",self.output),("outside",self.root)):
            path = folder / (name + ".mp4")
            path.write_bytes(name.encode())
            records.append(dict(id=name, params=dict(prompt=name),
                                result=dict(path=str(path),name=path.name)))
        self.history.write_text("\n".join(map(json.dumps,records)),encoding="utf8")

    def change(self, action, *ids):
        return change(self.history,self.output,ids,action)

    def test_batch_restore_and_purge(self):
        self.assertEqual(self.change("trash","a","b","a")["done"],["a","b"])
        self.assertEqual(len(deleted(self.history,self.output)),2)
        self.assertEqual(self.change("restore","b")["done"],["b"])
        self.assertEqual((self.output/"b.mp4").read_bytes(),b"b")
        self.assertEqual(self.change("purge","a")["done"],["a"])
        self.assertFalse(deleted(self.history,self.output))
        self.assertTrue(self.history.exists())

    def test_limits_and_collision(self):
        self.assertFalse(self.change("trash","outside","../a")["done"])
        self.assertFalse(self.change("purge","a")["done"])
        self.change("trash","a")
        (self.output/"a.mp4").write_bytes(b"new")
        self.assertFalse(self.change("restore","a")["done"])
        self.assertEqual((self.output/"a.mp4").read_bytes(),b"new")
        self.assertEqual((self.root/"outside.mp4").read_bytes(),b"outside")
