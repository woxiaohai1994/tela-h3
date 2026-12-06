"""Video edit plan, reference binding and final media regression coverage."""
from pathlib import Path
import shutil
import threading
from unittest.mock import patch
import tempfile
import unittest

import continuation as c
import video_edit as v
import test_continuation_range as media


def edit(op, a, b, **changes):
    p = dict(direction=op, start=a, end=b, engine="ref2va", frames=73,
             keep_length=False, auto_anchor=True, sound="preserve", extend_side="after",
             original_prompt="修改背景", refs=[], bindings={})
    p.update(changes)
    return {**p, **v.plan(100, p)}


class EditPlan(unittest.TestCase):
    def test_edges_and_context(self):
        for op, a, b, context, index in [
            ("before",0,24,[0,48],24), ("after",76,100,[52,100],75)
        ]:
            p = edit(op,a,b)
            self.assertEqual(p["context"],context)
            self.assertEqual(len(p["anchors"]),2)
            self.assertIn(index,[x[1] for x in p["anchors"]])
            self.assertEqual(p["total_frames"],149)
            self.assertEqual(edit(op,a,b,engine="fl2va")["total_frames"],148)

    def test_insert_and_replace(self):
        p = edit("middle",50,50,engine="fl2va")
        self.assertEqual(p["anchors"],[("first_frame",49),("last_frame",50)])
        self.assertEqual(v.tracks(p)[0],[(0,0,50),(1,1,72),(0,50,100)])
        self.assertEqual(edit("middle",50,50,auto_anchor=False)["anchors"],[])
        for a,b,count in [(0,9,2),(2,9,2),(95,100,2),(0,100,2)]:
            p = edit("replace",a,b,keep_length=True)
            self.assertEqual(len(p["anchors"]),count)
            self.assertEqual(p["total_frames"],100)
            self.assertGreaterEqual(p["frames"],b-a)
        self.assertEqual(edit("replace",10,90,frames=22)["total_frames"],42)

    def test_invalid(self):
        for op,a,b in [("whole",0,99),("middle",0,0),("replace",3,3),("after",0,100),
                       ("before",0,73),("replace",0,101)]:
            with self.assertRaises(ValueError):
                edit(op,a,b)
        with self.assertRaises(ValueError):
            edit("replace",2,20,engine="fl2va",keep_length=True)

    def test_stable_tokens_after_system_inputs(self):
        lib = [dict(id=k,kind=k,path=__file__) for k in ("image","video","audio")]
        p = edit("replace",2,20,refs=["video","image","audio"],
                 bindings={"@图9":"image","@视频1":"video","@音频2":"audio"},
                 original_prompt="@图9 @视频1 @音频2")
        items,text = v.references(p,lib)
        self.assertEqual(text,"<Picture 3> <Video 2> <Audio 1>")
        self.assertIn(text,v.instruction(p,text,items))
        p["anchors"]=[]
        self.assertIn("<Picture 1>",v.references(p,lib)[1])
        p["refs"].remove("image")
        with self.assertRaises(ValueError):
            v.references(p,lib)

    def test_middle_replacement_can_omit_source_video(self):
        lib = [dict(id="guide", kind="video", path=__file__)]
        p = edit("replace", 12, 35, keep_length=True, reference_source=False,
                 refs=["guide"], bindings={"@视频1":"guide"}, original_prompt="@视频1")
        items, text = v.references(p, lib)
        self.assertEqual(text, "<Video 1>")
        self.assertNotIn("edited version", v.instruction(p, text, items))
        self.assertEqual(v.tracks(p)[0], [(0,0,12), (1,0,23), (0,35,100)])
        p.update(refs=[], original_prompt="修改背景", auto_anchor=False, anchors=[])
        with self.assertRaisesRegex(ValueError, "至少需要一项素材"):
            v.references(p, [])
        with self.assertRaisesRegex(ValueError, "需要保留左右"):
            edit("replace", 0, 35, reference_source=True)

    def test_long_plan(self):
        for n in (73,361,601,721,1440,10001):
            for budget in v.BATCH_STOPS:
                parts = v.segments(n,budget)
                pos = 0
                for i,x in enumerate(parts):
                    self.assertEqual(x["start"],pos)
                    self.assertLessEqual(x["lo"],pos)
                    self.assertLessEqual(x["end"],x["hi"])
                    self.assertLessEqual(x["hi"],n)
                    self.assertIn(x["frames"],c.RENDER_STOPS)
                    self.assertLessEqual(x["frames"],budget)
                    if i:
                        self.assertTrue(parts[i-1]["lo"] <= x["lo"] < parts[i-1]["hi"])
                    pos=x["end"]
                self.assertEqual(pos,n)

    def test_whole_optional_bookends(self):
        self.assertEqual(edit("whole",0,100)["anchors"],[("first_frame",0),("last_frame",99)])
        self.assertEqual(edit("whole",0,100,auto_anchor=False)["anchors"],[])

    def test_one_sided_selection_fills_missing_reference(self):
        self.assertEqual(edit("replace",0,10)["anchors"],[("first_frame",0),("last_frame",10)])
        self.assertEqual(edit("replace",90,100)["anchors"],[("first_frame",89),("last_frame",99)])
        self.assertEqual(edit("replace",0,10,auto_anchor=False)["anchors"],[])
        self.assertEqual(edit("replace",0,10,engine="fl2va")["anchors"],[("last_frame",10)])

    def test_shared_cuts_follow_new_duration(self):
        p = edit("replace",20,60,frames=22,cuts=[0,20,60,80,100])
        self.assertEqual(v.output_cuts(p),[0,20,42,62,82])
        p = edit("middle",50,50,frames=22,cuts=[0,30,70,100])
        self.assertEqual(v.output_cuts(p),[0,30,50,72,92,122])
        with self.assertRaises(ValueError):
            v.output_cuts(dict(p,cuts=[0,70,30,100]))

    def test_audio_alignment(self):
        self.assertEqual(v.tracks(edit("before",0,24))[1][1:3],[(None,0,49),(0,0,24)])
        self.assertEqual(v.tracks(edit("after",76,100))[1][1:3],[(0,76,100),(None,0,49)])
        self.assertEqual(v.tracks(edit("whole",0,100,frames=124,extend_side="before"))[1][1],(None,0,24))
        self.assertEqual(v.tracks(edit("middle",30,30,sound="mute"))[1],[])
        video,sound = v.tracks(edit("replace",5,25,sound="generate"))
        self.assertEqual(video,sound)


