"""扩写链路的结构测试：不联网，按模式检查官方首行/段落/素材清单。

跑法：.venv/Scripts/python.exe test_prompt_modes.py
"""
from __future__ import annotations

import base64
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("TELA_LLM_API_KEY", "test-key")

import prompt_ai as ai  # noqa: E402

FAILED = []


def check(name, cond, detail=""):
    if cond:
        print("  ok   " + name)
    else:
        print("  FAIL " + name + (" | " + detail if detail else ""))
        FAILED.append(name)


BASE_OK = ("integrated_multimodal_description: [Shot 1] Live-action, cinematic, a medium shot frames a girl.\n"
           "[Shot 2] At 00:03.000, the camera cuts to a wide shot of the same girl.\n\n"
           "overall_soundscape: Soft wind.\n\n"
           "non_diegetic_music: N/A")

REF_OK = ("subject_definitions:\n<Subject 1> is the string light in <Picture 1>, warm bulbs.\n\n"
          "summary:\n[reference generation] A girl looks at <Subject 1>.\n\n"
          "retention_analysis:\n<Picture 1> ([Shot 1]): fully_preserved - exact bulbs and color.\n\n"
          "detailed_description:\n[Shot 1] Live-action, the girl looks up at <Subject 1> from <Picture 1>.\n\n"
          "overall_soundscape: Room tone.\n\n"
          "non_diegetic_music: N/A")

REF_BAD = "summary:\n[reference generation] missing sections on purpose.\n"


def stub(responses):
    """按调用顺序返回预置文本；记录每次的 system / user。"""
    calls = []

    def fake_chat(messages, cfg, **kw):
        calls.append(messages)
        if not responses:
            raise AssertionError("没预料到还会再调一次模型")
        return responses.pop(0), {}

    def fake_native(system, parts, cfg, **kw):
        calls.append(parts)
        if not responses:
            raise AssertionError("没预料到还会再调一次模型")
        return responses.pop(0), {}

    ai._chat = fake_chat
    ai._native_chat = fake_native
    return calls


def run_mode(mode, refs, keyframes, response, seconds=6.0):
    calls = stub([response])
    out = ai.expand("女孩抬头看着灯串", mode=mode, seconds=seconds, size=[1280, 704],
                    refs=refs, keyframes=keyframes, auto_mode=False)
    return out, calls[0]


print("== 模式首行与规范注入 ==")
CASES = [
    ("t2v", [], {"first": False, "last": False}, "T2VA"),
    ("i2va", [], {"first": True, "last": False}, "I2VA"),
    ("fl2va", [], {"first": True, "last": True}, "FL2VA"),
    ("l2va", [], {"first": False, "last": True}, "L2VA"),
]
for mode, refs, kf, name in CASES:
    out, msgs = run_mode(mode, refs, kf, BASE_OK)
    system = msgs[0]["content"]
    user = msgs[1]["content"]
    check(name + " 用官方 base 规范", "Video Prompt Writing Guide (T2VA / I2VA / FL2VA / L2VA)" in system)
    check(name + " 运行块声明模式", "Prompt mode: " + name in system)
    check(name + " 三段齐全", out["sections"] == ["integrated_multimodal_description",
                                                 "overall_soundscape", "non_diegetic_music"],
          str(out["sections"]))
    if mode == "t2v":
        check("T2VA 不加首行", not out["text"].startswith("How the reference"))
    if mode == "i2va":
        check("I2VA 首行原句", out["text"].startswith(
            "For the target video, at 0.00 seconds into the target video, "
            "<Picture 1> (from [Shot 1]) is fully referenced."), out["text"][:80])
    if mode in ("fl2va", "l2va"):
        head = out["text"].splitlines()[0]
        # 官方原句：FL2VA 写 Picture N (from Shot N)，L2VA 写 <Picture 1> (from [Shot N])
        want = "(from Shot 2)" if mode == "fl2va" else "(from [Shot 2])"
        check(name + " 首行按最后一个镜头校准", want in head, head)
        check(name + " 首行带两位小数时长", "6.00-second mark" in head, head)
        check(name + " 首行后空一行", out["text"].splitlines()[1].strip() == "")
    check(name + " 素材清单在 user 里", "Reference assets" in user)

print("== 首行被吃掉的老问题 ==")
out, _ = run_mode("fl2va", [], {"first": True, "last": True},
                  "How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns "
                  "with the 0.00-second mark of the target video; Picture 2 (from Shot N) aligns with the "
                  "N.SS-second mark of the target video.\n\n" + BASE_OK)
