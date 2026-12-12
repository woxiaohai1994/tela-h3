/**
 * 提示词模式：用户放好素材就行，模式由槽位推导，不用他理解 T2VA / Ref2VA 这些词。
 *
 * 官方五种写法，引擎只有三种：
 *   t2v   → 文生视频
 *   i2va  → 图生视频（只给首帧，引擎按 fl2va 跑）
 *   fl2va → 首尾帧
 *   l2va  → 只给尾帧（引擎按 fl2va 跑）
 *   ref2va→ 全能参考
 *
 * 这里的 retarget 只算「素材该搬到哪个槽位」，不改任何界面状态：
 * 扩写建议换模式时，app.js 拿结果去落状态，并记下来让用户能换回去。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TelaPromptMode = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LABELS = { t2v: "文生视频", i2va: "图生视频", fl2va: "首尾帧", l2va: "尾帧", ref2va: "全能参考" };
  const ENGINE = { t2v: "t2v", i2va: "fl2va", fl2va: "fl2va", l2va: "fl2va", ref2va: "ref2va" };
  const ALIASES = { t2va: "t2v", i2v: "i2va", fl2v: "fl2va", l2v: "l2va", ref2v: "ref2va", ref: "ref2va" };

  const normalize = (mode) => {
    const value = String(mode || "").trim().toLowerCase();
    return ALIASES[value] || value;
  };
  const label = (mode) => LABELS[normalize(mode)] || "";
  const engine = (mode) => ENGINE[normalize(mode)] || "t2v";

  /** 当前状态该按哪种写法扩写。 */
  function modeOf(state) {
    const s = state || {};
    const refs = s.refs || [];
    if (s.frameMode) {
      if (s.first && s.last) return "fl2va";
      if (s.first) return "i2va";
      if (s.last) return "l2va";
      return "t2v";
    }
    return refs.length ? "ref2va" : "t2v";
  }

  /**
   * 要把当前素材改成 target 模式，各槽位应该放什么；改不了返回 null。
   * kindOf(id) 可选，用来确认「首尾帧只接受图片」；不给就只看数量。
   */
  function retarget(target, state, kindOf) {
    const s = state || {};
    const mode = normalize(target);
    const refs = [...(s.refs || [])];
    const kind = typeof kindOf === "function" ? kindOf : () => "image";
    const allImages = refs.every((id) => kind(id) === "image");

    if (mode === "fl2va" || mode === "i2va") {
      const need = mode === "i2va" ? 1 : 2;
      if (refs.length !== need || !allImages) return null;
      return {
        frameMode: true,
        refs: [],
        first: refs[0],
        last: mode === "fl2va" ? refs[1] : null,
      };
    }
    if (mode === "ref2va") {
      if (!s.frameMode) return null;
      const kept = [s.first, s.last].filter(Boolean);
      if (!kept.length) return null;
      return { frameMode: false, refs: kept, first: null, last: null };
    }
    return null;
  }

  /** 能否从这个状态切到 target（数量、类型都对得上）。 */
  function canRetarget(target, state, kindOf) {
    return Boolean(retarget(target, state, kindOf));
  }

  return { LABELS, ENGINE, normalize, label, engine, modeOf, retarget, canRetarget };
});
