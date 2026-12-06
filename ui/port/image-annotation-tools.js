(function (global) {
    'use strict';
    const element = (tag, className) => Object.assign(document.createElement(tag), { className });
    const move = ['move', '选择', 'V'], layoutRect = ['layoutRect', '布局框', 'Shift+U'];
    const drawing = [['brush', '画笔', 'B'], ['eraser', '橡皮擦', 'E']];
    const rectangle = ['markRect', '矩形', 'U'];
    const callouts = [['arrow', '箭头', 'A'], ['number', '序号', 'N'], ['text', '文字', 'T']];
    const hasCropTools = options => options.inputSlot || options.hostedToolbar || ['manual-edit','annotation-edit'].includes(options.toolProfile);
    const isLayoutCanvas = options => Boolean(options.referenceMode && (options.draft?.doc || options.document)?.referenceLayout);
    const isOriginalRegionEditor = options => options.referenceMode ? !isLayoutCanvas(options) : options.toolProfile === 'smart-edit' && !options.hostedToolbar;
    function toolDefinitions(options) {
        if (options.cropOnly) return [['crop', '裁切', 'C']];
        if (isLayoutCanvas(options)) return [move, layoutRect];
        if (options.referenceMode) return [move, ['crop', '裁切', 'C'], ...drawing, rectangle, ...callouts];
        if (hasCropTools(options)) return [move, ['crop', '裁剪', 'C'], ...drawing, rectangle, ['markEllipse', '椭圆', 'Shift+U'], ...callouts];
        return [move, ...drawing, rectangle, ...callouts];
    }
    const toolAllowed = (options, tool) => tool === 'pan' || toolDefinitions(options).some(([name]) => name === tool);
    function shortcutTool(options, event) {
        const key = event.key.toLowerCase();
        if (key === 'h') return 'pan';
        if (options.referenceMode && key === 'u' && event.shiftKey) return isLayoutCanvas(options) ? 'layoutRect' : 'markRect';
        if (hasCropTools(options) && key === 'u' && event.shiftKey) return 'markEllipse';
        return toolDefinitions(options).find(([, , shortcut]) => shortcut.toLowerCase() === key)?.[0];
    }
    // Shared fields keep their existing event handlers; shells only place the panel.
    function parameter(s, key, title, unit = '%', colors = []) {
        const q = selector => s.dialog.querySelector(selector);
        const input = q(`[data-${key}]`), old = input.closest('label'), row = element('div', 'image-annotation-param');
        Object.assign(row.dataset, old.dataset); row.hidden = old.hidden; row.dataset.parameter = key;
        row.setAttribute('role', 'group'); row.setAttribute('aria-label', title);
        old.replaceWith(row);
        const label = element('label', 'image-annotation-param-label'), swatches = element('div', 'image-annotation-swatches');
        if (key === 'size') { input.min = '.2'; input.max = '100'; input.step = '.1'; input.value = String(s.options.brushPercent ?? 5); }
        if (key === 'shape-width') { input.min = '0'; input.max = '8'; input.step = '.1'; input.value = '.4'; }
        if (key === 'mark-size') { input.min = '.05'; input.max = '2.5'; input.step = '.05'; input.value = '1'; }
        if (['size', 'shape-width', 'mark-size', 'marker-badge-size'].includes(key)) row.title = '大小按图片短边的百分比计算';
        if (key.endsWith('badge-size')) { input.min = '.5'; input.max = '25'; input.step = '.1'; }
        input.type = 'range'; input.id = `annotation-${global.ImageLayerDocument.uid()}-${key}`; label.htmlFor = input.id; label.textContent = title;
        if (key === 'mark-size') input.setAttribute('aria-label', '箭头粗细');
        if (key === 'mark-opacity') input.setAttribute('aria-label', '箭头不透明度');
        const numericField = element('label', 'image-annotation-value'), numeric = document.createElement('input'), suffix = document.createElement('span');
        numeric.type = 'number'; numeric.dataset.toolNumericFor = key;
        if (key.endsWith('badge-size') && Number(input.value) < Number(input.min)) input.min = input.value;
        numeric.min = input.min; numeric.max = input.max; numeric.step = input.step || '1';
        numeric.setAttribute('aria-label', `${input.getAttribute('aria-label')}数值`); suffix.textContent = unit;
        numericField.append(numeric, suffix);
        for (const colorKey of colors) {
            const control = q(`[data-${colorKey}]`);
            if (colorKey === 'paint-colors') control.firstElementChild.remove();
            if (colorKey === 'mark-color') control.setAttribute('aria-label', '箭头颜色');
            control.title = control.getAttribute('aria-label') || '画笔颜色'; swatches.append(control);
        }
        row.append(label, swatches, input, numericField);
        const output = old.querySelector('output'); if (output) { output.hidden = true; row.append(output); }
        let editingNumeric = false;
        const sync = (force = false) => {
            if (key.endsWith('badge-size') && Number(input.value) < Number(input.min)) input.min = input.value;
            numeric.min = input.min; numeric.max = input.max; numeric.step = input.step || '1'; numeric.disabled = input.disabled;
            numeric.setAttribute('aria-label', `${input.getAttribute('aria-label')}数值`);
            if (!editingNumeric && (force || document.activeElement !== numeric)) numeric.value = input.value;
            input.style.setProperty('--ile-range-progress', `${100 * (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min))}%`);
            row.classList.toggle('is-disabled', input.disabled);
        };
        const applyNumeric = commit => {
            if (numeric.value === '' || !Number.isFinite(numeric.valueAsNumber)) { if (commit) sync(true); return; }
            editingNumeric = true;
            try {
                input.value = numeric.value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                if (commit) input.dispatchEvent(new Event('change', { bubbles: true }));
            } finally { editingNumeric = false; }
            if (commit) sync(true);
        };
        // Commit before blur can restore the old slider value (including WebKit).
        numeric.addEventListener('input', event => { event.stopPropagation(); applyNumeric(false); });
        numeric.addEventListener('change', event => { event.stopPropagation(); applyNumeric(true); });
        numeric.addEventListener('blur', () => applyNumeric(true));
        numeric.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); numeric.blur(); } });
        input.addEventListener('input', () => sync(true)); input.addEventListener('change', () => sync(true));
        s.toolParameterBindings.push(sync); sync(true); return row;
    }
    function springWidth(from, to, velocity = 0) {
        const mass = 1, stiffness = 225, damping = 22.2;
        const decay = damping / (2 * mass), frequency = Math.sqrt(stiffness / mass - decay * decay);
        const displacement = from - to, sine = (velocity + decay * displacement) / frequency;
        const sample = time => {
            const cos = Math.cos(frequency * time), sin = Math.sin(frequency * time), envelope = Math.exp(-decay * time);
            const offset = displacement * cos + sine * sin;
            return { width: to + envelope * offset,
                velocity: envelope * (frequency * (-displacement * sin + sine * cos) - decay * offset) };
        };
        const frames = [{ width: `${from}px`, offset: 0 }];
        let duration = 0;
        for (let step = 1; step <= 90; step++) {
            const time = step / 60, value = sample(time);
            frames.push({ width: `${Math.max(0, value.width)}px`, offset: time });
            duration = time;
            if (time >= .52 && Math.abs(value.width - to) < .15 && Math.abs(value.velocity) < 2) break;
        }
        frames.at(-1).width = `${to}px`;
        frames.forEach(frame => { frame.offset /= duration; });
        return { frames, duration: duration * 1000, sample };
    }
    // Measure actual toolbar contents once for every annotation editor shell.
    function mountAdaptiveToolbar({ container: visual, toolbar: tools, parameterPanels, repositionPanels = () => {}, previousToolbarWidth }) {
        let toolbarMotion, toolbarSpring;
        const compactParameters = (animate = false, startWidth) => {
            if (!visual.isConnected || !visual.clientWidth) return;
            const visualStyle = getComputedStyle(visual), toolStyle = getComputedStyle(tools);
            const px = value => parseFloat(value) || 0;
            // Centering margins are the space this toolbar can grow into, not
            // reserved space. Reading their resolved pixels locks subsequent
            // tools to the width of the previously selected (shorter) tool.
            const gutter = px(toolStyle.getPropertyValue('--smart-toolbar-gutter'));
            const available = Math.max(0, visual.clientWidth - px(visualStyle.paddingLeft) - px(visualStyle.paddingRight) - gutter);
            const from = startWidth ?? tools.getBoundingClientRect().width;
            const velocity = toolbarMotion?.playState === 'running' ? toolbarSpring.sample(Number(toolbarMotion.currentTime || 0) / 1000).velocity : 0;
            // Measure the active controls without disturbing open popovers or keyboard focus.
            // A fixed breakpoint cannot account for each tool's different parameter width.
            const probe = tools.cloneNode(true);
            probe.classList.remove('is-resizing', 'has-wrapped-tools'); probe.inert = true; probe.setAttribute('aria-hidden', 'true');
            for (const node of probe.querySelectorAll('[id]')) node.removeAttribute('id');
            Object.assign(probe.style, { position: 'fixed', left: '-10000px', top: '0', width: 'max-content', maxWidth: 'none', margin: '0', visibility: 'hidden', pointerEvents: 'none' });
            visual.append(probe);
            const primary = Array.from(probe.querySelectorAll('.image-annotation-param:not(.is-secondary-parameter) .image-smart-edit-param-slider'));
            const measure = (track, compactTools, compact) => {
                probe.style.setProperty('--smart-size-track', `${track}px`);
                probe.classList.toggle('has-compact-tools', compactTools);
                probe.classList.toggle('has-compact-parameters', compact);
                for (const panel of primary) {
                    if (compact) panel.setAttribute('popover', 'auto'); else panel.removeAttribute('popover');
                }
                // display:contents can under-report the intrinsic width of flex children.
                return Math.max(probe.getBoundingClientRect().width, probe.scrollWidth + px(toolStyle.borderLeftWidth) + px(toolStyle.borderRightWidth));
            };
            let track = 144, compact = false, compactTools = false, naturalWidth;
            try {
                for (const smallerTools of [false, true]) {
                    compactTools = smallerTools; track = 144;
                    naturalWidth = measure(track, compactTools, false);
                    const count = primary.filter(panel => panel.getBoundingClientRect().width > 0).length;
                    if (naturalWidth > available && count) {
                        track = Math.max(88, Math.floor(track - (naturalWidth - available) / count));
                        naturalWidth = measure(track, compactTools, false);
                    }
                    if (naturalWidth <= available) break;
                    if (smallerTools) {
                        compact = count > 0;
                        naturalWidth = measure(track, compactTools, compact);
                    }
                }
            } finally { probe.remove(); }
            tools.style.setProperty('--smart-size-track', `${track}px`);
            tools.classList.toggle('has-compact-tools', compactTools);
            tools.classList.toggle('has-compact-parameters', compact);
            tools.classList.toggle('has-wrapped-tools', naturalWidth > available);
            for (const { panel, close, secondary } of parameterPanels) {
                const popup = compact || secondary;
                if (popup === panel.hasAttribute('popover')) continue;
                close();
                if (popup) panel.setAttribute('popover', 'auto'); else panel.removeAttribute('popover');
            }
            toolbarMotion?.cancel();
            toolbarMotion = toolbarSpring = null;
            tools.classList.remove('is-resizing');
            const to = Math.min(available, naturalWidth);
            tools.style.width = `${to}px`;
            repositionPanels();
            if (animate && Math.abs(to - from) > 1 && !global.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                toolbarSpring = springWidth(from, to, velocity);
                const motion = tools.animate(toolbarSpring.frames, { duration: toolbarSpring.duration, easing: 'linear' });
                toolbarMotion = motion;
                tools.classList.add('is-resizing');
                motion.onfinish = motion.oncancel = () => {
                    if (toolbarMotion === motion) {
                        tools.classList.remove('is-resizing');
                        toolbarMotion = toolbarSpring = null;
                    }
                };
            }
        };
        const toolbarResize = new ResizeObserver(() => {
            compactParameters(previousToolbarWidth > 0, previousToolbarWidth);
            previousToolbarWidth = undefined;
        });
        toolbarResize.observe(visual);
        const anchorResize = new ResizeObserver(repositionPanels);
        anchorResize.observe(tools);
        return {
            refresh: compactParameters,
            destroy() {
                toolbarResize.disconnect(); anchorResize.disconnect();
                toolbarMotion?.cancel(); toolbarMotion = toolbarSpring = null;
                tools.classList.remove('is-resizing');
            }
        };
    }
    function configure(s) {
        s.dialog.classList.add('ile-annotation-tools');
        const q = selector => s.dialog.querySelector(selector), options = q('.ile-options');
        s.toolParameterBindings = [];
        for (const key of ['hardness', 'brush-feather', 'mark-color', 'shape-stroke', 'shape-fill']) q(`[data-${key}]`).closest('label').classList.add('image-annotation-unused');
        for (const [key, title, colors] of [
            ['size', '大小', ['paint-colors']], ['brush-opacity', '不透明度', []], ['brush-smoothing', '平滑', []],
            ['mark-size', '大小', ['mark-color']], ['mark-opacity', '不透明度', []],
            ['shape-width', '描边', ['shape-stroke']], ['shape-opacity', '填充', ['shape-fill', 'shape-no-fill']],
            ['marker-badge-size', '序号大小', []]
        ]) parameter(s, key, title, '%', colors);
        q('[data-shape-no-fill]').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m6 18 12-12"/></svg>';
        for (const event of ['input', 'change']) options.addEventListener(event, () => refresh(s));
        q('[data-shape-no-fill]').addEventListener('click', () => refresh(s));
    }
    function refresh(s) {
        const q = selector => s.dialog.querySelector(selector);
        q('[data-size]').setAttribute('aria-label', s.tool === 'eraser' ? '橡皮擦大小' : '画笔大小');
        const sizeRow = q('[data-parameter=size]');
        sizeRow.querySelector('.image-annotation-param-label').textContent = '大小';
        sizeRow.setAttribute('aria-label', '大小');
        const textTool = s.tool === 'text';
        const markSizeRow = q('[data-parameter=mark-size]');
        markSizeRow.querySelector('.image-annotation-param-label').textContent = textTool ? '字号' : '大小';
        markSizeRow.setAttribute('aria-label', textTool ? '字号' : '大小');
        q('[data-mark-opacity]').setAttribute('aria-label', textTool ? '文字不透明度' : '箭头不透明度');
        q('[data-mark-size]').setAttribute('aria-label', textTool ? '文字大小百分比' : '箭头大小百分比');
        q('[data-mark-color]').setAttribute('aria-label', textTool ? '文字颜色' : '箭头颜色');
        q('[data-mark-color]').title = textTool ? '文字颜色' : '箭头颜色';
        s.toolParameterBindings?.forEach(sync => sync());
        if (s.dialog.dataset.annotationTool !== s.tool) s.dialog.dataset.annotationTool = s.tool;
    }
    function drawSelection(s, ctx, layer) {
        if (s.smartTextSession || !layer?.annotation || layer.locked || !layer.visible || (s.tool === 'text' && layer.annotation.type !== 'text')) return;
        const M = global.ImageLayerDocument, a = layer.annotation;
        let bounds = a.geometry || { x: 0, y: 0, width: layer.width, height: layer.height };
        if (a.type === 'number') {
            const size = M.markerBadgeSize(s.doc, a);
            bounds = { x: a.anchor.x - size / 2, y: a.anchor.y - size / 2, width: size, height: size };
        } else if (a.type === 'brush') {
            const source = s.assets.get(layer.source); s.smartBoundsCache ||= new WeakMap();
            let cached = s.smartBoundsCache.get(source);
            if (!cached) {
                const scale = Math.min(1, 256 / Math.max(layer.width, layer.height));
                const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.ceil(layer.width * scale)), height: Math.max(1, Math.ceil(layer.height * scale)) });
                const context = canvas.getContext('2d'); context.drawImage(source, 0, 0, canvas.width, canvas.height);
                const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
                let left = canvas.width, top = canvas.height, right = 0, bottom = 0;
                for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) {
                    const n = (i - 3) / 4, x = n % canvas.width, y = Math.floor(n / canvas.width);
                    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
                }
                cached = { x: left / canvas.width * layer.width, y: top / canvas.height * layer.height, width: (right - left) / canvas.width * layer.width, height: (bottom - top) / canvas.height * layer.height };
                s.smartBoundsCache.set(source, cached);
            }
            if (cached.width <= 0 || cached.height <= 0) return;
            bounds = cached;
        }
        const { x, y, width, height } = bounds, points = [[x,y],[x+width,y],[x+width,y+height],[x,y+height]].map(([px,py]) => M.point(layer.transform,px,py));
        ctx.save(); ctx.lineWidth = 1 / s.zoom; ctx.strokeStyle = getComputedStyle(s.dialog).getPropertyValue('--color-primary').trim() || '#3b82f6'; ctx.setLineDash([4 / s.zoom, 3 / s.zoom]);
        ctx.beginPath(); points.forEach((p,i) => i ? ctx.lineTo(p.x,p.y) : ctx.moveTo(p.x,p.y)); ctx.closePath(); ctx.stroke(); ctx.restore();
    }
    function setAutomaticRecognitionEnabled(info, enabled) {
        if (!info || info.onDemand || Boolean(info.manualOnly) === !enabled) return;
        if (enabled) delete info.manualOnly;
        else info.manualOnly = true;
    }
    // Recognition follows the marked target. Explicit choices override the default candidate.
    function mountRegionRecognition(s, popup, patch, drawLayer, reposition) {
        if (s.options.regionReadOnly || isLayoutCanvas(s.options) || !(s.options.referenceMode || s.options.toolProfile === 'smart-edit')) return null;
        const preference = s.options.regionPreference || { enabled: false };
        if (s.doc.layers.some(layer=>layer.annotation?.regionRecognition && !layer.annotation.regionRecognition.onDemand && !layer.annotation.regionRecognition.manualOnly)) preference.enabled=true;
        const toggle = element('button', 'ile-recognition-toggle');
        toggle.type = 'button';
        toggle.setAttribute('aria-pressed', String(preference.enabled));
        toggle.setAttribute('aria-label', '智能识别');
        toggle.title = '智能识别 · 辅助移除、替换与改字';
        toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V6a2 2 0 0 1 2-2h3m6 0h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3m-6 0H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="3"/></svg>';
        const recognize = element('button', '');
        recognize.type = 'button';
        recognize.dataset.markerRecognize = '';
        recognize.setAttribute('aria-label', '识别此标记');
        recognize.innerHTML = toggle.innerHTML;
        const hint = element('span', 'ile-marker-action-hint');
        hint.setAttribute('aria-hidden','true');
        recognize.append(hint);
        const actions = popup.querySelector('.ile-marker-compose-line');
        actions.insertBefore(recognize, actions.querySelector('[data-marker-upload]'));
        recognize.hidden = true;
        recognize.addEventListener('click', () => { if (opened) void created(opened, true); });
        const slot = element('div', 'ile-region-suggestions');
        slot.hidden = true; popup.insertBefore(slot, popup.querySelector('.ile-marker-compose-line'));
        let opened = null;
        const requests = new Map();
        const supported = layer => ['rect','number','arrow'].includes(layer?.annotation?.type);
        const layerFor = id => s.doc.layers.find(layer => layer.id === id && supported(layer) && layer.visible);
        const signature = layer => global.ReferencePreparation.regionSignature(s.doc,layer);
        function showPopup(layer) {
            opened = supported(layer) && layer.annotation.purpose !== 'layout-target' ? layer.id : null;
            recognize.hidden = !opened;
            slot.replaceChildren(); slot.hidden = true; rendered.delete(slot);
            if (opened) { display(opened); if (preference.enabled) void created(opened); }
        }
        function hostFor(id) {
            return s.options.regionCandidateHost?.(id) || (id === opened ? slot : null);
        }
        // Keep the selected original available when returning to a saved box or turning recognition off.
        const rendered = new WeakMap();
        const sameTarget = (a,b) => a.type===b.type && a.value===b.value && a.position===b.position;
        function display(id) {
            const host = hostFor(id), layer = layerFor(id);
            if (!host || !layer) return;
            const a = layer.annotation;
            const request = requests.get(id);
            const saved = a.regionRecognition;
            const key = signature(layer);
            const attempt = request?.signature === key ? request : null;
            const currentItem = saved?.signature === key ? saved : attempt;
            const item = preference.enabled || currentItem?.onDemand ? currentItem : null;
            if (opened === id) {
                recognize.disabled = Boolean(s.busy || layer.locked || request?.pending);
                const label = request?.pending ? '正在识别此标记' : attempt?.failed ? '识别失败，点击重试' : item ? '重新识别此标记' : '识别此标记';
                recognize.setAttribute('aria-label',label);
                hint.textContent = label;
            }
            const api=global.ReferencePreparation;
            const selection=api.regionSelection(s.doc,layer);
            const options=api.regionCandidates(item);
            for (const chosen of selection) if (!options.some(t=>sameTarget(t,chosen))) options.push(chosen);
            const disabled=Boolean(s.busy || layer.locked);
            const message = attempt?.message;
            const state=JSON.stringify([id,options,selection,message,disabled]);
            if (rendered.get(host)===state) return;
            rendered.set(host,state);
            host.replaceChildren();
            const fullTexts = new Set();
            for (const target of options) {
                const {type,value,position}=target, isText=type==='text';
                const button=document.createElement('button');
                button.type='button';
                const preview = isText ? api.recognitionTextPreview(value) : value;
                button.textContent=(isText?'改文字「':'改物品「')+preview+'」'+(position?' · '+position:'');
                button.dataset.regionCandidate=value;
                if (isText) {
                    button.dataset.originalText=value;
                    button.title=value;
                    if (preview !== value) {
                        fullTexts.add(value);
                        button.setAttribute('aria-label','改文字「'+value+'」'+(position?' · '+position:''));
                    }
                }
                button.disabled=disabled;
                const active=selection.some(t=>sameTarget(t,target));
                button.setAttribute('aria-pressed',String(active));
                button.addEventListener('click',()=>{
                    const current=layerFor(id);
                    if (!current || current.locked || s.closed || s.busy || !host.contains(button)) return;
                    if (!active && (!item || item.signature!==signature(current))) return;
                    const chosen=api.regionSelection(s.doc,current);
                    const next=active?chosen.filter(t=>!sameTarget(t,target)):[...chosen,target];
                    patch(id,{selectedTargets:next,elementName:'',originalText:undefined,originalTextPosition:undefined});
                    display(id);
                    const editor=host===slot?popup.querySelector('[data-marker-instruction]'):host.parentElement.querySelector('[contenteditable="true"]');
                    editor?.focus({preventScroll:true});
                });
                host.append(button);
            }
            if (fullTexts.size) {
                const details = element('details','ile-region-originals');
                const summary = document.createElement('summary');
                summary.textContent = '查看完整原文';
                details.append(summary);
                for (const text of fullTexts) {
                    const paragraph = document.createElement('p');
                    paragraph.textContent = text;
                    details.append(paragraph);
                }
                if (host === slot) details.addEventListener('toggle', () => { if (details.isConnected && opened === id) reposition(); });
                host.append(details);
            }
            if (!host.childElementCount && item) host.textContent = message || '未能确定目标，可直接填写修改要求';
            host.hidden = !host.textContent;
            host.setAttribute('aria-live', 'polite');
        }
        function cleanView(rect, maxWidth, maxHeight) {
            const scale = Math.min(1, maxWidth / rect.width, maxHeight / rect.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(rect.width * scale)); canvas.height = Math.max(1, Math.round(rect.height * scale));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = s.doc.canvasBackground || '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
            const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
            const view = [sx, 0, 0, sy, -rect.x * sx, -rect.y * sy], scratch = {};
            for (const layer of s.doc.layers) if (layer.visible && layer.kind !== 'annotation') drawLayer(s, layer, ctx, view, true, false, scratch);
            return canvas;
        }
        function created(id, onDemand = false) {
            const layer=layerFor(id);
            if (s.doc.referenceLayout || !layer || layer.locked || s.closed) return;
            const key=signature(layer), current=requests.get(id);
            if (current?.signature===key && current.pending) return current.pending;
            if (!onDemand && (!preference.enabled || current?.signature===key)) return;
            if (!onDemand && layer.annotation.regionRecognition?.signature===key) { display(id); return; }
            current?.controller.abort();
            const item={signature:key,onDemand,controller:new AbortController(),message:'正在识别目标…'};
            requests.set(id,item);
            item.pending=identify(id,layer,item).finally(()=>{
                item.pending=null;
                if (!s.closed && requests.get(id)===item) { display(id); reposition(); }
            });
            display(id);
            return item.pending;
        }
        async function identify(id,layer,item) {
            const area = global.ReferencePreparation.recognitionArea(s.doc, layer);
            if (!area) { item.message='当前标记没有可识别的范围'; return; }
            const {crop, region, polygon, point} = area;
            try {
                // Keep unrelated page text out of point recognition. The second image preserves clean glyphs under the ring.
                const view = point ? region : crop;
                const context = cleanView(view, 1280, 1280), closeup = cleanView(region, 450, 380);
                const ctx = context.getContext('2d');
                const px = x => (x-view.x)*context.width/view.width, py = y => (y-view.y)*context.height/view.height;
                ctx.strokeStyle = '#007aae'; ctx.lineWidth = Math.max(2, context.width / 480);
                ctx.beginPath();
                if (point) {
                    ctx.arc(px(point.x),py(point.y),Math.max(5,ctx.lineWidth*3),0,Math.PI*2);
                } else {
                    polygon.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](px(p.x),py(p.y)));
                    ctx.closePath();
                }
                ctx.stroke();
                const response = await fetch('/api/local-edits/recognize-region', { method: 'POST', headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({ contextImage: context.toDataURL('image/jpeg', .82), regionImage: closeup.toDataURL('image/jpeg', .88), ...(point ? {targetMode:'point'} : {}) }), signal: item.controller.signal });
                if (!response.ok) throw Error();
                const result = await response.json();
                const current=layerFor(id);
                if ((preference.enabled || item.onDemand) && !s.closed && requests.get(id)===item && current && signature(current)===item.signature) {
                    item.result = {signature:item.signature, ...(item.onDemand ? {onDemand:true} : {}),
                        candidates:result.candidates, texts:result.texts || [], ...(result.textPositions ? {textPositions:result.textPositions} : {}),
                        ...(result.receipt ? {receipt:result.receipt} : {})};
                    const annotation = current.annotation;
                    const previous = annotation.regionRecognition;
                    const options = global.ReferencePreparation.regionCandidates(item.result);
                    if (annotation.selectedTargets?.length) {
                        const retained = annotation.selectedTargets.filter(choice => options.some(t => sameTarget(t,choice)));
                        if (retained.length) annotation.selectedTargets = retained;
                        else delete annotation.selectedTargets; // Fall back to the new first candidate.
                    }
                    if (previous?.texts?.includes(annotation.originalText) && !options.some(t => t.type==='text' && t.value===annotation.originalText && t.position===annotation.originalTextPosition)) {
                        delete annotation.originalText;
                        delete annotation.originalTextPosition;
                    }
                    if (previous?.candidates?.includes(annotation.elementName) && !item.result.candidates?.includes(annotation.elementName)) delete annotation.elementName;
                    annotation.regionRecognition = item.result;
                    s.dirty = true;
                    s.options.onReferenceChange?.();
                }
                item.message = result.state === 'empty' ? '这里没有可辨认的目标，可直接填写修改要求' : '未能确定目标，可直接填写修改要求';
            } catch {
                item.failed = true;
                item.message = '识别暂不可用，可直接填写修改要求';
            }
        }
        function clear(automaticOnly = false) {
            for (const [id, item] of requests) {
                if (automaticOnly && item.onDemand) continue;
                item.controller.abort(); requests.delete(id); display(id);
            }
        }
        // Moving, deleting or undoing a box invalidates its old response.
        function refresh() {
            for (const [id, item] of requests) {
                const layer = layerFor(id);
                if (!layer || signature(layer) !== item.signature) {
                    item.controller.abort(); requests.delete(id);
                } else if (item.result && !layer.annotation.regionRecognition) {
                    // An undo snapshot taken while recognition was pending can predate its result.
                    layer.annotation.regionRecognition = item.result;
                }
            }
            for (const layer of s.doc.layers) {
                setAutomaticRecognitionEnabled(layer.annotation?.regionRecognition, preference.enabled);
                if (layer.visible && supported(layer)) display(layer.id);
            }
        }
        function settle() {
            // Explicit recognition is part of the pending edit. Empty automatic positioning marks can be skipped.
            const pending=[...requests].filter(([id,item])=>{
                const a=layerFor(id)?.annotation;
                return item.pending && a && (item.onDemand || a.editAction || a.referenceImage || a.instruction || a.instructionDocument?.length);
            }).map(([,item])=>item.pending);
            return pending.length ? Promise.all(pending) : null;
        }
        toggle.addEventListener('click', () => {
            preference.enabled = !preference.enabled;
            toggle.setAttribute('aria-pressed', String(preference.enabled));
            s.options.onRegionRecognitionToggle?.(preference.enabled);
            if (!preference.enabled) clear(true);
            refresh(); reposition(); s.options.onReferenceChange?.();
            if (preference.enabled) {
                const active = layerFor(opened || s.doc.activeId);
                if (active?.annotation.type === 'arrow' && !active.annotation.markerNumber) s.workspace?.openMarkerEditor(active.id);
                else if (active) void created(active.id);
            }
        });
        return { toggle, get enabled() { return preference.enabled; }, showPopup, created, refresh, clear, settle, isPending: id => Boolean(requests.get(id)?.pending) };
    }
    global.ImageAnnotationTools = { mountRegionRecognition, setAutomaticRecognitionEnabled, isLayoutCanvas, isOriginalRegionEditor, toolDefinitions, toolAllowed, shortcutTool, configure, refresh, parameter, drawSelection, mountAdaptiveToolbar };
})(window);