check("原文首行保留并校准", out["text"].startswith("How the reference pictures align") and
      "(from Shot 2)" in out["text"].splitlines()[0], out["text"][:120])

print("== Ref2VA 六段与素材结构 ==")
refs = [
    {"kind": "image", "tag": "@图1", "role": "产品", "retention": "fully_preserved",
     "shots": [1], "note": "锁定外观与颜色"},
    {"kind": "video", "tag": "@视频1", "role": "氛围参考", "retention": "weak_reference",
     "shots": [], "note": ""},
]
out, msgs = run_mode("ref2va", refs, {"first": False, "last": False}, REF_OK)
system, user = msgs[0]["content"], msgs[1]["content"]
check("Ref2VA 用官方 ref 规范", "Full-Reference Mode Rewrite Output Format Guide" in system)
check("Ref2VA 六段齐全", len(out["sections"]) == 6, str(out["sections"]))
check("素材带角色/保留方式/镜号/备注",
      "role=产品" in user and "retention=fully_preserved" in user and "[Shot 1]" in user and "锁定外观与颜色" in user, user)
check("视频素材标成 <Video 1>", "<Video 1>" in user and "@视频1" in user, user)
check("禁止编造参考内容写进规范块", "Do not describe what they look like" in system)
check("漏 appears in 的行被补回",
      ai._fix_retention("<Picture 1> ([Shot 1]): fully_preserved - x.") ==
      "<Picture 1> (appears in [Shot 1]): fully_preserved - x.",
      ai._fix_retention("<Picture 1> ([Shot 1]): fully_preserved - x."))
check("合规的 retention 行改不动",
      ai._fix_retention("<Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - x.") ==
      "<Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - x.")
check("写成 (in [Shot 1]) 也补对",
      ai._fix_retention("<Subject 1> (in [Shot 1]): partially_preserved - x.") ==
      "<Subject 1> (appears in [Shot 1]): partially_preserved - x.",
      ai._fix_retention("<Subject 1> (in [Shot 1]): partially_preserved - x."))
check("正文里的括号不动", ai._fix_retention("The girl (from [Shot 1]) looks up.") ==
      "The girl (from [Shot 1]) looks up.")

print("== 不合格就返修一次 ==")
calls = stub([REF_BAD, REF_OK])
out = ai.expand("灯串", mode="ref2va", seconds=6, size=[1280, 704], refs=refs, auto_mode=False)
check("触发一次返修", len(calls) == 2, str(len(calls)))
check("返修后完整", out["complete"], str(out["sections"]))
check("返修提示指出缺段", "missing sections" in calls[1][1]["content"], calls[1][1]["content"][-200:])

print("== 模式推导 ==")
check("两张关键帧 = FL2VA", ai.infer_mode({"first": True, "last": True}, []) == "fl2va")
check("只有首帧 = I2VA", ai.infer_mode({"first": True, "last": False}, []) == "i2va")
check("只有尾帧 = L2VA", ai.infer_mode({"first": False, "last": True}, []) == "l2va")
check("有参考素材 = Ref2VA", ai.infer_mode({}, [{"kind": "image"}]) == "ref2va")
check("什么都没有 = T2VA", ai.infer_mode({}, []) == "t2v")

print("== 自动换模式（只在 1~2 张纯图时） ==")


def stub_router(guess):
    """分类调用回 JSON；扩写调用按送的规范回对应格式，避免把返修也带出来。"""
    state = {"guess": guess}

    def fake_chat(messages, cfg, **kw):
        system = messages[0]["content"]
        if "You choose the H3 prompt mode" in system:
            return state["guess"], {}
        if "Full-Reference Mode Rewrite Output Format Guide" in system:
            return REF_OK, {}
        return BASE_OK, {}

    def fake_native(system, parts, cfg, **kw):
        if "Full-Reference Mode Rewrite Output Format Guide" in system:
            return REF_OK, {}
        return BASE_OK, {}

    ai._chat = fake_chat
    ai._native_chat = fake_native


one_image = [{"kind": "image", "tag": "@图1"}]
two_images = [{"kind": "image", "tag": "@图1"}, {"kind": "image", "tag": "@图2"}]

