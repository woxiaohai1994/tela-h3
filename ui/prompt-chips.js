/**
 * 提示词芯片视图：把 H3 结构里的语义标签渲染成芯片（chip），让提示词「像代码一样」看得懂。
 *
 * 语义切分来自 port/video-prompt-structure.js 的 presentationMarkers，和主站
 * video-prompt-editor.js 用的是同一套判定：
 *   [Shot 1] / 【镜头 1】      → 镜头芯片
 *   <Subject 1> / 【主体 1】    → 主体芯片
 *   <Picture 1> / @图1         → 素材芯片
 *   转场 / 截断 / 对白开始…      → 结构芯片
 *   [reference generation]     → 任务类型芯片
 *   完整沿用 / 部分保留…         → 保留方式芯片
 *
 * 芯片本身 contenteditable=false，是原子对象：文字照常输入，退格一次删掉整枚芯片；
 * 读取时按 dataset.chipRaw 还原成原始标记，保证提交给引擎的文本一个字符都没变。
 */
(function (root) {
  'use strict';

  const MEDIA_NAMES = {image: '图', video: '视频', audio: '音频'};

  // 素材名（@视频1 / 图1 这种）散落在正文里也该看得见。
  // 扩写稿是模型自由写的，它通常不带 @，只写「视频1：…」「…derived from 视频2」，
  // 这里按当前任务的素材标签把它们也认出来，渲染成同一族的芯片。
  let tagSource = null;

  // 素材芯片的外观不自己画：交给宿主构建（app.js 里就是创作栏那枚 .refChip，
  // 缩略图 + 名字 + data-ref），右栏和左边提示词框因此是同一枚芯片。
  // 宿主给不出来（比如首尾帧模式没有素材标签）才退回纯文字的 token 外观。
  let mediaChip = null;
  // key 是拿来认素材的标签（「图1」），raw 是正文里的原始写法（`<Picture 1>` / `@图1` / `图1`）：
  // 芯片按 key 找素材，读回按 raw 还原，两者不能混。
  function mediaElement(raw, label, key) {
    if (!mediaChip) return null;
    const el = mediaChip(String(key == null ? raw : key).replace(/^@/, ''), label);
    if (!el) return null;
    // data-chip-raw 是读回的依据：芯片外观可以变，正文一个字符都不能变。
    el.dataset.chipRaw = raw;
    el.contentEditable = 'false';
    return el;
  }

  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** 素材标记对应的标签名（图1 / 视频2）；不是素材标记就返回空串。 */
  function mediaTagOf(marker) {
    if (marker.kind === 'ref') return marker.label;
    return marker.kind === 'media' ? mediaLabel(marker) : '';
  }

  // H3 官方规范里，一个主体引用哪份素材是**写在定义里的**，不是猜的：
  //   <Subject 1> is the young woman in <Picture 1>, with long dark hair…
  //   <Subject 1> is the woman whose appearance comes from <Picture 1> and whose walking motion comes from <Video 1>.
  // 所以只认 subject_definitions 这一段里「每条定义引用了哪些素材」，
  // 正文别处（保留说明、画面描述）出现的素材名一律不当成主体的素材。
  let subjectCache = {text: null, map: null};

  /** 每行行首的偏移，用来数「这条定义写到哪一行结束」。 */
  function lineStarts(value) {
    const starts = [0];
    for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) === 10) starts.push(i + 1);
    return starts;
  }

  // 定义区里另起一条引用（<Picture 1> / 【主体 2】 / Audio 1: …）就算上一条定义结束。
  const ENTRY_HEAD = /^(?:<[A-Za-z]+[ \t]*\d+>|【[^】]{1,8}】|(?:Subject|Picture|Video|Audio|Shot)[ \t]*\d+[ \t]*[:：])/i;

  // 同一条定义里引用了多份素材时，按官方写法「先写的先给」取第一份做主图，
  // 其余只记在 title 里（主站的 <Subject N> 芯片也是 indices[0] + 「+N」）。
  function subjectMap(definitions) {
    const value = String(definitions || '');
    if (subjectCache.text === value) return subjectCache.map;
    const map = new Map();
    const api = structure();
    const base = api?.presentationMarkers
      ? api.presentationMarkers(value, undefined, {references: true})
      : [];
    // 正文里只写「图1」的素材名结构模块不认（那是 @ 标记的写法），要补上自己认的那一份。
    const plain = tagMarkers(value).filter((ref) => !base.some((marker) =>
      ref.start < marker.start + marker.raw.length && marker.start < ref.start + ref.raw.length));
    const markers = [...base, ...plain].sort((a, b) => a.start - b.start);
    const lines = lineStarts(value);
    // 从某一行往下找，第一条「另起一行的新引用」就是上一条定义的边界。
    const blockEnd = (from) => {
      const line = lines.findIndex((start) => start > from);
      for (let i = line < 0 ? lines.length : line; i < lines.length; i += 1) {
        if (ENTRY_HEAD.test(value.slice(lines[i]).split('\n')[0].replace(/^[ \t]*[-*•][ \t]*/, ''))) {
          return lines[i];
        }
      }
      return value.length;
    };
    for (const subject of markers) {
      if (subject.kind !== 'subject' || !subject.number || map.has(subject.number)) continue;
      // 定义行的正文从主体标记之后开始，到下一个引用条目（或段落结束）为止。
      const end = blockEnd(subject.start);
      const cited = markers
        .filter((marker) => marker.start >= subject.start && marker.start < end &&
          (marker.kind === 'media' || marker.kind === 'ref'))
        .map(mediaTagOf)
        .filter(Boolean);
      const tags = [...new Set(cited)];
      if (!tags.length) continue;
      map.set(subject.number, {
        tag: tags[0],
        tags,
        title: subject.raw + ' · 定义来源 ' + tags.join('、'),
      });
    }
    subjectCache = {text: value, map};
    return map;
  }

  function knownTags() {
    const list = (tagSource ? tagSource() : [])
      .map((tag) => String(tag || '').replace(/^@/, '').trim())
      .filter(Boolean);
    // 长的排前面：有「图10」时不让「图1」先把它切开。
    return [...new Set(list)].sort((a, b) => b.length - a.length);
  }

  function tagMarkers(value) {
    const tags = knownTags();
    if (!tags.length) return [];
    // 前面不能是 @（那是素材标记，走结构模块那条路），后面不能紧跟数字（视频1 不该切进 视频10）。
    const re = new RegExp('(?<!@)(' + tags.map(escapeRe).join('|') + ')(?![0-9])', 'gu');
    const spans = [];
    for (const match of value.matchAll(re)) {
      spans.push({start: match.index, raw: match[0], label: match[0], kind: 'ref'});
    }
    return spans;
  }

  // 镜头芯片后面紧跟的那段时长在 AI 生图系统里是一个可输入的时长框（数字 + CSS 生成的「秒」），
  // 不是纯文字。这里同样把这段收进输入框，读回时再拼回去，原文一字不差。
  // 两种写法都认：「3.5秒」和「1.00–3.00秒」（区间只改时长，起点跟着前面的镜头顺延）。
  const DURATION = /^[ \t]*(\d+(?:\.\d+)?)[ \t]*秒/u;
  const DURATION_RANGE = /^[ \t]*(\d+(?:\.\d+)?)[ \t]*(?:秒|s)?[ \t]*[~～–—至到-][ \t]*(\d+(?:\.\d+)?)[ \t]*(?:秒|s)/u;

  // 结构模块没覆盖、但学习时最该被看见的三类写法：中文对白标记、英文运镜、镜头时码。
  // 运镜词表不在本文件里写死：词条来自 port/h3-vocabulary.js（照抄官方规范 §4.3），
  // 这里只负责把命中的英文换成中文名显示，原文仍进 data-chip-raw。
  function vocabulary() {
    return root.H3Vocabulary || null;
  }
  const CAMERA = (vocabulary()?.pattern) ||
    '(?:Zoom In|Zoom Out|Push In|Pull Out|Pan Left|Pan Right|Truck Left|Truck Right|' +
    'Tilt Up|Tilt Down|Pedestal Up|Pedestal Down|Arc Shot|Tracking Shot|Static Shot|POV|' +
    'Roll Clockwise|Roll Counterclockwise)(?:[ \\t]+with[ \\t]+(?:small|large) amplitude)?' +
    '(?:[ \\t]+at[ \\t]+(?:slow|fast) speed)?';
  const cameraLabel = (raw) => vocabulary()?.label ? vocabulary().label(raw) : raw;
  const cameraTip = (raw) => vocabulary()?.tip ? vocabulary().tip(raw) : raw;
  const EXTRA = [
    {re: /【(对白|画外音)】/gu, kind: 'dialogue', label: (m) => m[1]},
    {re: new RegExp('\\b' + CAMERA + '\\b', 'g'), kind: 'camera', label: (m) => cameraLabel(m[0]), title: (m) => cameraTip(m[0])},
    {re: /\bAt \d{1,2}:\d{2}\.\d{2,3}\b/g, kind: 'time', label: (m) => m[0]},
  ];

  function extraMarkers(value) {
    const spans = [];
    for (const item of EXTRA) {
      item.re.lastIndex = 0;
      for (const match of value.matchAll(item.re)) {
        spans.push({
          start: match.index,
          raw: match[0],
          label: item.label(match),
          title: item.title ? item.title(match) : '',
          kind: item.kind,
        });
      }
    }
    return spans;
  }

  function structure() {
    return root.VideoPromptStructure || null;
  }

  // 保留方式（完整保留 / 部分保留 / 特征迁移 / 弱参考，英文是 fully_preserved…）
  // 在正文里也是一枚芯片：词表直接取主站那份 retentionLabels，点一下能换。
  // 只在「参考保留 / retention_analysis」段里认，而且只认规则行冒号到说明之间的那一段，
  // 免得备注里碰巧写了个「部分保留」也被切出一枚芯片。
  const RETENTION_HEAD =
    /^[ \t]*(?:【(?:参考保留|保留说明|保留要求)】|(?:参考保留|保留说明|保留要求|reference_retention|retention_analysis)[ \t]*[:：])/imu;
  const NEXT_HEAD = /^[ \t]*(?:【[^】\n]{1,12}】|[a-z_]{3,40}[ \t]*[:：])/mu;

  function retentionWords() {    const labels = structure()?.retentionLabels || {};
    const map = new Map();
    for (const [key, label] of Object.entries(labels)) {
      map.set(label, label);
      map.set('【' + label + '】', label);
      if (/^[a-z_]+$/i.test(key)) map.set(key.toLowerCase(), label);
    }
    return map;
  }

  function retentionMarkers(value, section) {
    // 面板卡片渲染的是「段内容」，整段就是保留说明，没有小标题行。
    const whole = section === 'reference_retention';
    const head = whole ? {index: 0, 0: ''} : RETENTION_HEAD.exec(value);
    if (!head) return [];
    const from = whole ? 0 : head.index + head[0].length;
    const rest = value.slice(from);
    const tail = whole ? null : NEXT_HEAD.exec(rest);
    const to = tail ? from + tail.index : value.length;
    const words = retentionWords();
    if (!words.size) return [];
    // 一条正则把所有写法都认下来（长的排前面，【完整保留】不会被拆成「完整保留」）。
    const alts = [...words.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
    const re = new RegExp('(?<![\\w-])(?:' + alts + ')(?![\\w-])', 'gu');
    const spans = [];
    for (const match of value.slice(from, to).matchAll(re)) {
      const raw = match[0];
      // 中文写法后面紧跟汉字不算命中（「部分保留原有颜色」这种备注里的词不算）。
      const next = value[from + match.index + raw.length] || '';
      if (/^[\u4e00-\u9fff]/.test(raw) && /^[\u4e00-\u9fff]/.test(next)) continue;
      const at = from + match.index;
      const lineStart = value.lastIndexOf('\n', at - 1) + 1;
      const lineEnd = value.indexOf('\n', at);
      const line = value.slice(lineStart, lineEnd < 0 ? value.length : lineEnd);
      const cut = line.indexOf(' - ');
      const stop = cut < 0 ? line.length : cut;
      const offset = at - lineStart;
      const colon = Math.max(line.lastIndexOf('：', stop), line.lastIndexOf(':', stop));
      // 只有落在「规则行冒号之后、说明之前」的那个保留方式才算，备注里的同名文字不动。
      if (offset > stop) continue;
      if (colon >= 0 && offset < colon) continue;
      spans.push({start: at, raw, label: words.get(raw), kind: 'retention'});
    }
    return spans;
  }

  // 芯片结构与 AI 生图系统一致（data-video-prompt-* 那套属性），样式也共用一份，
  // 不再维护自己的 .promptChip 外观；读回时仍然靠 data-chip-raw 还原原文。
  function tokenSpan(text) {
    const inner = document.createElement('span');
    inner.dataset.videoPromptToken = text;
    inner.contentEditable = 'false';
    inner.textContent = text;
    return inner;
  }

  // H3 英文稿把时长写在「, for 3.500 seconds.」里。这段也做成可编辑的时长框，
  // 和中文稿的「3.5秒」是同一个东西：改一个镜头，其余镜头顺延（见 h3-timeline.js）。
  function durationChip(raw, seconds, shotNumber) {
    const wrap = document.createElement('span');
    wrap.dataset.chipRaw = raw;
    wrap.dataset.chipDuration = seconds;
    if (shotNumber != null) wrap.dataset.chipShot = shotNumber;
    wrap.contentEditable = 'false';
    wrap.title = '这一镜的时长（秒）。改完其余镜头长度不变，后面的镜头顺延。';
    const input = document.createElement('input');
    input.dataset.chipDurationInput = '';
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', '镜头时长（秒）');
    input.value = seconds;
    wrap.append(input);
    return wrap;
  }

  // 镜头芯片 = 标签 + 时长输入框（与主站 shotChip 同构）。
  function shotChip(label, raw, seconds, number, cue) {
    const wrap = document.createElement('span');
    wrap.dataset.videoPromptShot = '';
    wrap.dataset.chipRaw = raw;
    if (number != null) wrap.dataset.chipShot = number;
    if (cue) {
      // 原文那段时长（「3.5秒」/「1.00–3.00秒」）：没改就原样读回，改过才按同一写法重写。
      wrap.dataset.chipCue = cue.text;
      wrap.dataset.chipSeconds = cue.seconds;
      if (cue.from) {
        wrap.dataset.chipStyle = 'range';
        wrap.dataset.chipFrom = cue.from;
      }
    }
    wrap.title = raw;
    wrap.contentEditable = 'false';
    wrap.append(tokenSpan(label));
    if (seconds != null) {
      const input = document.createElement('input');
      input.dataset.videoShotDuration = '';
      input.type = 'text';
      input.inputMode = 'decimal';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = '时长';
      input.setAttribute('aria-label', label + '时长（秒）');
      input.value = seconds;
      wrap.append(input);
    }
    return wrap;
  }

  function chip(raw, label, kind, title) {
    if (kind === 'shot') return shotChip(label, raw, null);
    const wrap = document.createElement('span');
    wrap.dataset.chipRaw = raw;
    wrap.title = title || raw;

    if (kind === 'subject') {
      wrap.dataset.videoPromptSubject = '';
      wrap.append(tokenSpan(label));
      return wrap;
    }
    wrap.dataset.videoPromptMarker = raw;
    if (kind === 'structure') wrap.dataset.videoPromptMarkerKind = 'structure';
    wrap.contentEditable = 'false';
    wrap.textContent = label;
    return wrap;
  }

  function mediaLabel(marker) {
    return (MEDIA_NAMES[marker.refKind] || '图') + (marker.number || 1);
  }

  /**
   * 渲染一段正文：纯文本 + 芯片交替。
   * section 用于保留方式 / 任务类型这类只在特定段落出现的语义。
   * options.subjectText 是「主体定义」那一段——主体芯片要显示对应素材，
   * 只能按官方规范里写明的定义来认，不能按正文里就近出现的素材猜。
   */
  function renderInto(host, text, section, options) {
    host.replaceChildren();
    const value = String(text || '');
    const api = structure();
    const definitions = options?.subjectText != null
      ? options.subjectText
      : (section === 'subject_definitions' ? value : '');
    const subjects = subjectMap(definitions);
    const base = api?.presentationMarkers
      ? api.presentationMarkers(value, section, {references: true})
      : [];
    const extras = extraMarkers(value).filter(
      (extra) => !base.some((marker) =>
        extra.start < marker.start + marker.raw.length && marker.start < extra.start + extra.raw.length),
    );
    // 素材名要避开已经被结构模块认走的那几段，否则会切碎 @图1 这类标记。
    const taken = [...base, ...extras];
    const refs = tagMarkers(value).filter(
      (ref) => !taken.some((marker) =>
        ref.start < marker.start + marker.raw.length && marker.start < ref.start + ref.raw.length),
    );
    // 保留方式：结构模块只在「保留」段认【完整保留】这种带括号的写法，
    // 我们自己的稿子写的是「完整保留」「fully_preserved」，这里补一份。
    const retention = retentionMarkers(value, section).filter(
      (marker) => !taken.some((base2) =>
        marker.start < base2.start + base2.raw.length && base2.start < marker.start + marker.raw.length),
    );
    const sorted = [...base, ...extras, ...refs, ...retention].sort((a, b) => a.start - b.start);
    // 保留方式不能从更长的词里切出来：「主体参考」里的「参考」是角色，不是弱参考。
    const vocabulary = retentionWords();
    const containsCjk = (text) => /[\u4e00-\u9fff]/.test(text);
    const markers = sorted.filter((marker) => {
      const isMode = vocabulary.has(marker.label || '') ||
        vocabulary.has(String(marker.raw || '').toLowerCase());
      if (!isMode) return true;
      const before = value[marker.start - 1] || '';
      const after = value[marker.start + marker.raw.length] || '';
      return !containsCjk(before) && !containsCjk(after);
    });
    if (!markers.length) {
      host.append(document.createTextNode(value));
      return;
    }
    let offset = 0;
    // 英文稿的时长写在「后一句」里（[Shot 1] At …, for 3.500 seconds），
    // 要记住当前是第几镜，时长框才知道改的是哪一段。
    let lastShot = null;
    for (const marker of markers) {
      if (marker.start < offset) continue;
      host.append(document.createTextNode(value.slice(offset, marker.start)));
      let end = marker.start + marker.raw.length;
      if (marker.kind === 'media') {
        // 结构模块认出来的素材标记：正文可能是 `<Picture 1>`、`@图1` 或「图1」，
        // 但芯片一律按「图1」这枚标签认素材，外观和左边提示词框保持一致。
        const label = mediaLabel(marker);
        host.append(mediaElement(marker.raw, label, label) || chip(marker.raw, label, 'media'));
      } else if (marker.kind === 'ref') {
        // 正文里自然出现的素材名（扩写稿常见写法），和 @ 标记同一枚芯片，
        // raw 就是名字本身，读回去一个字符都不差。
        host.append(mediaElement(marker.raw, marker.label, marker.label) || chip(marker.raw, marker.label, 'media'));
      } else if (marker.kind === 'shot') {
        // 紧跟的时长交给输入框（「3.5秒」或「1.00–3.00秒」），其余原样留在正文里。
        if (marker.number != null) lastShot = marker.number;
        const rest = value.slice(end);
        const only = DURATION.exec(rest);
        const span = only ? only[0] : (DURATION_RANGE.exec(rest)?.[0] || '');
        let cue = null;
        if (span) {
          end += span.length;
          const from = only ? null : /^[ \t]*(\d+(?:\.\d+)?)/.exec(span)?.[1];
          const seconds = only
            ? only[1]
            : (Number(/[~～–—至到-][ \t]*(\d+(?:\.\d+)?)/.exec(span)?.[1]) - Number(from)).toFixed(2);
          cue = {text: span, seconds, from};
        }
        host.append(shotChip(marker.label || '镜头', marker.raw, cue ? cue.seconds : null, marker.number, cue));
      } else if (marker.kind === 'subject') {
        // 主体也带上定义里写明的素材：缩略图 + 「主体 N」，和 图1 / 视频1 同一枚芯片。
        // 定义里没引用素材（或引用了但这份素材不在本次任务里）就退回纯文字芯片，绝不猜。
        const label = marker.label || '主体 ' + (marker.number || '');
        const hit = subjects.get(marker.number);
        const node = hit && mediaElement(marker.raw, label, hit.tag);
        if (node) {
          node.title = hit.title;
          host.append(node);
        } else host.append(chip(marker.raw, label, 'subject'));
      } else if (marker.kind === 'retention') {
        // 保留方式芯片：点一下换词（词表 = 主站的 retentionLabels），换完两份稿一起改。
        const node = chip(marker.raw, marker.label, 'structure');
        node.dataset.chipKind = 'retention';
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
        node.title = '保留方式：点一下换成其他几种（完整保留 / 部分保留 / 特征迁移 / 弱参考）';
        host.append(node);
      } else if (marker.kind === 'camera') {
        // 运镜芯片点一下换一组：运动类型 / 幅度 / 速度（词表见 port/h3-vocabulary.js）。
        const node = chip(marker.raw, marker.label || marker.raw, 'camera', marker.title);
        node.dataset.chipKind = 'camera';
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
        host.append(node);
      } else if (marker.kind === 'time') {
        host.append(chip(marker.raw, marker.label || marker.raw, 'time', marker.title));
        // 紧跟的「, for 3.500 seconds」是这一镜的时长，做成可编辑的时长框；
        // 逗号和「seconds」的字面量照旧留在正文里，读回一个字符都不变。
        const cue = /^[ \t]*,[ \t]*for[ \t]+(\d+(?:\.\d+)?)[ \t]*seconds?/i.exec(value.slice(end));
        if (cue) {
          host.append(document.createTextNode(cue[0].slice(0, cue[0].search(/for/i))));
          host.append(durationChip('for ' + cue[1] + ' seconds', cue[1], lastShot));
          end += cue[0].length;
        }
      } else {
        const label = marker.label || '';
        const dialogue = /^(对白|画外音)/.test(label) || label === '转场';
        const node = chip(marker.raw, label, dialogue ? 'dialogue' : 'structure');
        // 结构模块在保留段里认出来的「完整保留 / fully_preserved」也是可点的保留方式芯片。
        const words = retentionWords();
        if (!dialogue && (words.has(label) || words.has(String(marker.raw).toLowerCase()))) {
          node.dataset.chipKind = 'retention';
          node.setAttribute('role', 'button');
          node.tabIndex = 0;
          node.title = '保留方式：点一下换成其他几种（完整保留 / 部分保留 / 特征迁移 / 弱参考）';
        }
        host.append(node);
      }
      offset = end;
    }
    host.append(document.createTextNode(value.slice(offset)));
  }

  function isBlock(el) {
    return /^(DIV|P|LI|SECTION|BLOCKQUOTE)$/.test(el.tagName);
  }

  /** 读回纯文本：芯片还原成原始标记，换行按浏览器的块级结构还原。 */
  function read(host) {
    let out = '';
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          out += child.nodeValue;
          continue;
        }
        if (child.nodeType !== 1) continue;
        const el = child;
        // 英文稿的时长框：没动过就原样还原「for 3.500 seconds」，
        // 动过按三位小数重写（H3 官方写法就是三位）。
        if (el.dataset && el.dataset.chipDuration !== undefined) {
          const typed = el.querySelector('input')?.value.trim() || '';
          const base = el.dataset.chipDuration;
          if (!typed || Number(typed) === Number(base)) out += el.dataset.chipRaw;
          else out += 'for ' + Number(typed).toFixed(3) + ' seconds';
          continue;
        }
        if (el.dataset && el.dataset.chipRaw !== undefined) {
          out += el.dataset.chipRaw;
          // 镜头芯片的时长框内容单独拼回去，保持「【镜头 1】 3秒」原样。
          const seconds = el.dataset.videoPromptShot !== undefined
            ? el.querySelector('[data-video-shot-duration]')?.value.trim()
            : '';
          if (seconds) {
            const base = el.dataset.chipSeconds;
            if (!base || seconds === base) out += el.dataset.chipCue || ' ' + seconds + '秒';
            else if (el.dataset.chipStyle === 'range' && el.dataset.chipFrom) {
              out += ' ' + el.dataset.chipFrom + '–' +
                (Number(el.dataset.chipFrom) + Number(seconds)).toFixed(2) + '秒';
            } else out += ' ' + seconds + '秒';
          }
          continue;
        }
        if (el.tagName === 'BR') {
          out += '\n';
          continue;
        }
        if (isBlock(el)) {
          if (out && !out.endsWith('\n')) out += '\n';
          walk(el);
          if (!out.endsWith('\n')) out += '\n';
          continue;
        }
        walk(el);
      }
    };
    walk(host);
    return out
      .replace(/\u00a0/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+$/gm, '')
      .trim();
  }

  /** 只用来估字数（不含换行），给卡片右上角显示。 */
  function count(text) {
    return String(text || '').replace(/\s+/g, '').length;
  }

  function durationInput(target) {
    const set = target?.dataset;
    if (!set) return null;
    return set.videoShotDuration !== undefined || set.chipDurationInput !== undefined ? target : null;
  }

  // 宿主注入：点运镜芯片时出菜单（换运动 / 幅度 / 速度）。
  let chipMenu = null;
  // 宿主注入：改了某一镜的时长之后怎么办（重排后面所有镜头 + 同步系统时长）。
  let durationHandler = null;

  /** 芯片换了词：改掉读回的依据，再让编辑器重新解析这一段。 */
  function replaceChip(node, raw) {
    if (!node?.dataset) return;
    const value = String(raw || '');
    if (node.dataset.chipKind === 'camera' && value) {
      node.dataset.chipRaw = value;
      node.dataset.videoPromptMarker = value;
      node.textContent = cameraLabel(value);
      node.title = cameraTip(value);
    }
    node.dispatchEvent(new Event('input', {bubbles: true}));
  }

  function createEditor({section, text, placeholder, onInput, readOnly, subjectText}) {
    const host = document.createElement('div');
    host.className = 'structChipEditor';
    host.contentEditable = readOnly ? 'false' : 'true';
    host.spellcheck = false;
    host.dataset.section = section;
    host.dataset.placeholder = placeholder || '';
    if (readOnly) host.classList.add('readOnly');
    renderInto(host, text || '', section, {subjectText});
    if (!readOnly) {
      host.addEventListener('input', (event) => {
        // 时长框只认数字和一个小数点，其余直接吞掉。
        const input = durationInput(event.target);
        if (input) {
          const clean = input.value.replace(/[^\d.]/g, '').replace(/^(\d*\.\d*).*$/, '$1');
          if (clean !== input.value) input.value = clean;
          // 改时长要等整段重排之后再写回，这里不抛中间态。
          return;
        }
        onInput?.(read(host), host);
      });
      host.addEventListener('change', (event) => {
        const input = durationInput(event.target);
        if (input) durationHandler?.(input, host);
      });
      // 运镜 / 时间这类芯片点一下就换，菜单由宿主出（它知道词表和菜单长什么样）。
      host.addEventListener('click', (event) => {
        const node = event.target.closest?.('[data-chip-kind]');
        if (!node || !host.contains(node)) return;
        event.preventDefault();
        chipMenu?.(node);
      });
      host.addEventListener('keydown', (event) => {
        const node = event.target.closest?.('[data-chip-kind]');
        if (node && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          chipMenu?.(node);
          return;
        }
        if (durationInput(event.target) && event.key === 'Enter') {
          event.preventDefault();
          event.target.blur();
        }
      });
      host.addEventListener('paste', (event) => {
        // 粘贴一律走纯文本，避免把外部 HTML（颜色、字号、图片）带进提示词。
        const plain = event.clipboardData?.getData('text/plain');
        if (plain == null) return;
        event.preventDefault();
        const input = durationInput(event.target);
        document.execCommand('insertText', false, input ? plain.replace(/[^\d.]/g, '') : plain);
      });
    }
    return host;
  }

  /**
   * 某枚芯片之前的正文（同一份读回规则，芯片按原始标记还原）。
   * 点芯片要改词时，得知道它属于哪一条规则行 —— 行首的素材名就在这段文字里。
   */
  function textBefore(node) {
    const host = node?.parentNode;
    if (!host) return '';
    let out = '';
    let done = false;
    const walk = (parent) => {
      for (const child of parent.childNodes) {
        if (done) return;
        if (child === node) {
          done = true;
          return;
        }
        if (child.nodeType === 3) {
          out += child.nodeValue;
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (child.dataset && child.dataset.chipRaw !== undefined) {
          out += child.dataset.chipRaw;
          continue;
        }
        if (child.tagName === 'BR') {
          out += '\n';
          continue;
        }
        if (isBlock(child)) {
          if (out && !out.endsWith('\n')) out += '\n';
          walk(child);
          if (!out.endsWith('\n')) out += '\n';
          continue;
        }
        walk(child);
      }
    };
    walk(host);
    return out;
  }

  root.PromptChips = {
    renderInto, read, count, createEditor, replaceChip, textBefore,
    /** 注入当前任务的素材标签（返回字符串数组），用来把正文里的素材名渲染成芯片。 */
    setTags: (fn) => { tagSource = typeof fn === 'function' ? fn : null; },
    /** 注入素材芯片的构建器：(标签名, 文本) => 节点，用来复用创作栏那枚 .refChip。 */
    setMediaChip: (fn) => { mediaChip = typeof fn === 'function' ? fn : null; },
    /** 注入「点运镜芯片」的处理：fn(芯片节点)，宿主负责弹菜单并调 replaceChip。 */
    setChipMenu: (fn) => { chipMenu = typeof fn === 'function' ? fn : null; },
    /** 注入「改镜头时长」的处理：fn(时长输入框, 卡片编辑器)，宿主负责重排与同步。 */
    setDurationHandler: (fn) => { durationHandler = typeof fn === 'function' ? fn : null; },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
