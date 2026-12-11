/**
 * 镜头时间轴。
 *
 * H3 提示词里镜头时长有三种写法，都要读得懂、都能回写：
 *   【镜头 1】 3.5秒                                  （只写时长，起点按顺序累加）
 *   【镜头 1】 0.00–3.50秒                            （写完区间）
 *   [Shot 1] At 00:00.000, for 3.500 seconds.        （H3 官方写法）
 *
 * 编辑规则（和用户要对齐的那条）：改某一个镜头的时长，**其余镜头时长一律不动**，
 * 后面的镜头整体顺延，总时长 = 各镜头时长之和；第一个镜头的起点保持不变。
 *
 * 这个模块只做文本层的事，不碰 DOM：parse → respace → rewrite。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.H3Timeline = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 镜头标记：[Shot 1] / 【镜头 1】
  const SHOT_MARK = /\[Shot[ \t]*(\d+)\]|【镜头[ \t]*(\d+)】/g;
  // H3 官方：At 00:00.000, for 3.500 seconds
  const CUE_H3 = /^[ \t]*:?[ \t]*At[ \t]+(\d{1,2}:\d{2}(?:\.\d{1,3})?)[ \t]*,[ \t]*for[ \t]+(\d+(?:\.\d+)?)[ \t]*seconds?/i;
  // 区间：0.00–3.50秒 / 0:00–0:03.5s
  const CUE_RANGE = /^[ \t]*:?[ \t]*(?:At[ \t]+)?(\d{1,2}:\d{2}(?:\.\d{1,3})?|\d+(?:\.\d+)?)[ \t]*(?:秒|s)?[ \t]*[~～–—至到-][ \t]*(\d{1,2}:\d{2}(?:\.\d{1,3})?|\d+(?:\.\d+)?)[ \t]*(?:秒|s)/i;
  // 只有时长：3.5秒 / 3.5s
  const CUE_SECONDS = /^[ \t]*:?[ \t]*(\d+(?:\.\d+)?)[ \t]*(秒|s)(?![a-z])/i;

  /** 00:03.500 / 3.5 → 毫秒 */
  function toMs(stamp) {
    const value = String(stamp || '').trim();
    if (!value) return null;
    const parts = value.includes(':') ? value.split(':') : ['0', value];
    const [whole, fraction = ''] = parts[1].split('.');
    if (Number(parts[0]) >= 60 || fraction.length > 3) return null;
    const ms = (Number(parts[0]) * 60 + Number(whole)) * 1000 + Number(fraction.padEnd(3, '0'));
    return Number.isFinite(ms) ? ms : null;
  }

  /** 毫秒 → 00:03.500 */
  function stamp(ms) {
    const value = Math.max(0, Math.round(ms));
    const min = Math.floor(value / 60000);
    const sec = (value % 60000) / 1000;
    return String(min).padStart(2, '0') + ':' + sec.toFixed(3).padStart(6, '0');
  }

  /** 3.5 / 3.500 → "3.5"（去掉多余的 0，整数不带小数点） */
  function secondsText(ms) {
    return String(Number((Math.max(0, Math.round(ms)) / 1000).toFixed(3)));
  }

  /** 从镜头标记之后读时长写法；读不到返回 null（这一镜没写时间）。 */
  function readCue(rest) {
    const h3 = CUE_H3.exec(rest);
    if (h3) {
      return {style: 'h3', start: toMs(h3[1]), dur: Math.round(Number(h3[2]) * 1000), len: h3[0].length};
    }
    const range = CUE_RANGE.exec(rest);
    if (range) {
      const from = toMs(range[1]);
      const to = toMs(range[2]);
      if (from != null && to != null && to > from) {
        return {style: 'range', start: from, dur: to - from, len: range[0].length};
      }
    }
    const only = CUE_SECONDS.exec(rest);
    if (only) {
      return {style: 'seconds', start: null, dur: Math.round(Number(only[1]) * 1000), len: only[0].length};
    }
    return null;
  }

  /**
   * 读出所有镜头。只认写在行首的镜头标记——正文里「Use <Picture 1> as the final frame of
   * [Shot 2] at 3 seconds.」这种引用不能当成第 2 镜。
   */
  function parse(text) {
    const value = String(text || '');
    const shots = [];
    SHOT_MARK.lastIndex = 0;
    let match;
    while ((match = SHOT_MARK.exec(value))) {
      const head = value.slice(value.lastIndexOf('\n', match.index - 1) + 1, match.index);
      if (head.replace(/^[ \t]*[-*•][ \t]*/, '').trim()) continue;
      const number = Number(match[1] || match[2]);
      const from = match.index + match[0].length;
      const cue = readCue(value.slice(from));
      shots.push({
        number,
        markStart: match.index,
        markLen: match[0].length,
        markRaw: match[0],
        cueStart: cue ? from : -1,
        cueLen: cue ? cue.len : 0,
        style: cue ? cue.style : null,
        claimed: cue ? (cue.style !== 'seconds' && cue.start != null ? cue.start : null) : null,
        dur: cue ? cue.dur : null,
      });
    }
    return reflow(shots);
  }

  /** 补齐起点：写了区间的按自己写的，只写时长的按前一个镜头顺延。 */
  function reflow(shots) {
    let cursor = shots.find((shot) => shot.claimed != null)?.claimed ?? 0;
    return shots.map((shot) => {
      const start = shot.claimed != null ? shot.claimed : cursor;
      const dur = shot.dur == null ? 0 : shot.dur;
      cursor = start + dur;
      return {...shot, start, end: start + dur};
    });
  }

  /**
   * 改第 number 个镜头的时长：其余时长不动，后面顺延。
   * 返回新的镜头数组（都已补齐 start/end）。
   */
  function respace(shots, number, durationMs) {
    const list = reflow(shots);
    const target = list.findIndex((shot) => shot.number === Number(number));
    if (target < 0 || !(durationMs > 0)) return list;
    const durations = list.map((shot) => shot.end - shot.start);
    durations[target] = Math.round(durationMs);
    const origin = list.length ? list[0].start : 0;
    let cursor = origin;
    return list.map((shot, index) => {
      const start = cursor;
      cursor = start + durations[index];
      return {...shot, start, end: cursor, dur: durations[index]};
    });
  }

  /** 总时长：最后一镜的终点（都从 0 起算时就是各段之和）。 */
  function total(shots) {
    return shots.length ? shots[shots.length - 1].end : 0;
  }

  /** 一镜时长写回文本时的样子：沿用这一镜原本的写法。 */
  function cueText(shot) {
    if (shot.style === 'h3') {
      return ' At ' + stamp(shot.start) + ', for ' + (shot.dur / 1000).toFixed(3) + ' seconds';
    }
    if (shot.style === 'range') {
      return ' ' + (shot.start / 1000).toFixed(2) + '–' + (shot.end / 1000).toFixed(2) + '秒';
    }
    if (shot.style === 'seconds') return ' ' + secondsText(shot.dur) + '秒';
    return null;
  }

  /** 把新的时长写回正文：只动原本就写了时码的那几处，写法保持原样。从后往前替换。 */
  function rewrite(text, shots) {
    const value = String(text || '');
    const edits = shots
      .map((shot) => ({from: shot.cueStart, to: shot.cueStart + shot.cueLen, text: cueText(shot)}))
      .filter((edit) => edit.from >= 0 && edit.text != null)
      .sort((a, b) => b.from - a.from);
    let out = value;
    for (const edit of edits) out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
    return out;
  }

  /**
   * 分镜就是时间线上首尾相接的片段，任何改动之后都重新铺一遍：
   *   · shift=true（删镜）：编号重排 1..N，时间从第一镜起点重新无缝拼上，各镜时长原样保留。
   *   · edited=N（改了第 N 镜的起点）：左边那镜的终点拉到这个起点（左边长度跟着变），
   *     它自己和后面的镜头按各自长度顺延。
   * 文字没变化就返回 null。
   */
  function renumber(text, {shift = true, edited = -1} = {}) {
    const value = String(text || '');
    const shots = parse(value);
    if (!shots.length || !shots.every((shot) => shot.dur > 0)) return null;
    let cursor = shots[0].start || 0;
    // 只在「改时间」时认一条被改过的边界：用户改的那一镜的起点和上一镜接不上。
    let anchored = -1;
    const next = [];
    shots.forEach((shot, index) => {
      let start = cursor;
      if (!shift && anchored < 0 && index > 0 && index === edited && shot.claimed != null &&
          Math.abs(shot.claimed - cursor) > 1) {
        const prev = next[index - 1];
        const pulled = shot.claimed - prev.start;
        // 拉完左边至少还要留 0.2 秒，否则这条边界不成立，按顺延处理。
        if (pulled >= 200) {
          anchored = index;
          prev.end = shot.claimed;
          prev.dur = pulled;
          start = shot.claimed;
        }
      }
      const end = start + shot.dur;
      cursor = end;
      next.push({...shot, number: index + 1, start, end});
    });
    const changed = next.some((shot, index) =>
      shot.number !== shots[index].number ||
      Math.abs(shot.start - shots[index].start) > 1 ||
      Math.abs(shot.end - shots[index].end) > 1);
    if (!changed) return null;
    const edits = [];
    next.forEach((shot, index) => {
      const old = shots[index];
      if (old.number !== shot.number) {
        const mark = old.markRaw.replace(/\d+/, String(shot.number));
        edits.push({from: old.markStart, to: old.markStart + old.markLen, text: mark});
      }
      if (old.cueStart >= 0) {
        edits.push({
          from: old.cueStart,
          to: old.cueStart + old.cueLen,
          text: cueText({...old, ...shot, style: old.style}),
        });
      }
    });
    edits.sort((a, b) => b.from - a.from);
    let out = value;
    for (const edit of edits) out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
    return {text: out, shots: next, total: total(next)};
  }

  return {parse, reflow, respace, rewrite, renumber, total, toMs, stamp, secondsText, cueText};
});
