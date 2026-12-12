/** 提示词模式的纯逻辑测试：node test_prompt_mode.js */
const PM = require("./ui/prompt-mode.js");

let bad = 0;
const check = (name, cond, detail) => {
  if (cond) console.log("  ok   " + name);
  else { console.log("  FAIL " + name + (detail ? " | " + detail : "")); bad++; }
};
const state = (o) => ({ frameMode: false, refs: [], first: null, last: null, ...o });
const kinds = (map) => (id) => map[id] || "image";

console.log("== 模式推导 ==");
check("空 = t2v", PM.modeOf(state({})) === "t2v");
check("一张参考 = ref2va", PM.modeOf(state({ refs: ["a"] })) === "ref2va");
check("只首帧 = i2va", PM.modeOf(state({ frameMode: true, first: "a" })) === "i2va");
check("只尾帧 = l2va", PM.modeOf(state({ frameMode: true, last: "a" })) === "l2va");
check("首尾都有 = fl2va", PM.modeOf(state({ frameMode: true, first: "a", last: "b" })) === "fl2va");
check("首尾帧空槽 = t2v", PM.modeOf(state({ frameMode: true })) === "t2v");

console.log("== 搬到关键帧 ==");
const two = state({ refs: ["a", "b"] });
const toFrames = PM.retarget("fl2va", two, kinds({ a: "image", b: "image" }));
check("两张图 → 首/尾", toFrames.frameMode === true && toFrames.first === "a" && toFrames.last === "b"
  && toFrames.refs.length === 0, JSON.stringify(toFrames));
const toI = PM.retarget("i2va", state({ refs: ["a"] }), kinds({ a: "image" }));
check("一张图 → 首帧", toI.frameMode === true && toI.first === "a" && toI.last === null);
check("一张图不能当首尾", PM.retarget("fl2va", state({ refs: ["a"] }), kinds({ a: "image" })) === null);
check("有视频就不许换关键帧",
  PM.retarget("fl2va", state({ refs: ["a", "v"] }), kinds({ a: "image", v: "video" })) === null);
check("三张图不能换关键帧",
  PM.retarget("fl2va", state({ refs: ["a", "b", "c"] }), kinds({ a: "image", b: "image", c: "image" })) === null);

console.log("== 搬回参考 ==");
const back = PM.retarget("ref2va", state({ frameMode: true, first: "a", last: "b" }), kinds({}));
check("首/尾 → 参考（顺序不变）", back.frameMode === false && back.refs.join(",") === "a,b"
  && back.first === null && back.last === null, JSON.stringify(back));
const backOne = PM.retarget("ref2va", state({ frameMode: true, last: "a" }), kinds({}));
check("只有尾帧 → 一张参考", backOne.refs.join(",") === "a");
check("已在参考模式不重复搬", PM.retarget("ref2va", state({ refs: ["a"] }), kinds({})) === null);

console.log("== 名称/引擎 ==");
check("名称", PM.label("i2va") === "图生视频" && PM.label("ref2va") === "全能参考");
check("引擎映射", PM.engine("i2va") === "fl2va" && PM.engine("l2va") === "fl2va"
  && PM.engine("ref2va") === "ref2va" && PM.engine("t2v") === "t2v");
check("别名", PM.normalize("T2VA") === "t2v" && PM.normalize("Ref2VA") === "ref2va");

console.log();
if (bad) { console.log("失败 " + bad + " 项"); process.exit(1); }
console.log("全部通过");
