/**
 * MiniMax H3 官方词表（照抄，不自己造词）。
 *
 * 来源：AI生图系统里随技能打包的官方规范
 *   services/agent/bundled-skills/minimax-h3/h3-prompt-writing/references/base-en.txt
 *   §4.3 Camera Motion: Motion Type + Amplitude + Speed
 *
 * 那段规范只有英文；这里给每个词条配一个中文名和规范里那句解释，
 * 用来在芯片上显示中文、悬停时给出官方原文。英文原词一个字母都不改，读回不受影响。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.H3Vocabulary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Motion type 一行一词，顺序与规范表格一致。
  const motions = [
    {en: 'Zoom In', zh: '变焦推近', desc: '焦距变化，机身不动'},
    {en: 'Zoom Out', zh: '变焦拉远', desc: '焦距变化，机身不动'},
    {en: 'Push In', zh: '前推', desc: '机身向前移动'},
    {en: 'Pull Out', zh: '后拉', desc: '机身向后移动'},
    {en: 'Pan Left', zh: '左摇', desc: '机身不动，镜头向左转'},
    {en: 'Pan Right', zh: '右摇', desc: '机身不动，镜头向右转'},
    {en: 'Truck Left', zh: '左移', desc: '机身水平向左平移'},
    {en: 'Truck Right', zh: '右移', desc: '机身水平向右平移'},
    {en: 'Tilt Up', zh: '上摇', desc: '机身不动，镜头向上转'},
    {en: 'Tilt Down', zh: '下摇', desc: '机身不动，镜头向下转'},
    {en: 'Pedestal Up', zh: '升高', desc: '整机向上移动'},
    {en: 'Pedestal Down', zh: '降低', desc: '整机向下移动'},
    {en: 'Arc Shot', zh: '环绕', desc: '围绕主体走弧线'},
    {en: 'Tracking Shot', zh: '跟拍', desc: '跟随移动中的主体'},
    {en: 'Static Shot', zh: '固定', desc: '机位与镜头都不动'},
    {en: 'Shake Slightly', zh: '轻微晃动', desc: '轻微手持晃动'},
    {en: 'Shake Strongly', zh: '剧烈晃动', desc: '剧烈晃动'},
    {en: 'POV', zh: '主观视角', desc: '主体的视角'},
    {en: 'Roll Clockwise', zh: '顺时针滚转', desc: '镜头绕光轴顺时针滚转'},
    {en: 'Roll Counterclockwise', zh: '逆时针滚转', desc: '镜头绕光轴逆时针滚转'},
  ];

  // 规范里可用幅度只有 small / large（中幅度省略不写），速度只有 slow / fast（常速省略）。
  const amplitudes = [
    {en: 'small', zh: '小幅度'},
    {en: 'large', zh: '大幅度'},
    {en: 'medium', zh: '中幅度'},
    {en: 'smart', zh: '智能幅度'},
  ];
  const speeds = [
    {en: 'slow', zh: '慢速'},
    {en: 'fast', zh: '快速'},
    {en: 'normal', zh: '常速'},
  ];
  const officialAmplitude = ['small', 'large'];
  const officialSpeed = ['slow', 'fast'];

  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 长的排前面：「Pedestal Up」不能让「POV」先切走。
  const motionSource = motions
    .map((m) => escapeRe(m.en))
    .sort((a, b) => b.length - a.length)
    .join('|');
  const amplitudeSource = amplitudes.map((a) => a.en).join('|');
  const speedSource = speeds.map((s) => s.en).join('|');
  // 官方写法是「Motion Type with xxx amplitude at xxx speed」，三段都可省。
  const pattern =
    '(?:' + motionSource + ')' +
    '(?:[ \\t]+with[ \\t]+(?:' + amplitudeSource + ')[ \\t]+amplitude)?' +
    '(?:[ \\t]+at[ \\t]+(?:' + speedSource + ')[ \\t]+speed)?';

  function findMotion(en) {
    const value = String(en || '').toLowerCase();
    return motions.find((m) => value === m.en.toLowerCase()) || null;
  }

  /** 英文原词 → {motion, amplitude, speed, zh}；认不出返回 null。 */
  function parse(raw) {
    const value = String(raw || '');
    const motion = motions
      .filter((m) => value.toLowerCase().startsWith(m.en.toLowerCase()))
      .sort((a, b) => b.en.length - a.en.length)[0];
    if (!motion) return null;
    const amp = new RegExp('with[ \\t]+(' + amplitudeSource + ')[ \\t]+amplitude', 'i').exec(value);
    const speed = new RegExp('at[ \\t]+(' + speedSource + ')[ \\t]+speed', 'i').exec(value);
    const amplitudeKey = amp ? amp[1].toLowerCase() : '';
    const speedKey = speed ? speed[1].toLowerCase() : '';
    return {
      motion,
      amplitudeKey,
      speedKey,
      amplitude: amplitudes.find((a) => a.en === amplitudeKey) || null,
      speed: speeds.find((s) => s.en === speedKey) || null,
      zh: [motion.zh, ...(amplitudeKey ? [amplitudes.find((a) => a.en === amplitudeKey)?.zh] : []),
        ...(speedKey ? [speeds.find((s) => s.en === speedKey)?.zh] : [])]
        .filter(Boolean)
        .join(' · '),
    };
  }

  /** 芯片上显示的字：中文名，参数按官方顺序挂在后面。 */
  function label(raw) {
    const hit = parse(raw);
    return hit ? hit.zh : String(raw || '');
  }

  /** 悬停提示：官方英文原词 + 规范里的解释；漂移词顺手点一句。 */
  function tip(raw) {
    const hit = parse(raw);
    if (!hit) return String(raw || '');
    const lines = [hit.motion.en + ' — ' + hit.motion.zh, hit.motion.desc];
    const offbeat = [];
    if (hit.amplitudeKey && !officialAmplitude.includes(hit.amplitudeKey)) offbeat.push('幅度');
    if (hit.speedKey && !officialSpeed.includes(hit.speedKey)) offbeat.push('速度');
    if (offbeat.length) lines.push('规范里只有 small / large 幅度、slow / fast 速度；这一处用了非官方的' + offbeat.join('、') + '词。');
    return lines.join('\n');
  }

  return {motions, amplitudes, speeds, pattern, parse, label, tip, findMotion};
});
