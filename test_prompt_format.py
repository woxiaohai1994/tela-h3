import unittest

from prompt_format import compile_prompt
from tela_runner import expand_refs_selected


class StudioPromptTests(unittest.TestCase):
    def test_text_and_keyframe(self):
        for mode in ("t2v", "fl2va"):
            text = compile_prompt("雨夜街道\n【环境声】雨声\n【配乐】无", mode, [])
            self.assertIn("integrated_multimodal_description:\n[Shot 1] 雨夜街道", text)
            self.assertIn("overall_soundscape:\n雨声", text)
            self.assertNotIn("subject_definitions", text)

    def test_mixed_references(self):
        assets = [dict(id="a", kind="image", tag="@图1"),
                  dict(id="b", kind="image", tag="@图10"),
                  dict(id="c", kind="audio", tag="@音频2")]
        text = expand_refs_selected("@图1遇见@图10，播放@音频2", assets, ["b","c","a"])
        result = compile_prompt(text, "ref2va", ["image","audio","image"])
        self.assertIn("<Picture 2>遇见<Picture 1>，播放<Audio 1>", result)
        self.assertEqual(result.count("detailed_description:"), 1)

    def test_history_sections(self):
        result = compile_prompt("【主体】红车\n【概述】行驶\n【保留要求】颜色\n【画面】【镜头1】启动\n【镜头2】【对白】出发【对白结束】", "ref2va", ["image"])
        self.assertEqual(result.count("[Shot 1]"), 1)
        self.assertIn("[Shot 2]<d>出发</d>", result)
        self.assertIn("retention_analysis:\n颜色", result)
