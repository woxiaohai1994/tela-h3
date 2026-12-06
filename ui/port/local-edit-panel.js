(function () {
    'use strict';
    let current = null;
    let rememberedBrushSize = 200;
    let rememberedBrushHardness = 67;
    let brushHardnessLoaded = false;
    let taskIdSequence = 0;
    function createLocalEditTaskId() {
        const provider = window.crypto;
        if (typeof provider?.randomUUID === 'function') return `le_${provider.randomUUID()}`;
        const bytes = new Uint8Array(16);
        if (typeof provider?.getRandomValues === 'function') provider.getRandomValues(bytes);
        else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
            let time = Date.now(), sequence = ++taskIdSequence;
            for (let i = 0; i < 6; i++) { bytes[i] ^= time % 256; time = Math.floor(time / 256); }
            for (let i = 12; i < 16; i++) { bytes[i] ^= sequence & 255; sequence >>>= 8; }
        }
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        return `le_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    function readBrushSize() {
        const value = Number(window.BrowserStorage?.local.getItem('localEditBrushSize'));
        if (Number.isFinite(value) && value >= 1 && value <= 1000) rememberedBrushSize = Math.round(value);
        return rememberedBrushSize;
    }
    function readBrushHardness() {
        if (brushHardnessLoaded) return rememberedBrushHardness;
        brushHardnessLoaded = true;
        const saved = window.BrowserStorage?.local.getItem('localEditBrushHardness');
        if (saved != null && saved !== '' && Number.isFinite(Number(saved)) && Number(saved) >= 0 && Number(saved) <= 100) {
            rememberedBrushHardness = Math.round(Number(saved) * 100) / 100;
        } else {
            // Preserve the relative hard core of the former outward pixel feather.
            const legacy = window.BrowserStorage?.local.getItem('localEditBrushFeather');
            if (legacy != null && legacy !== '' && Number.isFinite(Number(legacy)) && Number(legacy) >= 0 && Number(legacy) <= 500) {
                const size = readBrushSize();
                rememberedBrushHardness = Math.round(100 * size / (size + 2 * Number(legacy)));
                window.BrowserStorage?.local.setItem('localEditBrushHardness', String(rememberedBrushHardness));
            }
        }
        return rememberedBrushHardness;
    }
    function rememberBrushHardness(value) {
        brushHardnessLoaded = true;
        rememberedBrushHardness = Math.round(Math.max(0, Math.min(100, Number(value) || 0)) * 100) / 100;
        window.BrowserStorage?.local.setItem('localEditBrushHardness', String(rememberedBrushHardness));
        return rememberedBrushHardness;
    }
    function brushTip(size, hardness, scale) {
        const outer = Math.max(1, Math.min(1000, Number(size) || 1)) / 2 / scale;
        const core = Math.max(0, Math.min(100, Number(hardness) || 0)) / 100;
        // Retain the existing operation format so old strokes replay unchanged.
        return { radius: outer * core, feather: outer * (1 - core) };
    }
    function rememberBrushSize(value) {
        rememberedBrushSize = Math.max(1, Math.min(1000, Math.round(Number(value) || 200)));
        window.BrowserStorage?.local.setItem('localEditBrushSize', String(rememberedBrushSize));
        return rememberedBrushSize;
    }
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    async function api(path, options = {}) {
        const response = await fetch(`/api/local-edits${path}`, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
        const data = await response.json();
        if (!response.ok || !data.success) {
            const error = new Error(data.error || `请求失败 (${response.status})`);
            error.httpStatus = response.status; error.code = data.code; error.quote = data.quote; throw error;
        }
        return data;
    }
    async function loadImage(url) {
        const response = await fetch(url, { credentials: 'same-origin' });
        if (!response.ok) throw new Error('图片读取失败，请重新打开');
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) throw new Error('该素材不是图片');
        const objectUrl = URL.createObjectURL(blob);
        try {
            const img = new Image(); img.src = objectUrl; await img.decode(); return img;
        } finally { URL.revokeObjectURL(objectUrl); }
    }
    function notify(text, type = 'success') { window.showNotification?.(text, type); }
    function icon(key) { return `<svg viewBox="0 0 24 24" aria-hidden="true">${key === 'gradient' ? '<defs><linearGradient id="le-gradient-icon"><stop offset="0" stop-color="#111"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect x="3" y="4" width="18" height="16" rx="2" fill="url(#le-gradient-icon)"/>' : window.ImageEditorPanel?.getIconMarkup(key) || ''}</svg>`; }
    function syncRanges(s) {
        s.dialog.querySelectorAll('input[type="range"]').forEach(input => input.style.setProperty('--le-range-progress', `${100 * (Number(input.value) - Number(input.min || 0)) / (Number(input.max || 100) - Number(input.min || 0))}%`));
    }
    function build() {
        const dialog = document.createElement('dialog'); dialog.className = 'local-edit-dialog'; dialog.setAttribute('aria-label', '局部修改');
        dialog.innerHTML = `<header><div hidden><strong data-title>局部修改</strong><span data-subtitle>框选或涂抹需要修改的区域</span></div><button type="button" data-action="close" aria-label="关闭局部修改">×</button></header>
          <div class="le-tools" role="toolbar" aria-label="编辑工具"><div data-tools></div><label>大小 <input data-size type="range" min="1" max="1000" value="40" aria-label="画笔大小" title="[ ] 调大小；右键左右拖动调大小，上下拖动调硬度"><output data-size-label>40</output></label><label data-soft-label hidden>硬度 <input data-soft type="range" min="0" max="100" value="67" aria-label="画笔硬度" title="0% 柔边，100% 硬边；柔边范围随画笔大小变化"><output data-soft-value>67%</output></label><button data-action="undo" title="Ctrl/⌘ Z">撤销</button><button data-action="redo" title="Ctrl/⌘ Shift Z">重做</button><button data-action="clear">清空</button><button data-action="compare" hidden aria-pressed="false">对比</button></div>
          <div class="le-body"><div class="le-stage"><div class="le-inline-compare" hidden></div><canvas tabindex="0" aria-label="蒙版画布，拖动选择或涂抹区域"></canvas><div class="le-loading">正在读取原图…</div></div></div>
          <div class="le-result-tools" data-result-controls hidden><details class="le-layer-menu" data-layer-controls hidden><summary>图层与蒙版</summary><div><label><input data-visible type="checkbox" checked>预览 AI 修改层</label><label>不透明度 <input data-opacity type="range" min="0" max="100" value="100"><output data-opacity-label>100%</output></label><button data-action="invert-mask">反向蒙版</button><button data-action="reset-mask">恢复自动蒙版</button><p>原图层已锁定，擦除和恢复均不损伤原图。</p></div></details></div>
          <footer><div data-submit-controls><textarea data-prompt rows="2" maxlength="4000" aria-label="修改要求" placeholder="描述选中区域怎么改，例如：移除花瓶，补全桌面"></textarea></div><p data-status role="status" aria-live="polite"></p><div class="le-footer-actions"><div class="le-params" data-generation-params><div data-model-control><span>模型</span><select data-model hidden></select></div><div data-resolution-control><span>清晰度</span><select data-resolution hidden></select></div><div data-ratio-control title="自动：保护未选区域；指定比例：直接输出 AI 图片"><span>比例</span><input data-ratio type="hidden" value="auto"></div></div><span data-footer-hint hidden>保留原图与蒙版，可再次打开调整</span><div class="le-save-actions"><button data-action="continue" hidden>继续局部修改</button><button data-action="submit" class="le-primary" disabled>开始修改</button></div></div></footer>`;
        const reset = document.createElement('button'); reset.dataset.action = 'reset'; reset.textContent = '复位'; dialog.querySelector('.le-tools').append(reset);
        dialog.querySelector('[data-size]').value = readBrushSize();
        dialog.querySelector('[data-soft]').value = readBrushHardness();
        dialog.querySelector('[data-soft-value]').textContent = `${readBrushHardness()}%`;
        for (const action of ['undo','redo','clear','reset']) {
            const button = dialog.querySelector(`[data-action="${action}"]`); button.innerHTML = icon(action) + `<span>${button.textContent}</span>`;
        }
        const history = document.createElement('div'); history.className = 'le-edit-history'; history.setAttribute('role', 'group'); history.setAttribute('aria-label', '编辑历史');
        for (const action of ['undo','redo','clear','reset']) history.append(dialog.querySelector(`[data-action="${action}"]`));
        dialog.querySelector('.le-tools').append(history);
        for (const [action, title] of Object.entries({undo:'撤销 (Ctrl/⌘+Z)',redo:'重做 (Ctrl/⌘+Shift+Z)',clear:'清空当前选区，可撤销',reset:'复位当前选区和视图，可撤销选区'})) dialog.querySelector(`[data-action="${action}"]`).title = title;
        const modes = document.createElement('div'); modes.className = 'le-modes'; modes.setAttribute('role', 'toolbar'); modes.setAttribute('aria-label', '蒙版功能');
        // Both mode entries are permanent. Hiding the inactive one is what used to strand a
        // generated result in mask mode with no way back to marks, so the unusable entry is
        // greyed out instead of removed.
        const annotateMode = document.createElement('button'); annotateMode.type = 'button'; annotateMode.dataset.mode = 'annotate'; annotateMode.hidden = false; annotateMode.setAttribute('aria-pressed','false'); annotateMode.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20.5h16"/><path d="M6.5 16 17 5.5a2.12 2.12 0 0 1 3 3L9.5 19 5 20Z"/><path d="M15 7.5l3 3"/></svg><span>标记</span>';
        const maskMode = document.createElement('button'); maskMode.type = 'button'; maskMode.dataset.action = 'edit-mask'; maskMode.hidden = false; maskMode.setAttribute('aria-pressed','false'); maskMode.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 3v18M12 8l5-5M12 14l9-9M12 20l9-9"/></svg><span>调整蒙版</span>';
        modes.append(annotateMode, maskMode);
        const compareButton = dialog.querySelector('[data-action=compare]'); compareButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 2v20"/></svg>对比';
        const maskToggle = document.createElement('button'); maskToggle.dataset.action = 'show-mask'; maskToggle.hidden = true; maskToggle.setAttribute('aria-pressed', 'false'); maskToggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 3v18M12 8l5-5M12 14l9-9M12 20l9-9M17 21l4-4"/></svg>显示蒙版';
        const resultControls = dialog.querySelector('[data-result-controls]'); resultControls.setAttribute('role','group'); resultControls.setAttribute('aria-label','调整蒙版');
        const layerControls = document.createElement('div'); layerControls.dataset.layerControls = ''; layerControls.className = 'le-mask-actions';
        const oldMenu = resultControls.querySelector('.le-layer-menu');
        layerControls.append(...oldMenu.querySelector('div').children); oldMenu.replaceWith(layerControls);
        layerControls.querySelector('p').remove();
        layerControls.prepend(compareButton, maskToggle);
        const wholeImage = document.createElement('button'); wholeImage.dataset.action = 'toggle-whole-image'; wholeImage.innerHTML = icon('eraser') + '<span>全部用原图</span>';
        layerControls.insertBefore(wholeImage, layerControls.querySelector('[data-action="invert-mask"]'));
        layerControls.querySelector('[data-visible]').parentElement.lastChild.textContent = '显示 AI 图';
        for (const [action,key] of [['invert-mask','mark'],['reset-mask','reset']]) {
            const button = layerControls.querySelector(`[data-action="${action}"]`); button.innerHTML = icon(key) + `<span>${button.textContent}</span>`;
        }
        dialog.querySelector('footer').prepend(resultControls);
        const maskOptions = document.createElement('div'); maskOptions.className = 'le-mask-options'; maskOptions.hidden = true;
        maskOptions.innerHTML = `<div data-selection-actions hidden role="group" aria-label="蒙版选区"><span>选区</span><button data-action="fill-original" title="Ctrl+Delete">用原图</button><button data-action="fill-ai" title="Alt+Delete">用 AI 图</button><button data-action="invert-selection">反选</button><button data-action="deselect" title="Ctrl/⌘+D">取消选区</button></div>
          <div data-gradient-options hidden><input type="hidden" data-gradient-kind value="linear"><div class="le-gradient-tabs" role="group" aria-label="渐变类型"><button data-gradient-style="linear" aria-pressed="true">线性</button><button data-gradient-style="radial" aria-pressed="false">径向</button></div><label><input type="checkbox" data-gradient-reverse>反转</label></div>
          <label class="le-feather-control" title="在现有笔触羽化基础上追加柔化，0 保留各笔原有羽化">全局羽化 <input data-feather type="range" min="0" max="500" step="1" value="0" aria-label="全局羽化"><output data-feather-value>0 px</output></label>
          <label class="le-brush-opacity-control" title="仅作用于新的画笔笔触，100% 完全应用，0% 不修改">透明度 <input data-brush-opacity type="range" min="0" max="100" step="1" value="100" aria-label="画笔透明度"><output data-brush-opacity-value>100%</output></label>`;
        dialog.querySelector('.le-tools').append(maskOptions);
        const mono = document.createElement('button'); mono.dataset.action = 'mask-mono'; mono.textContent = '黑白蒙版'; mono.setAttribute('aria-pressed','false'); layerControls.insertBefore(mono,maskToggle.nextSibling);
        dialog.querySelector('[data-soft-label]').after(maskOptions.querySelector('.le-feather-control'),maskOptions.querySelector('.le-brush-opacity-control'));
        dialog.querySelector('[data-footer-hint]').remove();
        dialog.querySelector('header').after(modes);
        const cursor = document.createElement('div'); cursor.className = 'le-brush-cursor image-brush-cursor'; cursor.hidden = true; cursor.setAttribute('aria-hidden', 'true'); cursor.innerHTML = '<i></i>'; dialog.querySelector('.le-stage').append(cursor);
        const editorHost = document.createElement('div'); editorHost.className = 'le-editor-host'; editorHost.hidden = true; dialog.querySelector('.le-body').prepend(dialog.querySelector('.le-tools')); dialog.querySelector('.le-body').append(editorHost);
        dialog.querySelector('.le-body').append(dialog.querySelector('.le-inline-compare'));
        const apply = document.createElement('button'); apply.dataset.action = 'apply-reference'; apply.textContent = '作为参考图'; dialog.querySelector('.le-save-actions').prepend(apply);
        document.body.append(dialog); return dialog;
    }
    function status(s, text, error = false) { if (current !== s) return; const el = s.dialog.querySelector('[data-status]'); el.textContent = text; el.classList.toggle('is-error', error); }
    function stopCompare(s) {
        s.compareViewer?.close(); s.compareViewer = null;
        s.dialog.querySelector('.le-inline-compare').hidden = true;
        s.dialog.querySelector('[data-action=compare]').setAttribute('aria-pressed', 'false');
        const editorHost=s.dialog.querySelector('.le-editor-host'); if(editorHost) editorHost.inert=Boolean(s.busy);
        s.view.inert = Boolean(s.busy);
        s.dialog.classList.remove('le-comparing');
    }
    async function mountEditor(s) {
        if (s.editorMounted) return;
        s.editorMounted = true;
        window.ImageEditorPanel.open(s.options.url || `/api/images/${encodeURIComponent(s.options.imageId)}/file`, { ...s.options, mount: s.dialog.querySelector('.le-editor-host'), sharedStage: true, allowApply: false, allowGenerate: false,
            cropState: s.options.cropState, tool: s.options.mode === 'crop' ? 'extend' : 'brush',
            onViewportChange: viewport => {
                if (current !== s || !s.ready) return;
                const scale = Number(viewport.scale), x = Number(viewport.imgScreenX), y = Number(viewport.imgScreenY);
                if (!(scale > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;
                // 从蒙版切过来的会话：先把上一侧的视口推给 iframe，让它按同一个视口重画，
                // 等它回报之后再交接。少了这一步，新 iframe 会照自己的"适应窗口"重新 fit，
                // 图片就跟着变大或变小了。
                const carry = s.carryViewport;
                if (carry) {
                    const box = s.dialog.querySelector('.le-editor-host iframe')?.getBoundingClientRect?.();
                    // 盒子还没量出来就先留着，等下一次回报再推。在这里丢掉交接值等于放弃，
                    // iframe 会拿它自己 fit 出来的视口顶上来，图片当场跳一下 —— 没有第二个人补这一刀。
                    if (!box?.width) return;
                    s.carryViewport = null;
                    window.ImageEditorPanel.command({ type: 'setSharedViewport', scale: carry.scale, x: carry.left - box.left, y: carry.top - box.top });
                    return;
                }
                s.iframeViewport = { scale, x, y };
                const fitScale = Math.min((viewWidth(s) - 32) / s.width, (viewHeight(s) - 32) / s.height);
                s.zoom = scale / fitScale; s.pan = { x: x - (viewWidth(s) - s.width * scale) / 2, y: y - (viewHeight(s) - s.height * scale) / 2 };
                s.lastSharedViewport = { scale, x, y }; s.sharedCanvasReady = true; s.dialog.classList.add('le-shared-ready'); render(s);
            },
            onEscape: () => close(s, 'escape'), onModeChange: mode => void setMode(s, mode), onStateChange: info => {
                if (current !== s) return;
                if (s.editorInfo?.ready) s.dirty = true;
                s.editorInfo = info; tools(s);
            } });
    }
    async function setMode(s, mode) {
        const requestedMode = mode === 'crop' ? 'crop' : 'annotate';
        // 编辑只剩一个模式；'mask' 只在调整已有结果的蒙版时出现。
        const target = s.edit ? 'mask' : 'annotate';
        if (s.busy || !s.ready || s.switching || s.mode === target) { if (s.dialog?.isConnected !== false) tools(s); return; }
        s.switching = true;
        try {
            stopCompare(s);
            clearTimeout(s.antsTimer);
            s.mode = target;
            s.dialog.querySelector('.le-tools').hidden = !s.edit;
            s.dialog.dataset.mode = target;
            s.dialog.querySelector('.le-stage').inert = !s.edit;
            s.dialog.querySelector('.le-editor-host').hidden = Boolean(s.edit);
            if (!s.edit) { await mountEditor(s); window.ImageEditorPanel.setHostMode(requestedMode); }
            s.dialog.querySelector('[data-subtitle]').textContent = s.edit ? '修整本次修改与原图的交界' : '用画笔、矩形或圆形圈出要修改的区域，箭头、文字和编号用来写说明';
            tools(s); render(s);

        } catch (error) { status(s, error.message, true); }
        // The flag above only guards against a double click while the switch is in flight. It has
        // to be cleared *before* the entries are painted again: the tools() call inside the try
        // ran while switching was still true, so both mode buttons were greyed out, and nothing
        // else re-runs tools() afterwards (render() never touches them). Leaving that state in
        // place is what stranded the panel - the entries only came back after an unrelated
        // interaction happened to call tools() again.
        finally { s.switching = false; if (s.dialog?.isConnected !== false) tools(s); }
    }
    async function applyReference(s) {
        busy(s, true);
        try {
            let payload;
            if (s.edit) { if (!await save(s)) return; busy(s, true); const image = await loadImage(s.edit.result_url), output = canvas(image.naturalWidth,image.naturalHeight); output.getContext('2d').drawImage(image,0,0); payload = { dataUrl: output.toDataURL('image/png') }; }
            else if (s.editorMounted) payload = await window.ImageEditorPanel.requestComposite();
            else { const source = canvas(s.width, s.height); source.getContext('2d').drawImage(s.base, 0, 0); payload = { dataUrl: source.toDataURL('image/png'), unchanged: true }; }
            // The reference image is exactly what was drawn: the composite already carries every
            // stroke in its own colour and opacity. Re-painting the selection here would flatten
            // it to one hard-coded blue tint, so the marks would no longer match the palette.
            if (!s.edit && s.history.length) payload.cropState = { ...(payload.cropState || {}), localSelection: s.history };
            const callback = s.options.onConfirm || ((dataUrl, meta) => window.addCroppedImageToUpload(dataUrl, { imageId: s.options.imageId, sourceProjectId: s.options.projectId, cropSourceDataUrl: s.options.url, cropState: meta.cropState }));
            const result = await callback(payload.dataUrl, { cropState: payload.cropState || null, unchanged: payload.unchanged === true });
            if (result === false || result?.success === false) throw new Error(result?.error || '参考图未能返回，请重试');
            s.applied = true; s.dirty = false; busy(s, false); await close(s); window.focusImageEditorPromptInput?.();
        } catch (error) { status(s, error.message, true); }
        finally { if (current === s) busy(s, false); }
    }
    async function continueEditing(s, mode) {
        if (!s.edit || s.busy || s.transitioning) return;
        s.transitioning = true;
        try {
            if (s.dirty && !await save(s)) return;
            const session = s.options.maskSession || { sourceOptions: { ...s.options, forceNew: false, mode: 'annotate', imageId: s.edit.image_id }, draft: null };
            const draft = session.draft;
            const options = { ...s.options, imageId: s.edit.image_id, url: s.edit.result_url, compareBaseUrl: s.edit.base_url,
                forceNew: true, mode: 'annotate', maskSession: session, continuationDraft: draft,
                cropState: draft?.cropState || null, restore: null, carryViewport: viewportOnScreen(s) };
            // 先把当前这一帧记下来，close() 之后旧对话框连画面一起消失，新对话框靠这张贴图顶住。
            const cover = captureSwitchCover(s);
            s.applied = true; s.dirty = false;
            if (!await close(s)) return;
            pendingSwitchCover = cover; await open(options);
        } catch (error) { status(s, error.message, true); }
        finally { s.transitioning = false; }
    }
    async function returnToMask(s) {
        const session = s.options.maskSession;
        if (s.edit || !session || s.busy || s.transitioning) return;
        s.transitioning = true; busy(s, true);
        try {
            const exported = s.editorMounted ? await window.ImageEditorPanel.requestComposite() : null;
            session.draft = { history: structuredClone(s.history), redo: structuredClone(s.redo), cropState: exported?.cropState || s.options.cropState,
                mode: s.mode, tool: s.tool, shape: s.shape, zoom: s.zoom, pan: { ...s.pan }, dirty: s.dirty,
                prompt: s.dialog.querySelector('[data-prompt]').value, promptEdited: Boolean(s.promptEdited), model: s.dialog.querySelector('[data-model]').value,
                resolution: s.dialog.querySelector('[data-resolution]').value, ratio: s.dialog.querySelector('[data-ratio]').value };
            busy(s, false); s.applied = true; s.dirty = false;
            const cover = captureSwitchCover(s), carryViewport = viewportOnScreen(s);
            if (!await close(s)) return;
            pendingSwitchCover = cover; await open({ ...session.sourceOptions, maskSession: session, carryViewport });
        } catch (error) { busy(s, false); status(s, error.message, true); }
        finally { s.transitioning = false; }
    }
    async function close(s) {
        const reason=arguments[1]||'programmatic';
        if (s.busy || s.closing) { if (s.busy) status(s, '正在保存，请稍候'); return false; }
        const dirty=s.dirty||(!s.applied&&s.edit&&s.options.maskSession?.draft?.dirty);
        s.closing=true;
        const discard=await window.DiscardChangesPolicy.request({reason,dirty,parent:s.dialog,title:'放弃本次修改？',message:'尚未保存的选区、标注、裁切或蒙版调整将被放弃。'});
        s.closing=false;
        if(!discard){s.view.focus();return false;}
        if(s.alphaSource)window.LocalEditBrush?.disposeAlpha?.(s.alphaSource);
        s.parameterLock?.dispose();
        window.LocalEditBrush?.release?.(s.brushRaster);
        if(s.liveBrushMask)window.LocalEditBrush?.dispose?.(s.liveBrushMask.getContext('2d'));
        if(s.mask)window.LocalEditBrush?.dispose?.(s.mask.getContext('2d'));
        if(s.maskRaster)window.LocalEditBrush?.disposeFeather?.(s.maskRaster);
        s.compareViewer?.close(); clearTimeout(s.antsTimer); s.observer?.disconnect(); Object.values(s.selects || {}).forEach(select => select.destroy()); s.dialog.close(); s.dialog.remove(); if (current === s) current = null;
        window.removeEventListener?.('blur', s.onBlur);
        window.removeEventListener?.('resize', s.resizeView);
        if (s.editorMounted) window.ImageEditorPanel.close({ confirmed: true });
        if (!s.applied) s.options.onCancel?.();
        s.previousFocus?.focus?.();
        return true;
    }
    function tools(s) {
        if (!s.edit && !s.promptEdited) s.dialog.querySelector('[data-prompt]').value = defaultEditPrompt(s);
        const annotateMode = s.dialog.querySelector('.le-modes [data-mode="annotate"]');
        const maskMode = s.dialog.querySelector('.le-modes [data-action="edit-mask"]');
        const switching = Boolean(s.busy || s.switching || s.transitioning);
        // Both entries stay on screen at all times. The mode you are already in is highlighted
        // and not clickable; the other one is clickable only when it has somewhere to go and
        // greys out otherwise (no generated mask to adjust yet, or a transition in flight).
        annotateMode.hidden = false; annotateMode.disabled = switching || !s.edit;
        annotateMode.setAttribute?.('aria-pressed', String(!s.edit));
        maskMode.hidden = false; maskMode.disabled = switching || Boolean(s.edit) || !s.options?.maskSession;
        maskMode.setAttribute?.('aria-pressed', String(Boolean(s.edit)));
        s.dialog.querySelector('.le-modes').hidden = false;
        const maskToggle = s.dialog.querySelector('[data-action="show-mask"]');
        maskToggle.hidden = !s.edit; maskToggle.disabled = s.busy;
        maskToggle.setAttribute?.('aria-pressed', String(Boolean(s.showMask)));
        s.dialog.querySelector('[data-action="mask-mono"]').setAttribute?.('aria-pressed',String(Boolean(s.maskMono)));
        s.dialog.querySelector('.le-feather-control').hidden = !s.edit;
        s.dialog.querySelector('.le-brush-opacity-control').hidden = !s.edit || !['hide','restore'].includes(s.tool);
        s.dialog.querySelector('.le-mask-options').hidden = !s.edit || (!s.selection && s.tool !== 'gradient');
        s.dialog.querySelector('[data-selection-actions]').hidden = !s.edit || !s.selection;
        s.dialog.querySelector('[data-gradient-options]').hidden = !s.edit || s.tool !== 'gradient';
        if(s.tool==='gradient') {
            const gradient=activeGradient(s);
            if(gradient) {s.dialog.querySelector('[data-gradient-kind]').value=gradient.radial?'radial':'linear';s.dialog.querySelector('[data-gradient-reverse]').checked=gradient.reverse;}
            syncGradientTabs(s);
        }
        if (s.edit) s.dialog.querySelector('[data-subtitle]').textContent = s.showMask && !s.compareViewer ? '蓝色：AI 图层范围 · 无色：原图 · 浅色：过渡' : '选择原图或 AI 图，涂抹需要调整的地方';
        syncBrushCursor(s);
        s.dialog.querySelector('[data-size-label]').textContent = `${s.dialog.querySelector('[data-size]').value} px`;
        s.dialog.querySelector('[data-size]').closest('label').hidden = !['brush','erase','hide','restore'].includes(s.tool);
        s.dialog.querySelector('[data-soft-label]').hidden = !s.edit || !['hide','restore'].includes(s.tool);
        const toolIcons = { move: 'select', rect: 'mark', gradient: 'gradient', brush: 'brush', erase: 'eraser', hide: 'eraser', restore: 'brush', pan: 'pan' };
        const shortcuts = { move: 'V', rect: 'M', gradient: 'G / Shift 直线；拖动端点调整，拖动连线移动', brush: 'B', erase: 'E', hide: 'E', restore: 'B', pan: 'H' };
        s.dialog.querySelector('[data-tools]').innerHTML = (s.edit ? [['hide', '原图'], ['restore', 'AI 图'], ['rect','矩形'], ['gradient','渐变'], ['pan', '抓手']] : [['move', '移动'], ['rect', '矩形'], ['brush', '画笔'], ['erase', '橡皮擦'], ['pan', '抓手']]).map(([key, label]) => `<button data-tool="${key}" title="${key === 'move' ? '移动选区' : label} (${shortcuts[key]}${['brush','erase','hide','restore'].includes(key) ? ' / X 切换 / Shift 直线' : ''})" ${s.busy ? 'disabled' : ''} aria-pressed="${s.tool === key}">${icon(toolIcons[key])}<span>${label}</span></button>`).join('');
        if (typeof document !== 'undefined') {
            const rect = s.dialog.querySelector('[data-tool="rect"]');
            if (rect?.replaceWith) {
                const shapes = document.createElement('div'); shapes.className = 'le-shapes';
                shapes.innerHTML = `<button type="button" data-shape-toggle aria-haspopup="menu" aria-expanded="false" class="${s.tool === 'rect' ? 'is-active' : ''}" aria-pressed="${s.tool === 'rect'}" title="选区 (M)；Shift+M 切换矩形 / 圆形；Shift 等比，Alt 从中心绘制">${icon(s.shape === 'ellipse' ? 'ellipse' : 'mark')}${s.tool !== 'rect' && !s.shape ? '形状' : s.shape === 'ellipse' ? '圆形' : '矩形'}</button><div data-shape-menu hidden role="menu"><button type="button" role="menuitem" data-shape="rect" title="矩形选区 (M)">${icon('mark')}矩形</button><button type="button" role="menuitem" data-shape="ellipse" title="圆形 / 椭圆选区 (Shift+M)；按住 Shift 绘制正圆">${icon('ellipse')}圆形</button></div>`; rect.replaceWith(shapes);
            }
        }
        syncRanges(s);
        s.dialog.querySelector('[data-action="undo"]').disabled = s.busy || !s.history.length;
        s.dialog.querySelector('[data-action="redo"]').disabled = s.busy || !s.redo.length;
        s.dialog.querySelector('[data-action="reset"]').disabled = s.busy || !s.ready;
        s.dialog.querySelector('[data-action="clear"]').hidden = Boolean(s.edit);
        s.dialog.querySelector('[data-action="clear"]').disabled = s.busy || !s.history.slice(s.history.map(op => op.type).lastIndexOf('clear') + 1).length;
        s.dialog.querySelector('[data-action="submit"]').disabled = s.busy || !s.ready || (!s.edit && ((!s.editorInfo?.hasMarks && !s.editorInfo?.hasCrop) || !s.models.length));
        s.dialog.querySelector('[data-action="apply-reference"]').disabled = s.busy || !s.ready;
        s.dialog.querySelectorAll('[data-tool="hide"],[data-tool="restore"],[data-action="invert-mask"],[data-action="toggle-whole-image"],[data-action="show-mask"],[data-action="compare"],[data-visible],[data-opacity]').forEach(el => { el.disabled = s.busy; });
    }
    function defaultEditPrompt(s) {
        const parts = [];
        if (s.editorInfo?.hasMarks) parts.push('根据标记修改图片，去掉所有标记');
        if (s.editorInfo?.hasOutpaint) parts.push('自然扩展画面，保持原有主体和光线');
        return parts.join('；') || (s.editorInfo?.hasCrop ? '保持裁切后的画面内容与细节' : '根据标记修改图片，去掉所有标记');
    }
    function fit(s) { s.zoom = 1; s.pan = { x: 0, y: 0 }; render(s); }
    // 标记 ↔ 调整蒙版 切换时要把视口原样带过去，否则新的一侧会按自己的"适应窗口"重新 fit，
    // 图片看上去突然变大或变小 —— 两边的留白本来就不同：蒙版留 32px，iframe 留 10%（各 5%）。
    // 两侧的画布盒子在对话框里也不重合（工具栏显隐会改变行高），所以统一换算成屏幕 CSS 像素
    // 交接：图片左上角在页面里的位置 + 缩放。落到新一侧时再按新盒子的位置换回局部坐标。
    function viewportOnScreen(s) {
        if (s.mode === 'mask') {
            const t = transform(s), box = s.view?.getBoundingClientRect?.();
            return t.scale > 0 && box?.width ? { scale: t.scale, left: box.left + t.x, top: box.top + t.y } : null;
        }
        const v = s.iframeViewport, box = s.dialog?.querySelector?.('.le-editor-host iframe')?.getBoundingClientRect?.();
        return v?.scale > 0 && box?.width ? { scale: v.scale, left: box.left + v.x, top: box.top + v.y } : null;
    }
    function consumeCarryViewport(s) {
        const rect = s.carryViewport, box = s.view?.getBoundingClientRect?.();
        // 尺寸还没量出来（ResizeObserver 未回调）时先留着，否则会按鼠标垫默认的 300×150 换算。
        if (!rect || !s.viewSized || !box) return false;
        const w = viewWidth(s), h = viewHeight(s);
        const fitScale = Math.min((w - 32) / s.width, (h - 32) / s.height);
        if (!(rect.scale > 0) || !(w > 0) || !(h > 0) || !(fitScale > 0)) return false;
        s.carryViewport = null;
        s.zoom = rect.scale / fitScale;
        s.pan = { x: rect.left - box.left - (w - s.width * rect.scale) / 2, y: rect.top - box.top - (h - s.height * rect.scale) / 2 };
        return true;
    }
    function zoomViewport(s, factor) {
        const previous = s.zoom;
        s.zoom = Math.max(.25, Math.min(20, previous * factor));
        const ratio = s.zoom / previous;
        s.pan = { x: s.pan.x * ratio, y: s.pan.y * ratio };
        render(s);
    }
    function transform(s) {
        const w = viewWidth(s), h = viewHeight(s);
        const scale = Math.min((w - 32) / s.width, (h - 32) / s.height) * s.zoom;
        return { scale, x: (w - s.width * scale) / 2 + s.pan.x, y: (h - s.height * scale) / 2 + s.pan.y };
    }
    function point(s, event) {
        const r = s.view.getBoundingClientRect(), t = transform(s);
        return [Math.max(0, Math.min(1, ((event.clientX - r.left) * viewWidth(s) / r.width - t.x) / t.scale / s.width)), Math.max(0, Math.min(1, ((event.clientY - r.top) * viewHeight(s) / r.height - t.y) / t.scale / s.height))];
    }
    function updateShapeDrag(s, event, keyDown) {
        const drag = s.drag;
        if (drag?.type !== 'rect') return;
        const modifier = event.key === 'Alt' || event.key === 'Shift';
        if (!modifier) drag.pointer = point(s, event);
        const alt = Boolean(event.altKey || (keyDown && event.key === 'Alt'));
        const shift = Boolean(event.shiftKey || (keyDown && event.key === 'Shift'));
        const [x,y] = drag.origin, [px,py] = drag.pointer;
        let dx = (px-x)*s.width, dy = (py-y)*s.height;
        if (shift) { const side = Math.max(Math.abs(dx),Math.abs(dy)); dx=(dx<0?-1:1)*side; dy=(dy<0?-1:1)*side; }
        dx/=s.width; dy/=s.height;
        // Clip proportionally so Shift remains a square/circle even at the image edge.
        const roomX=alt?Math.min(x,1-x):dx<0?x:1-x, roomY=alt?Math.min(y,1-y):dy<0?y:1-y;
        const factor=Math.min(1,dx?roomX/Math.abs(dx):1,dy?roomY/Math.abs(dy):1);
        dx*=factor;dy*=factor;
        drag.start=alt?[x-dx,y-dy]:[x,y]; drag.end=[x+dx,y+dy];
        render(s);
    }
    function drawOperation(s, op) {
        if (op.type === 'feather' || op.type === 'gradient-update') return;
        const ctx = s.mask.getContext('2d', {willReadFrequently:Boolean(s.edit)});
        if (op.type === 'mask-fill' || op.type === 'gradient') {
            window.LocalEditMaskTools.draw(ctx,op,s.width,s.height); s.layerDirty=true; s.maskDirty=null; return;
        }
        if (op.selection) { ctx.save(); window.LocalEditMaskTools.clip(ctx,op.selection,s.width,s.height); }
        try { drawMaskOperation(s,op); } finally { if (op.selection) ctx.restore(); }
    }
    function drawMaskOperation(s, op) {
        // A null rectangle means a full rebuild is pending. Otherwise accumulate only
        // the source pixels touched since the last frame (including the soft edge).
        if (s.edit) {
            if (op.type !== 'brush' || op.closed || op.fillRegions?.length) s.maskDirty = null;
            else if (!s.layerDirty || s.maskDirty) {
                const radius = (op.radius + (op.feather || 0)) * Math.min(s.width, s.height) + 2;
                let rect = s.layerDirty ? s.maskDirty : null;
                for (const [x, y] of op.points) {
                    const pointRect = { left:x*s.width-radius, top:y*s.height-radius, right:x*s.width+radius, bottom:y*s.height+radius };
                    rect = rect ? { left:Math.min(rect.left,pointRect.left), top:Math.min(rect.top,pointRect.top), right:Math.max(rect.right,pointRect.right), bottom:Math.max(rect.bottom,pointRect.bottom) } : pointRect;
                }
                s.maskDirty = rect;
            }
        }
        s.layerDirty = true;
        const ctx = s.mask.getContext('2d', { willReadFrequently:Boolean(s.edit) }), w = s.width, h = s.height;
        if (op.type === 'brush' && op.feather != null) {
            let target=ctx,tw=w,th=h;
            if(s.drag?.type==='brush') {
                const scale=Math.min(1,1400/Math.max(w,h));tw=Math.round(w*scale);th=Math.round(h*scale);
                if(!s.liveBrushMask || s.liveBrushMask.width!==tw || s.liveBrushMask.height!==th)s.liveBrushMask=canvas(tw,th);
                target=s.liveBrushMask.getContext('2d');
                if(!op.continuation){target.globalCompositeOperation='copy';target.drawImage(s.mask,0,0,tw,th);target.globalCompositeOperation='source-over';}
                s.liveBrushActive=true;
            }
            s.brushRaster = window.LocalEditBrush.paintAccelerated(target, op, tw, th, op.continuation ? s.brushRaster : null);
            if (!s.drag) { window.LocalEditBrush.release(s.brushRaster); s.brushRaster = null; }
            return;
        }
        if (op.type === 'clear' || op.type === 'fill') { ctx.fillStyle = op.type === 'fill' ? '#fff' : '#000'; ctx.fillRect(0, 0, w, h); return; }
        if (op.type === 'reset') { ctx.drawImage(op.maskImage || s.autoMask || s.initialMask, 0, 0, w, h); return; }
        if (op.type === 'invert') {
            const data = ctx.getImageData(0, 0, w, h);
            for (let i = 0; i < data.data.length; i += 4) { const v = 255 - data.data[i]; data.data[i] = data.data[i + 1] = data.data[i + 2] = v; }
            ctx.putImageData(data, 0, 0); return;
        }
        if (op.type === 'rect') { ctx.fillStyle = '#fff'; ctx.fillRect(op.x * w, op.y * h, op.w * w, op.h * h); return; }
        const radius = op.radius * Math.min(w, h), color = ['hide', 'erase'].includes(op.tool) ? '0,0,0' : '255,255,255';
        for (const region of op.fillRegions || []) {
            ctx.fillStyle = `rgb(${color})`; ctx.beginPath(); region.forEach((p,i) => ctx[i ? 'lineTo' : 'moveTo'](p[0]*w,p[1]*h)); ctx.closePath(); ctx.fill();
        }
        const points = op.closed ? [...op.points, op.points[0]] : op.points;
        if (op.closed && points.length > 3) {
            ctx.fillStyle = `rgb(${color})`; ctx.beginPath();
            points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p[0] * w, p[1] * h)); ctx.closePath(); ctx.fill();
        }
        function dot(x, y) {
            const soft = Math.max(0, Math.min(1, (op.soft || 0) / 100));
            if (!soft) ctx.fillStyle = `rgb(${color})`;
            else { const g = ctx.createRadialGradient(x, y, radius * (1 - soft), x, y, radius); g.addColorStop(0, `rgba(${color},1)`); g.addColorStop(1, `rgba(${color},0)`); ctx.fillStyle = g; }
            ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
        }
        // The previous endpoint was already painted by pointerdown/the preceding move.
        for (let i = op.continuation ? 1 : 0; i < points.length; i++) {
            const a = points[Math.max(0, i - 1)], b = points[i], length = Math.hypot((a[0] - b[0]) * w, (a[1] - b[1]) * h);
            const steps = Math.max(1, Math.ceil(length / Math.max(1, radius / 3)));
            for (let n = 1; n <= steps; n++) dot((a[0] + (b[0] - a[0]) * n / steps) * w, (a[1] + (b[1] - a[1]) * n / steps) * h);
        }
    }
    function rebuild(s) {
        s.layerDirty = true;
        s.maskDirty = null;
        const ctx = s.mask.getContext('2d', { willReadFrequently:Boolean(s.edit) }); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, s.width, s.height);
        if (s.edit) ctx.drawImage(s.initialMask, 0, 0, s.width, s.height);
        (s.edit ? maskOperations(s) : window.LocalEditGeometry.resolveSelection(s.history)).forEach(op => drawOperation(s, op));
        // 编辑模式的区域来自标注，不再由内置选区分支决定是否算改动。
        if (s.edit || s.history.length) s.dirty = true;
        render(s); tools(s);
    }
    function commit(s, op, alreadyDrawn = false) {
        s.history.push(op); s.redo = [];
        if (!s.edit) { rebuild(s); return; }
        // Live mask strokes already exist at full resolution. Replay is only needed
        // for undo/redo, not every time the pointer is released.
        if (!alreadyDrawn) drawOperation(s, op);
        s.dirty = true; tools(s); syncMaskInfo(s); render(s);
    }
    function setLayerCanvas(s, layout) {
        s.originalBase ||= s.base;
        if (JSON.stringify(s.layerCanvas || null) === JSON.stringify(layout || null)) return;
        s.layerCanvas = layout || null;
        s.selection = null;
        s.width = layout?.width || s.originalBase.naturalWidth;
        s.height = layout?.height || s.originalBase.naturalHeight;
        s.base = s.originalBase;
        if (layout) {
            s.base = canvas(s.width,s.height);
            const r=layout.baseRect;
            s.base.getContext('2d').drawImage(s.originalBase,r.left,r.top,r.width,r.height);
        }
        s.mask = canvas(s.width,s.height);
        const scale=Math.min(1,1400/Math.max(s.width,s.height));
        s.layer = canvas(Math.round(s.width*scale),Math.round(s.height*scale));
        s.basePreview = null; s.maskAlpha = null; s.layerDirty = true; s.maskDirty = null;
    }
    function setLayerView(s, view) {
        if (view.feather != null) setFeather(s,view.feather);
        s.opacity = view.opacity; s.visible = view.visible;
        s.dialog.querySelector('[data-opacity]').value = Math.round(view.opacity * 100);
        s.dialog.querySelector('[data-opacity-label]').textContent = `${Math.round(view.opacity * 100)}%`;
        s.dialog.querySelector('[data-visible]').checked = view.visible;
        if (Object.prototype.hasOwnProperty.call(view, 'generated')) {
            s.generated = view.generated; s.autoToken = view.autoToken;
            setLayerCanvas(s,view.layerCanvas);
            if (view.tool) s.tool = view.tool;
            s.maskAlpha = null; s.layerDirty = true; s.maskDirty = null;
        }
    }
    async function restoreAutoMask(s) {
        busy(s, true); status(s, '正在检查图片对齐并恢复自动蒙版…');
        try {
            const result = await api(`/${encodeURIComponent(s.edit.id)}/auto-mask`, {method:'POST',body:JSON.stringify({revision:s.edit.revision})});
            const [generated, maskImage] = await Promise.all([loadImage(result.generatedUrl),result.maskUrl ? loadImage(result.maskUrl) : Promise.resolve(s.initialMask)]);
            const op = {type:'reset',maskImage,
                layerBefore:{opacity:s.opacity,visible:s.visible,generated:s.generated,layerCanvas:s.layerCanvas,autoToken:s.autoToken,tool:s.tool,feather:s.feather || 0},
                layerAfter:{opacity:1,visible:true,generated,layerCanvas:result.layerCanvas,autoToken:result.autoToken,tool:s.tool,feather:0}};
            setLayerView(s,op.layerAfter); commit(s,op);
            status(s, result.decision.mode === 'ai' ? '未能可靠自动融合，已用全白蒙版显示完整 AI 图；可继续涂回原图，保存后生效。' : '已恢复自动蒙版，保存后生效。');
        } catch (error) { status(s,error.message,true); }
        finally { busy(s,false); render(s); }
    }
    // Trace the union of the selected pixels, including holes made by the eraser.
    function selectionOutline(alpha, w, h) {
        const edges = new Map(), path = new Path2D(), stride = w + 1;
        const add = (x, y, xx, yy) => { const a = y * stride + x, b = yy * stride + xx; if (!edges.has(a)) edges.set(a, []); edges.get(a).push(b); };
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = y * w + x; if (alpha[i] < 128) continue;
            if (!y || alpha[i - w] < 128) add(x, y, x + 1, y);
            if (x === w - 1 || alpha[i + 1] < 128) add(x + 1, y, x + 1, y + 1);
            if (y === h - 1 || alpha[i + w] < 128) add(x + 1, y + 1, x, y + 1);
            if (!x || alpha[i - 1] < 128) add(x, y + 1, x, y);
        }
        while (edges.size) {
            let vertex = edges.keys().next().value; const start = vertex;
            path.moveTo(vertex % stride, Math.floor(vertex / stride));
            while (edges.has(vertex)) {
                const exits = edges.get(vertex), next = exits.pop();
                if (!exits.length) edges.delete(vertex);
                path.lineTo(next % stride, Math.floor(next / stride)); vertex = next;
                if (vertex === start) { path.closePath(); break; }
            }
        }
        return path;
    }
    function syncBrushCursor(s, geometry) {
        const el = s.dialog.querySelector('.le-brush-cursor');
        const hidden = Boolean(!s.hover || !['brush','erase','hide','restore'].includes(s.tool) || s.space || s.busy || s.compareViewer || s.drag?.type === 'pan');
        // Read geometry before changing cursor styles; pointermove already measured this box.
        const brushTool = ['brush','erase','hide','restore'].includes(s.tool);
        const box = brushTool && s.ready && el?.style ? (geometry?.box || s.view.getBoundingClientRect()) : null;
        const ratio = box ? box.width / viewWidth(s) : 1;
        const sizeValue=Number(s.dialog.querySelector('[data-size]').value);
        const hardness=s.edit ? Math.max(0,Math.min(100,Number(s.dialog.querySelector('[data-soft]').value))) : 100;
        const outerDiameter=sizeValue;
        const diameter = box ? outerDiameter * (geometry?.transform || transform(s)).scale * ratio : 0;
        const feather = 100-hardness;
        // Tool cursors belong to the canvas; drawing cursors only appear over the image.
        const cursor = !s.pointerInsideCanvas || s.busy || s.compareViewer ? 'default'
            : s.drag?.type === 'pan' ? 'grabbing'
            : s.drag?.type === 'gradient-handle' ? 'grabbing'
            : s.tool==='gradient' && s.gradientHover ? s.gradientHover==='move'?'move':'grab'
            : s.space || s.tool === 'pan' ? 'grab'
            : !s.hover ? 'default'
            : s.tool === 'move' ? 'move'
            // The white center and ring share one compositor layer at every image position.
            : brushTool ? 'none' : 'crosshair';
        if (s.view.style.cursor !== cursor) s.view.style.cursor = cursor;
        if (!el?.style) return;
        if (el.hidden !== hidden) el.hidden = hidden;
        const size = `${diameter}px`;
        // Prepare size while hidden so entering the image only moves/reveals the ring.
        if (box && s.cursorDiameter !== diameter) {
            el.style.width = el.style.height = size;
            s.cursorDiameter = diameter;
        }
        const inner = el.querySelector('i');
        const innerHidden = feather <= 0 || feather >= 100;
        if (inner.hidden !== innerHidden) inner.hidden = innerHidden;
        const inset = `${feather / 2}%`;
        if (inner.style.inset !== inset) inner.style.inset = inset;
        const adjusting=s.drag?.type==='size';
        const core=hardness;
        const background=adjusting ? (hardness<100 ? `radial-gradient(circle closest-side,rgba(239,68,68,.45) ${core}%,rgba(239,68,68,.38) ${core+(100-core)*.25}%,rgba(239,68,68,.225) ${core+(100-core)*.5}%,rgba(239,68,68,.07) ${core+(100-core)*.75}%,rgba(239,68,68,0) 100%)` : 'rgba(239,68,68,.45)') : '';
        if(el.style.background!==background) el.style.background=background;
        if (!el.hidden) el.style.transform = `translate3d(${s.hover.x * ratio - diameter / 2}px,${s.hover.y * box.height / viewHeight(s) - diameter / 2}px,0)`;
    }
    function syncMaskInfo(s) {
        if (!s.edit || !s.maskAlpha) return;
        const full = s.maskFullCount === s.maskAlpha.length;
        const ordinary = JSON.parse(s.edit.geometry_json || '{}').ordinaryGeneration;
        const origin = s.history.length ? '本次调整的蒙版' : Number(s.edit.revision) > 0 ? '上次保存的蒙版' : ordinary ? '完整 AI 图' : '自动蒙版';
        const title = `${origin}${full ? '：AI 范围覆盖整张图' : '：蓝色显示当前 AI 范围'}`;
        const show = s.dialog.querySelector('[data-action="show-mask"]');
        if (show.title !== title) show.title = title;
        const originalOnly = s.maskNonzeroCount === 0;
        if (s.maskOriginalOnly !== originalOnly) {
            s.dialog.querySelector('[data-action="toggle-whole-image"]').innerHTML = icon(originalOnly ? 'brush' : 'eraser') + `<span>${originalOnly ? '全部用 AI 图' : '全部用原图'}</span>`;
            s.maskOriginalOnly = originalOnly;
        }
    }
    function updateMaskLayer(s) {
        if (!s.layerDirty) return;
        const mw = s.layer.width, mh = s.layer.height;
        if (!s.maskAlpha) {
            s.maskAlpha = new Uint8Array(mw * mh); s.maskFullCount = 0; s.maskNonzeroCount = 0;
            s.maskRaster = canvas(mw, mh); s.maskPatch = canvas(1, 1); s.maskPreview = canvas(mw, mh);
            s.maskDirty = null;
        }
        const r = s.fastMaskPreview || s.feather || ['gradient','gradient-handle'].includes(s.drag?.type) ? null : s.maskDirty, sx = mw / s.width, sy = mh / s.height;
        // Include the downsampling filter's neighbouring pixels. Keep the same
        // full-image sampling grid so patch boundaries never leave seams.
        const x = r ? Math.max(0, Math.floor(r.left * sx) - 2) : 0;
        const y = r ? Math.max(0, Math.floor(r.top * sy) - 2) : 0;
        const right = r ? Math.min(mw, Math.ceil(r.right * sx) + 2) : mw;
        const bottom = r ? Math.min(mh, Math.ceil(r.bottom * sy) + 2) : mh;
        const w = right - x, h = bottom - y;
        if (w > 0 && h > 0) {
            const raster = s.maskRaster.getContext('2d', { willReadFrequently:true });
            raster.save(); raster.beginPath(); raster.rect(x, y, w, h); raster.clip();
            raster.clearRect(x, y, w, h); raster.drawImage(s.liveBrushActive ? s.liveBrushMask : s.mask, 0, 0, mw, mh); raster.restore();
            const liveBrush=s.drag?.type==='brush' && s.drag.feather!=null && !s.showMask && !s.maskMono;
            const liveMask=liveBrush && s.feather ? window.LocalEditBrush.featherPreview(s.maskRaster,s.feather*sx) : s.maskRaster;
            const liveAlpha=liveBrush && liveMask && window.LocalEditBrush.maskAlphaPreview?.(liveMask);
            if(liveAlpha) {
                // Only mask coverage is reduced. Both image layers always use the
                // original sources at the viewport's physical pixel resolution.
                if(s.alphaSource && s.alphaSource!==liveMask)window.LocalEditBrush.disposeAlpha?.(s.alphaSource);
                s.alphaSource=liveMask;s.displayMask=liveAlpha;
                s.fastMaskPreview=true;s.layerDirty=false;s.maskDirty=null;return;
            }
            if (s.drag?.type === 'gradient' && gradientLength(s,s.drag) >= 2) window.LocalEditMaskTools.draw(raster,s.drag,mw,mh);
            if(s.drag?.type==='gradient-handle') {
                raster.fillStyle='#000';raster.fillRect(0,0,mw,mh);raster.drawImage(s.initialMask,0,0,mw,mh);
                const preview={...s,mask:s.maskRaster,width:mw,height:mh};
                maskOperations(s,s.drag.draft).forEach(op=>drawOperation(preview,op));
            }
            const pixels = raster.getImageData(x, y, w, h), data = pixels.data;
            if (s.feather) {
                const values=maskValues(data);
                const blurred=window.LocalEditMaskTools.feather(values,w,h,s.feather*sx);
                for(let i=0;i<blurred.length;i++) data[i*4]=blurred[i];
            }
            for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
                const i = (yy*w+xx)*4, n = (y+yy)*mw+x+xx, alpha = data[i], old = s.maskAlpha[n];
                s.maskFullCount += Number(alpha >= 254) - Number(old >= 254);
                s.maskNonzeroCount += Number(alpha > 0) - Number(old > 0);
                s.maskAlpha[n] = alpha;
                data[i] = 40; data[i+1] = 115; data[i+2] = 230; data[i+3] = alpha;
            }
            const patch = s.maskPatch;
            if (patch.width !== w) patch.width = w;
            if (patch.height !== h) patch.height = h;
            const ctx = patch.getContext('2d');
            ctx.putImageData(pixels, 0, 0);
            const layer = s.layer.getContext('2d'); layer.clearRect(x, y, w, h); layer.drawImage(patch, x, y);
            for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i] * .38);
            s.maskPreview.getContext('2d').putImageData(pixels, x, y);
        }
        s.displayMask=s.layer;s.fastMaskPreview=false;
        s.layerDirty = false; s.maskDirty = null; syncMaskInfo(s);
    }
    function viewWidth(s) { return s.viewCssWidth || s.view.width; }
    function viewHeight(s) { return s.viewCssHeight || s.view.height; }
    function drawImageLayer(s, ctx, t) {
        const width=s.view.width,height=s.view.height;
        s.imageLayer ||= canvas(width,height);
        if(s.imageLayer.width!==width)s.imageLayer.width=width;
        if(s.imageLayer.height!==height)s.imageLayer.height=height;
        const layer=s.imageLayer.getContext('2d');
        layer.setTransform(1,0,0,1,0,0);layer.clearRect(0,0,width,height);
        layer.setTransform(width/viewWidth(s),0,0,height/viewHeight(s),0,0);
        layer.drawImage(s.displayMask || s.layer,t.x,t.y,s.width*t.scale,s.height*t.scale);
        layer.globalCompositeOperation='source-in';
        layer.drawImage(s.generated,t.x,t.y,s.width*t.scale,s.height*t.scale);
        layer.globalCompositeOperation='source-over';
        ctx.drawImage(s.imageLayer,0,0,viewWidth(s),viewHeight(s));
    }
    function flushBrush(s) {
        const op=s.drag;
        if(op?.type!=='brush' || op.feather==null || op.awaitingImage) return;
        const from=s.brushDrawnPoints || 1;
        if(op.points.length<=from) return;
        drawOperation(s,{...op,continuation:true,points:op.points.slice(from-1)});
        s.brushDrawnPoints=op.points.length;
    }
    function render(s) {
        syncBrushCursor(s);
        if (!s.ready || s.scheduled || (s.mode && s.mode !== 'mask')) return;
        s.scheduled = true;
        requestAnimationFrame(() => {
            s.scheduled = false; if (current !== s || (s.mode && s.mode !== 'mask')) return;
            // 切换带过来的视口在这里落地：画布尺寸已知之后才能换算成 zoom/pan。
            consumeCarryViewport(s);
            flushBrush(s);
            const ctx = s.view.getContext('2d'), t = transform(s);
            ctx.setTransform(s.view.width/viewWidth(s),0,0,s.view.height/viewHeight(s),0,0);
            ctx.clearRect(0, 0, viewWidth(s), viewHeight(s));
            if (!s.sharedCanvasReady) ctx.drawImage(s.base, t.x, t.y, s.width * t.scale, s.height * t.scale);
            else if (!s.lastSharedViewport || ['x','y','scale'].some(key => Math.abs(t[key] - s.lastSharedViewport[key]) > 0.001)) {
                s.lastSharedViewport = t; window.ImageEditorPanel.command({ type: 'setSharedViewport', ...t });
            }
            if (!s.compare && (!s.edit || s.visible || s.showMask || s.maskMono)) {
                if (s.edit) updateMaskLayer(s);
                else {
                    const layer = s.layer.getContext('2d', { willReadFrequently: true }), mw = s.layer.width, mh = s.layer.height;
                    if (s.layerDirty) {
                        layer.clearRect(0, 0, mw, mh); layer.drawImage(s.mask, 0, 0, mw, mh);
                        const pixels = layer.getImageData(0, 0, mw, mh);
                        const maskAlpha = new Uint8Array(mw * mh);
                        for (let i = 0; i < maskAlpha.length; i++) maskAlpha[i] = pixels.data[i * 4];
                        // The live tint shows every brush sample; trace the final union once on release.
                        s.outline = ['brush', 'move'].includes(s.drag?.type) ? null : selectionOutline(maskAlpha, mw, mh);
                        // Alpha only: the selection preview never repaints the marks in a fixed
                        // colour, so tinting stays neutral (the mask itself is white).
                        for (let i = 0; i < pixels.data.length; i += 4) {
                            const n = i / 4, alpha = maskAlpha[n];
                            const edge = alpha > 0 && ((n % mw > 0 && maskAlpha[n - 1] === 0) || (n % mw < mw - 1 && maskAlpha[n + 1] === 0) || (n >= mw && maskAlpha[n - mw] === 0) || (n + mw < maskAlpha.length && maskAlpha[n + mw] === 0));
                            pixels.data[i + 3] = edge ? 230 : Math.round(alpha * .38);
                        }
                        layer.putImageData(pixels, 0, 0);
                        s.layerDirty = false;
                    }
                }
                ctx.globalAlpha = s.edit ? s.opacity : 1;
                if(s.edit && s.visible)drawImageLayer(s,ctx,t);
                else if(!s.edit)ctx.drawImage(s.layer, t.x, t.y, s.width * t.scale, s.height * t.scale);
                ctx.globalAlpha = 1;
                if (s.edit && s.showMask && !s.compareViewer && s.maskPreview) ctx.drawImage(s.maskPreview, t.x, t.y, s.width * t.scale, s.height * t.scale);
                if (s.edit && s.maskMono && s.maskAlpha) {
                    s.monoPreview ||= canvas(s.layer.width,s.layer.height);
                    if(s.monoPreview.width!==s.layer.width || s.monoPreview.height!==s.layer.height) {s.monoPreview.width=s.layer.width;s.monoPreview.height=s.layer.height;}
                    const mono=s.monoPreview.getContext('2d'), pixels=mono.createImageData(s.layer.width,s.layer.height);
                    for(let i=0;i<s.maskAlpha.length;i++){pixels.data[i*4]=pixels.data[i*4+1]=pixels.data[i*4+2]=s.maskAlpha[i];pixels.data[i*4+3]=255;}
                    mono.putImageData(pixels,0,0);ctx.drawImage(s.monoPreview,t.x,t.y,s.width*t.scale,s.height*t.scale);
                }
            }
            if(s.edit && s.selection && s.drag?.type!=='rect') {
                ctx.save();ctx.translate(t.x,t.y);ctx.scale(t.scale,t.scale);
                window.LocalEditMaskTools.selectionPath(ctx,s.selection,s.width,s.height);
                ctx.lineWidth=2/t.scale;ctx.strokeStyle='#fff';ctx.stroke();ctx.lineWidth=1/t.scale;ctx.strokeStyle='#111';ctx.setLineDash([5/t.scale,5/t.scale]);ctx.lineDashOffset=-(s.antsOffset||0)/t.scale;ctx.stroke();ctx.restore();
            }
            const gradient=s.drag?.type==='gradient'?s.drag:s.drag?.type==='gradient-handle'?s.drag.draft:s.tool==='gradient'?activeGradient(s):null;
            if(gradient) {
                const a=gradient.start,b=gradient.end;
                const active=s.drag?.type==='gradient-handle'?s.drag.handle:s.gradientHover;
                ctx.save();ctx.lineWidth=1;ctx.strokeStyle='#fff';
                ctx.shadowColor='rgba(0,0,0,.45)';ctx.shadowBlur=2;ctx.shadowOffsetY=1;
                ctx.beginPath();ctx.moveTo(t.x+a[0]*s.width*t.scale,t.y+a[1]*s.height*t.scale);
                ctx.lineTo(t.x+b[0]*s.width*t.scale,t.y+b[1]*s.height*t.scale);ctx.stroke();
                for(const [handle,p] of [['start',a],['end',b]]) {
                    const hovered=active===handle;
                    ctx.beginPath();ctx.arc(t.x+p[0]*s.width*t.scale,t.y+p[1]*s.height*t.scale,hovered?6:5,0,Math.PI*2);
                    ctx.fillStyle='#111';
                    ctx.fill();
                    ctx.lineWidth=1.5;ctx.strokeStyle=hovered?'#3b82f6':'#fff';ctx.stroke();
                }
                ctx.restore();
            }
            if (!s.edit && s.outline) {
                const scale = s.width * t.scale / s.layer.width;
                ctx.save(); ctx.translate(t.x, t.y); ctx.scale(scale, scale);
                ctx.lineWidth = 1.5 / scale; ctx.strokeStyle = '#fff'; ctx.setLineDash([]); ctx.stroke(s.outline);
                ctx.strokeStyle = '#111'; ctx.setLineDash([5 / scale, 5 / scale]);
                ctx.lineDashOffset = -(s.antsOffset || 0) / scale; ctx.stroke(s.outline); ctx.restore();

            }
            clearTimeout(s.antsTimer);
            if ((s.edit ? s.selection : s.outline && s.history.length) && !s.drag && !s.busy && s.dialog.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) s.antsTimer = setTimeout(() => { s.antsOffset = ((s.antsOffset || 0) + 1) % 10; render(s); }, 100);
            if (s.drag?.type === 'rect') {
                const a = s.drag.start, b = s.drag.end; ctx.strokeStyle = '#6778ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
                if (s.shape === 'ellipse') { ctx.beginPath();ctx.ellipse(t.x+(a[0]+b[0])/2*s.width*t.scale,t.y+(a[1]+b[1])/2*s.height*t.scale,Math.abs(b[0]-a[0])/2*s.width*t.scale,Math.abs(b[1]-a[1])/2*s.height*t.scale,0,0,Math.PI*2);ctx.stroke(); }
                else ctx.strokeRect(t.x + a[0] * s.width * t.scale, t.y + a[1] * s.height * t.scale, (b[0] - a[0]) * s.width * t.scale, (b[1] - a[1]) * s.height * t.scale); ctx.setLineDash([]);
            }
            if (s.hover && s.drag?.type === 'size' && ['brush','erase','hide','restore'].includes(s.tool) && !s.space && !s.busy) {
                if (s.drag?.type === 'size') {
                    const x = Math.max(4, Math.min(viewWidth(s) - 220, s.hover.x + 18)), y = Math.max(24, Math.min(viewHeight(s) - 6, s.hover.y - 18));
                    ctx.fillStyle = 'rgba(15,23,42,.9)'; ctx.fillRect(x - 4, y - 20, 218, 26);
                    ctx.fillStyle = '#fff'; ctx.font = '13px system-ui'; ctx.fillText(`大小 ${s.dialog.querySelector('[data-size]').value} px · 硬度 ${s.edit?s.dialog.querySelector('[data-soft]').value:100}%`, x + 4, y - 2);
                }
            }
            // 这一帧画完了：模式切换的过渡贴图可以撤了。视口还没交接完就先盖着，
            // 否则会先露出"新的一侧自己 fit 出来的尺寸"，正好是用户看到的跳变。
            if (!s.carryViewport) s.firstFramePainted = true;
        });
    }
    function updateSizes(s) {
        const model = s.models.find(m => m.key === s.dialog.querySelector('[data-model]').value);
        const select = s.dialog.querySelector('[data-resolution]'), previous = select.value;
        select.innerHTML = (model?.imageSizes || []).map(size => `<option>${esc(size)}</option>`).join('');
        select.value = model?.imageSizes.includes(previous) ? previous : model?.imageSizes.includes('2K') ? '2K' : model?.imageSizes[0] || '';
        const ratio = s.dialog.querySelector('[data-ratio]');
        if (!(model?.aspectRatios || ['auto']).includes(ratio.value)) ratio.value = 'auto';
        mountSelect(s, 'resolution', (model?.imageSizes || []).map(value => ({ value, label: value })));
        mountSelect(s, 'ratio', (model?.aspectRatios || ['auto']).map(value => ({ value, label: value === 'auto' ? '自动' : value })));
    }
    function mountSelect(s, name, options) {
        s.selects ||= {}; s.selects[name]?.destroy();
        const input = s.dialog.querySelector(`[data-${name}]`);
        const control = window.CustomSelect.create({ value: input.value, options, visual: name === 'ratio' ? 'aspect-ratio' : '',
            onSelect: value => { input.value = value; if (name === 'model') updateSizes(s); } });
        control.el.querySelector('button').setAttribute('aria-label', { model: '模型', resolution: '清晰度', ratio: '比例' }[name]);
        s.dialog.querySelector(`[data-${name}-control]`).append(control.el); s.selects[name] = control;
    }
    function brushSizeStep(width, direction = 1) {
        const value = Number(width) - (direction < 0 ? .001 : 0);
        return value < 10 ? 1 : value < 50 ? 5 : value < 100 ? 10 : 25;
    }
    function setBrushSize(s, value) {
        s.dialog.querySelector('[data-size]').value = rememberBrushSize(value);
        tools(s); render(s);
    }
    function setFeather(s,value) {
        s.feather=Math.max(0,Math.min(500,Number(value)||0));
        s.dialog.querySelector('[data-feather]').value=s.feather;
        s.dialog.querySelector('[data-feather-value]').textContent=`${s.feather} px`;
        syncRanges(s);
        s.layerDirty=true;s.maskDirty=null;render(s);
    }
    function gradientLength(s,op) { return Math.hypot((op.end[0]-op.start[0])*s.width,(op.end[1]-op.start[1])*s.height); }
    function maskValues(rgba) { const values=new Uint8Array(rgba.length/4);for(let i=0;i<values.length;i++) values[i]=rgba[i*4];return values; }
    function maskOperations(s,draft) {
        const updates=new Map();
        for(const op of s.history) if(op.type==='gradient-update') updates.set(op.gradient.gradId,op.gradient);
        if(draft) updates.set(draft.gradId,draft);
        return s.history.filter(op=>op.type!=='gradient-update').map(op=>op.type==='gradient'&&updates.has(op.gradId)?updates.get(op.gradId):op);
    }
    function activeGradient(s) {
        if(!s.edit) return null;
        const ops=maskOperations(s);
        for(let i=ops.length-1;i>=0;i--) {if(['reset','clear','fill'].includes(ops[i].type)) return null;if(ops[i].type==='gradient') return ops[i];}
        return null;
    }
    function gradientHit(s,p) {
        const op=activeGradient(s);if(!op) return null;
        const t=transform(s),screen=q=>[q[0]*s.width*t.scale,q[1]*s.height*t.scale],a=screen(op.start),b=screen(op.end),q=screen(p);
        if(Math.hypot(q[0]-a[0],q[1]-a[1])<=12) return {op,handle:'start'};
        if(Math.hypot(q[0]-b[0],q[1]-b[1])<=12) return {op,handle:'end'};
        const dx=b[0]-a[0],dy=b[1]-a[1],u=((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy||1);
        return u>0&&u<1&&Math.hypot(q[0]-a[0]-u*dx,q[1]-a[1]-u*dy)<=8?{op,handle:'move'}:null;
    }
    function updateGradientHandle(s,e) {
        const drag=s.drag,before=drag.before;
        const p=gradientPoint(s,point(s,e),drag.handle==='move'?drag.origin:before[drag.handle==='start'?'end':'start'],e.shiftKey);
        if(drag.handle==='move') {
            const dx=Math.max(-Math.min(before.start[0],before.end[0]),Math.min(1-Math.max(before.start[0],before.end[0]),p[0]-drag.origin[0]));
            const dy=Math.max(-Math.min(before.start[1],before.end[1]),Math.min(1-Math.max(before.start[1],before.end[1]),p[1]-drag.origin[1]));
            drag.draft={...before,start:[before.start[0]+dx,before.start[1]+dy],end:[before.end[0]+dx,before.end[1]+dy]};
        } else drag.draft={...before,[drag.handle]:p};
        s.layerDirty=true;s.maskDirty=null;render(s);
    }
    function gradientPoint(s,p,anchor,shift) {
        if(!shift) return p;
        return Math.abs((p[0]-anchor[0])*s.width)>=Math.abs((p[1]-anchor[1])*s.height)?[p[0],anchor[1]]:[anchor[0],p[1]];
    }
    function syncGradientTabs(s) {
        s.dialog.querySelectorAll('[data-gradient-style]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.gradientStyle===s.dialog.querySelector('[data-gradient-kind]').value)));
    }
    function updateGradientOptions(s) {
        const previous=activeGradient(s);syncGradientTabs(s);
        const radial=s.dialog.querySelector('[data-gradient-kind]').value==='radial',reverse=s.dialog.querySelector('[data-gradient-reverse]').checked;
        if(previous && s.tool==='gradient' && !s.drag && (previous.radial!==radial || previous.reverse!==reverse)) {s.history.push({type:'gradient-update',gradient:{...previous,radial,reverse}});s.redo=[];rebuild(s);}
    }
    // A right-button adjustment parks the brush on its press anchor. Releasing the button must
    // not hand the ring straight back to the cursor: the hand is normally still drifting, so the
    // next pointermove would drag the ring off the point the gesture started from and the whole
    // thing reads as "the brush moved after all". The anchor therefore keeps priority until the
    // pointer has genuinely travelled further than this dead zone, in CSS pixels out of the
    // viewport so canvas zoom cannot shrink it.
    function bind(s) {
        const d = s.dialog;
        const releasePointer = () => { const pointerId = s.capturedPointer; s.capturedPointer = null; if (pointerId != null && s.view.hasPointerCapture?.(pointerId)) s.view.releasePointerCapture(pointerId); };
        const dismissMenus = e => d.querySelectorAll('.le-shapes.is-open,.le-layer-menu[open]').forEach(menu => { if (!menu.contains(e.target)) { menu.open=false;menu.classList.remove('is-open');const button=menu.querySelector('[data-shape-toggle]');if(button){button.setAttribute('aria-expanded','false');menu.querySelector('[data-shape-menu]').hidden=true;} } });
        d.addEventListener('pointerdown', dismissMenus, true);
        d.addEventListener('focusin', dismissMenus);
        d.addEventListener('dblclick', e => { if (e.target.closest('[data-tool=pan]')) fit(s); });
        d.addEventListener('cancel', e => { e.preventDefault(); if (s.closing) window.closeConfirmModal?.(); else close(s,'escape'); });
        d.addEventListener('click', async e => {
            if(e.target===d)return close(s,'backdrop');
            const mode = e.target.closest('.le-modes button[data-mode]')?.dataset.mode;
            if (mode) return s.edit ? continueEditing(s, mode) : setMode(s, mode);
            if (e.target.closest('.le-editor-host')) return;
            const gradientStyle=e.target.closest('[data-gradient-style]')?.dataset.gradientStyle;
            if(gradientStyle && !s.busy) {d.querySelector('[data-gradient-kind]').value=gradientStyle;updateGradientOptions(s);s.view.focus({preventScroll:true});return;}
            const shapeToggle=e.target.closest('[data-shape-toggle]');
            if(shapeToggle && !s.busy){const menu=shapeToggle.closest('.le-shapes'),open=shapeToggle.getAttribute('aria-expanded')!=='true';shapeToggle.setAttribute('aria-expanded',String(open));menu.classList.toggle('is-open',open);menu.querySelector('[data-shape-menu]').hidden=!open;return;}
            const shape = e.target.closest('[data-shape]')?.dataset.shape;
            if (shape && !s.busy) { stopCompare(s); s.shape = shape; s.tool = 'rect'; const menu=e.target.closest('.le-shapes');if(menu){menu.querySelector('[data-shape-menu]').hidden=true;menu.classList.remove('is-open');}s.view.focus({preventScroll:true});requestAnimationFrame(()=>{if(!s.closing){tools(s);render(s);}});return; }
            const tool = e.target.closest('[data-tool]')?.dataset.tool;
            if (tool && !s.busy) { stopCompare(s); s.tool = tool; tools(s); s.view.focus({preventScroll:true}); render(s); }
            const action = e.target.closest('[data-action]')?.dataset.action;
            if (!action) return;
            if (action === 'close') return close(s,'explicit');
            if (s.busy || !s.ready) return;
            if (action === 'apply-reference') return applyReference(s);
            if (action === 'edit-mask') return returnToMask(s);
            if (action !== 'compare') stopCompare(s);
            if (action === 'show-mask' && s.edit) { s.showMask = !s.showMask; tools(s); render(s); }
            if (action === 'mask-mono' && s.edit) { s.maskMono=!s.maskMono;tools(s);render(s); }
            if (s.edit && action === 'deselect') {s.selection=null;tools(s);render(s);}
            if (s.edit && action === 'invert-selection' && s.selection) {s.selection={...s.selection,inverse:!s.selection.inverse};render(s);}
            if (s.edit && ['fill-original','fill-ai'].includes(action) && s.selection) commit(s,{type:'mask-fill',value:action==='fill-ai'?255:0,selection:{...s.selection}});
            if (action === 'undo' && s.history.length) { const op = s.history.pop(); s.redo.push(op); if (op.layerBefore) setLayerView(s, op.layerBefore); rebuild(s); }
            if (action === 'redo' && s.redo.length) { const op = s.redo.pop(); s.history.push(op); if (op.layerAfter) setLayerView(s, op.layerAfter); rebuild(s); }
            if (['undo','redo'].includes(action)) status(s, '已恢复到对应的蒙版状态，保存后生效。');
            if (s.edit && action === 'toggle-whole-image') {
                const pixels = s.mask.getContext('2d').getImageData(0, 0, s.width, s.height).data;
                let originalOnly = true;
                for (let i = 0; i < pixels.length; i += 4) if (pixels[i] !== 0) { originalOnly = false; break; }
                const op = { type: originalOnly ? 'fill' : 'clear', layerBefore: { opacity:s.opacity, visible:s.visible }, layerAfter: { opacity:1, visible:true } };
                setLayerView(s, op.layerAfter); commit(s, op);
            }
            if (action === 'clear') commit(s, { type: 'clear' });
            if (action === 'reset') { if (s.edit) await restoreAutoMask(s); else commit(s, { type:'clear' }); fit(s); }
            if (action === 'reset-mask') await restoreAutoMask(s);
            if (['clear','reset','undo','redo'].includes(action)) s.view.focus({preventScroll:true});
            if (action === 'invert-mask') commit(s, { type: 'invert' });
            if (action === 'compare') await compare(s);
            if (action === 'fit') fit(s);
            if (action === 'zoom-in' || action === 'zoom-out') zoomViewport(s, action === 'zoom-in' ? 1.25 : .8);
            if (action === 'submit') await submit(s, e.detail?.resultGroupId ? e.detail : {});
            if (action === 'continue') {
                await continueEditing(s);
            }
        });
        d.addEventListener('input', e => {
            syncRanges(s);
            if(e.target.matches('[data-feather]') && s.edit){s.featherStart??=s.feather||0;setFeather(s,e.target.value);s.dirty=true;return;}
            if (e.target.matches('[data-brush-opacity]')) { d.querySelector('[data-brush-opacity-value]').textContent=`${e.target.value}%`; return; }
            if (e.target.matches('[data-prompt]')) { s.dirty = true; s.promptEdited = true; }
            if (e.target.matches('[data-size]')) { rememberBrushSize(e.target.value); d.querySelector('[data-size-label]').textContent = `${e.target.value} px`; render(s); }
            if (e.target.matches('[data-soft]')) { rememberBrushHardness(e.target.value); d.querySelector('[data-soft-value]').textContent = `${e.target.value}%`; render(s); }
            if (e.target.matches('[data-opacity]')) { s.opacity = Number(e.target.value) / 100; d.querySelector('[data-opacity-label]').textContent = `${e.target.value}%`; s.dirty = true; render(s); }
        });
        d.addEventListener('change',e=>{
            if(e.target.matches('[data-gradient-reverse]')) updateGradientOptions(s);
            if(e.target.matches('[data-feather]') && s.featherStart!=null){const before=s.featherStart;s.featherStart=null;if(before!==s.feather)commit(s,{type:'feather',layerBefore:{opacity:s.opacity,visible:s.visible,feather:before},layerAfter:{opacity:s.opacity,visible:s.visible,feather:s.feather}});}
        });
        d.querySelector('[data-model]').addEventListener('change', () => updateSizes(s));
        d.querySelector('[data-visible]').addEventListener('change', e => { s.visible = e.target.checked; render(s); });
        d.addEventListener('keydown', e => {
            if (s.mode && s.mode !== 'mask' || s.compareViewer) return;
            if (s.busy || s.closing || e.isComposing || e.keyCode === 229 || e.target.isContentEditable || /TEXTAREA|SELECT/.test(e.target.tagName) || (e.target.tagName === 'INPUT' && !['range','checkbox'].includes(e.target.type))) return;
            if(s.edit && ['hide','restore'].includes(s.tool) && !s.drag && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^\d$/.test(e.key)) {
                e.preventDefault();e.stopPropagation?.();if(e.repeat)return;
                const now=Number.isFinite(e.timeStamp)?e.timeStamp:Date.now();
                const previous=s.opacityDigits, paired=previous && now-previous.time>=0 && now-previous.time<700;
                const digits=paired?previous.text+e.key:e.key;
                const value=paired?Number(digits):e.key==='0'?100:Number(e.key)*10;
                s.opacityDigits=paired?null:{text:e.key,time:now};
                d.querySelector('[data-brush-opacity]').value=value;d.querySelector('[data-brush-opacity-value]').textContent=`${value}%`;syncRanges(s);return;
            }
            s.opacityDigits=null;
            if (s.drag?.type === 'rect' && ['Alt','Shift'].includes(e.key)) { e.preventDefault(); updateShapeDrag(s,e,true); return; }
            if(s.edit && e.key==='Delete' && !e.shiftKey && (!!e.altKey !== !!(e.ctrlKey||e.metaKey))) {
                e.preventDefault(); e.stopPropagation?.();
                if(s.ready && !s.drag && !e.repeat) commit(s,{type:'mask-fill',value:e.altKey?255:0,selection:s.selection?{...s.selection}:null});
                return;
            }
            if(s.edit && (e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='d') {e.preventDefault();s.selection=null;tools(s);render(s);return;}
            if (e.code === 'Space') { e.preventDefault(); s.space = true; syncBrushCursor(s); }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); d.querySelector(`[data-action="${e.shiftKey ? 'redo' : 'undo'}"]`).click(); }
            if ((e.ctrlKey || e.metaKey) && !e.altKey && ['0','+','=','-','_'].includes(e.key)) {
                e.preventDefault(); e.stopPropagation?.();
                if (s.drag || !s.ready) return;
                if (e.key === '0') fit(s);
                else zoomViewport(s, ['+','='].includes(e.key) ? 1.25 : .8);
                return;
            }
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && ['brush','erase','hide','restore'].includes(s.tool) && (['[',']','【','】'].includes(e.key) || ['BracketLeft','BracketRight'].includes(e.code))) {
                e.preventDefault(); const up = [']','】'].includes(e.key) || e.code === 'BracketRight', width = Number(d.querySelector('[data-size]').value), step = brushSizeStep(width, up ? 1 : -1);
                setBrushSize(s, (up ? Math.floor(width / step) + 1 : Math.ceil(width / step) - 1) * step);
            }
            if (!e.ctrlKey && !e.metaKey && !e.altKey && !s.drag) {
                if (e.key.toLowerCase() === 'x' && !e.shiftKey && ['brush','erase','hide','restore'].includes(s.tool)) {
                    e.preventDefault(); e.stopPropagation?.();
                    if (!e.repeat) { s.tool = {brush:'erase',erase:'brush',hide:'restore',restore:'hide'}[s.tool]; tools(s); s.view.focus({preventScroll:true}); render(s); }
                    return;
                }
                if (s.tool === 'move' && !s.edit && e.key.startsWith('Arrow')) {
                    const step=e.shiftKey?10:1, delta={ArrowLeft:[-step/s.width,0],ArrowRight:[step/s.width,0],ArrowUp:[0,-step/s.height],ArrowDown:[0,step/s.height]}[e.key];
                    if(delta) { e.preventDefault(); const op=window.LocalEditGeometry.moveSelection(s.history,...delta,s.width,s.height); if(op) commit(s,op); }
                }
                const tool = { v: s.edit ? null : 'move', b: s.edit ? 'restore' : 'brush', e: s.edit ? 'hide' : 'erase', h: 'pan', m: 'rect', g:s.edit?'gradient':null }[e.key.toLowerCase()];
                if (tool) { e.preventDefault(); if (tool === 'rect' && e.shiftKey) s.shape = s.shape === 'ellipse' ? 'rect' : 'ellipse'; s.tool = tool; tools(s); s.view.focus({preventScroll:true}); render(s); }
            }
        });
        d.addEventListener('keyup', e => { if (s.drag?.type === 'rect' && ['Alt','Shift'].includes(e.key)) { updateShapeDrag(s,e,false); return; } if (e.code === 'Space') { s.space = false; syncBrushCursor(s); }  });
        s.onBlur = () => { end(); s.hover = null; s.pointerInsideCanvas = false; s.view.style.cursor = 'default'; s.space = false; render(s); };
        d.addEventListener('focusout', e => { if(!e.relatedTarget || !d.contains?.(e.relatedTarget)) s.onBlur(); }); window.addEventListener?.('blur', s.onBlur);
        s.view.addEventListener('wheel', e => {
            e.preventDefault(); if (!s.ready || s.drag) return;
            const rect = s.view.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top, before = transform(s);
            s.zoom = Math.max(.25, Math.min(20, s.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
            const after = transform(s), factor = after.scale / before.scale;
            s.pan.x += x - after.x - (x - before.x) * factor;
            s.pan.y += y - after.y - (y - before.y) * factor; render(s);
        }, { passive: false });
        const startPointer = e => {
            if (!s.ready || s.busy || s.drag) return;
            const mac = /Mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
            const sizeGesture = e.button === 2 || (mac && e.altKey && e.ctrlKey && e.button === 0);
            if (sizeGesture && !s.space && ['brush','erase','hide','restore'].includes(s.tool)) {
                e.preventDefault(); s.suppressContextMenu = true; s.pointerInsideCanvas=true;s.view.focus({preventScroll:true}); s.view.setPointerCapture(e.pointerId); s.capturedPointer = e.pointerId;
                const width = Number(d.querySelector('[data-size]').value);
                const box = s.view.getBoundingClientRect(), p=e; s.hover = { x:(p.clientX-box.left)*viewWidth(s)/box.width, y:(p.clientY-box.top)*viewHeight(s)/box.height };
                // x / y / width / feather are one-shot snapshots of the press, and s.hover is the
                // frozen ring position. Nothing here may be rebased mid-gesture: every parameter
                // stays `base + (currentClient - anchorClient) * sensitivity`, so a pointer that
                // travels outside the canvas cannot accumulate the previous trajectory.
                s.drag = { type: 'size', x: e.clientX, y: e.clientY, anchor: { ...s.hover }, width, hardness:Number(d.querySelector('[data-soft]').value), sensitivity: Math.max(.1, Math.min(2, brushSizeStep(width) / (10 * transform(s).scale))) };
                s.parameterLock=window.BrushPointerLock?.begin(s.view,{
                    onMove:(dx,dy,event)=>{if(s.drag?.type==='size')adjustSize(s.drag.x+dx,s.drag.y+dy,event.buttons);},
                    onEnd:()=>end()
                });
                render(s); return;
            }
            s.suppressContextMenu = false;
            if (e.button !== 0 && e.button !== 1) return;
            let awaitingImage=false;
            if (!s.space && s.tool !== 'pan' && e.button !== 1) {
                const r = s.view.getBoundingClientRect(), t = transform(s), p=e, x = (p.clientX-r.left)*viewWidth(s)/r.width, y = (p.clientY-r.top)*viewHeight(s)/r.height;
                awaitingImage=x < t.x || y < t.y || x > t.x + s.width * t.scale || y > t.y + s.height * t.scale;
                if(awaitingImage && !['brush','erase','hide','restore'].includes(s.tool)) return;
                if (!s.edit && s.history.length >= 500) { status(s, '选区笔画已达上限，请撤销部分笔画后继续', true); return; }
            }
            e.preventDefault(); s.view.focus({preventScroll:true}); updateHover(e); s.view.setPointerCapture(e.pointerId); s.capturedPointer = e.pointerId;
            if (s.space || s.tool === 'pan' || e.button === 1) { e.preventDefault(); s.drag = { type: 'pan', x: e.clientX, y: e.clientY, pan: { ...s.pan } }; }
            else if (s.tool === 'move' && !s.edit) { e.preventDefault(); s.drag = {type:'move',start:point(s,e),dx:0,dy:0}; }
            else if (s.tool === 'rect') s.drag = { type: 'rect', origin: point(s,e), pointer: point(s,e), start: point(s, e), end: point(s, e) };
            else if(s.tool==='gradient' && s.edit) {
                const p=point(s,e),hit=gradientHit(s,p);
                s.nextGradientId=(s.nextGradientId || 0)+1;
                s.drag=hit?{type:'gradient-handle',handle:hit.handle,before:hit.op,draft:hit.op,origin:p}:{type:'gradient',gradId:s.nextGradientId,start:p,end:p,radial:d.querySelector('[data-gradient-kind]').value==='radial',reverse:d.querySelector('[data-gradient-reverse]').checked,selection:s.selection?{...s.selection}:null};
            }
            else s.drag = { type: 'brush', awaitingImage, tool: s.tool, points: [point(s, e)], radius: Number(d.querySelector('[data-size]').value) / 2 / Math.min(s.width, s.height), ...(s.edit ? {...brushTip(d.querySelector('[data-size]').value,d.querySelector('[data-soft]').value,Math.min(s.width,s.height)),opacity:Number(d.querySelector('[data-brush-opacity]').value)/100} : {soft:0}), selection:s.edit && s.selection?{...s.selection}:null };
            syncBrushCursor(s);
            if (s.drag.type === 'brush') s.brushDrawnPoints=1;
            if (s.drag.type === 'brush' && !awaitingImage) { drawOperation(s, s.drag); render(s); }
        };
        s.view.addEventListener('pointerdown', startPointer);
        const updateHover = e => {
            // Photoshop-style adjustment: the pointer drives values, while the
            // brush remains anchored at the original right-button press.
            if(s.drag?.type==='size') { syncBrushCursor(s); return; }
            const rect = s.view.getBoundingClientRect(), t = transform(s), p=e;
            const x = (p.clientX - rect.left) * viewWidth(s) / rect.width, y = (p.clientY - rect.top) * viewHeight(s) / rect.height;
            s.pointerInsideCanvas = x >= 0 && y >= 0 && x < viewWidth(s) && y < viewHeight(s);
            const inside = s.pointerInsideCanvas && !s.compareViewer && !s.busy && x >= t.x && y >= t.y && x <= t.x + s.width * t.scale && y <= t.y + s.height * t.scale;
            s.hover = inside ? { x, y } : null;
            const previousGradientHover=s.gradientHover;
            s.gradientHover=inside && s.tool==='gradient'?gradientHit(s,point(s,e))?.handle:null;
            if((previousGradientHover||null)!==(s.gradientHover||null)) render(s);
            syncBrushCursor(s, { box: rect, transform: t });
        };
        s.view.addEventListener('pointerenter', e => {
            updateHover(e);
            if(!s.drag && e.buttons===1 && !e.altKey && !s.space && ['brush','erase','hide','restore'].includes(s.tool)) startPointer({clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,button:0,buttons:1,preventDefault:()=>e.preventDefault()});
        });
        const sampleBrush = e => {
            const op=s.drag;if(op?.type!=='brush') return;
            let p=point(s,e), previous=op.points[op.points.length-1];
            if(op.awaitingImage) {
                const r=s.view.getBoundingClientRect(),t=transform(s),pointer=e,x=(pointer.clientX-r.left)*viewWidth(s)/r.width,y=(pointer.clientY-r.top)*viewHeight(s)/r.height;
                if(x<t.x || y<t.y || x>t.x+s.width*t.scale || y>t.y+s.height*t.scale) {op.points[0]=p;return;}
                op.awaitingImage=false;drawOperation(s,op);
            }
            if(e.shiftKey) {
                op.lineAnchor ||= previous;
                if(!op.lineAxis) {const dx=Math.abs((p[0]-op.lineAnchor[0])*s.width),dy=Math.abs((p[1]-op.lineAnchor[1])*s.height);if(dx||dy) op.lineAxis=dx>=dy?'x':'y';}
                p=op.lineAxis==='x'?[p[0],op.lineAnchor[1]]:op.lineAxis==='y'?[op.lineAnchor[0],p[1]]:previous;
            } else {op.lineAnchor=null;op.lineAxis=null;}
            if(p[0]===previous[0] && p[1]===previous[1]) return;
            if(op.feather==null) drawOperation(s,{...op,continuation:true,points:[previous,p]});
            op.points.push(p);
        };
        // A single event stream owns the ring and brush coordinates, including at edges.
        const adjustSize = (clientX,clientY,buttons) => {
            if(s.drag?.type!=='size')return;
            s.drag.lastClient={clientX,clientY};
            if(!buttons){end();return;}
            const dx=clientX-s.drag.x,dy=s.drag.y-clientY;
            if(!s.drag.axis && Math.max(Math.abs(dx),Math.abs(dy))>=4)s.drag.axis=!s.edit || Math.abs(dx)>=Math.abs(dy)?'size':'hardness';
            if(s.drag.axis==='size')setBrushSize(s,s.drag.width+dx*s.drag.sensitivity);
            if(s.edit && s.drag.axis==='hardness'){
                const value=rememberBrushHardness(s.drag.hardness-dy*.5);
                d.querySelector('[data-soft]').value=value;d.querySelector('[data-soft-value]').textContent=value+'%';syncRanges(s);render(s);
            }
        };
        s.view.addEventListener('pointermove', e => {
            if(s.parameterLock?.locked)return;
            updateHover(e);
            if (!s.drag || e.pointerId !== s.capturedPointer) return;
            if (!e.buttons) { end(e); return; }
            if (s.drag.type === 'size') {adjustSize(e.clientX,e.clientY,e.buttons);return;}
            if (s.drag.type === 'pan') { s.pan.x = s.drag.pan.x + e.clientX - s.drag.x; s.pan.y = s.drag.pan.y + e.clientY - s.drag.y; }
            else if (s.drag.type === 'move') {
                const p=point(s,e), move=window.LocalEditGeometry.moveSelection(s.history,p[0]-s.drag.start[0],p[1]-s.drag.start[1],s.width,s.height);
                s.drag.dx=move?.dx||0; s.drag.dy=move?.dy||0;
                if(!s.moveFrame) s.moveFrame=requestAnimationFrame(()=>{
                    s.moveFrame=null; if(s.drag?.type!=='move' || s.closing) return;
                    const ctx=s.mask.getContext('2d'); ctx.fillStyle='#000';ctx.fillRect(0,0,s.width,s.height);
                    window.LocalEditGeometry.resolveSelection([...s.history,s.drag]).forEach(op=>drawOperation(s,op));
                    s.layerDirty=true;render(s);
                });
                return;
            }
            else if (s.drag.type === 'rect') updateShapeDrag(s,e);
            else if(s.drag.type==='gradient') {s.drag.end=gradientPoint(s,point(s,e),s.drag.start,e.shiftKey);s.layerDirty=true;s.maskDirty=null;}
            else if(s.drag.type==='gradient-handle') updateGradientHandle(s,e);
            else { for(const sample of e.getCoalescedEvents?.() || []) sampleBrush(sample);sampleBrush(e); }
            render(s);
        });
        const clearHover = e => {
            if(s.gradientHover){s.gradientHover=null;render(s);} s.pointerInsideCanvas = false; s.hover = null; s.view.style.cursor = 'default'; syncBrushCursor(s);
        };
        // While the right-button adjustment runs, the ring is anchored to the press point:
        // the pointer is allowed to leave the canvas without clearing (and thereby moving)
        // that anchor. Everything else keeps the normal leave behaviour.
        s.view.addEventListener('pointerleave', e => { if(s.drag?.type==='size')return; clearHover(e); if (s.drag) render(s); });
        // Clear the custom cursor even if leaving a captured/overlaid surface skipped pointerleave.
        d.addEventListener('pointermove', e => { if (e.target !== s.view && s.drag?.type !== 'size') clearHover(e); }, true);
        const end = e => {
            if(e?.type==='lostpointercapture' && (s.parameterLock?.locked || s.parameterLock?.pending))return;
            if(e && e.pointerId !== s.capturedPointer) return;
            if(e && !['pointercancel','lostpointercapture'].includes(e.type)) {
                sampleBrush(e);
                if(s.drag?.type==='gradient') s.drag.end=gradientPoint(s,point(s,e),s.drag.start,e.shiftKey);
                if(s.drag?.type==='gradient-handle') updateGradientHandle(s,e);
            }
            if (e && !['pointercancel','lostpointercapture'].includes(e.type) && s.drag?.type === 'rect') updateShapeDrag(s,e);
            flushBrush(s);
            const op = s.drag; s.drag = null;
            if(op?.type==='size' && op.anchor){
                s.hover={...op.anchor};s.pointerInsideCanvas=true;
                if(!s.parameterLock?.locked)updateHover(e?.clientX!=null?e:op.lastClient || {clientX:op.x,clientY:op.y});
            }
            s.parameterLock?.dispose();s.parameterLock=null;
            releasePointer(); syncBrushCursor(s);
            if (!op) return;
            if (op.type === 'move') {
                if(op.dx || op.dy) commit(s,{type:'move',dx:op.dx,dy:op.dy});
                else { const dirty=s.dirty; rebuild(s); s.dirty=dirty; }
            }
            if (op.type === 'brush') {
                if(op.awaitingImage) {render(s);return;}
                delete op.awaitingImage;
                delete op.lineAnchor;delete op.lineAxis;
                op.closed = false;
                const needsFullBrush=s.liveBrushActive;
                if(needsFullBrush){window.LocalEditBrush.release(s.brushRaster);s.brushRaster=null;s.liveBrushActive=false;}
                if(s.fastMaskPreview || needsFullBrush){s.fastMaskPreview=false;s.layerDirty=true;s.maskDirty=null;}
                commit(s, op, Boolean(s.edit && !needsFullBrush)); window.LocalEditBrush?.release?.(s.brushRaster); s.brushRaster=null;
            }
            else if(op.type==='gradient') {if(gradientLength(s,op)>=2) commit(s,op);else {s.layerDirty=true;s.maskDirty=null;}}
            else if(op.type==='gradient-handle') {
                if(gradientLength(s,op.draft)>=2 && JSON.stringify(op.before)!==JSON.stringify(op.draft)) {s.history.push({type:'gradient-update',gradient:op.draft});s.redo=[];rebuild(s);}
                else {s.layerDirty=true;s.maskDirty=null;}
            }
            else if (op.type === 'rect') { const [x, y] = op.start, [xx, yy] = op.end; if (Math.abs(x - xx) * s.width >= 2 && Math.abs(y - yy) * s.height >= 2) {
                if(s.edit) {s.selection={shape:s.shape || 'rect',x:Math.min(x,xx),y:Math.min(y,yy),width:Math.abs(x-xx),height:Math.abs(y-yy)};tools(s);}
                else if (s.shape === 'ellipse') commit(s, { type:'brush', tool:'brush', closed:true, radius:.5 / Math.min(s.width,s.height), points:Array.from({length:96}, (_,i) => [(x+xx)/2+Math.abs(x-xx)/2*Math.cos(i*Math.PI/48),(y+yy)/2+Math.abs(y-yy)/2*Math.sin(i*Math.PI/48)]) });
                else commit(s, { type: 'rect', x: Math.min(x, xx), y: Math.min(y, yy), w: Math.abs(x - xx), h: Math.abs(y - yy) });
            } }
            render(s);
        };
        s.view.addEventListener('pointerup', end); s.view.addEventListener('pointercancel', end); s.view.addEventListener('lostpointercapture', end);
        s.view.addEventListener('contextmenu', e => { if (s.suppressContextMenu || ['brush','erase','hide','restore'].includes(s.tool)) e.preventDefault(); });
        s.resizeView = () => {
            const box=s.view.parentElement.getBoundingClientRect();
            const width=Math.max(1,Math.floor(box.width)),height=Math.max(1,Math.floor(box.height));
            const dpr=Math.max(1,Number(window.devicePixelRatio)||1);
            const pixelsW=Math.round(width*dpr),pixelsH=Math.round(height*dpr);
            s.viewSized=true;s.viewCssWidth=width;s.viewCssHeight=height;
            if(s.view.width===pixelsW && s.view.height===pixelsH)return;
            s.view.width=pixelsW;s.view.height=pixelsH;render(s);s.compareViewer?._resize();
        };
        s.observer = new ResizeObserver(s.resizeView);
        window.addEventListener?.('resize',s.resizeView);
        s.observer.observe(s.view.parentElement);
    }
    function busy(s, value) {
        s.busy = value; s.dialog.classList.toggle('is-busy', value);
        s.dialog.querySelector('.le-editor-host').inert = value || Boolean(s.compareViewer);
        s.view.inert = value || Boolean(s.compareViewer);
        s.dialog.querySelectorAll('button,input,select,textarea').forEach(el => { el.disabled = value; }); tools(s);
    }
    function createSubmission(options = {}) {
        let pending = null;
        return async payload => {
            if(!window.TaskManagerV2?.handleTaskCreated||!window.createImageGenerationCard)throw Error('任务系统尚未就绪，请稍后重试');
            const destination=payload.destinationOverride || options.destinationOverride || window.getImageGenerationDestination(options.inputSlot ? {} : options),fingerprint=JSON.stringify([destination,payload]);
            if(!pending||pending.fingerprint!==fingerprint)pending={fingerprint,id:createLocalEditTaskId(),resultGroupId:payload.resultGroupId || options.resultGroupId || null};
            const request={...payload,...(options.action==='smart_edit'?{editorAction:'smart_edit',...(options.agentSessionId?{agentSessionId:options.agentSessionId}:{})}:{}),sourceImageId:options.imageId,...destination,sourceNodeId:options.sourceNodeId||'',originView:options.originView||'list',clientTaskId:pending.id,resultGroupId:pending.resultGroupId};
            window.createImageGenerationCard({clientTaskId:request.clientTaskId,...destination,prompt:options.action==='smart_edit'?request.userPrompt||'':request.prompt,model:request.model,imageSize:request.imageSize,placeholderAspectRatio:request.aspectRatio==='auto'?`${payload.width}:${payload.height}`:request.aspectRatio,
                generationContext:{...(options.action==='smart_edit'?{userPrompt:request.userPrompt||''}:{}),action:options.action||'local_edit',intent:'derive',sourceImageIds:options.imageId?[options.imageId]:[],sourceNodeIds:options.sourceNodeId?[options.sourceNodeId]:[],anchorNodeId:options.sourceNodeId||'',placementHint:'parent-right',originView:request.originView}});
            try{const result=await api('',{method:'POST',body:JSON.stringify(request)});window.TaskManagerV2.handleTaskCreated(result.task);pending=null;return result;}
            catch(error){if(error.httpStatus)pending=null;window.TaskIntegration?.handleTaskUpdate({id:request.clientTaskId,taskType:'ai-generate',status:'failed',errorMessage:error.message,taskParams:destination});throw error;}
        };
    }
    function requireInputSlot(s) {
        if (!s.options.inputSlot.isCurrent()) throw Error('原图片槽已改变，请重新打开要编辑的图片');
    }
    function trackInputSlotEdit(s, receipt) {
        const taskId = receipt.taskId || receipt.task?.id;
        if (!taskId) throw Error('未收到智能编辑任务编号，请在队列中查看');
        if (s.editor.closed) return;
        s.stopInputTask?.();
        const controller = new AbortController(), { signal } = controller;
        const ui = s.editor.inputResult, owner = window.currentUser?.id;
        let timer, reading = false;
        function stop() { clearTimeout(timer); controller.abort(); }
        s.stopInputTask = stop;
        ui.setPending(true);
        ui.update('智能编辑已提交，正在排队…');
        async function retryTask() {
            requireInputSlot(s);
            ui.setPending(true);
            try { trackInputSlotEdit(s, await retryAcceptedEdit(taskId)); }
            catch (error) { ui.setPending(false); throw error; }
        }
        async function check() {
            if (reading || signal.aborted) return;
            if (owner !== window.currentUser?.id) { stop(); return; }
            clearTimeout(timer);
            reading = true;
            try {
                const { edit } = await api(`/${encodeURIComponent(taskId)}`, { signal });
                if (signal.aborted) return;
                if (edit.status === 'completed' && edit.image_id) {
                    stop();
                    ui.setPending(false);
                    ui.show({ imageId: edit.image_id, projectId: edit.project_id });
                } else if (edit.status === 'failed') {
                    stop();
                    ui.setPending(false);
                    ui.update(edit.error || '智能编辑失败', { error: true, retry: retryTask });
                } else {
                    ui.update(edit.status === 'submitting' ? '智能编辑正在排队…' : '智能编辑正在生成…');
                }
            } catch (error) {
                if (signal.aborted) return;
                if ([401, 403, 404].includes(error.httpStatus)) {
                    stop();
                    ui.setPending(false);
                    ui.update(error.message, { error: true });
                } else ui.update('暂时无法读取任务状态，正在重新连接…', { error: true });
            } finally {
                reading = false;
                if (!signal.aborted) timer = setTimeout(check, 4000);
            }
        }
        window.addEventListener('task-integration:task-update', event => {
            const task = event.detail?.task;
            if (String(task?.stepId || task?.id) === String(taskId)) void check();
        }, { signal });
        window.addEventListener('project-cards:reconnect', check, { signal });
        void check();
    }
    async function openLayers(s) {
        if (!window.ImageLayerEditor) return status(s,'图层编辑器尚未加载，请刷新后重试',true);
        if (s.autoToken && !await save(s)) return;
        try {
            const hadDocument=Boolean(JSON.parse(s.edit?.geometry_json||'{}').layerDocument);
            const source=s.options.url||`/api/images/${encodeURIComponent(s.options.imageId)}/file`;
            let document=s.options.cropState?.layerDocument;
            if(s.options.cropState&&!document)document=await window.ImageEditorLegacy.importDocument(source,s.options.cropState);
            if(!s.edit&&(s.options.restore||s.options.continuationDraft||s.options.cropState?.localSelection?.length)){
                const M=window.ImageLayerDocument;
                document||=M.initial({base_url:source,geometry_json:'{"singleImage":true}'},s.width,s.height);
                const marks=canvas(s.width,s.height),ctx=marks.getContext('2d'),pixels=s.mask.getContext('2d').getImageData(0,0,s.width,s.height);
                for(let i=0;i<pixels.data.length;i+=4){const alpha=pixels.data[i];pixels.data[i]=239;pixels.data[i+1]=68;pixels.data[i+2]=68;pixels.data[i+3]=alpha;}
                ctx.putImageData(pixels,0,0);
                const base=document.layers.find(l=>l.id==='original');
                const id=M.uid();document.layers.push({...base,id,name:'恢复的修改区域',kind:'annotation',annotation:{type:'brush',color:'#ef4444',size:1,opacity:1,text:''},source:marks.toDataURL('image/png'),locked:false,opacity:.45,mask:null});document.activeId=id;
                const draft=s.options.continuationDraft||s.options.restore||{};
                document.generation={prompt:draft.prompt||'',freePrompt:draft.prompt||'',model:draft.model||'',imageSize:draft.resolution||'',aspectRatio:draft.ratio||'auto'};
                M.validate(document);
            }
            s.dialog.close();
            const inputSlot = s.options.inputSlot;
            if (inputSlot && !inputSlot.isCurrent()) { await close(s); return; }
            const submit = s.options.allowGenerate === false ? null : createSubmission(s.options);
            const editor=await window.ImageLayerEditor.open({edit:s.edit?{...s.edit}:null,url:source,models:s.models,sourceImageId:s.options.imageId,document,applyLabel:s.options.applyLabel,toolProfile:s.options.toolProfile||(!s.edit?'annotation-edit':undefined),generationPolicy:s.options.generationPolicy,
                inputSlot, modelLoadError: s.modelLoadError,
                shouldOpen:s.deferLayerDisplay?()=>current===s:undefined,
                initialMask:s.edit&&!hadDocument&&s.ready?s.mask:null,initialOpacity:s.opacity,initialFeather:s.feather||0,
                hasPendingDraft:Boolean(s.options.maskSession?.draft?.dirty),brushSize:readBrushSize(),brushHardness:readBrushHardness(),
                onBrushChange:tip=>{if(s.options.toolProfile!=='smart-edit'){rememberBrushSize(tip.size);rememberBrushHardness(tip.hardness);}},
                onClose:async(saved,edit)=>{s.stopInputTask?.();s.edit=edit;s.dirty=false;s.applied=true;await close(s);if(!saved)s.options.onCancel?.();},
                onApply: inputSlot ? (dataUrl, meta) => {
                    requireInputSlot(s);
                    return s.options.onConfirm(dataUrl, meta);
                } : s.options.allowApply===false||s.options.toolProfile==='smart-edit'?null:async (dataUrl,meta)=>{const callback=s.options.onConfirm||((url,meta)=>window.addCroppedImageToUpload(url,{imageId:s.options.imageId,sourceProjectId:s.options.projectId,...meta}));const result=await callback(dataUrl,meta);if(result===false||result?.success===false)throw Error(result?.error||'参考图未能返回，请重试');if(meta.prompt)try{if(window.appendImageEditorPrompt?.(meta.prompt)===false)window.showNotification?.('参考图已添加，当前提示词框未能自动填入标记说明', 'warning');}catch(error){window.showNotification?.('参考图已添加，标记说明仍在编辑草稿中，请手动填写提示词', 'warning');}},
                onGenerate: inputSlot ? async payload => {
                    requireInputSlot(s);
                    trackInputSlotEdit(s, await submit(payload));
                } : submit});
            s.editor = editor;
            if(editor&&s.options.mode==='crop')editor.dialog.querySelector('[data-tool=crop]')?.click();
        } catch(error) {if(s.deferLayerDisplay)throw error;if(!s.dialog.open)s.dialog.showModal();status(s,error.message,true);}
    }
    async function save(s) {
        busy(s, true); status(s, '正在保存蒙版，不会重新生成…');
        try {
            const result = await api(`/${encodeURIComponent(s.edit.id)}/mask`, { method: 'PUT', body: JSON.stringify({ revision:s.edit.revision,mask:s.mask.toDataURL('image/png'),opacity:s.opacity,autoToken:s.autoToken,feather:s.feather || 0 }) });
            s.autoToken = undefined;
            s.edit.revision = result.revision; s.edit.result_url = result.resultImage; s.dirty = false;
            const detail = { imageId: s.edit.image_id, projectId: s.edit.project_id, url: result.resultImage };
            window.dispatchEvent(new CustomEvent('local-edit-saved', { detail }));
            // Saving is complete. List/image refresh must not hold the editor open.
            setTimeout(() => {
                Promise.resolve().then(() => window.refreshLocalEditResult?.(detail))
                    .catch(() => notify('蒙版已保存，列表暂未刷新，请稍后刷新查看', 'warning'));
            }, 0);
            notify('蒙版已保存'); return true;
        } catch (error) { status(s, error.message, true); return false; } finally { busy(s, false); }
    }
    async function compare(s) {
        if (!s.edit) return;
        const button = s.dialog.querySelector('[data-action=compare]'), host = s.dialog.querySelector('.le-inline-compare');
        if (s.compareViewer) {
            stopCompare(s); render(s); return;
        }
        if (typeof ImageCompareViewer !== 'function') { status(s, '系统对比组件尚未加载，请稍后重试', true); return; }
        busy(s, true);
        try {
            s.hover = null; s.view.style.cursor = 'default'; syncBrushCursor(s);
            const scale = Math.min(1, 2048 / Math.max(s.width, s.height));
            const left = canvas(Math.round(s.width * scale), Math.round(s.height * scale));
            const right = canvas(left.width, left.height), layer = canvas(left.width, left.height);
            left.getContext('2d').drawImage(s.base, 0, 0, left.width, left.height);
            const ctx = right.getContext('2d'); ctx.drawImage(s.base, 0, 0, right.width, right.height);
            if (s.edit) {
                const lc = layer.getContext('2d'); lc.drawImage(s.mask, 0, 0, layer.width, layer.height);
                const pixels = lc.getImageData(0, 0, layer.width, layer.height);
                const alpha = window.LocalEditMaskTools.feather(maskValues(pixels.data),layer.width,layer.height,(s.feather || 0)*scale);
                for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = alpha[i/4];
                lc.putImageData(pixels, 0, 0); lc.globalCompositeOperation = 'source-in';
                lc.drawImage(s.generated, 0, 0, layer.width, layer.height);
                ctx.globalAlpha = s.opacity; ctx.drawImage(layer, 0, 0);
            }
            host.hidden = false;
            host.style.top = '0px';
            s.compareViewer = new ImageCompareViewer({ leftImage: left.toDataURL('image/png'), rightImage: right.toDataURL('image/png'), mountEl: host,
                viewFrame: () => { const t = transform(s); return { x: t.x, y: t.y, width: s.width * t.scale, height: s.height * t.scale }; } });
            button.setAttribute('aria-pressed', 'true');
            s.dialog.classList.add('le-comparing');
        } catch (error) { if (!s.dialog.open) s.dialog.showModal(); status(s, error.message, true); }
        finally { busy(s, false); }
    }
    const retries = new Set();
    const failedSubmissionDrafts = new Map();
    async function retryAcceptedEdit(taskId) {
        const result = await api(`/${encodeURIComponent(taskId)}/retry`, { method: 'POST' });
        window.ImageStore?.updatePlaceholder(taskId, { clientTaskId: result.taskId, taskId: result.taskId, localTaskId: result.taskId, placeholderStatus: 'preparing', errorMessage: '', taskParams: result.task.taskParams, startTime: Date.now() });
        window.TaskManagerV2.handleTaskCreated(result.task);
        window.announceStudioCanvasGenerationTask?.(result.taskId, result.task.taskParams);
        void window.GenerationApi?.dismiss(taskId).catch(() => notify('重试已提交，旧失败卡片可手动删除', 'warning'));
        return result;
    }
    async function retry(taskId) {
        if (retries.has(taskId)) return; retries.add(taskId);
        try {
            if (failedSubmissionDrafts.has(taskId)) {
                const draft = failedSubmissionDrafts.get(taskId);
                // A lost HTTP response can still leave an accepted server task.
                // Check it before offering a fresh submission of the same edit.
                let job;
                try { job = (await api(`/${encodeURIComponent(taskId)}`)).edit; }
                catch (error) { if (error.httpStatus !== 404) throw error; }
                if (job && job.status !== 'failed') {
                    window.TaskManagerV2.handleTaskCreated({ id: taskId, taskType: 'ai-generate',
                        status: job.status === 'completed' ? 'completed' : 'processing', resultImage: job.result_url,
                        imageId: job.image_id, taskParams: window.getImageGenerationDestination(draft) });
                    failedSubmissionDrafts.delete(taskId);
                    notify('该任务已被服务器接收，已恢复任务状态'); return;
                }
                await open(draft);
                if (current?.options === draft) {
                    failedSubmissionDrafts.delete(taskId);
                    status(current, '已恢复上次提交的编辑，请检查后重新开始修改');
                }
                return;
            }
            await retryAcceptedEdit(taskId);
            notify('已重新提交局部修改');
        } catch (error) { notify(error.message, 'error'); }
        finally { retries.delete(taskId); }
    }
    async function submit(s, cardTarget = {}) {
        if (s.busy || s.submitting) return;
        if (s.edit) { if (await save(s)) close(s); return; }
        if (!window.TaskManagerV2?.handleTaskCreated || !window.createImageGenerationCard) { status(s, '任务系统尚未就绪，请稍后重试', true); return; }
        const prompt = s.dialog.querySelector('[data-prompt]').value.trim() || defaultEditPrompt(s);
        let submittedTaskId = null;
        let recovery = null;
        let detached = false;
        s.submitting = true;
        busy(s, true); status(s, '正在保存选区并创建任务…');
        try {
            const exported = s.editorMounted ? await window.ImageEditorPanel.requestComposite(8000, false, true) : null;
            // 画笔、矩形和圆形圈出的区域就是融合核心区；箭头、文字和编号只是说明。
            // 导出失败时退回最近一次引擎状态，避免把有标记的提交误判成整图修改。
            const cropState = exported?.cropState || s.editorInfo?.cropState || s.options.cropState;
            const regions = window.LocalEditGeometry.selectionFromAnnotations(cropState, s.width, s.height);
            const mapped = window.LocalEditGeometry.mapSelection(regions, s.width, s.height, cropState);
            const fullImage = !mapped.selection.length;
            if (fullImage && !s.fullImageConfirmed) {
                busy(s, false);
                const accepted = await new Promise(resolve => {
                    const shown = window.showConfirmModal?.('整图修改', '当前没有限定修改区域。本次将直接使用 AI 的整张结果；如需保护原图细节，请先用画笔或矩形／圆形标记要修改的区域。', '继续生成', '', () => resolve(true), { parent:s.dialog, cancelText:'返回编辑', onCancel:()=>resolve(false) });
                    if (!shown) resolve(false);
                });
                if (!accepted) return;
                busy(s, true);
            }
            const destination = cardTarget.destinationOverride || window.getImageGenerationDestination(s.options);
            let cleanDataUrl=exported?.cleanDataUrl;
            if (!cleanDataUrl) { const source=canvas(s.width,s.height); source.getContext('2d').drawImage(s.base,0,0); cleanDataUrl=source.toDataURL('image/png'); }
            const request = { dataUrl: cleanDataUrl, annotationDataUrl: exported?.dataUrl,
                selection: fullImage ? [{type:'rect',x:0,y:0,w:1,h:1}] : mapped.selection, fullImage, outpaint: mapped.hasOutpaint, originalRect: mapped.originalRect, prompt,
                model: s.dialog.querySelector('[data-model]').value, imageSize: s.dialog.querySelector('[data-resolution]').value, aspectRatio: s.dialog.querySelector('[data-ratio]').value || 'auto',
                sourceImageId: s.options.imageId, ...destination,
                resultGroupId: cardTarget.resultGroupId || s.options.resultGroupId || null, sourceNodeId: s.options.sourceNodeId || '', originView: s.options.originView || 'list', clientTaskId: createLocalEditTaskId() };
            window.createImageGenerationCard({ clientTaskId: request.clientTaskId, ...destination, prompt, model: request.model, imageSize: request.imageSize,
                placeholderAspectRatio: request.aspectRatio === 'auto' ? `${mapped.width || s.width}:${mapped.height || s.height}` : request.aspectRatio,
                generationContext: { action:'local_edit',intent:'derive',sourceImageIds:s.options.imageId?[s.options.imageId]:[],sourceNodeIds:s.options.sourceNodeId?[s.options.sourceNodeId]:[],anchorNodeId:s.options.sourceNodeId||'',placementHint:'parent-right',originView:request.originView } });
            submittedTaskId = request.clientTaskId;
            recovery = { ...s.options, mode: s.mode, forceNew: true, restore: null, cropState: exported?.cropState || s.options.cropState,
                continuationDraft: { history: structuredClone(s.history), redo: structuredClone(s.redo),
                    mode: s.mode, tool: s.tool, shape: s.shape, zoom: s.zoom, pan: { ...s.pan }, dirty: true,
                    prompt, promptEdited: true, model: request.model, resolution: request.imageSize, ratio: request.aspectRatio } };
            s.applied = true; s.dirty = false; busy(s, false);
            await close(s); detached = true;
            // Let the closed modal paint before serializing/uploading full-resolution images.
            await new Promise(resolve => setTimeout(resolve, 0));
            const result = await api('', { method: 'POST', body: JSON.stringify(request) });
            window.TaskManagerV2.handleTaskCreated(result.task);
            notify('修改任务已提交');
        } catch (error) {
            if (detached) failedSubmissionDrafts.set(submittedTaskId, recovery);
            if (submittedTaskId) window.TaskIntegration?.handleTaskUpdate({id:submittedTaskId,taskType:'ai-generate',status:'failed',errorMessage:error.message,taskParams:window.getImageGenerationDestination(s.options)});
            if (detached) {
                notify(`${error.message}；可在失败任务卡中重试，恢复本次编辑`, 'error');
            } else { busy(s, false); status(s, error.message, true); }
        } finally { s.submitting = false; }
    }
    // 标记 ↔ 调整蒙版 是整块重建对话框：旧的连画面一起消失，新的一开始只显示"正在读取原图…"，
    // 所以看上去是闪一下。这里在切换前把当前这一帧记下来，铺进新对话框的舞台里盖住那段空白，
    // 等新会话画出第一帧再淡出。底图是同一张，所以视觉上是一次连续切换，没有空白帧。
    let pendingSwitchCover = null;
    function captureSwitchCover(s) {
        const stage = s.dialog?.querySelector?.('.le-stage'), body = s.dialog?.querySelector?.('.le-body');
        const stageRect = stage?.getBoundingClientRect?.(), bodyRect = body?.getBoundingClientRect?.();
        if (!stageRect?.width || !bodyRect) return null;
        const cover = { screenLeft: stageRect.left, screenTop: stageRect.top,
            offsetLeft: stageRect.left - (bodyRect.left || 0), offsetTop: stageRect.top - (bodyRect.top || 0),
            width: stageRect.width, height: stageRect.height, canvas: null, image: null };
        // 蒙版侧的画面就在面板自己的画布上：把这块画布直接搬过去，像素级一致，也不用重新编码。
        if (s.mode === 'mask' && s.view) cover.canvas = s.view;
        else {
            // 标记侧的画面在 iframe 里，搬不出来，就照它正在显示的那张图在原位铺一张。
            const url = s.options?.url;
            if (!url) return null;
            const t = transform(s);
            cover.image = { url, left: t.x, top: t.y, width: s.width * t.scale, height: s.height * t.scale };
        }
        return cover;
    }
    function mountSwitchCover(s) {
        const cover = pendingSwitchCover; pendingSwitchCover = null;
        const body = s.dialog?.querySelector?.('.le-body');
        if (!cover || !body) return;
        const layer = document.createElement('div');
        layer.className = 'le-switch-cover'; layer.setAttribute('aria-hidden', 'true');
        layer.style.cssText = `position:absolute;z-index:3;pointer-events:none;transition:opacity .16s linear;left:${cover.offsetLeft}px;top:${cover.offsetTop}px;width:${cover.width}px;height:${cover.height}px;`;
        if (cover.canvas) {
            cover.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;';
            layer.append(cover.canvas);
        } else if (cover.image) {
            const image = document.createElement('img'); image.alt = ''; image.src = cover.image.url;
            image.style.cssText = `position:absolute;left:${cover.image.left}px;top:${cover.image.top}px;width:${cover.image.width}px;height:${cover.image.height}px;`;
            layer.append(image);
        } else return;
        body.append(layer); s.switchCover = layer; s.switchCoverBox = cover;
    }
    // 工具栏的显隐会改变两行的高度，新对话框的 le-body 未必落在旧位置上：showModal 之后按旧舞台的
    // 屏幕坐标重新对齐一次。这一步与 showModal 在同一个任务里完成，浏览器还没机会重绘，看不到跳动。
    function alignSwitchCover(s) {
        const layer = s.switchCover, body = s.dialog?.querySelector?.('.le-body');
        const rect = body?.getBoundingClientRect?.(), cover = s.switchCoverBox;
        if (!layer || !rect || !cover) return;
        layer.style.left = `${cover.screenLeft - rect.left}px`;
        layer.style.top = `${cover.screenTop - rect.top}px`;
    }
    function releaseSwitchCover(s, immediate = false) {
        const layer = s?.switchCover; if (!layer) return;
        s.switchCover = null; s.switchCoverBox = null;
        const fade = () => { layer.style.opacity = '0'; setTimeout(() => layer.remove?.(), 180); };
        if (immediate) return fade();
        // 新会话画好第一帧（蒙版画布首次渲染 / iframe 报告第一个视口）之前一直盖着；
        // 万一加载失败也有兜底上限，不能让贴图永远留在屏幕上。
        const deadline = Date.now() + 2500;
        const settle = () => {
            if (current !== s) return layer.remove?.();
            const painted = Boolean(s.ready) && (s.mode === 'mask' ? Boolean(s.firstFramePainted) : Boolean(s.sharedCanvasReady));
            if (!painted && Date.now() < deadline) return requestAnimationFrame(settle);
            fade();
        };
        requestAnimationFrame(settle);
    }
    async function open(options = {}) {
        if (current && !await close(current)) return;
        // 视口交接只服务这一次打开：先摘下来，否则它会被 {...s.options} 原样带进下一次切换。
        const carryViewport = options.carryViewport || null; delete options.carryViewport;
        const s = current = { options, dialog: build(), previousFocus: document.activeElement, zoom: 1, pan: { x: 0, y: 0 }, carryViewport, history: [], redo: [], visible: true, opacity: 1, models: [], tool: 'rect', dirty: false, nextGradientId:0 };
        // Smart Edit uses the layer editor. Its legacy bridge must never be painted.
        s.deferLayerDisplay = Boolean(window.ImageLayerEditor);
        s.view = s.dialog.querySelector('canvas'); bind(s);
        // 模式切换的过渡贴图要在对话框露面之前就位，否则会先闪一帧空白。
        if (!s.deferLayerDisplay) { mountSwitchCover(s); s.dialog.showModal(); alignSwitchCover(s); }
        const openingNotice = s.deferLayerDisplay ? setTimeout(() => {
            if (current === s) notify(options.toolProfile==='smart-edit'?'正在打开智能编辑…':'正在打开图片编辑…', 'info');
        }, 400) : null;
        try {
            const modelsRequest = options.allowGenerate === false ? Promise.resolve({ models: [] })
                : api(options.toolProfile === 'smart-edit' ? '/models?operation=smart_edit' : '/models');
            const [{ models, generationPolicy }, detail] = await Promise.all([
                options.inputSlot ? modelsRequest.catch(() => {
                    s.modelLoadError = '模型加载失败，重新打开可再试。手动编辑仍可保存。';
                    return { models: [] };
                }) : modelsRequest,
                options.imageId && !options.forceNew ? api(`/image/${encodeURIComponent(options.imageId)}${window.ImageLayerEditor?'?layers=1':''}`) : Promise.resolve({ edit: null })
            ]);
            if (current !== s) return; s.models = window.ImageAppGenerationSettings?.filterModels(models, generationPolicy) || models; options.generationPolicy = generationPolicy; s.edit = detail.edit; if (detail.compareBaseUrl) options.compareBaseUrl = detail.compareBaseUrl;
            if (window.ImageLayerEditor && !options.restore && !options.continuationDraft && !options.cropState?.localSelection?.length) { await openLayers(s); return; }
            const source = s.edit?.base_url || options.url || `/api/images/${encodeURIComponent(options.imageId)}/file`;
            s.base = await loadImage(source); s.width = s.base.naturalWidth; s.height = s.base.naturalHeight;
            if (s.width * s.height > 36000000) throw new Error('原图超过 3600 万像素，请先缩小');
            s.mask = canvas(s.width, s.height); const scale = Math.min(1, 1400 / Math.max(s.width, s.height)); s.layer = canvas(Math.round(s.width * scale), Math.round(s.height * scale));
            if (s.edit) {
                [s.generated, s.initialMask, s.autoMask] = await Promise.all([loadImage(s.edit.generated_url), loadImage(s.edit.mask_url), loadImage(s.edit.auto_mask_url || s.edit.mask_url)]);
                setLayerCanvas(s,JSON.parse(s.edit.geometry_json).layerCanvas);
                setFeather(s,JSON.parse(s.edit.geometry_json).maskFeather || 0);
                s.opacity = s.edit.opacity; s.tool = 'hide';
                s.dialog.querySelector('[data-title]').textContent = '调整局部蒙版'; s.dialog.querySelector('[data-subtitle]').textContent = '修整本次修改与原图的交界';
                s.dialog.querySelector('[data-action=compare]').hidden = false; s.dialog.querySelector('[data-result-controls]').hidden = false; s.dialog.querySelector('[data-layer-controls]').hidden = false; s.dialog.querySelector('[data-soft-label]').hidden = false;
                s.dialog.querySelector('[data-generation-params]').hidden = true; s.dialog.querySelector('[data-action="continue"]').hidden = false;
                s.dialog.classList.add('le-mask-editing');
                s.dialog.querySelector('[data-subtitle]').hidden = true;
                s.dialog.querySelector('[data-submit-controls]').hidden = true; s.dialog.querySelector('[data-action="submit"]').textContent = '保存调整';
                s.dialog.querySelector('[data-opacity]').value = s.opacity * 100; s.dialog.querySelector('[data-opacity-label]').textContent = `${Math.round(s.opacity * 100)}%`;
            } else {
                s.dialog.querySelector('[data-action=compare]').hidden = true;
                s.dialog.querySelector('[data-prompt]').value = '根据标记修改图片，去掉所有标记';
                s.dialog.querySelector('[data-model]').innerHTML = models.map(m => `<option value="${esc(m.key)}">${esc(m.name)}</option>`).join(''); updateSizes(s);
                mountSelect(s, 'model', models.map(window.ImageModelOptions.modelOption));
                if (options.restore) {
                    s.promptEdited = true;
                    s.history = JSON.parse(options.restore.selection_json); s.dialog.querySelector('[data-prompt]').value = options.restore.prompt;
                    if (models.some(m => m.key === options.restore.model)) s.dialog.querySelector('[data-model]').value = options.restore.model;
                    updateSizes(s);
                    s.selects.model.setValue(s.dialog.querySelector('[data-model]').value);
                }
            }
            if (current !== s) return; s.ready = true; s.dialog.querySelector('.le-loading').hidden = true;
            rebuild(s); s.dirty = false; fit(s); status(s, options.restore?.error || (!s.edit && !models.length ? '当前没有可用的图片编辑模型，请联系管理员' : ''));
            s.dialog.querySelector('[data-title]').textContent = s.edit ? '调整局部蒙版' : '蒙版';
            s.dialog.querySelector('[data-action="apply-reference"]').hidden = options.allowApply === false;
            s.dialog.querySelector('[data-action="apply-reference"]').textContent = options.applyLabel || '作为参考图';
            if (!s.edit && Array.isArray(options.cropState?.localSelection)) { s.history=structuredClone(options.cropState.localSelection); rebuild(s); s.dirty=false; }
            if (options.allowGenerate === false) { s.dialog.querySelector('[data-generation-params]').hidden = true; s.dialog.querySelector('[data-action="submit"]').hidden = true; s.dialog.querySelector('[data-submit-controls]').hidden = true; }
            if(!window.ImageLayerEditor)await setMode(s, options.mode === 'crop' ? 'crop' : 'annotate');
            if (!s.edit && options.continuationDraft) {
                const draft = options.continuationDraft;
                s.history = structuredClone(draft.history); s.redo = structuredClone(draft.redo);
                s.tool = draft.tool; s.shape = draft.shape; s.zoom = draft.zoom; s.pan = { ...draft.pan };
                s.dialog.querySelector('[data-prompt]').value = draft.prompt;
                s.promptEdited = draft.promptEdited !== false;
                if (models.some(model => model.key === draft.model)) { s.dialog.querySelector('[data-model]').value = draft.model; s.selects.model.setValue(draft.model); updateSizes(s); }
                const model = models.find(model => model.key === s.dialog.querySelector('[data-model]').value);
                if (model?.imageSizes?.includes(draft.resolution)) { s.dialog.querySelector('[data-resolution]').value = draft.resolution; s.selects.resolution.setValue(draft.resolution); }
                if (model?.aspectRatios?.includes(draft.ratio)) { s.dialog.querySelector('[data-ratio]').value = draft.ratio; s.selects.ratio.setValue(draft.ratio); }
                rebuild(s); s.dirty = draft.dirty;
            }
            if(window.ImageLayerEditor){await openLayers(s);return;}
            // 新模式的第一帧已经落位（或兜底时限到点）就把贴图淡出，交接完成。
            releaseSwitchCover(s);
        } catch (error) { if (current === s) {
            if (s.deferLayerDisplay) { await close(s); notify(error.message || '图片编辑加载失败，请重试', 'error'); }
            else { s.dialog.querySelector('.le-loading').hidden = true; status(s, error.message, true); releaseSwitchCover(s, true); pendingSwitchCover = null; }
        } } finally { clearTimeout(openingNotice); }
    }
    window.LocalEditPanel = { open, retry };
    if(window.LocalEditPanel)window.LocalEditPanel.createSubmission = createSubmission;
    if(window.LocalEditPanel)window.LocalEditPanel.getIconMarkup=key=>key==='gradient'?icon('gradient'):key==='annotate'?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20.5h16"/><path d="M6.5 16 17 5.5a2.12 2.12 0 0 1 3 3L9.5 19 5 20Z"/><path d="M15 7.5l3 3"/></svg>':key==='mask'?'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 3v18M12 8l5-5M12 14l9-9M12 20l9-9"/></svg>':'';
})();
