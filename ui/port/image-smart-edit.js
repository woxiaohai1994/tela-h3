(function (global) {
    'use strict';
    const MAX_COLOR_PRESETS = 7;
    const defaultColors = ['#ff1744', '#ff9100', '#ffea00', '#00c853', '#00b8d4', '#2979ff', '#d500f9'];
    const colorNames = ['红色', '橙色', '黄色', '绿色', '青色', '蓝色', '紫色'];
    const presetStates = new Map();
    const presetOwner = () => String(global.currentUser?.id || '');
    function colorPresets() {
        const owner = presetOwner(), key = `ai-image-workspace:smart-edit-colors:${encodeURIComponent(owner)}`;
        if (presetStates.has(key)) return presetStates.get(key);
        const state = { owner, key, listeners: new Set(), notice: '', colors: [], retainedColors: [] };
        const read = () => {
            state.retainedColors = [];
            try {
                const saved = JSON.parse(global.BrowserStorage?.local.getItem(key) || 'null');
                if (saved == null) return defaultColors.map((color, index) => ({ id: `default-${index}`, color }));
                if (saved.version !== 1 || !Array.isArray(saved.colors) || saved.colors.some(p => !p || typeof p.id !== 'string' || !p.id || !/^#[0-9a-f]{6}$/i.test(p.color)) || new Set(saved.colors.map(p => p.id)).size !== saved.colors.length) throw Error('invalid palette');
                const retained = saved.retainedColors || [];
                if (!Array.isArray(retained) || retained.some(p => !p || typeof p.id !== 'string' || !p.id || !/^#[0-9a-f]{6}$/i.test(p.color))) throw Error('invalid retained palette');
                // Keep previously unlimited palettes recoverable without adding
                // extra rows or silently deleting saved colors.
                state.retainedColors = [...saved.colors.slice(MAX_COLOR_PRESETS), ...retained].map(p => ({ id: p.id, color: p.color.toLowerCase() }));
                if (state.retainedColors.length) state.notice = '最多显示7个预设，其余配色已保留';
                return saved.colors.slice(0, MAX_COLOR_PRESETS).map(p => ({ id: p.id, color: p.color.toLowerCase() }));
            } catch (_) {
                state.notice = '颜色预设暂时无法读取，已显示默认颜色';
                return defaultColors.map((color, index) => ({ id: `default-${index}`, color }));
            }
        };
        state.colors = read();
        state.save = colors => {
            if (owner !== presetOwner()) { state.notice = '账号已切换，请重新打开编辑器'; return false; }
            if (colors.length > MAX_COLOR_PRESETS) { state.notice = '最多7个颜色预设，请先删除一个再添加'; return false; }
            state.colors = colors;
            let saved = false;
            try { saved = global.BrowserStorage?.local.setItem(key, JSON.stringify({ version: 1, colors, ...(state.retainedColors.length ? { retainedColors: state.retainedColors } : {}) })); } catch (_) { /* Preserve this page's palette and show the failed-save notice. */ }
            state.notice = saved === true ? '' : '颜色预设仅在本页保留，浏览器暂时无法保存';
            state.listeners.forEach(sync => sync());
            return true;
        };
        global.addEventListener('storage', event => {
            if (event.key !== key) return;
            state.notice = ''; state.colors = read(); state.listeners.forEach(sync => sync());
        });
        presetStates.set(key, state);
        return state;
    }
    // All parameter popovers stay below their own control, including after scrolling.
    function anchoredParameterPanel(panel, trigger, preferredWidth) {
        const position = () => {
            const rect = trigger.getBoundingClientRect(), width = Math.min(preferredWidth, global.innerWidth - 24);
            const top = rect.bottom + 8;
            panel.style.setProperty('--smart-param-left', `${Math.max(12, Math.min(global.innerWidth - width - 12, rect.left + (rect.width - width) / 2))}px`);
            panel.style.setProperty('--smart-param-top', `${top}px`);
            panel.style.setProperty('--smart-param-max-height', `${Math.max(0, global.innerHeight - top - 12)}px`);
        };
        const reposition = () => { if (panel.matches(':popover-open')) position(); };
        global.addEventListener('resize', reposition);
        global.addEventListener('scroll', reposition, true);
        return { position, reposition, destroy() {
            global.removeEventListener('resize', reposition);
            global.removeEventListener('scroll', reposition, true);
        } };
    }
    // Keep color and alpha on the original fields so existing preview/history handlers run.
    function colorControl(s, color, opacity, size, element) {
        const trigger = element('button', 'image-smart-edit-color-endpoint');
        trigger.type = 'button'; trigger.setAttribute('aria-expanded', 'false');
        const panel = element('div', 'image-smart-edit-color-panel');
        panel.id = `smart-color-${global.ImageLayerDocument.uid()}`;
        panel.setAttribute('popover', 'auto'); panel.setAttribute('role', 'group');
        panel.innerHTML = '<div class="image-smart-edit-color-area" role="slider" tabindex="0" aria-label="选择颜色，左右调饱和度，上下调亮度" aria-valuemin="0" aria-valuemax="100"><i></i></div><input class="image-smart-edit-hue" type="range" min="0" max="360" step="1" aria-label="色相"><div class="image-smart-edit-color-value"><div class="image-smart-edit-color-presets" role="group" aria-label="颜色预设"></div></div><div class="image-smart-edit-preset-manager" hidden><div class="image-smart-edit-preset-actions"><button type="button" data-preset-add aria-label="添加当前颜色为预设">添加</button><button type="button" data-preset-update aria-label="用当前颜色替换选中预设">替换</button><button type="button" data-preset-delete aria-label="删除选中颜色预设">删除</button></div><p></p></div><p class="image-smart-edit-preset-status" role="status" hidden></p>';
        const area = panel.querySelector('.image-smart-edit-color-area'), knob = area.querySelector('i');
        const hue = panel.querySelector('.image-smart-edit-hue'), palette = panel.querySelector('.image-smart-edit-color-presets');
        const manager = panel.querySelector('.image-smart-edit-preset-manager'), notice = panel.querySelector('.image-smart-edit-preset-status');
        const add = manager.querySelector('[data-preset-add]'), update = manager.querySelector('[data-preset-update]'), remove = manager.querySelector('[data-preset-delete]');
        const presets = colorPresets(), presetButtons = new Map();
        const manage = element('button', 'image-smart-edit-preset-manage');
        manage.type = 'button'; manage.textContent = '+'; manage.title = '添加、修改或删除颜色预设';
        manage.setAttribute('aria-label', '管理颜色预设'); manage.setAttribute('aria-expanded', 'false');
        manager.id = `${panel.id}-presets`; manage.setAttribute('aria-controls', manager.id);
        let editingId = null;
        palette.append(manage);
        const sizeField = element('label', 'image-smart-edit-color-adjustment'), sizeLabel = document.createElement('span');
        const panelSize = document.createElement('input'); panelSize.type = 'range';
        panelSize.className = 'image-smart-edit-color-size';
        sizeField.append(sizeLabel, panelSize); panel.append(sizeField);
        for (const event of ['input', 'change']) panelSize.addEventListener(event, () => {
            size.value = panelSize.value; size.dispatchEvent(new Event(event, { bubbles: true }));
        });
        for (const event of ['pointerdown', 'pointerup', 'pointercancel']) panelSize.addEventListener(event, e => {
            size.dispatchEvent(new PointerEvent(event, { pointerId: e.pointerId, button: e.button }));
        });
        panelSize.addEventListener('blur', () => size.dispatchEvent(new FocusEvent('blur')));
        if (opacity) {
            const row = opacity.closest('.image-annotation-param');
            row.classList.add('is-merged-color-parameter');
            const field = element('label', 'image-smart-edit-color-adjustment image-smart-edit-color-opacity');
            const label = document.createElement('span'); label.textContent = '不透明度';
            field.append(label, opacity); panel.append(field);
        }
        if (color.hasAttribute('data-paint-color')) {
            const styles = s.dialog.querySelector('[data-brush-style]');
            const styleField = element('div', 'image-smart-edit-brush-style-field');
            const label = element('span', 'image-smart-edit-brush-style-label'); label.textContent = '箭头样式';
            styles.classList.add('image-smart-edit-brush-styles'); styleField.append(label, styles); panel.append(styleField);
            const smoothing = s.dialog.querySelector('[data-brush-smoothing]'), row = smoothing.closest('.image-annotation-param');
            row.classList.add('is-merged-color-parameter'); smoothing.classList.add('image-smart-edit-color-size');
            const field = element('label', 'image-smart-edit-color-adjustment');
            const smoothLabel = document.createElement('span'); smoothLabel.textContent = '平滑';
            const output = s.dialog.querySelector('[data-brush-smoothing-output]'); output.hidden = false;
            field.append(smoothLabel, smoothing, output); panel.append(field);
        }
        color.hidden = true; color.after(trigger, panel);
        trigger.setAttribute('aria-controls', panel.id);
        trigger.popoverTargetElement = panel; trigger.popoverTargetAction = 'toggle';
        const clamp = n => Math.max(0, Math.min(1, n));
        let h = 0, saturation = 0, brightness = 1, lastColor = '', pointer = null;
        const readColor = () => {
            const rgb = color.value.slice(1).match(/../g).map(v => parseInt(v, 16) / 255);
            const max = Math.max(...rgb), min = Math.min(...rgb), delta = max - min;
            if (delta) {
                const [r, g, b] = rgb;
                h = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
            }
            saturation = max ? delta / max : 0; brightness = max;
        };
        const sync = () => {
            if (lastColor !== color.value) { readColor(); lastColor = color.value; }
            const name = color.getAttribute('aria-label') || '颜色';
            const sizeName = color.hasAttribute('data-shape-stroke') ? '描边' : color.hasAttribute('data-mark-color') ? '字号' : '大小';
            const label = `${name}、${sizeName}${opacity ? '与不透明度' : ''}${color.hasAttribute('data-paint-color') ? '、箭头样式与平滑' : ''}`;
            trigger.title = label; trigger.setAttribute('aria-label', `调整${label}`);
            if (color.hasAttribute('data-paint-color')) {
                const style = s.brushStyle || 'plain';
                const choice = panel.querySelector(`[data-brush-style-value="${style}"]`);
                if (trigger.dataset.brushPreview !== style) {
                    trigger.dataset.brushPreview = style;
                    trigger.classList.toggle('media-glass-control-surface', style !== 'plain');
                    trigger.replaceChildren();
                    if (style !== 'plain' && choice) trigger.append(choice.querySelector('svg').cloneNode(true));
                }
                trigger.title = label + ' · ' + (choice?.title || '无箭头');
                trigger.setAttribute('aria-label','调整'+trigger.title);
            }
            panel.setAttribute('aria-label', label);
            trigger.style.setProperty('--smart-tool-color', color.value);
            // The icon keeps the brush color even when the stroke is translucent.
            color.style.setProperty('--smart-tool-color', color.value);
            panel.style.setProperty('--smart-tool-color', color.value);
            panel.style.setProperty('--smart-tool-opacity', opacity ? Number(opacity.value) / 100 : 1);
            sizeLabel.textContent = sizeName;
            panelSize.setAttribute('aria-label', `${size.getAttribute('aria-label')}（颜色面板）`);
            for (const key of ['min', 'max', 'step', 'value']) panelSize[key] = size[key];
            panelSize.disabled = size.disabled || s.busy;
            area.style.backgroundColor = `hsl(${h} 100% 50%)`;
            knob.style.left = `${saturation * 100}%`; knob.style.top = `${(1 - brightness) * 100}%`;
            knob.style.background = color.value;
            area.setAttribute('aria-valuenow', String(Math.round(saturation * 100)));
            area.setAttribute('aria-valuetext', `饱和度 ${Math.round(saturation * 100)}，亮度 ${Math.round(brightness * 100)}`);
            hue.value = String(h);
            trigger.disabled = color.disabled || s.busy;
            hue.disabled = manage.disabled = trigger.disabled;
            for (const [id, button] of presetButtons) {
                button.disabled = trigger.disabled;
                button.setAttribute('aria-pressed', String(button.dataset.presetColor === color.value));
                button.classList.toggle('is-editing', !manager.hidden && editingId === id);
            }
            add.disabled = trigger.disabled || presets.colors.length >= MAX_COLOR_PRESETS;
            add.title = presets.colors.length >= MAX_COLOR_PRESETS ? '最多7个预设，先删除一个再添加' : '保存当前颜色为预设';
            const editing = presetButtons.get(editingId);
            update.disabled = trigger.disabled || !editing || editing.dataset.presetColor === color.value;
            remove.disabled = trigger.disabled || !editing;
            area.setAttribute('aria-disabled', String(trigger.disabled));
            area.tabIndex = trigger.disabled ? -1 : 0;
            if (trigger.disabled) close();
        };
        const emit = type => color.dispatchEvent(new Event(type, { bubbles: true }));
        const showNotice = text => { notice.textContent = text; notice.hidden = !text; if (panel.matches(':popover-open')) position(); };
        const presetHint = () => {
            manager.querySelector('p').textContent = presetButtons.has(editingId) ? '调整颜色后替换，或删除此预设' : presets.colors.length >= MAX_COLOR_PRESETS ? '已满7个，点选预设后替换或删除' : '点选预设可替换或删除，添加保存当前颜色';
            if (panel.matches(':popover-open')) position();
        };
        const renderPresets = () => {
            for (const [id, button] of presetButtons) if (!presets.colors.some(p => p.id === id)) { button.remove(); presetButtons.delete(id); }
            for (const [index, preset] of presets.colors.entries()) {
                let button = presetButtons.get(preset.id);
                if (!button) {
                    button = element('button', 'image-smart-edit-color-preset'); button.type = 'button';
                    button.dataset.presetId = preset.id;
                    button.addEventListener('click', () => {
                        editingId = preset.id; color.value = button.dataset.presetColor;
                        emit('input'); emit('change'); sync(); presetHint(); showNotice(presets.notice);
                    });
                    presetButtons.set(preset.id, button);
                }
                const named = defaultColors.indexOf(preset.color), label = named < 0 ? `自定义颜色 ${index + 1}` : colorNames[named];
                button.dataset.presetColor = preset.color; button.style.setProperty('--preset-color', preset.color);
                button.title = `${label}预设`; button.setAttribute('aria-label', `应用${label}预设`);
                palette.insertBefore(button, manage);
            }
            if (!presetButtons.has(editingId)) editingId = null;
            sync(); presetHint(); showNotice(presets.notice);
            if (panel.matches(':popover-open')) position();
        };
        manage.addEventListener('click', () => {
            manager.hidden = !manager.hidden;
            manage.setAttribute('aria-expanded', String(!manager.hidden));
            presetHint(); sync(); position();
        });
        add.addEventListener('click', () => {
            const existing = presets.colors.find(p => p.color === color.value);
            if (existing) { editingId = existing.id; sync(); presetHint(); showNotice('这个颜色已经在预设中'); return; }
            if (presets.colors.length >= MAX_COLOR_PRESETS) { showNotice('最多7个颜色预设，请先删除一个再添加'); return; }
            editingId = global.ImageLayerDocument.uid();
            if (presets.save([...presets.colors, { id: editingId, color: color.value }])) showNotice(presets.notice || '已添加颜色预设');
            else showNotice(presets.notice);
            position();
        });
        update.addEventListener('click', () => {
            if (!presetButtons.has(editingId)) return;
            if (presets.save(presets.colors.map(p => p.id === editingId ? { ...p, color: color.value } : p))) showNotice(presets.notice || '已更新颜色预设');
            else showNotice(presets.notice);
        });
        remove.addEventListener('click', () => {
            if (!presetButtons.has(editingId)) return;
            if (presets.save(presets.colors.filter(p => p.id !== editingId))) showNotice(presets.notice || '已删除颜色预设');
            else showNotice(presets.notice);
            position();
        });
        const apply = () => {
            const chroma = brightness * saturation, x = chroma * (1 - Math.abs((h / 60) % 2 - 1)), m = brightness - chroma;
            const rgb = h < 60 ? [chroma, x, 0] : h < 120 ? [x, chroma, 0] : h < 180 ? [0, chroma, x] : h < 240 ? [0, x, chroma] : h < 300 ? [x, 0, chroma] : [chroma, 0, x];
            color.value = '#' + rgb.map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
            // Preserve the chosen hue even at white/black, where RGB cannot encode it.
            lastColor = color.value; emit('input'); sync();
        };
        const choose = event => {
            const rect = area.getBoundingClientRect();
            saturation = clamp((event.clientX - rect.left) / rect.width);
            brightness = 1 - clamp((event.clientY - rect.top) / rect.height); apply();
        };
        area.addEventListener('pointerdown', event => {
            if (event.button !== 0 || trigger.disabled) return;
            event.preventDefault(); area.focus({ preventScroll: true });
            pointer = event.pointerId; area.setPointerCapture(pointer); choose(event);
        });
        area.addEventListener('pointermove', event => { if (pointer === event.pointerId) choose(event); });
        const finishPointer = event => {
            if (pointer !== event.pointerId) return;
            pointer = null; if (area.hasPointerCapture(event.pointerId)) area.releasePointerCapture(event.pointerId);
            emit('change');
        };
        area.addEventListener('pointerup', finishPointer); area.addEventListener('pointercancel', finishPointer);
        area.addEventListener('keydown', event => {
            if (trigger.disabled) return;
            const step = event.shiftKey ? .1 : .01;
            if (event.key === 'ArrowLeft') saturation = clamp(saturation - step);
            else if (event.key === 'ArrowRight') saturation = clamp(saturation + step);
            else if (event.key === 'ArrowUp') brightness = clamp(brightness + step);
            else if (event.key === 'ArrowDown') brightness = clamp(brightness - step);
            else return;
            event.preventDefault(); apply(); emit('change');
        });
        hue.addEventListener('input', () => { h = Number(hue.value) % 360; apply(); });
        hue.addEventListener('change', () => emit('change'));
        const anchor = anchoredParameterPanel(panel, trigger, color.hasAttribute('data-paint-color') ? 312 : 280), { position, reposition } = anchor;
        const close = () => { if (panel.matches(':popover-open')) panel.hidePopover(); };
        panel.addEventListener('beforetoggle', event => { if (event.newState === 'open') { sync(); showNotice(presets.notice); position(); } });
        panel.addEventListener('toggle', event => {
            trigger.setAttribute('aria-expanded', String(event.newState === 'open'));
            if (event.newState === 'open') { position(); area.focus({ preventScroll: true }); }
            else { manager.hidden = true; manage.setAttribute('aria-expanded', 'false'); s.workspace.finishStyleEdit(); }
        });
        panel.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                if (!manager.hidden) { manager.hidden = true; manage.setAttribute('aria-expanded', 'false'); sync(); position(); manage.focus({ preventScroll: true }); }
                else { close(); trigger.focus({ preventScroll: true }); }
            }
            event.stopPropagation();
        });
        presets.listeners.add(renderPresets);
        // Initial sync runs after the editor finishes mounting its existing controls.
        let rendered = false;
        s.toolParameterBindings.push(() => { if (!rendered) { rendered = true; renderPresets(); } });
        s.toolParameterBindings.push(sync);
        return { close, destroy: () => { close(); presets.listeners.delete(renderPresets); anchor.destroy(); }, reposition };
    }
    function shortcutHelp(s) {
        const trigger = s.shortcutTrigger || s.dialog.querySelector('[data-action=help]');
        trigger.type = 'button';
        trigger.setAttribute('aria-label', '快捷键');
        trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h1m3 0h1m3 0h2M7 12h1m3 0h1m3 0h2M8 15h8"/></svg><span>快捷键</span>';
        const panel = document.createElement('dialog');
        panel.className = 'ile-shortcut-dialog image-smart-edit-help';
        panel.id = `smart-help-${global.ImageLayerDocument.uid()}`;
        panel.setAttribute('aria-labelledby', `${panel.id}-title`);
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.setAttribute('aria-controls', panel.id);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.title = '查看所有快捷键与使用说明';
        const layoutCanvas = global.ImageAnnotationTools.isLayoutCanvas(s.options);
        const originalRegions = global.ImageAnnotationTools.isOriginalRegionEditor(s.options);
        const manual = ['manual-edit', 'annotation-edit'].includes(s.options.toolProfile);
        const toolHelp = {
            move: layoutCanvas ? '拖动布局框调整位置，拖动控制点调整大小。拖动底图可平移视图，双击底图可复位。' : '选中标注后拖动位置，双击文字可继续编辑。',
            crop: s.options.referenceMode ? '裁切框自动居中，框内拖动图片调整构图，边角调整范围。可选择比例或恢复原图范围。'
                : s.options.inputSlot ? '调整范围与比例，按 Enter 应用到当前图片。' : '调整裁剪范围与比例。返回裁剪可继续编辑，保存新图片时应用。',
            brush: manual ? '在图片上直接绘制线条，笔迹会合成到输出图片。' : s.options.referenceMode ? '涂出要说明的区域，再填写对应要求。' : '涂出需要修改的区域，再填写这片区域的要求。',
            eraser: originalRegions && !s.options.regionReadOnly ? '橡皮擦用于擦掉标注。切换到智能擦除后，涂过的内容会在生成时移除并补全背景。' : '局部擦除画笔笔迹，点击其他标注可删除整个对象。',
            markRect: originalRegions ? '框选目标后填写修改要求，或选择替换图片、移除物品。按住 Shift 画正方形。' : '拖动绘制矩形，按住 Shift 画正方形。',
            layoutRect: '拖出元素的位置与大小，可绑定参考图片和说明。',
            markEllipse: '拖动绘制椭圆，按住 Shift 画正圆。',
            arrow: originalRegions ? '拖动箭头指向目标，按住 Shift 固定方向。开启智能识别后按尖端识别。' : '拖动绘制指向，按住 Shift 固定为 45° 的倍数。',
            number: manual ? '点击图片放置连续编号，可选择后移动或删除。' : originalRegions ? '点击图片放置序号。开启智能识别后按落点识别，在同一栏填写修改要求。' : '点击图片放置序号，逐处填写修改要求。',
            text: '点击输入文字，点击空白处完成。双击已有文字编辑。'
        };
        const toolRows = global.ImageAnnotationTools.toolDefinitions(s.options).map(([tool, label, shortcut]) => [
            tool === 'move' ? '选择 / 移动' : tool === 'layoutRect' ? '布局框工具' : label,
            shortcut.replace('+', ' + '), toolHelp[tool], tool
        ]);
        const groups = [
            ['标注工具', toolRows],
            ['编辑操作', [
                ['撤销', 'Ctrl/⌘ + Z', '恢复到上一步编辑状态。', '[data-action=undo]'],
                ['重做', 'Ctrl/⌘ + Shift + Z', '恢复刚刚撤销的操作。', '[data-action=redo]'],
                ['删除标注', 'Delete / Backspace', '删除选中的标注及其关联说明、参考图。'],
                ['微调位置', '方向键', '移动选中标注 1 像素；按住 Shift 移动 10 像素。'],
                ['取消绘制', '', '开始新标注后可点击，放弃当前绘制，保留已完成的标注。'],
                ['保存区域说明', 'Ctrl/⌘ + Enter', '在区域说明浮窗中保存文字；Enter 换行。'],
                ['移除物品 / 图片替换', '', '为当前标记选择图片即可替换目标，也可以选择移除物品。']
            ]],
            ['工具参数', [
                ['调整大小', '[ / ]', '减小 / 增大当前工具的笔刷、描边、字号或序号大小。'],
                ['画笔不透明度', '0–9', '1–9 对应 10%–90%，0 为 100%；快速输入 45 为 45%，00 为 0%。'],
                ['快速调节', '右键拖动', '左右调整大小；画笔上下拖动可调整不透明度。'],
                ['颜色与参数', '', '点击工具旁的彩色圆点调整颜色、大小，以及可用的不透明度。'],
                ['颜色预设', '', '点击色块应用颜色；点击 + 可添加、替换或删除预设。']
            ]],
            ['画布与生成', [
                ['缩放 / 平移', '滚轮 / 空格 + 拖动', '滚轮缩放查看，按住空格拖动画布，不改变输出尺寸。'],
                ['抓手', 'H', '切换到抓手平移画布；按 V 返回选择。'],
                ['适应窗口', 'Ctrl/⌘ + 0', '让整张图片完整显示在画布内。'],
                ['实际大小', 'Ctrl/⌘ + 1', '按 100% 比例查看图片细节。'],
                ['生成参数', '', '选择模型、输出清晰度和比例。'],
                ['开始修改', '', '填写修改要求后点击提交；画笔或矩形限定区域，无区域时修改整图。'],
                ['快捷键 / 关闭', '', '点击快捷键查看本说明；Esc、右上角 × 或浮窗外空白处可关闭说明。']
            ]]
        ];
        if (s.options.referenceMode) {
            groups[3] = ['画布与参考图', [
                ['缩放 / 平移', '滚轮 / 空格 + 拖动', '只改变查看比例和位置，不改变参考图片尺寸。'],
                ['适应窗口 / 实际大小', 'Ctrl/⌘ + 0 / 1', '显示完整图片，或按 100% 查看细节。'],
                ['放大 / 缩小', 'Ctrl/⌘ + + 或 = / −', '缩放查看细节，Ctrl/⌘ + 0 恢复适屏。'],
                ['抓手', 'H', '拖动平移画布；也可按住空格临时平移。', 'pan'],
                ['切换横竖比例', 'X', '裁切时切换横竖；Shift 保持比例，Alt 从中心调整。'],
                ['切换 / 排序图片', '', '点击底部缩略图切换，拖动缩略图调整参考顺序。'],
                ['参考用途 / 完成', '', '填写各图用途和整体要求，点击完成保留标注与提示词。'],
                ['快捷键 / 关闭', '', '点击快捷键查看本说明；Esc、右上角 × 或浮窗外空白处可关闭说明。']
            ]];
        }
        if (layoutCanvas || originalRegions) {
            const frame = layoutCanvas ? '布局框' : '矩形区域';
            groups.push([frame, [
                ['复制' + frame, 'Ctrl/⌘ + J', '复制当前区域及其修改要求。'],
                ['多选' + frame, 'Ctrl/⌘ 或 Shift + 点击', '在选择工具下，按住 Shift 从空白处拖动可框选多个区域。'],
                ['全选' + frame, 'Ctrl/⌘ + A', '选中当前图片上的所有矩形区域。'],
                ['取消选择', 'Esc', '取消当前的区域选择。']
            ]]);
            if (layoutCanvas) {
                const layoutGroup = groups.pop();
                layoutGroup[1].unshift(...toolRows);
                const history = groups[1][1].filter(([, , , source]) => source);
                const view = groups[3][1].filter(([label]) => label !== '切换横竖比例');
                groups.splice(0, groups.length, layoutGroup, ['编辑历史', history], ['画布与参考图', view]);
            }
        }
        if (s.options.inputSlot) {
            groups[3][1].splice(-1, 0, ['保存并返回', 'Ctrl/⌘ + S', '将当前手工编辑或正在预览的 AI 结果放回原来的图片位置。']);
        }
        if (manual) {
            groups[1][1]=groups[1][1].filter(([name])=>!['保存区域说明','移除物品 / 图片替换'].includes(name));
            groups[1][1].find(([name])=>name==='删除标注')[2]='删除选中的画笔、文字或形状，保留原图。';
            if(s.options.toolProfile==='manual-edit'){
                groups[3][0]='画布与保存';groups[3][1]=groups[3][1].filter(([name])=>!['生成参数','开始修改'].includes(name));
                groups[3][1].splice(-1,0,['保存新图片','Ctrl/⌘ + S','将画笔、文字、形状和裁剪合成为一张新图片。']);
            }
        }
        const rows = entries => entries.map(([label, key, description, source]) => {
            const svg = source ? s.dialog.querySelector(`${source.startsWith('[') ? source : `[data-tool=${source}]`} svg`)?.outerHTML || '' : '';
            return `<div class="image-smart-edit-help-row"><dt>${svg ? `<span class="image-smart-edit-help-icon" aria-hidden="true">${svg}</span>` : ''}<span>${label}</span></dt><dd class="image-smart-edit-help-key">${key ? `<kbd>${key}</kbd>` : '<span>点击按钮</span>'}</dd><dd class="image-smart-edit-help-description">${description}</dd></div>`;
        }).join('');
        panel.innerHTML = `<div class="image-smart-edit-help-heading"><div><h2 id="${panel.id}-title">快捷键与使用说明</h2><p>${layoutCanvas ? '拖出布局框，再填写框内需要呈现的内容。' : '先标注想改的位置，再填写修改要求。'}</p></div><button type="button" data-shortcuts-close aria-label="关闭快捷键说明" autofocus>×</button></div><div class="image-smart-edit-help-content" tabindex="0" role="region" aria-label="智能编辑快捷键列表">${groups.map(([title, entries], index) => `<section aria-labelledby="${panel.id}-group-${index}"><h3 id="${panel.id}-group-${index}">${title}</h3><dl>${rows(entries)}</dl></section>`).join('')}</div><p class="image-smart-edit-help-note">Windows 使用 Ctrl，Mac 使用 ⌘。输入文字时，工具快捷键不会触发。</p>`;
        if (['manual-edit','annotation-edit'].includes(s.options.toolProfile)) {
            panel.querySelector('.image-smart-edit-help-heading p').textContent = '画笔、文字和形状会合成到新图片，原图保持不变。';
            panel.querySelector('.image-smart-edit-help-content').setAttribute('aria-label', '图片编辑快捷键列表');
        }
        if (s.options.referenceMode) {
            panel.querySelector('.image-smart-edit-help-heading p').textContent = '在参考图上标注位置，再填写各区域与整体要求。';
            panel.querySelector('.image-smart-edit-help-content').setAttribute('aria-label', '参考图片快捷键列表');
        }
        s.dialog.append(panel);
        const close = () => {
            if (!panel.open) return;
            panel.close();
            trigger.setAttribute('aria-expanded', 'false');
            if (!s.closed && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
        panel.querySelector('[data-shortcuts-close]').addEventListener('click', close);
        panel.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); close(); });
        // Keep help keystrokes away from the editor, including drawing shortcuts.
        for (const type of ['keydown', 'keyup']) panel.addEventListener(type, event => event.stopPropagation());
        panel.addEventListener('click', event => {
            event.stopPropagation();
            const rect = panel.getBoundingClientRect();
            if (event.target === panel && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) close();
        });
        return {
            open() {
                if (panel.open || s.closed) return;
                for (const popover of s.dialog.querySelectorAll(':popover-open')) popover.hidePopover();
                panel.showModal();
                trigger.setAttribute('aria-expanded', 'true');
            },
            destroy() { if (panel.open) panel.close(); panel.remove(); }
        };
    }
    function configureViewActions(s, main, viewActions) {
        const events = new AbortController();
        let timer;
        main.classList.add('image-smart-edit-canvas');
        main.append(viewActions);
        const reveal = () => {
            clearTimeout(timer);
            viewActions.classList.add('is-visible');
            timer = setTimeout(() => viewActions.classList.remove('is-visible'), 1600);
        };
        main.addEventListener('pointermove', event => {
            if (!s.drag && event.clientY >= main.getBoundingClientRect().bottom - 76) reveal();
        }, { signal: events.signal });
        main.addEventListener('pointerleave', () => {
            clearTimeout(timer); viewActions.classList.remove('is-visible');
        }, { signal: events.signal });
        main.addEventListener('wheel', reveal, { passive: true, signal: events.signal });
        main.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') reveal(); }, { signal: events.signal });
        viewActions.addEventListener('click', reveal, { signal: events.signal });
        s.smartViewDestroy = () => { clearTimeout(timer); events.abort(); };
    }
    // Both annotation shells use the same controls, draft lifecycle and popovers.
    function configureToolbar(s, api, visual, tools, previousToolbarWidth) {
        const dialog = s.dialog, q = selector => dialog.querySelector(selector);
        const element = (tag, className) => Object.assign(document.createElement(tag), { className });
        const toolbar = q('.ile-toolbar'), options = q('.ile-options');
        const history = element('div', 'image-smart-edit-history');
        history.setAttribute('role', 'group'); history.setAttribute('aria-label', '编辑历史');
        for (const [action, label] of [['undo', '撤销'], ['redo', '重做']]) {
            const button = q(`[data-action=${action}]`);
            button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${global.ImageEditorPanel.getIconMarkup(action)}</svg>`;
            button.setAttribute('aria-label', label); button.title = `${label} (${button.title})`; history.append(button);
        }
        const cancelDrawing = element('button', 'image-smart-edit-cancel-drawing');
        cancelDrawing.type = 'button'; cancelDrawing.textContent = '取消绘制';
        cancelDrawing.title = '取消当前绘制，保留已完成的标注';
        cancelDrawing.disabled = true;
        let drawing = null;
        const updateDrawing = () => {
            cancelDrawing.hidden = !['brush', 'number', 'markRect', 'arrow', 'text'].includes(s.tool);
            cancelDrawing.disabled = s.busy || !drawing;
        };
        s.smartDrawing = {
            get active() { return Boolean(drawing); },
            retainedDocuments() { return drawing ? [drawing.document, ...drawing.undo, ...drawing.redo] : []; },
            begin() {
                drawing = { referenceHistory: s.options.onReferenceDrawingStart?.(), document: api.snapshot(s), undo: s.undo.slice(), redo: s.redo.slice(), dirty: s.dirty };
                updateDrawing();
            },
            commit() { drawing = null; updateDrawing(); },
            cancel() {
                if (!drawing || s.busy) return;
                const before = drawing; drawing = null;
                s.smartTextSession?.finish(false);
                if (s.drag) api.pointerEnd(s, { pointerId: s.pointerId }, true);
                s.workspace.finishStyleEdit(true);
                const generation = s.doc.generation;
                s.doc = before.document;
                if (generation) s.doc.generation = generation;
                s.undo = before.undo; s.redo = before.redo; s.dirty = before.dirty;
                s.workspace.closeMarkerEditor();
                s.workspace.syncGeneration();
                s.workspace.syncReferenceLayout();
                s.options.onReferenceDrawingCancel?.(before.referenceHistory);
                s.options.onReferenceChange?.();
                api.trimResources(s); api.refresh(s);
                s.canvas.focus({ preventScroll: true });
            }
        };
        cancelDrawing.addEventListener('click', () => s.smartDrawing.cancel());
        tools.dataset.selectPortal = '';
        tools.setAttribute('role', 'group'); tools.setAttribute('aria-label', s.options.referenceMode ? '参考图片工具与设置' : ['manual-edit','annotation-edit'].includes(s.options.toolProfile)?'图片编辑工具与设置':'智能编辑工具与设置');
        const context = element('div', 'image-smart-edit-tool-context');
        context.append(options, cancelDrawing);
        tools.append(toolbar, context, history);
        if (s.workspace.recognition) {
            const mode = element('div', 'ile-recognition-control');
            mode.append(s.workspace.recognition.toggle);
            tools.append(mode);
        }
        // The same definition drives toolbar order, names and keyboard tools in both shells.
        const definitions = global.ImageAnnotationTools.toolDefinitions(s.options);
        if (global.ImageAnnotationTools.isLayoutCanvas(s.options)) {
            for (const button of toolbar.querySelectorAll('[data-tool]')) {
                button.hidden = !definitions.some(([tool]) => tool === button.dataset.tool);
            }
        }
        for (const [tool, label, key] of definitions) {
            const button = toolbar.querySelector(`[data-tool=${tool}]`), name = document.createElement('span');
            name.textContent = label; toolbar.append(button); button.append(name); button.setAttribute('aria-label', label);
            if (tool === 'number') button.querySelector('svg').innerHTML = '<circle cx="12" cy="12" r="10"/><path d="m10 9 2-1.5V16.5"/>';
            button.title = `${label} (${key})`;
        }
        // Pan remains available through H and temporary Space dragging.
        toolbar.querySelector('[data-tool=pan]').hidden = true;
        const selectionHint = element('div', 'image-smart-edit-selection-hint');
        selectionHint.textContent = '按住对象直接拖动 · Delete 删除'; options.append(selectionHint);
        const parameterPanels = [], colorPanels = [];
        for (const row of options.querySelectorAll('.image-annotation-param')) {
            const slider = row.querySelector('input[type=range]'), label = row.querySelector('.image-annotation-param-label');
            if (!slider || !label) continue;
            if (['brush-opacity','brush-smoothing'].includes(row.dataset.parameter)) continue;
            const trigger = element('button', 'image-smart-edit-param-trigger');
            const title = document.createElement('span');
            const secondary = row.dataset.parameter.endsWith('opacity'), fill = row.dataset.parameter === 'shape-opacity';
            row.classList.toggle('is-secondary-parameter', secondary);
            trigger.type = 'button';
            trigger.innerHTML = `${secondary ? fill
                ? '<svg class="image-smart-edit-param-icon" viewBox="0 0 24 24" aria-hidden="true"><circle class="fill-swatch" cx="12" cy="12" r="9"/><path class="no-fill-line" d="m6 18 12-12"/></svg>'
                : '<span class="image-smart-edit-param-icon image-smart-edit-opacity-preview" aria-hidden="true"></span>'
                : '<svg class="image-smart-edit-param-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><rect x="10" y="4" width="4" height="6" rx="1"/><rect x="14" y="14" width="4" height="6" rx="1"/></svg>'}${secondary ? '<svg class="image-smart-edit-param-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg>' : ''}`;
            trigger.prepend(title); trigger.setAttribute('aria-expanded', 'false');
            const panel = element('div', 'image-smart-edit-param-slider');
            panel.id = `${slider.id}-panel`; trigger.setAttribute('aria-controls', panel.id);
            slider.replaceWith(panel); panel.append(slider); label.after(trigger);
            if (fill) {
                panel.classList.add('is-fill-panel');
                panel.prepend(row.querySelector('.image-annotation-swatches'));
            }
            let neutralEndpoint;
            if (!secondary) {
                const sizeHint = element('span', 'image-smart-edit-size-hint');
                sizeHint.setAttribute('aria-hidden', 'true'); row.prepend(sizeHint);
                row.classList.add('is-size-color-control');
                neutralEndpoint = element('span', 'image-smart-edit-size-endpoint');
                neutralEndpoint.setAttribute('aria-hidden', 'true');
                row.append(neutralEndpoint);
            }
            trigger.popoverTargetElement = panel;
            trigger.popoverTargetAction = 'toggle';
            const anchor = anchoredParameterPanel(panel, trigger, fill ? 264 : 208);
            panel.addEventListener('beforetoggle', event => {
                if (event.newState !== 'open') return;
                anchor.position();
            });
            panel.addEventListener('toggle', event => {
                trigger.setAttribute('aria-expanded', String(event.newState === 'open'));
                if (event.newState === 'open') { anchor.position(); slider.focus({ preventScroll: true }); }
            });
            const close = () => { if (panel.matches(':popover-open')) panel.hidePopover(); };
            parameterPanels.push({ panel, close, secondary, reposition: anchor.reposition, destroy: anchor.destroy });
            s.toolParameterBindings.push(() => {
                title.textContent = label.textContent;
                trigger.disabled = fill ? s.busy : slider.disabled;
                const triggerLabel = fill ? '填充设置' : `调整${slider.getAttribute('aria-label')}`;
                trigger.setAttribute('aria-label', triggerLabel);
                trigger.title = triggerLabel;
                row.title = label.textContent;
                if (!secondary) {
                    neutralEndpoint.hidden = Boolean(row.querySelector('input[type=color]')) && !(row.dataset.parameter === 'size' && s.tool === 'eraser') && !(row.dataset.parameter === 'mark-size' && s.tool === 'arrow');
                    row.classList.toggle('has-color-size-control', neutralEndpoint.hidden);
                    for (const color of row.querySelectorAll('input[type=color]')) {
                        color.classList.add('image-smart-edit-color-endpoint');
                        color.style.setProperty('--smart-tool-color', color.value);
                        color.title = color.getAttribute('aria-label') || '颜色';
                    }
                }
                if (fill) {
                    const filled = q('[data-shape-no-fill]').getAttribute('aria-pressed') !== 'true';
                    trigger.classList.toggle('is-filled', filled);
                    trigger.style.setProperty('--smart-fill-color', q('[data-shape-fill]').value);
                    trigger.style.setProperty('--smart-fill-opacity', Number(slider.value) / 100);
                }
                if (s.busy) close();
            });
        }
        for (const key of ['paint-color', 'mark-color', 'shape-stroke']) {
            const sizeKey = key === 'paint-color' ? 'size' : key === 'mark-color' ? 'mark-size' : 'shape-width';
            colorPanels.push(colorControl(s, options.querySelector(`[data-${key}]`), key === 'paint-color' ? options.querySelector('[data-brush-opacity]') : null, options.querySelector(`[data-${sizeKey}]`), element));
        }
        if (global.ImageAnnotationTools.isOriginalRegionEditor(s.options) && !s.options.regionReadOnly) {
            s.eraserMode = 'remove';
            const trigger = toolbar.querySelector('[data-tool=eraser]');
            const panel = element('div', 'image-smart-edit-eraser-modes media-glass-panel-surface');
            panel.id = `eraser-modes-${global.ImageLayerDocument.uid()}`;
            panel.setAttribute('popover', 'auto');
            panel.setAttribute('role', 'group');
            panel.setAttribute('aria-label', '擦除模式');
            dialog.append(panel);
            const anchor = anchoredParameterPanel(panel, trigger, 126);
            const modes = [
                ['plain', '橡皮擦', 'eraser', '擦除画笔笔迹或删除标注'],
                ['remove', '智能擦除', 'smartErase', '涂抹要移除的内容，生成时补全背景']
            ];
            const sync = () => {
                for (const button of panel.children) {
                    const selected = button.dataset.eraserMode === s.eraserMode;
                    button.setAttribute('aria-pressed', String(selected));
                    if (selected) {
                        trigger.querySelector('svg').innerHTML = button.querySelector('svg').innerHTML;
                        const name = button.getAttribute('aria-label');
                        trigger.querySelector('span').textContent = name;
                        trigger.title = name + ' (E) · 选择擦除模式';
                        trigger.setAttribute('aria-label', name);
                    }
                }
            };
            for (const [mode, name, icon, description] of modes) {
                const button = element('button', '');
                button.type = 'button';
                button.dataset.eraserMode = mode;
                button.title = name + ' · ' + description;
                button.setAttribute('aria-label', name);
                button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + global.ImageEditorPanel.getIconMarkup(icon) + '</svg>';
                button.onclick = () => {
                    if (s.busy || s.drag) return;
                    s.eraserMode = mode;
                    api.setTool(s, 'eraser');
                    sync();
                    panel.hidePopover();
                };
                panel.append(button);
            }
            trigger.setAttribute('aria-controls', panel.id);
            trigger.setAttribute('aria-expanded', 'false');
            trigger.addEventListener('click', event => {
                event.stopPropagation();
                if (s.busy || s.drag) return;
                api.setTool(s, 'eraser');
                anchor.position();
                if (panel.togglePopover()) panel.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
            });
            panel.addEventListener('keydown', event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    panel.hidePopover();
                    trigger.focus({ preventScroll: true });
                }
                event.stopPropagation();
            });
            panel.addEventListener('toggle', () => {
                trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open')));
                anchor.reposition();
            });
            sync();
            colorPanels.push({
                close() { if (panel.matches(':popover-open')) panel.hidePopover(); },
                reposition: anchor.reposition,
                destroy: anchor.destroy
            });
        }
        const repositionPanels = () => [...parameterPanels, ...colorPanels].forEach(({ reposition }) => reposition());
        const adaptiveToolbar = global.ImageAnnotationTools.mountAdaptiveToolbar({ container: visual, toolbar: tools, parameterPanels, repositionPanels, previousToolbarWidth });
        dialog.addEventListener('change', event => {
            if (event.target.matches('[data-crop-ratio]')) adaptiveToolbar.refresh(true);
        });
        s.refreshToolbarSize=adaptiveToolbar.refresh;
        s.smartToolbarDestroy = () => {
            s.smartShortcutHelp?.destroy();
            s.smartViewDestroy?.();
            s.restoreViewportControls?.();
            adaptiveToolbar.destroy();
            s.generationOptions?.destroy();
            parameterPanels.forEach(({ close, destroy }) => { close(); destroy(); });
            colorPanels.forEach(({ destroy }) => destroy());
        };
        dialog.addEventListener('close', s.smartToolbarDestroy, { once: true });
        let previousTool = s.tool, previousSelection = Boolean(s.selection), transition;
        s.toolParameterBindings.push(() => {
            updateDrawing();
            const selectionChanged = previousSelection !== Boolean(s.selection);
            previousSelection = Boolean(s.selection);
            if (previousTool === s.tool && !selectionChanged) return;
            previousTool = s.tool;
            dialog.dataset.annotationTool = s.tool;
            parameterPanels.forEach(({ close }) => close());
            colorPanels.forEach(({ close }) => close());
            adaptiveToolbar.refresh(true);
            transition?.cancel();
            if (!global.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                transition = options.animate([
                    { opacity: 0, transform: 'translateX(-6px)' },
                    { opacity: 1, transform: 'translateX(0)' }
                ], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
            }
        });
        global.ImageAnnotationTools.refresh(s);
    }
    function configureInputResult(s, api, { header, main, tools, viewActions, group, submit }) {
        s.dialog.classList.add('ile-input-slot');
        const confirm = s.dialog.querySelector('[data-action=confirm]');
        confirm.textContent = s.options.applyLabel;
        confirm.hidden = false;
        header.querySelector('[data-action=close]').before(confirm);
        submit.textContent = '生成';

        const preview = document.createElement('img');
        preview.className = 'image-smart-edit-input-result';
        preview.alt = 'AI 编辑结果';
        preview.hidden = true;
        main.append(preview);

        const feedback = document.createElement('div');
        feedback.className = 'image-smart-edit-input-feedback';
        feedback.innerHTML = '<span role="status" aria-live="polite"></span><button type="button" hidden>重试生成</button><button type="button" hidden>查看 AI 结果</button>';
        submit.parentElement.before(feedback);
        const [message, retryButton, toggle] = feedback.children;
        let result, retry, pending = false, viewing = false;
        function update(text, { error = false, retry: retryAction = null } = {}) {
            message.textContent = text;
            message.classList.toggle('is-error', error);
            retry = retryAction;
            retryButton.hidden = !retry;
        }
        function setView(active) {
            viewing = active;
            preview.hidden = !active;
            toggle.textContent = active ? '返回编辑' : '查看 AI 结果';
            for (const element of [s.stage, tools, viewActions, group]) element.inert = active;
            if (active) s.generationOptions?.close();
            s.dialog.classList.toggle('is-viewing-input-result', active);
            api.refresh(s);
        }
        function loadPreview() {
            const display = global.SystemImageDisplay;
            const source = display?.project(result.imageId, result.url);
            const size = Math.max(main.clientWidth, main.clientHeight);
            preview.src = source ? display.resolve(source, { purpose: 'viewer', width: size, dpr: Math.min(global.devicePixelRatio || 1, 2) }) : result.url;
        }
        preview.onerror = () => {
            if (preview.getAttribute('src') !== result.url) preview.src = result.url;
            else if (!pending) update('结果预览加载失败，可重新打开预览。', { error: true, retry });
        };
        toggle.onclick = () => {
            if (s.busy || pending) return;
            setView(!viewing);
            if (viewing && !preview.naturalWidth) loadPreview();
        };
        retryButton.onclick = async () => {
            if (s.busy || pending || !retry) return;
            const retryAction = retry;
            try { await retryAction(); }
            catch (error) { update(error.message, { error: true, retry: retryAction }); }
        };
        s.toolParameterBindings.push(() => {
            toggle.disabled = s.busy || pending;
            retryButton.disabled = s.busy || pending;
        });
        s.inputResult = {
            get viewing() { return viewing; },
            blocksGeneration: () => pending || viewing,
            setPending(value) { pending = value; api.refresh(s); },
            back() { setView(false); toggle.focus(); },
            update,
            show(item) {
                result = { ...item, url: '/api/images/' + encodeURIComponent(item.imageId) + '/file' };
                toggle.hidden = false;
                update('AI 结果已生成');
                const isTyping = s.dialog.contains(document.activeElement) &&
                    document.activeElement.matches('input,textarea,[contenteditable=true]');
                if (!s.busy && !s.drag && !s.crop && !isTyping && !s.smartTextSession) {
                    setView(true);
                    toggle.focus({ preventScroll: true });
                }
                loadPreview();
            },
            async read() {
                const selected = result;
                const response = await fetch(selected.url, { credentials: 'same-origin' });
                if (!response.ok) throw Error('AI 结果原图读取失败，请重试');
                const dataUrl = await global.ImageBlobUtils.imageBlobToDataUrl(await response.blob());
                return [dataUrl, { resultImageId: selected.imageId, resultProjectId: selected.projectId, cropSourceDataUrl: selected.url }];
            }
        };
        if (s.options.modelLoadError || !s.options.models.length) {
            update(s.options.modelLoadError || '暂无可用的智能编辑模型，手动编辑仍可保存。', { error: true });
        }
    }
    // Re-home the existing controls; drawing, history, masks and submission stay in the editor.
    function configure(s, api) {
        const dialog = s.dialog, q = selector => dialog.querySelector(selector);
        const element = (tag, className) => Object.assign(document.createElement(tag), { className });
        dialog.classList.add('image-upscale-dialog');
        const shell = element('div', 'image-upscale-shell'), body = element('div', 'image-upscale-body');
        const visual = element('div', 'image-smart-edit-visual'), tools = element('div', 'image-smart-edit-tools');
        const header = q('header'), toolbar = q('.ile-toolbar'), options = q('.ile-options'), main = q('main'), dock = q('footer');
        header.classList.add('image-upscale-header');
        tools.append(toolbar, options);
        const viewActions = element('div', 'image-smart-edit-view-actions');
        viewActions.setAttribute('role', 'group'); viewActions.setAttribute('aria-label', '画布视图');
        for (const action of ['fit', 'actual']) viewActions.append(q(`[data-action=${action}]`));
        const help = q('[data-action=help]'); help.classList.add('image-smart-edit-help-trigger');
        q('[data-action=close]').before(help);
        visual.append(tools, main);
        configureViewActions(s, main, viewActions);
        main.classList.add('image-upscale-preview');
        dock.classList.add('image-upscale-controls', 'image-smart-edit-controls');
        dock.setAttribute('aria-label', '智能编辑设置');
        const form = q('.ile-generation'), prompt = q('[data-prompt]'), params = q('.ile-generation-params');
        const group = element('div', 'image-smart-edit-prompt'), field = element('div', 'image-smart-edit-input'), label = document.createElement('label');
        prompt.id = 'imageSmartEditPrompt'; prompt.rows = 5; label.htmlFor = prompt.id; label.textContent = '修改要求';
        field.append(prompt, q('[data-marker-prompts]')); group.append(label, field); form.prepend(group);
        const submit = q('[data-workspace=generate]'), submitRow = submit.parentElement;
        submit.dataset.submit = ''; submitRow.classList.add('image-upscale-footer', 'image-smart-edit-submit');
        submitRow.prepend(q('[data-status]'));
        params.hidden = true; form.insertBefore(params, submitRow);
        const rangeHint = q('[data-generation-hint]'); rangeHint.classList.add('image-smart-edit-range-hint'); group.append(rangeHint);
        body.append(visual, dock); shell.append(header, body); dialog.prepend(shell);
        configureToolbar(s, api, visual, tools);
        dialog.dataset.outputFixed = String(s.options.generationPolicy?.mode === 'fixed');
        const read = () => ({ model: q('[data-model]').value, imageSize: q('[data-resolution]').value, aspectRatio: q('[data-ratio]').value });
        const client = global.ImageCreditClient;
        const generate = s.options.onGenerate;
        const localQuote = generate && client && s.options.modelQuoteEnabled !== false && !s.options.onReferenceCountChange;
        let updateQuote;
        if (localQuote) {
            const label = element('output', 'image-smart-edit-credit');
            label.setAttribute('aria-live', 'polite');
            submit.before(label);
            const resolveOutput = value => s.options.resolveGenerationOutput?.(value, s.doc) || value;
            const input = (value, referenceImageCount) => ({
                ...resolveOutput(value), hasImages: true, referenceImageCount, appId: 'smart_edit'
            });
            let key = '', displayedQuote;
            const show = quote => {
                displayedQuote = quote;
                label.textContent = `预计消耗 ✦ ${global.GenerateOptionsControls.formatCredits(quote.totalCredits)}`;
            };
            updateQuote = () => {
                const settings = read();
                if (!settings.model || !settings.imageSize || s.closed) return;
                const request = input(settings, 1 + global.ReferencePreparation.smartEditInputState(s.doc).auxiliaryCount);
                const nextKey = JSON.stringify(request);
                if (key === nextKey) return;
                key = nextKey;
                displayedQuote = null;
                label.textContent = '正在获取报价…';
                void client.estimate(request).then(quote => {
                    if (!s.closed && key === nextKey) show(quote);
                }).catch(error => {
                    if (!s.closed && key === nextKey) label.textContent = error.message || '报价暂不可用';
                });
            };
            s.options.onGenerate = async payload => {
                const request = input({ model: payload.model, imageSize: payload.imageSize, aspectRatio: payload.aspectRatio },
                    client.referenceCount(payload));
                try {
                    const quote = await client.confirm(request, displayedQuote);
                    show(quote);
                    return await generate({ ...payload, quoteId: quote.quoteId });
                } catch (error) {
                    if (error.quote) {
                        client.changed(request, error.quote);
                        show(error.quote);
                    }
                    throw error;
                }
            };
        }
        s.generationOptions = global.GenerateOptionsControls.createGenerationOptions({
            dialog, host: params, read,
            canOpen: () => !s.busy && !s.closed && !s.inputResult?.viewing && s.options.generationPolicy?.mode !== 'fixed',
            catalog: () => (s.options.models || []).map(global.ImageModelOptions.modelOption),
            resolve: current => {
                const model = (s.options.models || []).find(model => model.key === current.model);
                return { model, sizes: model?.imageSizes || [], ratios: model?.aspectRatios || ['auto'] };
            },
            apply(name, value) {
                const key = { model: 'model', imageSize: 'resolution', aspectRatio: 'ratio' }[name];
                if (!key) return;
                const input = q(`[data-${key}]`);
                if (!Array.from(input.options).some(option => option.value === value)) return;
                input.value = value; input.dispatchEvent(new Event('change', { bubbles: true }));
                api.refresh(s);
                s.options.onGenerationSettingsChange?.(read());
            },
            subscribe(refresh) {
                const change = () => { refresh(); updateQuote?.(); };
                params.addEventListener('change', change);
                return () => params.removeEventListener('change', change);
            }
        });
        s.toolParameterBindings.push(() => {
            s.generationOptions.refresh();
            s.workspace?.updateReferenceQuote?.();
            updateQuote?.();
        });
        if (s.options.inputSlot) configureInputResult(s, api, { header, main, tools, viewActions, group, submit });
        s.smartShortcutHelp = shortcutHelp(s);
    }
    function configureReference(s, api, previousToolbarWidth) {
        if (s.smartToolbarDestroy) return;
        const dialog = s.dialog;
        dialog.classList.add('ile-reference-tools');
        dialog.setAttribute('aria-label', '参考图片编辑');
        const tools = document.createElement('div'); tools.className = 'image-smart-edit-tools';
        dialog.prepend(tools);
        configureToolbar(s, api, dialog, tools, previousToolbarWidth);
        const viewActions = document.createElement('div'); viewActions.className = 'image-smart-edit-view-actions';
        viewActions.setAttribute('role', 'group'); viewActions.setAttribute('aria-label', '画布视图');
        for (const action of ['fit', 'actual']) viewActions.append(dialog.querySelector(`[data-action=${action}]`));
        const help = dialog.querySelector('[data-action=help]');
        help.textContent = '快捷键'; help.style.removeProperty('order');
        help.classList.add('image-smart-edit-help-trigger');
        const viewer = dialog.closest('.prompt-reference-viewer');
        const closeButton = viewer?.querySelector('[data-viewer-close]');
        if (closeButton) {
            closeButton.before(help); s.shortcutTrigger = help;
            help.addEventListener('click', () => s.smartShortcutHelp.open());
        } else {
            const header = dialog.querySelector('header'), editorClose = header.querySelector('[data-action=close]');
            if (editorClose) editorClose.before(help); else header.append(help);
        }
        if (s.options.cropOnly) tools.append(viewActions);
        else configureViewActions(s, dialog.querySelector('main'), viewActions);
        // Keep the host's zoom controls and listeners; return them before switching images.
        const viewportControls = viewer?.querySelector('.prompt-reference-viewer__viewport-controls');
        if (viewportControls) {
            const parent = viewportControls.parentElement, next = viewportControls.nextSibling;
            viewActions.prepend(viewportControls);
            s.restoreViewportControls = () => {
                parent.insertBefore(viewportControls, next); s.shortcutTrigger?.remove();
                s.shortcutTrigger = null; s.restoreViewportControls = null;
            };
        }
        s.smartShortcutHelp = shortcutHelp(s);
        global.ImageAnnotationTools.refresh(s);
    }
    async function open({ imageId = '', imageUrl = '', workspace } = {}) {
        if (!workspace) return global.LocalEditPanel.open({ imageId, url: imageUrl, toolProfile: 'smart-edit', action: 'smart_edit', forceNew: true, allowApply: false });
        const requests = new AbortController();
        let state = null, closed = false, serial = 0, current = { imageId, imageUrl }, output = workspace.generationSettings ? { model: workspace.generationSettings.model, resolution: workspace.generationSettings.imageSize, ratio: workspace.generationSettings.aspectRatio } : null;
        const holder = document.createElement('div');
        const loading = document.createElement('div');
        loading.innerHTML = '<div class="image-upscale-shell"><section class="image-upscale-controls">正在加载智能编辑…</section></div>';
        workspace.mount(loading);
        function remember() {
            if (state && !state.closed && !state.busy) {
                state.workspace.syncGeneration();
                workspace.rememberSmart?.(current.imageUrl, global.ImageLayerEditor.captureDraft(state));
            }
        }
        function dispose() {
            if (closed) return;
            closed = true; serial++; requests.abort(); remember();
            global.ImageLayerEditor.disposeReference(state);
        }
        loading.addEventListener('close', dispose, { once: true });
        const response = await fetch('/api/local-edits/models?operation=smart_edit', { signal: requests.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw Error(data.error || '智能编辑模型加载失败');
        if (closed) return;
        const catalog = workspace.filterModels?.(data.models || []) || data.models || [];
        const sourceRatio = global.PhotoshopSmartRatio;
        const models = sourceRatio?.models(catalog, workspace.generationPolicy) || catalog;
        const outputForSource = (value, doc) => sourceRatio?.resolve(value, catalog, doc.width, doc.height) || value;
        if (sourceRatio && output && workspace.generationPolicy?.mode !== 'fixed') output.ratio = 'auto';
        const capture = s => Object.fromEntries(['model', 'resolution', 'ratio'].map(key => [key, s.dialog.querySelector(`[data-${key}]`).value]));
        function restore(s, values) {
            for (const key of ['model', 'resolution', 'ratio']) {
                const input = s.dialog.querySelector(`[data-${key}]`);
                if (Array.from(input.options).some(option => option.value === values[key])) input.value = values[key];
                input.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        async function mount(image) {
            const version = ++serial;
            remember();
            if (state) output = capture(state);
            const previous = state;
            previous?.generationOptions?.close();
            if (previous) previous.dialog.inert = true;
            workspace.setPreparing(true);
            let referenceImageCount = 1;
            const quote = () => {
                if (!state || closed || version !== serial) return;
                const v = capture(state);
                workspace.updateOutput(outputForSource({ model: v.model, imageSize: v.resolution, aspectRatio: v.ratio, referenceImageCount }, state.doc));
            };
            try {
                const next = await global.ImageLayerEditor.open({ container: holder, isHostSnapshot: workspace.isHostSnapshot, url: image.imageUrl, sourceImageId: image.imageId, sourceImage:workspace.inputImage?.(),
                    draft: workspace.smartDocument?.(image.imageUrl), models, toolProfile: 'smart-edit', generationPolicy: workspace.generationPolicy,
                    sourceOnCanvas: workspace.sourceOnCanvas, navigateCanvas: workspace.navigateCanvas,
                    onCanvasSourceChange: workspace.onCanvasSourceChange,
                    onPreparing: value => { if (!closed && version === serial) workspace.setPreparing(value); },
                    onGenerate: payload => workspace.smartEdit(outputForSource(payload, next.doc)),
                    onReferenceCountChange: count => { referenceImageCount = count; quote(); },
                    onGenerationSettingsChange: quote });
                if (closed || version !== serial) { global.ImageLayerEditor.disposeReference(next); return; }
                state = next; current = { ...image };
                const node = next.dialog, q = selector => node.querySelector(selector);
                q('[data-submit]').textContent = '生成';
                if (workspace.inline) {
                    node.classList.add('ile-canvas-inline');
                    node.classList.toggle('ile-canvas-source-overlay', Boolean(next.options.sourceOnCanvas));
                    const visual = q('.image-smart-edit-visual'), tools = q('.image-smart-edit-tools');
                    visual.append(tools);
                    // Keep the original adaptive toolbar, contextual parameters and animations intact.
                    q('[data-prompt]').rows = 1;
                    q('[data-prompt]').placeholder = '描述你想如何调整图片';
                }
                node.addEventListener('close', dispose, { once: true });
                workspace.mount(node);
                global.ImageLayerEditor.disposeReference(previous);
                if (output && (workspace.generationSettings || !workspace.smartDocument?.(image.imageUrl))) restore(next, output);
                next.workspace.syncGeneration(); next.generationOptions?.refresh();
                quote(); global.ImageLayerEditor.fitReferenceViewport(next);
            } finally { if (!closed && version === serial) workspace.setPreparing(false); }
        }
        workspace.hasUnsavedChanges = () => Boolean(state?.dirty);
        workspace.replaceSource = image => { void mount(image).catch(error => {
            if (!closed) { loading.querySelector('.image-upscale-controls').textContent = error.message || '图片加载失败'; workspace.mount(loading); }
        }); };
        workspace.centerCanvas = () => global.ImageLayerEditor.fitReferenceViewport(state);
        await mount(current);
    }
    global.ImageSmartEdit = { configure, configureReference, open };
})(window);
