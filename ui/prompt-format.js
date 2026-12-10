/**
 * 提示词格式映射层。
 *
 * 同一份中文六段稿，按目标模型映射成不同的提示词格式：
 *   h3        —— MiniMax H3（本地引擎，英文段落键 + <Picture 1> + [Shot 1] + At 00:00.000）
 *   seedance2.0 / 2.5 —— 即梦 Seedance（中文正文 + @图像1，2.5 带 0.01 秒精度时码）
 *   native    —— 通用文本（保留 @图1 标签原样）
 *
 * 结构解析与编译核心来自主站 public/js/shared/video-prompt-structure.js。
 */
(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports
      ? require('./port/video-prompt-structure')
      : root.VideoPromptStructure,
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PromptFormat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (structure) {
  'use strict';

  const formats = [
    {
      id: 'h3',
      label: 'MiniMax H3',
      short: 'H3',
      note: '六段英文键名，素材 <Picture 1>，镜头带 At 00:00.000 时码',
    },
    {
      id: 'seedance2.5',
      label: '即梦 Seedance 2.5',
      short: '即梦 2.5',
      note: '中文六段，素材 @图像1，镜头按 0.00–2.50秒 记时',
    },
    {
      id: 'seedance2.0',
      label: '即梦 Seedance 2.0',
      short: '即梦 2.0',
      note: '中文六段，素材 @图像1，镜头按秒记时',
    },
    {
      id: 'native',
      label: '通用文本',
      short: '通用',
      note: '不映射段落，素材保持 @图1 原样',
    },
  ];
  const byId = new Map(formats.map((item) => [item.id, item]));

  // Tela 的草稿用【主体】【保留要求】【画面】【环境声】【配乐】，主站结构模块认的是
  // 【主体定义】【概述】【参考保留】【画面与声音】【整体声音】【背景音乐】。
  // 映射前先统一段落名，英文文档（扩写稿）的 key 也一并归到同一套。
  const canonical = [
    ['subject_definitions', ['主体定义', '主体', 'subject_definitions']],
    ['summary', ['概述', '剧情概述', 'summary']],
    ['reference_retention', ['参考保留', '保留要求', '保留说明', 'reference_retention', 'retention_analysis']],
    ['integrated_multimodal_description',
      ['画面与声音', '画面与动作', '画面', '详细描述', 'detailed_description', 'integrated_multimodal_description']],
    ['overall_soundscape', ['整体声音', '环境声', '声音', 'overall_soundscape', 'diegetic_sound']],
    ['non_diegetic_music', ['背景音乐', '配乐', 'non_diegetic_music']],
  ];
  const title = {
    subject_definitions: '【主体定义】',
    summary: '【概述】',
    reference_retention: '【参考保留】',
    integrated_multimodal_description: '【画面与声音】',
    overall_soundscape: '【整体声音】',
    non_diegetic_music: '【背景音乐】',
  };
  const aliasKey = new Map();
  for (const [key, names] of canonical) {
    for (const name of names) aliasKey.set(name.toLowerCase(), key);
  }
  const aliases = [...aliasKey.keys()].sort((a, b) => b.length - a.length);
  const headerRe = new RegExp(
    '^([ \\t]*)(?:【(' + aliases.join('|') + ')】|(' + aliases.filter((n) => /^[a-z_]+$/.test(n)).join('|') +
      ')[ \\t]*:)[ \\t]*(.*)$',
    'iu',
  );

  function canonicalize(text) {
    return String(text || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => {
        const match = headerRe.exec(line);
        if (!match) return line;
        const key = aliasKey.get((match[2] || match[3] || '').toLowerCase());
        if (!key) return line;
        return match[1] + title[key] + (match[4] ? ' ' + match[4].trim() : '');
      })
      .join('\n');
  }

  const labels = {
    h3: { image: 'Picture', video: 'Video', audio: 'Audio', wrap: (name, n) => `<${name} ${n}>` },
    seedance: {
      image: '图像', video: '视频', audio: '音频',
      wrap: (name, n) => `@${name}${n}`,
    },
    native: { image: '图', video: '视频', audio: '音频', wrap: (name, n) => `@${name}${n}` },
  };

  function family(format) {
    if (format === 'h3') return 'h3';
    if (/^seedance2\.[05]$/.test(format)) return 'seedance';
    return 'native';
  }

  /** 目标模型 → 提示词格式。模型能力变化时只改这里。 */
  function formatFor(provider, model, mode) {
    const name = String(provider || '').toLowerCase();
    const value = String(model || '').toLowerCase();
    if (/minimax|h3|tela/.test(name) || /minimax-h3|fl2va|ref2va|t2v/.test(value)) return 'h3';
    if (name === 'jimeng' || /seedance/.test(value)) {
      const hit = value.match(/seedance-?(2\.[05])/);
      return hit ? 'seedance' + hit[1] : 'seedance2.5';
    }
    if (mode === 't2v' || !mode) return 'h3';
    return 'h3';
  }

  function referenceSlots(refs, format) {
    const style = labels[family(format)];
    const counts = { image: 0, video: 0, audio: 0 };
    return (refs || []).map((ref) => {
      const kind = ref.kind || 'image';
      counts[kind] += 1;
      const name = style[kind] || style.image;
      return {
        imageItemId: String(ref.id ?? ref.imageItemId ?? ''),
        kind,
        name: ref.name || '',
        label: style.wrap(name, counts[kind]),
        ordinal: counts[kind],
      };
    });
  }

  function toText(nodes, slotById, format = 'h3') {
    const style = labels[family(format)];
    return (nodes || [])
      .map((node) => {
        if (node.type === 'text') return node.text;
        const slot = slotById.get(String(node.imageItemId));
        if (slot) return slot.label;
        // 草稿里写了 @图2 但素材已经不在时，仍然按序号保留占位，避免提示词悄悄少一块。
        const pending = structure.pendingReference(node.imageItemId);
        const ordinal = Number((String(node.imageItemId).match(/(\d+)$/) || [])[1]) || 1;
        const kind = pending?.kind || node.mediaKind || 'image';
        return style.wrap(style[kind] || style.image, ordinal);
      })
      .join('');
  }

  /**
   * 把中文六段稿映射成目标格式的提示词。
   * 返回值里的 text 是最终可提交/可复制的文本；sections 是逐段的中文正文。
   */
  function compile(draft, refs, format = 'h3') {
    const original = String(draft || '').replace(/\r\n/g, '\n');
    const text = canonicalize(original);
    const supported = structure.supported(format);
    const slots = referenceSlots(refs, format);
    const slotById = new Map(slots.map((slot) => [slot.imageItemId, slot]));
    const nodes = structure.bindMediaReferences([{ type: 'text', text }], slots);
    const sections = structure
      .split(nodes)
      .filter((part) => part.key)
      .map((part) => ({ key: part.key, text: toText(part.nodes, slotById, format).trim() }));
    const structured = structure.isStructured(nodes);
    if (!supported || !structured) {
      return { format, structured, text: (format === 'native' ? original : text).trim(), sections, issue: '' };
    }
    const timing = structure.shotTimes(nodes);
    const issue = structure.precisionIssue(timing, format) || timing.issue || '';
    const prepared = issue ? null : structure.prepare(nodes, slots, format, timing);
    if (!prepared) {
      return { format, structured, text: (format === 'native' ? original : text).trim(), sections, issue };
    }
    let output = structure.render(toText(prepared, slotById, format), format);
    return { format, structured, text: output.trim(), sections, issue: '' };
  }

  /** 只做结构切分，用于可视化面板逐段展示。 */
  function parse(draft, refs, format = 'h3') {
    return compile(draft, refs, format);
  }

  return { formats, formatFor, compile, parse, referenceSlots, family, byId };
});