stub_router('{"mode":"i2va","confidence":0.9,"reason":"这张图是起点"}')
out = ai.expand("从这张图开始往后演", mode="ref2va", seconds=6, size=[1280, 704],
                refs=one_image, auto_mode=True)
check("一张图 → 自动改按 I2VA", out["mode"] == "i2va" and out["switched_from"] == "ref2va", str(out["mode"]))
check("返回换模式原因", bool(out["switch_reason"]))
check("换模式后首行也是 I2VA 的", out["text"].startswith("For the target video, at 0.00 seconds"))

stub_router('{"mode":"fl2va","confidence":0.9,"reason":"两张图是前后状态"}')
out = ai.expand("从站着到坐下", mode="ref2va", seconds=6, size=[1280, 704],
                refs=two_images, auto_mode=True)
check("两张图 → 自动改按 FL2VA", out["mode"] == "fl2va")
check("换模式后首行是 FL2VA 的", out["text"].startswith("How the reference pictures align"))

stub_router('{"mode":"fl2va","confidence":0.5,"reason":"不确定"}')
out = ai.expand("组合使用", mode="ref2va", seconds=6, size=[1280, 704],
                refs=two_images, auto_mode=True)
check("置信不够就听用户的", out["mode"] == "ref2va" and not out["switched_from"], str(out["mode"]))

stub_router('{"mode":"i2va","confidence":0.95,"reason":"像首帧"}')
out = ai.expand("组合使用", mode="ref2va", seconds=6, size=[1280, 704],
                refs=two_images, auto_mode=True)
check("图片张数不匹配就不换", out["mode"] == "ref2va", str(out["mode"]))

stub_router('not json at all')
out = ai.expand("组合使用", mode="ref2va", seconds=6, size=[1280, 704],
                refs=two_images, auto_mode=True)
check("分类器胡说就当没建议", out["mode"] == "ref2va", str(out["mode"]))

print("== 镜头时间的官方写法 ==")
check("03.00 → 00:03.000", ai._mmss("03.00") == "00:03.000", ai._mmss("03.00"))
check("3.5 → 00:03.500", ai._mmss("3.5") == "00:03.500", ai._mmss("3.5"))
check("1:03.5 → 01:03.500", ai._mmss("1:03.5") == "01:03.500", ai._mmss("1:03.5"))
raw_bad = "integrated_multimodal_description: [Shot 1] a. [Shot 2] At 03.00, the camera cuts to b."
check("机械补时间格式", "At 00:03.000," in ai._fix_cut_times(raw_bad), ai._fix_cut_times(raw_bad))
good = "integrated_multimodal_description: [Shot 1] opening. [Shot 2] At 00:03.000, the camera cuts to b."
check("00:03.000 合格", ai._time_defects(good, 6) == [], str(ai._time_defects(good, 6)))
bad_fmt = "integrated_multimodal_description: [Shot 1] a. [Shot 2] At 03.00, the camera cuts to b."
check("03.00 不合格", any("MM:SS.mmm" in x for x in ai._time_defects(bad_fmt, 6)))
late = "integrated_multimodal_description: [Shot 1] a. [Shot 2] At 00:09.000, the camera cuts to b."
check("超出时长不合格", any("outside" in x for x in ai._time_defects(late, 6)))
unordered = ("integrated_multimodal_description: [Shot 1] a. [Shot 2] At 00:04.000, x. "
             "[Shot 3] At 00:03.000, y.")
check("时间必须递增", any("increase" in x for x in ai._time_defects(unordered, 6)))
loose = "detailed_description:\nThe camera reaches the eaves of the porch at 06.000, revealing the roof."
check("正文里的 at 06.000 也归一", "at 00:06.000," in ai._fix_cut_times(loose), ai._fix_cut_times(loose))
aligned = "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\nbody"
check("不改官方首句的 0.00 seconds", "at 0.00 seconds into" in ai._fix_cut_times(aligned),
      ai._fix_cut_times(aligned).splitlines()[0])

print("== 规范文件缺失必须报错 ==")
ai._spec_cache.clear()
old = ai.SPEC_DIR
ai.SPEC_DIR = old / "nope"
try:
    ai.spec("base")
    check("缺文件报错", False)
except ai.ExpandError as exc:
    check("缺文件报错并给出路径", "base-en.txt" in str(exc), str(exc))
finally:
    ai.SPEC_DIR = old
    ai._spec_cache.clear()

