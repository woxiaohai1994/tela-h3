/**
 * 提示词结构面板：把中文六段稿拆成可编辑的卡片，并按目标模型映射成对应格式。
 *
 * 形态来源：主站 public/js/components/video-prompt-editor.js（分段可视化 + 镜头时码），
 * 这里改成「每段一张卡、段落正文可编辑、右侧实时编译预览」，仍然只读写创作栏那一个草稿。
 */
(function (root) {
  'use strict';

  const SECTION_ORDER = ['subject_definitions', 'summary', 'reference_retention',
    'integrated_multimodal_description', 'overall_soundscape', 'non_diegetic_music'];

  const SECTION_META = {
    subject_definitions: {
      title: '主体定义', hint: '素材在本次视频里扮演什么角色',
      icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
      placeholder: '【主体 1】 @图1 描述这条素材里的主体…',
    },
    summary: {
      title: '概述', hint: '这一段发生什么',
      icon: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
      placeholder: '一句话说清场景、人物和结果…',
    },
    reference_retention: {
      title: '参考保留', hint: '哪些素材特征要保留',
      icon: 'M13 9h5a4 4 0 0 1 0 8h-5m-2 0H6a4 4 0 0 1 0-8h5m-3 4h8',
      placeholder: '@图1（[镜头 1]）：主体参考 · 完整沿用 - 保留发型与衣着',
    },
    integrated_multimodal_description: {
      title: '画面与声音', hint: '谁在做什么？镜头怎么拍？也可以写对白和转场',
      icon: 'M4 11h16v9H4Zm0 0-1-5 15-3 1 5m-11-3 4 4m1-5 4 4',
      placeholder: '【镜头 1】 3秒\n中景。她蹲下…\n【对白】都装好了。',
    },
    overall_soundscape: {
      title: '整体声音', hint: '环境声、音效和声场',
      icon: 'M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4',
      placeholder: '保留空调底噪，拉链声与动作对齐…',
    },
    non_diegetic_music: {
      title: '背景音乐', hint: '配乐风格、起止时间，或写明无配乐',
      icon: 'M9 18V5l12-2v13M9 18c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2Zm12-2c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2Z',
      placeholder: '无背景音乐。',
    },
  };

  const HEADER_MAP = {
    主体定义: 'subject_definitions', 主体: 'subject_definitions', subject_definitions: 'subject_definitions',
    概述: 'summary', 剧情概述: 'summary', summary: 'summary',
    参考保留: 'reference_retention', 保留要求: 'reference_retention',
    保留说明: 'reference_retention', reference_retention: 'reference_retention', retention_analysis: 'reference_retention',
    画面与声音: 'integrated_multimodal_description', 画面与动作: 'integrated_multimodal_description',
    画面: 'integrated_multimodal_description', 详细描述: 'integrated_multimodal_description',
    integrated_multimodal_description: 'integrated_multimodal_description',
    detailed_description: 'integrated_multimodal_description',
    整体声音: 'overall_soundscape', 环境声: 'overall_soundscape', 声音: 'overall_soundscape',
    overall_soundscape: 'overall_soundscape', diegetic_sound: 'overall_soundscape',
    背景音乐: 'non_diegetic_music', 配乐: 'non_diegetic_music', non_diegetic_music: 'non_diegetic_music',
  };

  const headerNames = Object.keys(HEADER_MAP).sort((a, b) => b.length - a.length);
  const headerPattern = new RegExp(
    '^[ \\t]*(?:【(' + headerNames.join('|') + ')】|(' + headerNames.join('|') + ')[ \\t]*:)[ \\t]*(.*)$',
    'iu',
  );
  const anyHeader = /^[ \t]*(?:【[^】\n]{1,12}】|[a-z_]{3,40}[ \t]*:)[ \t]*(.*)$/u;

  /** 草稿 → {preamble, sections:[{key, token, body}]} */
  function parse(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const sections = [];
    let preamble = [];
    let current = null;
    for (const line of lines) {
      const match = headerPattern.exec(line);
      if (match) {
        const raw = (match[1] || match[2] || '').trim();
        const key = HEADER_MAP[raw.toLowerCase()] || HEADER_MAP[raw];
        if (!key) {
          (current ? current.body : preamble).push(line);
          continue;
        }
        const token = match[1] ? '【' + match[1] + '】' : (match[2] || '') + ':';
        current = {key, token, body: (match[3] || '').trim() ? [match[3].trim()] : []};
        sections.push(current);
        continue;
      }
      (current ? current.body : preamble).push(line);
    }
    const merged = new Map();
    for (const section of sections) {
      if (!merged.has(section.key)) merged.set(section.key, section);
      else merged.get(section.key).body.push(...section.body);
    }
    return {
      preamble: preamble.join('\n').trim(),
      sections: SECTION_ORDER.filter((key) => merged.has(key))
        .map((key) => ({...merged.get(key), body: merged.get(key).body.join('\n').trim()})),
    };
  }

  function compose(model) {
    const blocks = [];
    if (model.preamble) blocks.push(model.preamble);
    for (const section of model.sections) {
      const body = section.body.trim();
      if (!body) continue;
      blocks.push(section.token + '\n' + body);
    }
    return blocks.join('\n\n').trim();
  }

  function emptyModel() {
    return {
      preamble: '',
      sections: SECTION_ORDER.map((key) => ({
        key,
        token: '【' + SECTION_META[key].title + '】',
        body: '',
      })),
    };
  }

  function icon(path, className = 'structIcon') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', className);
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    node.setAttribute('d', path);
    svg.append(node);
    return svg;
  }

  function create(options) {
    const {
      getDraft, setDraft, getRefs, getExpanded, formatFor, formats, onChange, toast,
    } = options;
    let dialog = null;
    let model = null;
    let format = 'auto';
    let source = 'draft';
    let timer = 0;
    let output = null;
    const sourceText = () => (source === 'expanded' ? (getExpanded?.() || '') : (getDraft() || ''));

    function currentFormat() {
      if (format !== 'auto') return format;
      try {
        return formatFor?.() || 'h3';
      } catch {
        return 'h3';
      }
    }

    function build() {
      dialog = document.createElement('dialog');
      dialog.className = 'aiDialog structPanel';
      dialog.setAttribute('aria-label', '提示词结构');
      dialog.innerHTML = [
        '<div class="bar"><h2>提示词结构</h2><span class="structBadge" data-struct="badge"></span>',
        '<div class="structSwitch" data-struct="switch" role="group" aria-label="稿件来源" hidden>',
        '<button type="button" data-src="draft">原稿</button>',
        '<button type="button" data-src="expanded">扩写稿</button></div>',
        '<span class="grow"></span>',
        '<select data-struct="format" aria-label="提示词格式"></select>',
        '<button type="button" data-struct="copy" title="复制最终提示词">复制</button>',
        '<button type="button" data-struct="close" title="关闭">关闭</button></div>',
        '<div class="structBody"><div class="structSections" data-struct="sections"></div>',
        '<aside class="structOut"><header><strong>最终提示词</strong><small data-struct="outNote"></small></header>',
        '<pre data-struct="output"></pre><p class="structWarn" data-struct="warn" hidden></p>',
        '<footer><button type="button" data-struct="rebuild">从创作栏重新读取</button>',
        '<button type="button" data-struct="adopt" hidden>用扩写稿覆盖原稿</button></footer></aside></div>',
        '<footer class="aiFoot"><small data-struct="tip">每段改动会立即同步回创作栏，素材标签保持原样。</small>',
        '<span class="grow"></span><button type="button" class="primary" data-struct="close">完成</button></footer>',
      ].join('');
      document.body.append(dialog);

      dialog.querySelectorAll('[data-src]').forEach((button) => {
        button.onclick = () => {
          source = button.dataset.src;
          button.focus({ preventScroll: true });
          read();
          paint();
        };
      });
      dialog.querySelector('[data-struct="adopt"]').onclick = () => {
        const text = getExpanded?.() || '';
        if (!text.trim()) return;
        setDraft(text);
        source = 'draft';
        dialog.close();
        toast?.('已把扩写稿写回创作栏');
      };

      const pick = dialog.querySelector('[data-struct="format"]');
      pick.innerHTML = '<option value="auto">跟随模型</option>' +
        formats().map((item) => '<option value="' + item.id + '">' + item.label + '</option>').join('');
      pick.onchange = () => {
        format = pick.value;
        paint();
      };
      dialog.querySelectorAll('[data-struct="close"]').forEach((button) => {
        button.onclick = () => dialog.close();
      });
      dialog.querySelector('[data-struct="copy"]').onclick = async () => {
        const text = output?.text || '';
        try {
          await navigator.clipboard.writeText(text);
          toast?.('已复制最终提示词');
        } catch {
          const area = document.createElement('textarea');
          area.value = text;
          dialog.append(area);
          area.select();
          document.execCommand('copy');
          area.remove();
          toast?.('已复制最终提示词');
        }
      };
      dialog.querySelector('[data-struct="rebuild"]').onclick = () => {
        read();
        paint();
      };
      dialog.addEventListener('close', () => {
        clearTimeout(timer);
      });
    }

    function read() {
      model = parse(sourceText());
      const known = new Set(SECTION_ORDER);
      for (const section of model.sections) known.delete(section.key);
      for (const key of known) {
        model.sections.push({key, token: '【' + SECTION_META[key].title + '】', body: ''});
      }
      model.sections.sort((a, b) => SECTION_ORDER.indexOf(a.key) - SECTION_ORDER.indexOf(b.key));
    }

    function commit({quiet = false} = {}) {
      if (source !== 'draft') return;
      const text = compose(model);
      setDraft(text);
      paint({skipSections: true});
      if (!quiet) onChange?.(text);
    }

    function schedule(text) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const section = model.sections.find((item) => item.key === text.closest('[data-key]').dataset.key);
        if (!section) return;
        section.body = text.value;
        const count = text.closest('.structCard')?.querySelector('[data-count]');
        if (count) count.textContent = section.body.trim().length + ' 字';
        commit({quiet: true});
      }, 180);
    }

    function paint({skipSections = false} = {}) {
      if (!dialog) return;
      const expandedReady = Boolean(getExpanded?.()?.trim());
      const switchHost = dialog.querySelector('[data-struct="switch"]');
      switchHost.hidden = !expandedReady;
      switchHost.querySelectorAll('[data-src]').forEach((button) => {
        button.classList.toggle('on', button.dataset.src === source);
      });
      const badge = dialog.querySelector('[data-struct="badge"]');
      const structured = model.sections.some((section) => section.body.trim());
      badge.textContent = source === 'expanded' ? '扩写稿' : structured ? '六段结构' : '未分段';
      const pick = dialog.querySelector('[data-struct="format"]');
      if (pick.value !== format) pick.value = format;
      const active = currentFormat();
      const meta = formats().find((item) => item.id === active);

      if (!skipSections) {
        const host = dialog.querySelector('[data-struct="sections"]');
        host.replaceChildren(...model.sections.map((section) => card(section)));
        if (!structured) {
          const hint = document.createElement('p');
          hint.className = 'structEmpty';
          hint.textContent = '这段提示词还没有分段。可以直接在「画面与声音」里写，或点下面按六段整理。';
          const organize = document.createElement('button');
          organize.type = 'button';
          organize.className = 'primary';
          organize.textContent = '整理成六段';
          organize.onclick = () => organizeSections();
          if (source === 'draft') host.append(hint, organize);
          else host.append(hint);
        }
      }

      const text = sourceText();
      const refs = getRefs?.() || [];
      output = root.PromptFormat.compile(text, refs, active);
      const note = dialog.querySelector('[data-struct="outNote"]');
      note.textContent = meta
        ? '已映射为 ' + meta.label + (structured ? '' : '（原文未分段，保持原样）')
        : '';
      dialog.querySelector('[data-struct="output"]').textContent =
        output.text || '填写内容后显示最终提示词。';
      const warn = dialog.querySelector('[data-struct="warn"]');
      if (output.issue) {
        warn.hidden = false;
        warn.textContent = output.issue;
      } else if (output.structured && active !== 'native' && !output.text) {
        warn.hidden = false;
        warn.textContent = '内容不足以编译成目标格式，建议补全镜头时长。';
      } else warn.hidden = true;

      const adopt = dialog.querySelector('[data-struct="adopt"]');
      const chineseDoc = /【/.test(text) && model.sections.filter((section) => section.body.trim()).length > 1;
      adopt.hidden = source !== 'expanded';
      adopt.disabled = !chineseDoc;
      adopt.title = chineseDoc ? '把这份扩写稿写回创作栏，之后按原稿编译' : '这份扩写稿是英文分段文档，生成时直接交给引擎，不需要写回原稿';
      dialog.querySelector('[data-struct="tip"]').textContent = source === 'expanded'
        ? (chineseDoc ? '扩写稿是只读视图；需要改内容请写回原稿后在左栏编辑。' : '扩写稿是英文分段文档，生成时直接交给引擎；这里只做结构对照与格式预览。')
        : '每段改动会立即同步回创作栏，素材标签保持原样。';
    }

    function organizeSections() {
      const draft = getDraft() || '';
      const body = makeBodySection(draft.trim());
      model = emptyModel();
      const target = model.sections.find((item) => item.key === 'integrated_multimodal_description');
      target.body = body;
      commit({ quiet: true });
      paint();
      toast?.('已按六段整理');
    }

    function card(section) {
      const meta = SECTION_META[section.key];
      const wrap = document.createElement('section');
      wrap.className = 'structCard';
      wrap.dataset.key = section.key;
      const head = document.createElement('header');
      head.append(icon(meta.icon));
      const title = document.createElement('h3');
      title.textContent = meta.title;
      const hint = document.createElement('span');
      hint.className = 'structHint';
      hint.textContent = meta.hint;
      const count = document.createElement('small');
      count.dataset.count = '';
      count.textContent = section.body.trim().length + ' 字';
      head.append(title, hint, count);
      const area = document.createElement('textarea');
      area.rows = section.key === 'integrated_multimodal_description' ? 5 : 2;
      area.value = section.body;
      area.placeholder = meta.placeholder;
      area.spellcheck = false;
      if (source === 'expanded') {
        area.readOnly = true;
        area.classList.add('readOnly');
      } else {
        area.oninput = () => {
          autoGrow(area);
          schedule(area);
        };
      }
      wrap.append(head, area);
      requestAnimationFrame(() => autoGrow(area));
      return wrap;
    }

    function autoGrow(area) {
      area.style.height = 'auto';
      area.style.height = Math.min(320, Math.max(48, area.scrollHeight + 2)) + 'px';
    }

    function makeBodySection(value) {
      if (!value) return '';
      const lines = value.split('\n');
      const headed = lines.some((line) => anyHeader.test(line));
      if (headed) return value;
      return value;
    }

    return {
      open() {
        if (!dialog) build();
        read();
        format = 'auto';
        source = 'draft';
        paint();
        if (!dialog.open) dialog.showModal();
      },
      close() {
        dialog?.close();
      },
      refresh() {
        if (dialog?.open) {
          read();
          paint();
        }
      },
      get isOpen() {
        return Boolean(dialog?.open);
      },
    };
  }

  root.PromptStructurePanel = {create, parse, compose, SECTION_ORDER, SECTION_META};
})(typeof globalThis !== 'undefined' ? globalThis : this);