@unittest.skipUnless(shutil.which(media.binary("ffmpeg")), "requires FFmpeg")
class FinalMedia(unittest.TestCase):
    def test_long_movie_uses_each_source_frame_once(self):
        helper = media.Splice()
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            src = folder/"source.mp4"
            levels = [40 if (i//7)%2 else 190 for i in range(721)]
            helper.make(src,levels,440)
            p = edit("whole",0,100,keep_length=True)
            p.update(end=721,segment_budget=345,size=[64,64],seed=1,lora="none",
                     family="nvfp4",fidelity="fast",audio="none")
            p.update(v.plan(721,p))
            calls=[]
            def generate(prompt,refs,**kw):
                calls.append(len(refs))
                shutil.copyfile(refs[0],kw["out_path"])
                return v.tr.RenderResult(ok=True)
            with patch.object(v.tr,"OUTPUT_DIR",folder), patch.object(v.tr,"run_ref2va",generate):
                result=v.render(src,p,[],lambda *args:None,threading.Event())
            self.assertEqual(calls,[1,2,2])
            self.assertEqual(c.inspect(result.out_path),c.inspect(src))
            self.assertEqual([x>100 for x in helper.levels(result.out_path)],[x>100 for x in levels])

    def test_sound_and_single_frame_edits(self):
        helper = media.Splice()
        with tempfile.TemporaryDirectory() as tmp:
            source, raw = (Path(tmp)/x for x in ("source.mp4","raw.mp4"))
            helper.make(source,[30]*100,440)
            helper.make(raw,[190]*73,880)
            for i,(op,a,b,sound,keep) in enumerate([
                ("whole",0,100,"mute",False),("before",0,24,"preserve",False),
                ("replace",1,2,"generate",True),("middle",99,99,"preserve",False)
            ]):
                p = edit(op,a,b,sound=sound,keep_length=keep)
                out = Path(tmp)/f"{i}.mp4"
                c.assemble(source,c.inspect(source),raw,c.inspect(raw),*v.tracks(p),out)
                result = c.inspect(out)
                self.assertEqual(result.frames,p["total_frames"])
                self.assertEqual(result.audio,sound!="mute")
                levels=helper.levels(out)
                self.assertGreater(levels[a],130)
                if a:
                    self.assertLess(levels[a-1],80)
                if b<100:
                    self.assertLess(levels[a+p["added"]],80)