print("== 素材必须真的进模型，不许静默降级 ==")
seen = []
root = Path(__file__).resolve().parent
IMG = str(root / "example-cat.jpg")
media_dir = tempfile.TemporaryDirectory()
VID = str(Path(media_dir.name) / "reference.mp4")
subprocess.run([shutil.which("ffmpeg") or str(root / "bin/bin/ffmpeg.exe"),
                "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24",
                "-t", "1", "-c:v", "libx264", VID], check=True)


def fake_native_reject(system, parts, cfg, **kw):
    seen.append((system, parts))
    raise ai.ExpandError("扩写接口返回 400：invalid media payload")


def fake_native_ok(system, parts, cfg, **kw):
    seen.append((system, parts))
    return REF_OK, {}


def fake_chat_ok(messages, cfg, **kw):
    seen.append((None, messages))
    return REF_OK, {}


ai._chat = fake_chat_ok
ai._native_chat = fake_native_reject
try:
    ai.expand("灯串亮着", mode="ref2va", seconds=6, size=[1280, 704], auto_mode=False,
              refs=[{"kind": "image", "label": "<Picture 1>", "path": IMG}])
    check("素材送不进去时直接报错", False)
except ai.ExpandError as exc:
    check("素材送不进去时报错并保留原因", "400" in str(exc) or "media" in str(exc), str(exc)[:120])
    check("报错前只请求了一次，没有退回纯文本", len(seen) == 1, str(len(seen)))

seen.clear()
ai._native_chat = fake_native_ok
out = ai.expand("灯串亮着", mode="ref2va", seconds=6, size=[1280, 704], auto_mode=False,
                refs=[{"kind": "image", "label": "<Picture 1>", "path": IMG}])
parts = seen[0][1]
check("带素材走原生通道", out["transport"] == "native" and out["media_sent"] == {"image": 1},
      str(out["media_sent"]))
media = [p for p in parts if isinstance(p, dict) and p.get("type") == "media"]
check("图以 inline_data 发出", bool(media) and media[0]["mime"] == "image/jpeg", str(media[:1]))
check("图是压缩后的 jpeg", len(media[0]["base64"]) < 400_000, str(len(media[0]["base64"])))

seen.clear()
out = ai.expand("照着视频的运镜，做一段太空场景", mode="ref2va", seconds=6, size=[1280, 704],
                auto_mode=False, refs=[{"kind": "video", "label": "<Video 1>", "path": VID}])
parts = seen[0][1]
vparts = [p for p in parts if isinstance(p, dict) and p.get("type") == "media"]
check("视频也进模型", out["media_sent"] == {"video": 1}, str(out["media_sent"]))
check("视频压成 mp4 再发", bool(vparts) and vparts[0]["mime"] == "video/mp4", str(vparts[:1]))
check("视频压到 3MB 以内", len(vparts[0]["base64"]) < 4_000_000, str(len(vparts[0]["base64"])))
check("规范里写明视频可看", "For an attached video" in seen[0][0])

seen.clear()
ai._native_chat = fake_native_ok
ai._chat = fake_chat_ok
out = ai.expand("纯文本的雨夜便利店", mode="t2v", seconds=6, size=[1280, 704], auto_mode=False)
check("没素材时仍是纯文本",
      isinstance(seen[0][1][1]["content"], str) and out["images_sent"] == 0,
      str(type(seen[0][1])))
check("没素材时不走原生通道", out["transport"] == "chat", out["transport"])

print("== 转码环境不可用时退回原片 ==")
old_run = ai._run
ai._run = lambda cmd: (False, "rc=5 无输出")
try:
    part, why = ai._video_part(VID)
    check("视频转码失败退回原片", bool(part) and part["mime"] == "video/mp4" and "original" in why, why)
    check("原片走 base64 inline", bool(part) and base64.b64decode(part["base64"], validate=True) == Path(VID).read_bytes())
    ap, awhy = ai._audio_part("uploads/aud_test.m4a")
    check("音频转码失败也有兜底", (ap is None) or ap["mime"].startswith("audio/") or "original" in awhy,
          str(awhy))
finally:
    ai._run = old_run
    media_dir.cleanup()
check("mime 按扩展名推断", ai._mime_of("x.mov") == "video/quicktime" and ai._mime_of("x.mp3") == "audio/mpeg")

print()
if FAILED:
    print("失败 %d 项：" % len(FAILED) + ", ".join(FAILED))
    sys.exit(1)
print("全部通过")
