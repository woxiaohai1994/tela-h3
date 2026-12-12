/**
 * 提示词结构面板：左边写原稿（支持 @ 素材），右边看结果。
 *
 * 分工：左栏是唯一的输入源，用户想把话说多长都行；右栏有两个模式——
 * 「结构化」把结果拆成可编辑的六段卡片（标签是芯片，手打字破坏不了），
 * 「最终提示词」是编译后的只读纯文本（防止手改把 [Shot 1] / <Subject 1> 改坏）。
 * 两个模式共用同一个复制按钮，永远只复制纯文本。
 *
 * 结构解析来自主站 video-prompt-structure.js；编辑器复用创作栏的 RefComposer。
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
        current = { key, token, body: (match[3] || '').trim() ? [match[3].trim()] : [] };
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
        .map((key) => ({ ...merged.get(key), body: merged.get(key).body.join('\n').trim() })),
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

  const GEAR = 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 2h-4l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z';
  const PLUS = 'M12 5v14M5 12h14';
  // lucide sliders-horizontal：和创作栏 #params 上一模一样的图标。
  const SLIDERS = 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4';

  const esc = (value) =>
    String(value == null ? '' : value).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );

  function create(options) {
    const {
      getDraft, setDraft, getRefs, getExpanded, onAdopt, expand,
      loadProviders, providers, getProvider, setProvider,
      formatFor, formats, onChange, toast, openSetup, getPrevious, getPreviousDraft, onExpanded,
      createEditor, restoreMention, listButton, thumb, pickFiles, tilesHTML,
      paramsLabel, openParams,
    } = options;

    let dialog = null;
    let model = null;
    let format = 'auto';
    let source = 'draft';     // 右栏在看哪份内容：原稿 / 扩写稿
    let view = 'structured';  // 右栏模式：结构化卡片 / 最终提示词
    let draftAtExpand = '';   // 上一次扩写时左栏写的原稿，用来判断「原稿已改」
    let cardTimer = 0;
    let draftTimer = 0;
    let output = null;
    let expandedText = '';
    let busy = false;
    let dom = null;
    let editor = null;
    let emittedDraft = '';

    // 面板里的下拉统一走系统的 listButton（点击由全局委托打开 popover 列表）；
    // 没拿到组件时退回原生 select，至少不会空着。
    const pickList = (key, items, value) => {
      if (listButton) return listButton(key, items, value, ' data-struct="' + key + '" data-wide="1"');
      return '<select data-list="' + key + '" data-struct="' + key + '">' +
        items.map(([v, label]) =>
          '<option value="' + esc(v) + '"' + (v === value ? ' selected' : '') + '>' + esc(label) + '</option>',
        ).join('') +
        '</select>';
    };
    const pickValue = (key) => dialog?.querySelector('[data-list="' + key + '"]')?.value || '';

    const draftText = () => (editor ? editor.value : (getDraft() || ''));
    const sourceText = () => (source === 'expanded' ? (expandedText || getExpanded?.() || '') : draftText());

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
        '<div class="bar"><h2>提示词结构</h2>',
        '<span class="grow"></span>',
        // 扩写用的模型与接口设置放顶栏：左栏只留「写提示词 + 传素材」两件事。
        '<span class="structPick" data-struct="providerHost"></span>',
        '<button type="button" class="structGear" data-struct="aiSetup" title="扩写接口设置"></button>',
        '<span class="structPick" data-struct="formatHost"></span>',
        '<button type="button" data-struct="copy" title="复制最终提示词（纯文本）">复制</button>',
        '<button type="button" data-struct="close" title="关闭">关闭</button></div>',

        '<div class="structBody">',

        '<section class="structDraft" data-struct="draftPane">',
        // 标题在框外，和右栏「结构化」的标题同一层级，不再塞进输入框。
        '<header class="structDraftHead"><strong>原稿</strong>',
        '<span class="grow"></span><small data-struct="draftCount"></small></header>',
        // 框里只有两件东西：正文占满高度、上传组件压到底部。
        // 结构和创作栏的提示词框完全一致（.compose > .promptWrap > .prompt + .inputs），
        // 素材格、加号、@ 引用、悬停预览、大图预览都由 app.js 那一份代码接管。
        '<div class="compose structCompose">',
        '<div class="promptWrap">',
        '<div class="prompt" data-struct="editorHost" contenteditable="true" role="textbox" aria-multiline="true" aria-label="原稿" spellcheck="false" data-placeholder="想到什么就写什么，一句话、几个关键词、半句话都行&#10;写乱了也不用管，写完点「扩写」，AI 会整理成标准提示词"></div>',
        '</div>',
        '<div class="inputs" data-struct="assets" role="group" aria-label="已上传素材"></div>',
        '</div>',
        '</section>',

        '<section class="structResult">',
        // 视图切换（结构化 / 最终提示词）从顶栏挪到右栏标题位：
        // 「原稿 / 扩写稿」那组按钮取消，右栏自动显示最近一次的结果，当前是哪份看右边徽标。
        '<header>',
        '<div class="structTabs" data-struct="tabs" role="tablist" aria-label="结果视图">',
        '<button type="button" role="tab" data-view="structured">结构化</button>',
        '<button type="button" role="tab" data-view="final">最终提示词</button></div>',
        '<span class="grow"></span>',
        '<span class="structBadge" data-struct="badge"></span></header>',
        '<div class="structSections" data-struct="sections"></div>',
        '<div class="structFinal" data-struct="finalHost" hidden>',
        '<pre data-struct="output"></pre>',
        '<p class="structWarn" data-struct="warn" hidden></p></div>',
        '</section></div>',

        '<footer class="aiFoot"><small data-struct="tip"></small>',
        '<span class="grow"></span>',
        // 生成参数就在这一条底栏里调：扩写完不用退出去改分辨率/时长/推理质量，
        // 点这里浮出的还是创作栏那个 #popup（同一份代码），调完直接「采用并生成」。
        '<button type="button" class="structParams" data-struct="params" title="生成参数：分辨率、时长、推理质量、声音"></button>',
        // 扩写是左栏的动作，跟「完成」并到同一条底栏，左栏就彻底干净了。
        '<label class="structKeep" data-struct="aiKeepRow" hidden title="把上一次的扩写稿当基线，你这次只写要改的地方"><input type="checkbox" data-struct="aiPrev"><span>接着上一次改</span></label>',
        '<span class="structAiStatus" data-struct="aiStatus" role="status"></span>',
        '<button type="button" class="structRun" data-struct="aiRun">扩写</button>',
        '<button type="button" class="primary" data-struct="adoptRun" hidden>采用并生成</button>',
        '<button type="button" class="primary" data-struct="done">完成</button></footer>',
      ].join('');
      document.body.append(dialog);

      const q = (name) => dialog.querySelector('[data-struct="' + name + '"]');
      dom = {
        tabs: q('tabs'), badge: q('badge'), sections: q('sections'),
        finalHost: q('finalHost'), output: q('output'), warn: q('warn'),
        tip: q('tip'), adoptRun: q('adoptRun'), done: q('done'),
        draftPane: q('draftPane'), editorHost: q('editorHost'), draftCount: q('draftCount'),
        assets: q('assets'), aiPrev: q('aiPrev'), aiKeepRow: q('aiKeepRow'),
        providerHost: q('providerHost'), aiRun: q('aiRun'), aiStatus: q('aiStatus'),
        formatHost: q('formatHost'), copy: q('copy'),
        params: q('params'),
      };

      q('aiSetup').prepend(icon(GEAR, 'structIcon'));
      dom.params.innerHTML = '';
      dom.params.append(icon(SLIDERS, 'structIcon'));
      const paramLabel = document.createElement('span');
      paramLabel.className = 'structParamLabel';
      dom.params.append(paramLabel);
      dom.paramLabel = paramLabel;
      dom.params.onclick = () => openParams?.(dom.params);

      // 左栏编辑器：和创作栏同一套 @ 芯片逻辑，只是宿主不同。
      if (createEditor) {
        editor = createEditor(dom.editorHost, {
          onChange: () => {
            paintDraftMeta();
            if (source === 'draft') queueDraftRepaint();
            // 扩写稿在右栏时，左栏再改字不改结果，只在徽标上标一句「原稿已改」。
            else paintBadge(model.sections.some((section) => section.body.trim()));
          },
          onResize: () => paintDraftMeta(),
          onKeyDown: (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              runExpand();
            }
          },
        });
      } else {
        dom.editorHost.contentEditable = 'false';
        dom.editorHost.textContent = '编辑器没有加载，先刷新页面。';
      }

      dom.tabs.querySelectorAll('[data-view]').forEach((button) => {
        button.onclick = () => {
          view = button.dataset.view === 'final' ? 'final' : 'structured';
          button.focus({ preventScroll: true });
          if (view === 'structured' && source === 'draft') read();
          paint();
        };
      });

      dom.formatHost.innerHTML = pickList(
        'format',
        [['auto', '跟随模型'], ...formats().map((item) => [item.id, item.label])],
        format,
      );

      // 素材格完全复用创作栏那套：data-do=remove / sources，点击开大图预览、
      // 悬停出 peek、加号弹来源菜单，都由 app.js 的全局委托处理，这里不再自己接。

      // 把当前任务的素材标签交给芯片模块：扩写稿里模型写的「视频1 / 图1」
      // 没有 @，但同样是素材引用，也要渲染成芯片。
      root.PromptChips?.setTags?.(() => (getRefs?.() || []).map((asset) => asset.tag));

      // listButton 选完会派发 change，这里统一接住（按钮重建后委托依然有效）。
      dialog.addEventListener('change', (event) => {
        const el = event.target.closest('[data-list]');
        if (!el || !dialog.contains(el)) return;
        if (el.dataset.list === 'provider') {
          setProvider?.(el.value);
          hintKey();
        } else if (el.dataset.list === 'format') {
          format = el.value;
          paint();
        }
      });

      dialog.querySelector('[data-struct="close"]').onclick = () => dialog.close();
      dom.done.onclick = () => dialog.close();
      dom.copy.onclick = () => copyOutput();
      dom.adoptRun.onclick = () => adopt(true);
      q('aiSetup').onclick = () => openSetup?.();
      dom.aiRun.onclick = () => runExpand();

      dialog.addEventListener('close', () => {
        emitDraft();
        restoreMention?.();
      });
    }

    function paintDraftMeta() {
      if (!dom) return;
      const text = draftText();
      dom.draftCount.textContent = text.trim() ? root.PromptChips.count(text) + ' 字' : '';
      dom.editorHost.classList.toggle('empty', !text.trim());
    }

    // 底栏那颗按钮读的是创作栏同一份 cfg（分辨率 · 时长），
    // 所以在面板里改完参数，这里要跟着刷一下，不然显示的还是旧值。
    function paintParams() {
      if (!dom?.paramLabel) return;
      const label = paramsLabel?.() || '';
      dom.paramLabel.textContent = label;
      dom.params.classList.toggle('empty', !label);
    }

    // 已经上传（并加入本次任务）的素材：直接调创作栏的同一个 referenceTiles()，
    // 标记、加号、点击行为一字不差；拿不到时退回本地最小实现。
    function paintAssets() {
      if (!dom) return;
      const list = getRefs?.() || [];
      const html = tilesHTML?.();
      if (html != null) dom.assets.innerHTML = html;
      else {
        dom.assets.innerHTML = list
          .map(
            (a) =>
              '<button type="button" class="tile filled" data-do="remove" data-id="' + esc(a.id) +
              '" title="插入 ' + esc(a.tag) + '">' + (thumb?.(a.id) || '') +
              '<span>' + esc(String(a.tag || '').replace(/^@/, '')) + '</span></button>',
          )
          .join('') +
          '<button type="button" class="tile" data-do="sources" aria-label="添加素材">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true" class="tilePlus"><path d="' + PLUS + '"/></svg></button>';
      }
      dom.assets.classList.toggle('empty', !list.length);
    }

    function read() {
      model = parse(sourceText());
      // 原稿是边写边补的编辑态，六段都摆出来；扩写稿只显示模型真正写出来的段。
      if (source !== 'expanded') {
        const known = new Set(SECTION_ORDER);
        for (const section of model.sections) known.delete(section.key);
        for (const key of known) {
          model.sections.push({ key, token: '【' + SECTION_META[key].title + '】', body: '' });
        }
      }
      model.sections.sort((a, b) => SECTION_ORDER.indexOf(a.key) - SECTION_ORDER.indexOf(b.key));
    }

    function emitDraft() {
      if (!editor) return;
      const text = editor.value;
      if (text === emittedDraft) return;
      emittedDraft = text;
      setDraft(text);
    }

    function commit({ quiet = false } = {}) {
      if (source !== 'draft') return;
      const text = compose(model);
      if (editor) {
        editor.value = text;
        paintDraftMeta();
      } else setDraft(text);
      paint({ skipSections: true });
      if (!quiet) onChange?.(text);
    }

    // 卡片改动：原稿的卡片写回左栏，扩写稿的卡片只改这一版结果。
    function schedule(area) {
      const key = area.closest('[data-key]')?.dataset.key;
      const section = model.sections.find((item) => item.key === key);
      if (!section) return;
      const value = root.PromptChips.read(area);
      section.body = value;
      const count = area.closest('.structCard')?.querySelector('[data-count]');
      if (count) count.textContent = root.PromptChips.count(value) + ' 字';
      clearTimeout(cardTimer);
      cardTimer = setTimeout(() => {
        if (source === 'expanded') {
          expandedText = compose(model);
          paintOutput();
          // 卡片上改一个字，提示词框里那份扩写稿也跟着变，不用再点「采用」。
          onAdopt?.(expandedText, { brief: draftText(), quiet: true });
        } else {
          commit({ quiet: true });
        }
      }, 180);
    }

    // 用户在左栏手改原稿时，结构化视图跟着重新解析（停顿后，避免每敲一个字都重排）。
    function queueDraftRepaint() {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        if (!dialog?.open || source !== 'draft' || view !== 'structured') return;
        read();
        paintSections(model.sections.some((section) => section.body.trim()));
        paintOutput();
      }, 320);
    }

    function hintKey() {
      const item = (providers?.() || []).find((p) => p.slug === pickValue('provider'));
      if (item && !item.has_key) setStatus('这个供应商还没填密钥，点右边的齿轮配置');
    }

    function setStatus(text, kind) {
      if (!dom) return;
      dom.aiStatus.textContent = text || '';
      dom.aiStatus.title = text || '';
      dom.aiStatus.classList.toggle('warn', kind === 'warn');
    }

    // 素材进模型的情况：图 / 视频 / 音频分别几条，没送上去的也点名
    function mediaLine(data) {
      const sent = data.media_sent || {};
      const names = { image: '图', video: '视频', audio: '音频' };
      const bits = Object.keys(names)
        .filter((kind) => sent[kind])
        .map((kind) => names[kind] + ' ' + sent[kind]);
      const out = [];
      if (bits.length) out.push('已进模型 ' + bits.join(' · '));
      const missed = data.media_skipped || [];
      if (missed.length) out.push('没送上：' + missed.join('、'));
      return out.length ? ' · ' + out.join(' · ') : '';
    }

    function fillProviders() {
      // 只列已经配好密钥、当下真能用的模型；未配置的留在设置页里配。
      const list = (providers?.() || []).filter((p) => p.has_key);
      if (!list.length) {
        dom.providerHost.innerHTML =
          '<button type="button" class="listButton" data-struct="noProvider" title="先配置一个扩写模型">还没配置模型</button>';
        return;
      }
      const keep = pickValue('provider') || getProvider?.() || '';
      const chosen = list.some((p) => p.slug === keep) ? keep : list[0].slug;
      dom.providerHost.innerHTML = pickList(
        'provider',
        list.map((p) => [p.slug, p.name]),
        chosen,
      );
      setProvider?.(chosen);
    }

    async function refreshProviders() {
      try {
        await loadProviders?.();
        fillProviders();
        hintKey();
      } catch (e) {
        setStatus(e.message || '读不到扩写接口配置', 'warn');
      }
    }

    async function runExpand() {
      if (busy) return;
      const draft = draftText().trim();
      if (!draft) return setStatus('先在左栏写点想法', 'warn');
      if (draft.length > 4000) return setStatus('原稿太长了，请精简到 4000 字以内', 'warn');

      busy = true;
      dialog.classList.add('busy');
      dom.aiRun.disabled = true;
      dom.aiRun.textContent = '扩写中…';
      setStatus('正在扩写…');
      try {
        const data = await expand?.({
          draft,
          provider: pickValue('provider') || undefined,
          previous: getPrevious?.() || null,
          previousDraft: getPreviousDraft?.() || null,
          includePrevious: !!dom.aiPrev.checked && !!getPrevious?.(),
        });
        if (!data || !data.text) throw Error('扩写接口没有返回内容');
        expandedText = data.text;
        source = 'expanded';
        draftAtExpand = draft;
        onExpanded?.(data, { draft });
        // 扩写完不用再点一次「采用」：结果直接放进提示词框，原稿留在旁边随时切回来。
        onAdopt?.(data.text, { brief: draft, quiet: true });
        read();
        paint();
        setStatus(
          (data.mode_name ? data.mode_name + ' · ' : '') + (data.model || '') + ' · ' +
          data.seconds + ' 秒' +
          // 素材有没有真进模型，明说：没带上去的稿子不必浪费一次渲染去试
          (mediaLine(data)) +
          (data.movedMode ? ' · 已切到' + data.mode_name : '') +
          (data.complete ? '' : ' · ' + ((data.problems || []).length
            ? (data.problems.length + ' 处不合官方格式')
            : '字段不完整')),
        );
      } catch (e) {
        setStatus(e.message || '扩写失败', 'warn');
      } finally {
        busy = false;
        dialog.classList.remove('busy');
        dom.aiRun.disabled = false;
        dom.aiRun.textContent = '扩写';
      }
    }

    function adopt(run) {
      const text = (expandedText || getExpanded?.() || '').trim();
      if (!text) return;
      emitDraft();
      dialog.close();
      onAdopt?.(text, { run, brief: draftText().trim() });
    }

    async function copyOutput() {
      const text = output?.text || '';
      if (!text) return toast?.('还没有可复制的最终提示词');
      try {
        await navigator.clipboard.writeText(text);
        toast?.('已复制最终提示词（纯文本）');
      } catch {
        const area = document.createElement('textarea');
        area.value = text;
        area.className = 'structCopyFallback';
        dialog.append(area);
        area.select();
        document.execCommand('copy');
        area.remove();
        toast?.('已复制最终提示词（纯文本）');
      }
    }

    // 右栏顶部的小徽标：看的是哪一份、切了几段、原稿在扩写之后有没有又改过。
    // 「原稿 / 扩写稿」那组按钮取消后，这份状态就全靠它交代。
    function paintBadge(structured) {
      if (!dom) return;
      const filled = model.sections.filter((section) => section.body.trim()).length;
      const label = source === 'expanded'
        ? (structured ? '扩写稿 · ' + filled + ' 段' : '扩写稿 · 未分段')
        : (structured ? '六段结构' : '未分段');
      const before = String(draftAtExpand || getPreviousDraft?.() || '').trim();
      const stale = source === 'expanded' && Boolean(before) && before !== draftText().trim();
      dom.badge.textContent = stale ? label + ' · 原稿已改' : label;
      dom.badge.classList.toggle('stale', stale);
      dom.badge.title = stale ? '左栏的原稿在扩写之后又改过，重新扩写才会同步' : '';
    }

    function paint({ skipSections = false } = {}) {
      if (!dialog) return;
      // 有上一次扩写稿时默认「接着上一次改」：用户通常只写要改的那一句。
      const hasPrevious = Boolean(getPrevious?.());
      dom.aiKeepRow.hidden = !hasPrevious;
      if (!hasPrevious) {
        dom.aiPrev.checked = false;
        dom.aiPrev.dataset.touched = '';
      } else if (!dom.aiPrev.dataset.touched) {
        dom.aiPrev.checked = true;
      }

      const structured = model.sections.some((section) => section.body.trim());
      paintBadge(structured);
      paintParams();

      dom.tabs.querySelectorAll('[data-view]').forEach((button) => {
        const on = button.dataset.view === view;
        button.classList.toggle('on', on);
        button.setAttribute('aria-selected', String(on));
      });
      dom.sections.hidden = view !== 'structured';
      dom.finalHost.hidden = view !== 'final';
      dialog.classList.toggle('showFinal', view === 'final');


      // 即使当前在「最终提示词」模式也重建卡片，避免切来源后留下上一份的旧卡片。
      if (!skipSections) paintSections(structured);
      paintOutput();

      // 扩写稿一出来就已经放进提示词框了，所以这里只留「采用并生成」这条捷径，
      // 「完成」常驻（关掉面板，回创作栏继续改）。
      const adoptable = source === 'expanded' && structured;
      dom.adoptRun.hidden = !adoptable;
      const tipText = source === 'expanded'
        ? (structured
          ? '扩写稿已经放进提示词框，可以逐段微调；改动会实时同步，「采用并生成」直接交给引擎。'
          : '这份扩写稿没有识别出分段，可以直接改全文后采用。')
        : '';
      dom.tip.textContent = tipText;
      dom.tip.hidden = !tipText;
    }

    function paintOutput() {
      if (!dialog) return;
      const active = currentFormat();
      const meta = formats().find((item) => item.id === active);
      const text = sourceText();
      const refs = getRefs?.() || [];
      output = root.PromptFormat.compile(text, refs, active);
      dom.output.textContent = output.text || '填写内容后显示最终提示词。';
      dom.output.classList.toggle('empty', !output.text);
      if (output.issue) {
        dom.warn.hidden = false;
        dom.warn.textContent = output.issue;
      } else if (output.structured && active !== 'native' && !output.text) {
        dom.warn.hidden = false;
        dom.warn.textContent = '内容不足以编译成目标格式，建议补全镜头时长。';
      } else dom.warn.hidden = true;
      void meta;
    }

    function paintSections(structured) {
      const host = dom.sections;
      // 扩写稿没能切出任何已知段落时，退回整段文本编辑，避免内容凭空消失。
      if (source === 'expanded' && !structured) {
        const wrap = document.createElement('section');
        wrap.className = 'structCard';
        const head = document.createElement('header');
        head.append(icon(SECTION_META.summary.icon));
        const title = document.createElement('h3');
        title.textContent = '扩写稿全文';
        const hint = document.createElement('span');
        hint.className = 'structHint';
        hint.textContent = '没有识别到字段名，直接改这里的全文';
        head.append(title, hint);
        const area = document.createElement('textarea');
        area.rows = 14;
        area.value = expandedText || getExpanded?.() || '';
        area.spellcheck = false;
        area.oninput = () => {
          clearTimeout(cardTimer);
          cardTimer = setTimeout(() => {
            expandedText = area.value;
            paintOutput();
          }, 180);
        };
        wrap.append(head, area);
        host.replaceChildren(wrap);
        return;
      }

      host.replaceChildren(...model.sections.map((section) => card(section)));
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
      count.textContent = root.PromptChips.count(section.body) + ' 字';
      head.append(title, hint, count);
      wrap.append(head, editorFor(section.key, section.body, meta.placeholder));
      return wrap;
    }

    /** 卡片正文：语义标签渲染成芯片，其余文字照常输入。 */
    function editorFor(key, text, placeholder) {
      // 主体芯片显示哪份素材，只按 H3 规范里「主体定义」那段的写法认：
      // <Subject 1> is the … in <Picture 1> / 【主体 1】 @图1…
      // 定义在另一张卡片里，所以把那一段正文交进去（不传整篇，避免按别处的素材名瞎配）。
      const definitions = model.sections.find((section) => section.key === 'subject_definitions');
      return root.PromptChips.createEditor({
        section: key,
        text,
        placeholder,
        subjectText: definitions?.body || '',
        onInput: (value, host) => schedule(host),
      });
    }

    return {
      open(openOptions = {}) {
        if (!dialog) build();
        // 扩写稿只存在创作栏那一份 aiPlan 里（面板自己不再留副本），
        // 所以每次进来都从它读，清空提示词后这里也就跟着空了。
        expandedText = getExpanded ? (getExpanded() || '') : (expandedText || '');
        const initial = openOptions.draft != null ? String(openOptions.draft) : (getDraft() || '');
        if (editor) editor.value = initial;
        emittedDraft = editor ? editor.value : initial;
        format = 'auto';
        if (dom?.aiPrev) dom.aiPrev.dataset.touched = '';
        // 有扩写稿就默认回到扩写稿：扩写是花了时间的东西，退出去看别的再进来不该只剩原稿。
        // 左栏原稿一直都在，点「扩写」随时按新原稿再生成一份。
        source = openOptions.source === 'draft' ? 'draft' : (expandedText ? 'expanded' : 'draft');
        draftAtExpand = getPreviousDraft?.() || draftAtExpand;
        view = 'structured';
        if (source === 'draft' && openOptions.source === 'expanded' && !expandedText) {
          toast?.('还没有扩写稿，先在左栏写一句想法再点扩写');
        }
        read();
        paintDraftMeta();
        paintAssets();
        paint();
        if (!dialog.open) dialog.showModal();
        refreshProviders();
        if (openOptions.focus === 'expand') {
          editor?.focus();
        } else if (openOptions.focus === 'draft') {
          editor?.focus();
        }
      },
      close() {
        dialog?.close();
      },
      refresh() {
        if (dialog?.open) {
          expandedText = getExpanded ? (getExpanded() || '') : (expandedText || '');
          // 扩写稿被清掉了，右栏就退回原稿，别停在一份已经不存在的稿子上。
          if (source === 'expanded' && !expandedText) source = 'draft';
          read();
          paintAssets();
          paint();
        }
      },
      refreshProviders() {
        if (dialog?.open) fillProviders();
      },
      // 面板开着时参数被改（面板里的浮层或别处），底栏那颗按钮要跟上。
      refreshParams() {
        if (dialog?.open) paintParams();
      },
      // 悬停规则卡要知道现在看的是哪份稿子（原稿 / 扩写稿）。
      currentSource() {
        return source;
      },
      // 别处（悬停规则卡）改了正文：把改动交给面板，重新解析重画，但不再回抛 setDraft。
      replaceSource(text, which) {
        if (!dialog?.open) return;
        const value = String(text || '');
        const side = which === 'expanded' ? 'expanded' : 'draft';
        if (side === 'expanded') expandedText = value;
        else if (editor) {
          editor.value = value;
          emittedDraft = value;
          setDraft(value);
        }
        if (source !== side) return;
        read();
        paintDraftMeta();
        paint();
        paintOutput();
      },
      get editor() {
        return editor;
      },
      get isOpen() {
        return Boolean(dialog?.open);
      },
    };
  }

  root.PromptStructurePanel = { create, parse, compose, SECTION_ORDER, SECTION_META };
})(typeof globalThis !== 'undefined' ? globalThis : this);
