// 提示词编辑器：把 @ 素材、芯片插入/删除、纯文本复制这一套做成可复用实例。
// 创作栏的 #prompt 是第一个实例，结构面板左栏是第二个，两者共用同一份判定逻辑。
(function () {
  const TAG_PATTERN = /@(?:图|视频|音频)\d+/g;
  const AT_PREFIX = /@(?:图|视频|音频)?\d*$/;
  const MEDIA_LABELS = { Picture: 'image', Video: 'video', Audio: 'audio' };
  const HEADINGS = {
    subject_definitions: '主体',
    summary: '概述',
    retention_analysis: '保留要求',
    detailed_description: '画面',
    integrated_multimodal_description: '画面',
    overall_soundscape: '环境声',
    non_diegetic_music: '配乐',
  };

  const esc = (value) =>
    String(value == null ? '' : value).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );

  const instances = new Set();
  let active = null;

  function readText(node, tags, out = { text: '' }) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        out.text += child.data;
        continue;
      }
      if (child.nodeType !== 1) continue;
      if (child.dataset && child.dataset.ref) {
        out.text += tags.get(child.dataset.ref) || '【素材已缺失】';
        continue;
      }
      if (child.tagName === 'BR') {
        if (child.nextSibling) out.text += '\n';
        continue;
      }
      if (/^(DIV|P)$/.test(child.tagName) && child.previousSibling) out.text += '\n';
      readText(child, tags, out);
    }
    return out.text;
  }

  function create(options = {}) {
    const host = options.host;
    if (!host) throw Error('RefComposer 需要一个 host 元素');

    const state = { range: null, composing: false, lastPlain: '' };

    const tagsNow = () => options.getTags?.() || new Map();
    const canMention = () => (options.canMention ? !!options.canMention() : true);

    function bindingsFor(text) {
      const tags = tagsNow();
      const used = new Set(String(text || '').match(TAG_PATTERN) || []);
      return Object.fromEntries(
        [...tags].filter(([, tag]) => used.has(tag)).map(([id, tag]) => [tag, id]),
      );
    }

    function chipHTML(asset) {
      return (
        '<span class="refChip" contenteditable="false" tabindex="0" role="button" aria-label="预览' +
        esc(asset.tag) +
        '" data-ref="' +
        esc(asset.id) +
        '">' +
        (options.thumbHTML ? options.thumbHTML(asset) : '') +
        '<span>' +
        esc(String(asset.tag || '').slice(1)) +
        '</span></span>'
      );
    }

    function markup(text) {
      const source = options.readable ? options.readable(String(text || '')) : String(text || '');
      const bindings = bindingsFor(source);
      return esc(source).replace(TAG_PATTERN, (tag) => {
        const id = bindings[tag];
        const asset = id && options.getAsset ? options.getAsset(id) : null;
        return asset ? chipHTML({ ...asset, tag }) : tag;
      });
    }

    function serialize(root = host) {
      return readText(root, tagsNow()).replace(/\u00a0/g, ' ');
    }

    const api = {
      host,

      get value() {
        return serialize(host);
      },
      set value(text) {
        host.innerHTML = markup(text);
        state.range = null;
        host.scrollTop = 0;
        state.lastPlain = serialize(host);
      },

      get range() {
        return state.range;
      },

      serialize,

      remember(range) {
        const selection = getSelection();
        const live = range || (selection.rangeCount ? selection.getRangeAt(0) : null);
        if (live && host.contains(live.commonAncestorContainer)) state.range = live.cloneRange();
      },

      // 把光标放回上次的位置；仓库为空时落在开头，有内容时落在末尾。
      restore(focus = true) {
        const empty = !serialize(host);
        const hasRange = !empty && state.range && host.contains(state.range.commonAncestorContainer);
        const range = hasRange ? state.range.cloneRange() : document.createRange();
        if (!hasRange) {
          range.selectNodeContents(host);
          range.collapse(empty);
        }
        if (focus) {
          options.onBeforeFocus?.();
          host.focus({ preventScroll: true });
        }
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        state.range = range.cloneRange();
        if (focus) host.scrollTop = hasRange ? host.scrollTop : empty ? 0 : host.scrollHeight;
        return range;
      },

      focus() {
        return api.restore(true);
      },

      // 插入一枚素材芯片：mention=true 时顺手吃掉用户为触发弹窗敲下的那个 "@"。
      insertRef(id, { mention = false } = {}) {
        const asset = options.getAsset?.(id);
        if (!asset) return false;
        const tag = tagsNow().get(id) || asset.tag;
        const range = api.restore(true);
        if (mention && range.startContainer.nodeType === 3) {
          const prefix = range.startContainer.data.slice(0, range.startOffset).match(AT_PREFIX);
          if (prefix) range.setStart(range.startContainer, range.startOffset - prefix[0].length);
        }
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand(
          'insertHTML',
          false,
          chipHTML({ ...asset, tag }).replace('class="refChip"', 'class="refChip" data-inserted="1"') +
            '&#32;',
        );
        const inserted = host.querySelector('[data-inserted]');
        if (inserted) {
          delete inserted.dataset.inserted;
          const caret = document.createRange();
          const tail = inserted.nextSibling;
          if (tail && tail.nodeType === 3) caret.setStart(tail, /^[\s\u00a0]/.test(tail.data) ? 1 : 0);
          else caret.setStartAfter(inserted);
          caret.collapse(true);
          selection.removeAllRanges();
          selection.addRange(caret);
        }
        api.remember();
        options.onChange?.();
        return true;
      },

      // 把正文里的 @图1 文字变成芯片；已经在芯片里的不再重复包裹。
      chipify() {
        if (state.composing) return;
        const tags = tagsNow();
        const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.parentElement?.closest('.refChip')) continue;
          if (node.data.match(TAG_PATTERN)) nodes.push(node);
        }
        for (const node of nodes) {
          const template = document.createElement('template');
          template.innerHTML = markup(node.data);
          if (template.content.querySelector('.refChip')) node.replaceWith(template.content);
        }
        options.onResize?.();
      },

      isActive() {
        return active === api;
      },

      isFocused() {
        return document.activeElement === host || host.contains(document.activeElement);
      },

      destroy() {
        instances.delete(api);
        if (active === api) active = null;
      },
    };

    // 保持和旧代码一致的 `prompt.value` 用法：读是序列化文本，写会重建芯片。
    Object.defineProperty(host, 'value', {
      configurable: true,
      enumerable: false,
      get() {
        return api.value;
      },
      set(text) {
        api.value = text;
      },
    });

    host.addEventListener('compositionstart', () => {
      state.composing = true;
    });
    host.addEventListener('compositionend', () => {
      state.composing = false;
      options.onResize?.();
    });
    host.addEventListener('focus', () => {
      active = api;
      options.onFocus?.(api);
    });
    host.addEventListener('blur', () => {
      if (options.isMentionOpen && !options.isMentionOpen()) api.chipify();
      options.onBlur?.(api);
    });
    host.addEventListener('input', () => {
      api.remember();
      options.onChange?.();
      if (state.composing || !canMention()) {
        options.onMentionClose?.();
        return;
      }
      const range = state.range;
      const before = range && range.startContainer.nodeType === 3
        ? range.startContainer.data.slice(0, range.startOffset)
        : '';
      if (before.endsWith('@')) options.onMention?.(api);
      else options.onMentionClose?.();
    });
    host.addEventListener('beforeinput', (event) => {
      if (event.isComposing) return;
      if (!['deleteContentBackward', 'deleteContentForward'].includes(event.inputType)) return;
      const selection = getSelection();
      if (!selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      const node = range.startContainer;
      const offset = range.startOffset;
      const back = event.inputType === 'deleteContentBackward';
      const neighbor =
        node.nodeType === 3
          ? back && offset === 0
            ? node.previousSibling
            : !back && offset === node.length
              ? node.nextSibling
              : null
          : node.childNodes[offset - (back ? 1 : 0)];
      if (neighbor?.classList?.contains('refChip')) {
        event.preventDefault();
        range.selectNode(neighbor);
        document.execCommand('delete');
      }
    });
    host.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!text && event.clipboardData?.files.length) return;
      event.preventDefault();
      document.execCommand(
        'insertHTML',
        false,
        markup(String(text).replace(/\r\n?/g, '\n')).replaceAll('\n', '<br>'),
      );
      api.chipify();
      options.onChange?.();
    });
    for (const type of ['copy', 'cut']) {
      host.addEventListener(type, (event) => {
        const selection = getSelection();
        if (!selection.rangeCount || selection.isCollapsed) return;
        event.preventDefault();
        event.clipboardData.setData(
          'text/plain',
          serialize(selection.getRangeAt(0).cloneContents()),
        );
        if (type === 'cut') document.execCommand('delete');
      });
    }
    host.addEventListener('keydown', (event) => {
      if (event.isComposing || state.composing) return;
      if (
        event.key === 'Enter' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.target.closest('.refChip') &&
        !(options.isMentionOpen && options.isMentionOpen())
      ) {
        event.preventDefault();
        document.execCommand('insertLineBreak');
      }
      options.onKeyDown?.(event, api);
    });
    host.addEventListener('click', (event) => {
      const chip = event.target.closest('.refChip');
      if (chip) options.onChipClick?.(chip, api);
    });

    instances.add(api);
    return api;
  }

  // 只有一个焦点编辑器，选中范围跟着它走，插入素材时才知道往哪儿插。
  document.addEventListener('selectionchange', () => {
    const selection = getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    for (const instance of instances) {
      if (instance.host.contains(range.commonAncestorContainer)) {
        instance.remember(range);
        active = instance;
        return;
      }
    }
  });

  window.RefComposer = {
    create,
    active: () => active,
    instances,
    TAG_PATTERN,
    readable(text, selected, getAsset, tags) {
      const ids = selected || [];
      return String(text || '')
        .replace(/<(Picture|Video|Audio) (\d+)>/g, (_, kind, index) => {
          const id = ids.filter((item) => getAsset?.(item)?.kind === MEDIA_LABELS[kind])[+index - 1];
          return tags?.get(id) || '【缺失参考' + index + '】';
        })
        .replace(
          /^(subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music):[ \t]*/gim,
          (_, key) => '【' + HEADINGS[key.toLowerCase()] + '】',
        )
        .replace(/\[reference generation\]\s*/gi, '')
        .replace(/\[Shot (\d+)\]/gi, '【镜头$1】')
        .replace(/<Subject (\d+)>/gi, '【主体$1】')
        .replaceAll('<d>', '【对白】')
        .replaceAll('</d>', '【对白结束】');
    },
  };
})();
