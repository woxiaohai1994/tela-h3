/**
 * 素材使用规则：把「这条素材在片子里干什么」写进【参考保留】段。
 *
 * 规则行格式（一行一条素材，便于人和模型都读懂）：
 *   @图1（[镜头 1]、[镜头 2]）：主体参考 · 完整沿用 - 保留旅客的发型、衣着与神态
 *
 * 只改【参考保留】这一段的文字，不动其它段、不动素材本身。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReferenceRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const modes = ['完整沿用', '部分沿用', '特征迁移', '弱参考'];
  const roles = ['主体参考', '产品参考', '人物参考', '风格参考', '构图参考', '背景参考', '动作参考', '音色参考'];
  const sectionTitles = ['参考保留', '保留要求', 'reference_retention', 'retention_analysis'];
  const nextTitles = ['画面与声音', '画面', '整体声音', '环境声', '背景音乐', '配乐', '详细描述',
    'integrated_multimodal_description', 'detailed_description', 'subject_definitions', 'summary', '概述', '主体定义', '主体'];

  const headerLine = new RegExp(
    '^[ \\t]*(?:【(' + sectionTitles.join('|') + ')】|(' + sectionTitles.join('|') + ')[ \\t]*:)[ \\t]*(.*)$',
    'iu',
  );
  const anyHeaderLine = new RegExp(
    '^[ \\t]*(?:【[^】\\n]{1,12}】|[a-z_]{3,40}[ \\t]*:)',
    'u',
  );

  /** 段落定位：返回 {index, header, head, lines, tail}，以行为单位。 */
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

  const rulePattern = /^[ \t]*(@(?:图|图像|视频|音频)\d+)[ \t]*(?:[（(]([^）)]*)[)）])?[ \t]*[:：][ \t]*(.*)$/u;
  const shotRe = /(?:\[Shot[ \t]*(\d+)\]|【镜头[ \t]*(\d+)】|镜头[ \t]*(\d+))/giu;

  function parseLine(line) {
    const match = rulePattern.exec(String(line || '').trim());
    if (!match) return null;
    const [, label, scope = '', body = ''] = match;
    const shots = [...new Set([...scope.matchAll(shotRe)].map((m) => Number(m[1] || m[2] || m[3])))]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const [head, ...rest] = body.split(/\s*[-—–]\s*/);
    const parts = head.split(/\s*[·・]\s*/).map((value) => value.trim()).filter(Boolean);
    const mode = parts.find((value) => modes.includes(value)) || '';
    const role = parts.find((value) => roles.includes(value)) || '';
    const note = rest.join(' - ').trim() ||
      parts.filter((value) => !modes.includes(value) && !roles.includes(value)).join(' ');
    return {label, shots, mode, role, note};
  }

  /** 读出草稿里已有的规则：Map<标签, 规则>。 */
  function parse(text) {
    const rules = new Map();
    const range = section(text);
    if (!range) return rules;
    for (const line of range.body) {
      const rule = parseLine(line);
      if (rule) rules.set(rule.label, rule);
    }
    return rules;
  }

  function format(rule) {
    const scope = rule.shots?.length
      ? '（' + rule.shots.map((n) => '[镜头 ' + n + ']').join('、') + '）'
      : '';
    const middle = [rule.role, rule.mode].filter(Boolean).join(' · ');
    const note = rule.note ? (middle ? ' - ' + rule.note : rule.note) : '';
    return rule.label + scope + '：' + (middle || '参考') + note;
  }

  const isBlank = (rule) =>
    !rule.shots?.length && !rule.role && !rule.mode && !rule.note;

  /**
   * 写入或替换一条规则；rule.shots 为空表示「整段都适用」。
   * remove=true 时删除该素材的规则行。
   */
  function apply(text, rule, {remove = false} = {}) {
    const source = String(text || '').replace(/\r\n/g, '\n');
    const nextLine = remove || isBlank(rule) ? '' : format(rule);
    const lines = source.split('\n');
    const range = section(source);

    if (!range) {
      if (!nextLine) return source;
      const block = ['【参考保留】', nextLine, ''];
      // 没有【参考保留】段：插到画面段之前，没有画面段就接在末尾。
      const anchor = lines.findIndex((line) => anyHeaderLine.test(line) &&
        !headerLine.test(line) &&
        new RegExp('^[ \\t]*(?:【(?:' + nextTitles.slice(0, 6).join('|') + ')】|(?:' +
          nextTitles.slice(0, 6).join('|') + ')[ \\t]*:)', 'u').test(line));
      if (anchor >= 0) lines.splice(anchor, 0, ...block);
      else {
        while (lines.length && !lines.at(-1).trim()) lines.pop();
        lines.push('', ...block);
      }
      return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
    }

    const {start, end, body} = range;
    const index = body.findIndex((line) => {
      const parsed = parseLine(line);
      return parsed && parsed.label === rule.label;
    });
    if (index >= 0) {
      if (nextLine) body[index] = nextLine;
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

  /** 草稿里按顺序出现的素材标签，可限定范围。 */
  function usedLabels(text, labels) {
    const known = labels ? new Set(labels) : null;
    const found = [];
    for (const match of String(text || '').matchAll(/@(?:图|图像|视频|音频)\d+/g)) {
      if (known && !known.has(match[0])) continue;
      if (!found.includes(match[0])) found.push(match[0]);
    }
    return found;
  }

  return {modes, roles, parse, format, apply, section, usedLabels};
});
