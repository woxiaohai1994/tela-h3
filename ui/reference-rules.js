/**
 * 素材使用规则：把「这条素材在片子里干什么」写进参考保留段。
 *
 * 词表和写法都不在本文件里自造，直接取主站（AI生图系统）那份：
 *   - 保留方式：VideoPromptStructure.retentionOptions(kind) / retentionLabels
 *       图片、视频 → 完整保留 / 部分保留 / 特征迁移 / 弱参考
 *       音频      → 完整沿用 / 部分沿用 / 参考 / 弱参考
 *   - 参考角色：ReferencePreparation.roleGroups（常用 / 人物 / 镜头与画面 / 细节与设计）
 *   - 写法：中文原稿 @图1（[镜头 1]）：角色 · 完整保留 - 说明
 *           英文扩写稿 <Subject 1> (appears in [Shot 1]): fully_preserved - ...
 *
 * 同一份规则两种写法都能读、都能写：悬停卡片、正文、扩写稿按素材身份对齐同一条规则。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReferenceRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const structure = () => root.VideoPromptStructure || null;
  const preparation = () => root.ReferencePreparation || null;

  // 参考保留段的标题：中文模板和 H3 英文稿各一种。
  const sectionTitles = ['参考保留', '保留说明', 'reference_retention', 'retention_analysis'];
  const nextTitles = ['画面与声音', '画面', '详细描述', 'integrated_multimodal_description',
    'detailed_description', '整体声音', '环境声', 'overall_soundscape', '背景音乐', '配乐',
    'non_diegetic_music', 'subject_definitions', 'summary', '概述', '主体定义', '主体'];

  const headerLine = new RegExp(
    '^[ \\t]*(?:【(' + sectionTitles.join('|') + ')】|(' + sectionTitles.join('|') + ')[ \\t]*:)[ \\t]*(.*)$',
    'iu',
  );
  const anyHeaderLine = /^[ \t]*(?:【[^】\n]{1,12}】|[a-z_]{3,40}[ \t]*:)/u;

  /** 规则行的开头：素材 @图1 / 主体 【主体 1】 / H3 的 <Subject 1> <Picture 1>… */
  const ownerPattern = new RegExp(
    '^[ \\t]*(?:[-*•][ \\t]*)?(@?(?:图|图像|视频|音频)[ \\t]*\\d+|【主体[ \\t]*\\d+】|主体[ \\t]*\\d+' +
    '|<(?:Subject|Picture|Video|Audio)[ \\t]+\\d+>)',
    'iu',
  );
  const shotRe = /\[Shot[ \t]*(\d+)\]|【?镜头[ \t]*(\d+)】?/giu;

  const mediaKindOf = (name) => {
    const value = String(name || '').toLowerCase();
    if (value === '视频' || value === 'video') return '视频';
    if (value === '音频' || value === 'audio') return '音频';
    return '图';
  };

  /** 规则行的 owner 归一成一把钥匙：图1 / 视频1 / 音频1 / 主体1（中英混写都能对上）。 */
  function ownerKey(token) {
    const raw = String(token || '').replace(/^[\s\-*•]+/, '').trim();
    const media = /^@?(图|图像|视频|音频)\s*(\d+)$/u.exec(raw);
    if (media) return mediaKindOf(media[1]) + media[2];
    const subject = /^(?:【主体\s*(\d+)】|主体\s*(\d+))$/u.exec(raw);
    if (subject) return '主体' + (subject[1] || subject[2]);
    const english = /^<?(Subject|Picture|Video|Audio)\s+(\d+)>?$/i.exec(raw);
    if (english) return (english[1].toLowerCase() === 'subject' ? '主体' : mediaKindOf(english[1])) + english[2];
    return raw;
  }

  /** 写英文稿时用什么 owner：主体 → <Subject N>，其余的按素材类型。 */
  function englishOwner(token) {
    const raw = String(token || '').trim();
    const english = /^<(Subject|Picture|Video|Audio)\s+(\d+)>$/i.exec(raw);
    if (english) return '<' + english[1].replace(/^./, (c) => c.toUpperCase())
      .replace(/picture/i, 'Picture').replace(/video/i, 'Video').replace(/audio/i, 'Audio')
      .replace(/subject/i, 'Subject') + ' ' + english[2] + '>';
    const key = ownerKey(raw);
    const subject = /^主体(\d+)$/u.exec(key);
    if (subject) return '<Subject ' + subject[1] + '>';
    const media = /^(图|视频|音频)(\d+)$/u.exec(key);
    if (!media) return raw;
    const name = media[1] === '图' ? 'Picture' : media[1] === '视频' ? 'Video' : 'Audio';
    return '<' + name + ' ' + media[2] + '>';
  }

  // ---------- 保留方式：直接问规范模块要 ----------
  function modesFor(kind) {
    const api = structure();
    if (api?.retentionOptions) return api.retentionOptions(kind === 'audio' ? 'audio' : 'image');
    return [['fully_preserved', '完整保留'], ['partially_preserved', '部分保留'],
      ['attribute_transfer', '特征迁移'], ['weak_reference', '弱参考']];
  }
  /** 兼容旧的 modes：不分类别时的图片/视频那一组。 */
  const modes = modesFor('image').map(([, label]) => label);
  const modeLabel = (key) => {
    const api = structure();
    if (api?.retentionLabels && api.retentionLabels[key]) return api.retentionLabels[key];
    const hit = modesFor('image').concat(modesFor('audio')).find(([k]) => k === key);
    return hit ? hit[1] : key || '';
  };
  /** 备注里可能写的是中文名，也可能是英文 key，统一成 key。 */
  function modeKeyOf(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    const api = structure();
    const labels = api?.retentionLabels || {};
    if (labels[value]) return value;
    for (const [key, label] of Object.entries(labels)) if (label === value) return key;
    const all = modesFor('image').concat(modesFor('audio'));
    const hit = all.find(([key, label]) => key === value.toLowerCase() || label === value);
    return hit ? hit[0] : '';
  }

  /**
   * 自由正文里提到的保留方式。
   * H3 官方写法经常不带 key，直接写成 “the design … are fully preserved … throughout all shots”，
   * 这种句子也得能读成「完整保留」，不然卡片里什么都不亮。
   */
  function modeInText(text) {
    const value = String(text || '');
    const hit = [
      [/fully[ _-]?preserv|completely[ _-]?preserv|fully[ _-]?retain|完整保留|完整沿用/iu, 'fully_preserved'],
      [/partially[ _-]?preserv|part[ _-]?preserv|部分保留|部分沿用/iu, 'partially_preserved'],
      [/attribute[ _-]?transfer|characteristic[s]?[ _-]?transfer|特征迁移/iu, 'attribute_transfer'],
      [/weak[ _-]?ref|loose[ _-]?ref|弱参考/iu, 'weak_reference'],
    ].find(([pattern]) => pattern.test(value));
    return hit ? hit[1] : '';
  }

  // ---------- 参考角色：直接问素材参考预置要 ----------
  function roleGroups() {
    const groups = preparation()?.roleGroups;
    if (Array.isArray(groups) && groups.length) return groups;
    return [];
  }
  const roles = () => roleGroups().flatMap((group) => group.roles.map((role) => role.label));
  /** 角色下拉的选项：[[标签, 标签], …]，分组名单独一列，按预置的顺序。 */
  function roleOptions() {
    const out = [];
    for (const group of roleGroups()) {
      for (const role of group.roles) out.push([role.label, role.label, group.label]);
    }
    return out;
  }
  /** 角色官方说明（「参考这张图片中的主体身份与核心外观特征。」），写进备注的默认值。 */
  function roleInstruction(label) {
    const hit = roleGroups().flatMap((group) => group.roles).find((role) => role.label === label);
    return hit ? hit.value : '';
  }

  // ---------- 读 ----------
  /** 段落定位：返回 {start, end, body}，以行为单位。 */
  function section(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    let start = -1;
    let inline = '';
    for (let i = 0; i < lines.length; i += 1) {
      const match = headerLine.exec(lines[i]);
      if (match) {
        start = i;
        inline = (match[3] || '').trim();
        break;
      }
    }
    if (start < 0) return null;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i += 1) {
      if (anyHeaderLine.test(lines[i])) {
        end = i;
        break;
      }
    }
    const body = inline ? [inline, ...lines.slice(start + 1, end)] : lines.slice(start + 1, end);
    return {start, end, body};
  }

  function parseLine(line) {
    const owner = ownerPattern.exec(String(line || ''));
    if (!owner) return null;
    let rest = String(line).slice(owner.index + owner[0].length);
    let scope = '';
    const bracket = /^[ \t]*[（(]([^）)]*)[)）]/.exec(rest);
    if (bracket) {
      scope = bracket[1];
      rest = rest.slice(bracket[0].length);
    }
    const colon = /^[ \t]*[:：][ \t]*/.exec(rest);
    if (!colon) return null;
    rest = rest.slice(colon[0].length);
    const shots = [...new Set([...scope.matchAll(shotRe)].map((m) => Number(m[1] || m[2])))]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const [head, ...tail] = rest.split(/\s+[-–—]\s+/);
    const parts = head.split(/\s*[·・|]\s*/).map((value) => value.trim()).filter(Boolean);
    const structured = parts.map(modeKeyOf).find(Boolean) || '';
    const mode = structured || modeInText(rest) || '';
    const role = parts.find((value) => roles().includes(value)) || '';
    const note = tail.join(' - ').trim() ||
      parts.filter((value) => !modeKeyOf(value) && !roles().includes(value)).join(' ');
    // 散文体（<Picture 1>: … are fully preserved …）不是结构化写法：改写时要保住句子，只换模式词。
    return {owner: owner[1], key: ownerKey(owner[1]), shots, mode, role, note, prose: !structured && !!mode};
  }

  /**
   * 两条规则合成一条：同一份素材在中英两份稿子里各写了一部分，
   * 显示的时候必须当成一条数据看，缺的字段用另一份补上（前面那份优先）。
   */
  function merge(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return {
      owner: a.owner || b.owner,
      key: a.key || b.key,
      shots: [...new Set([...(a.shots || []), ...(b.shots || [])])].sort((x, y) => x - y),
      mode: a.mode || b.mode || '',
      role: a.role || b.role || '',
      note: a.note || b.note || '',
    };
  }

  /** 读出正文里已有的规则：Map<ownerKey, rule>。 */
  function parse(text) {
    const rules = new Map();
    const range = section(text);
    if (!range) return rules;
    for (const line of range.body) {
      const rule = parseLine(line);
      // 同一条素材写了多行时以最后一行为准（后写的覆盖先写的）。
      if (rule) rules.set(rule.key, rule);
    }
    return rules;
  }

  // ---------- 写 ----------
  function scopeText(shots) {
    return shots?.length ? '（' + shots.map((n) => '[镜头 ' + n + ']').join('、') + '）' : '';
  }
  function format(rule) {
    const scope = scopeText(rule.shots);
    const middle = [rule.role, modeLabel(rule.mode)].filter(Boolean).join(' · ');
    const note = rule.note ? (middle ? ' - ' + rule.note : rule.note) : '';
    return rule.owner + scope + '：' + (middle || '参考') + note;
  }
  function formatEnglish(rule) {
    const scope = rule.shots?.length
      ? ' (appears in ' + rule.shots.map((n) => '[Shot ' + n + ']').join(', ') + ')'
      : '';
    const mode = rule.mode || 'fully_preserved';
    return englishOwner(rule.owner) + scope + ': ' + mode + (rule.note ? ' - ' + rule.note : '');
  }

  /** 散文体里那个「保留方式」词换成新的，句子其余部分原样不动。 */
  const proseMode = {
    fully_preserved: 'fully preserved',
    partially_preserved: 'partially preserved',
    attribute_transfer: 'transferred only in style and characteristics',
    weak_reference: 'used as a weak reference',
  };
  const proseWord = /fully[ _-]?preserv\w*|completely[ _-]?preserv\w*|partially[ _-]?preserv\w*|attribute[ _-]?transfer|weak[ _-]?ref\w*/i;
  function swapProseMode(line, mode) {
    if (!mode || !proseMode[mode] || !proseWord.test(line)) return line;
    return line.replace(proseWord, proseMode[mode]);
  }

  const isBlank = (rule) => !rule.shots?.length && !rule.role && !rule.mode && !rule.note;

  /** 英文 H3 稿：看有没有那几段英文章节标题。 */
  function isEnglish(text) {
    return /^[ \t]*(?:subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music)[ \t]*:/mi
      .test(String(text || ''));
  }

  function insertSection(lines, block) {
    // 规范里的顺序是「定义 → 概述 → 保留说明 → 画面 → 声音」，
    // 所以没有参考保留段时插在画面段之前，没有画面段就插在声音段之前，都没有才接末尾。
    const findHeader = (titles) => lines.findIndex((line) => anyHeaderLine.test(line) && !headerLine.test(line) &&
      new RegExp('^[ \\t]*(?:【(?:' + titles.join('|') + ')】|(?:' +
        titles.join('|') + ')[ \\t]*:)', 'u').test(line));
    let anchor = findHeader(['画面与声音', '画面', '详细描述', 'integrated_multimodal_description',
      'detailed_description']);
    if (anchor < 0) anchor = findHeader(['整体声音', '环境声', '背景音乐', '配乐',
      'overall_soundscape', 'non_diegetic_music']);
    if (anchor >= 0) lines.splice(anchor, 0, ...block);
    else {
      while (lines.length && !lines.at(-1).trim()) lines.pop();
      lines.push('', ...block);
    }
    return lines;
  }

  /**
   * 写入或替换一条规则；rule.shots 为空表示「整段都适用」。
   * remove=true 时删除该素材的规则行。dialect 不传就按正文自己判断。
   */
  function apply(text, rule, {remove = false, dialect} = {}) {
    const source = String(text || '').replace(/\r\n/g, '\n');
    const english = dialect ? dialect === 'english' : isEnglish(source);
    const key = ownerKey(rule.owner || rule.label);
    const target = {...rule, key, owner: rule.owner || rule.label};
    const nextLine = remove || isBlank(rule)
      ? ''
      : (english ? formatEnglish(target) : format(rule));
    const lines = source.split('\n');
    const range = section(source);
    const header = english ? 'retention_analysis:' : '【参考保留】';

    if (!range) {
      if (!nextLine) return source;
      const block = [header, nextLine, ''];
      return insertSection(lines, block).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
    }

    const {start, end, body} = range;
    const index = body.findIndex((line) => {
      const parsed = parseLine(line);
      return parsed && parsed.key === key;
    });
    if (index >= 0) {
      const existing = parseLine(body[index]);
      // 英文稿原本是散文体（… are fully preserved …）时只换模式词：
      // 句子是 AI 按 H3 规范写的，不该被卡片改成一条结构化记录。
      const keepProse = english && existing?.prose && nextLine && !rule.shots?.length &&
        rule.note === existing.note;
      if (nextLine) body[index] = keepProse ? swapProseMode(body[index], rule.mode) : nextLine;
      else body.splice(index, 1);
    } else if (nextLine) {
      const lastRule = body.reduce((found, line, i) => (parseLine(line) ? i : found), -1);
      if (lastRule >= 0) body.splice(lastRule + 1, 0, nextLine);
      else {
        let insert = 0;
        while (insert < body.length && !body[insert].trim()) insert += 1;
        body.splice(insert, 0, nextLine);
      }
    }

    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body.at(-1).trim()) body.pop();
    const middle = body.length ? [...body, ''] : [''];
    return [...lines.slice(0, start + 1), ...middle, ...lines.slice(end)]
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s+$/, '') + '\n';
  }

  /** 正文里按顺序出现的素材标签，可限定范围。 */
  function usedLabels(text, labels) {
    const known = labels ? new Set(labels) : null;
    const found = [];
    for (const match of String(text || '').matchAll(/@(?:图|图像|视频|音频)\d+/g)) {
      if (known && !known.has(match[0])) continue;
      if (!found.includes(match[0])) found.push(match[0]);
    }
    return found;
  }

  return {
    modes, modesFor, modeLabel, modeKeyOf,
    roles: roles, roleGroups, roleOptions, roleInstruction,
    ownerKey, englishOwner, merge, parse, parseLine, modeInText, format, formatEnglish, apply, section, usedLabels, isEnglish,
  };
});
