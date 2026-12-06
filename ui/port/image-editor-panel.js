(function() {
    const INLINE_EDITOR_SRC = 'crop-editor-standalone.html?mode=embedded&v=unified-crop-20260925';
    const DEFAULT_CROP_FILL_COLOR = '#ff0000';
    const DEFAULT_EDITOR_MARK_COLOR = '#ef4444';
    const ASPECT_RATIOS = ['auto', '1:1', '4:5', '5:4', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '1:8', '8:1', '9:21', '21:9'];
    const CROP_RATIO_PRESETS = ['free', ...ASPECT_RATIOS.filter(ratio => ratio !== 'auto')];
    const CROP_BACKGROUND_PRESETS = [
        { value: '#ff0000', label: '纯红' },
        { value: '#0000ff', label: '纯蓝' },
        { value: '#00ff00', label: '纯绿' },
        { value: '#ffffff', label: '白色' },
        { value: '#808080', label: '灰色' },
        { value: '#000000', label: '黑色' }
    ];
    const EDITOR_TOOLS = ['select', 'pan', 'zoom', 'extend', 'brush', 'eraser', 'text', 'arrow', 'number', 'mark', 'ellipse'];
    // Hosted (crop / annotate) shapes mirror the mask editor: rectangle and circle only.
    const HOST_SHAPE_TOOLS = ['mark', 'ellipse'];
    // Every per-tool parameter belongs in one place: the header row. Colour, size and
    // opacity used to sit here while the outline pair stayed in a 样式 submenu, which
    // split the arrow's parameters across two levels; the outline now lives here too.
    const HOST_QUICK_CONTROLS = new Set(['color', 'width', 'opacity', 'outline-color', 'outline-width']);
    // Every tool whose opacity the header exposes accepts the 1…9 / 0 digit shortcuts.
    // Mirrors OPACITY_TOOLS in public/crop-editor-standalone.html.
    const OPACITY_DIGIT_TOOLS = ['brush', 'eraser', 'text', 'arrow', 'number', 'mark', 'ellipse'];
    const EDITOR_TOOL_ICONS = {
        zoom: '<circle cx="10" cy="10" r="6.5"></circle><path d="m15 15 6 6M7 10h6m-3-3v6"></path>',
        select: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"></path>',
        pan: '<path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0"></path><path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2"></path><path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8"></path><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"></path>',
        extend: '<path d="M6 2v14a2 2 0 0 0 2 2h14"></path><path d="M18 22V8a2 2 0 0 0-2-2H2"></path>',
        brush: '<path d="m10 14 8-10c1.8-2.2 4.2.1 2.2 2.2L13 16Z" fill="currentColor"></path><path d="M11 14c-2.5-1.5-5 0-5 3.1 0 1.5-1.2 2.5-3 3 4.5 1.1 9.3.1 9.3-3.1 0-1.3-.5-2.2-1.3-3Z"></path>',
        eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"></path><path d="M22 21H7"></path><path d="m5 11 9 9"></path>',
        smartErase: '<path d="m5.1 16.3 10-10a1.4 1.4 0 0 1 2 0l4 4a1.4 1.4 0 0 1 0 2l-8.5 8.5H9.5l-4.4-4.5Z" stroke-width="1.6"/><path d="m9.3 12.1 6 6M16 21h1.8m2.6 0h.6" stroke-width="1.6"/><path d="m7.2 1 1.1 2.1 2.3.5-1.7 1.6.2 2.3-2.1-1.1-2.1.9.5-2.2L3.9 3.3l2.3-.2ZM2.7 6.7l.8 1.4 1.5.3-1.1 1.1.1 1.5-1.4-.7-1.4.6.3-1.5-1-1.2 1.5-.1Z" fill="currentColor" stroke="none"/>',
        bucket: '<path d="m8 3 10 10-7 7a2 2 0 0 1-3 0l-5-5a2 2 0 0 1 0-3l7-7M4 13h14M7 2v7"></path><path d="M20 15s-2 3-2 4a2 2 0 0 0 4 0c0-1-2-4-2-4Z" fill="currentColor"></path>',
        eyedropper: '<path d="m14 5 5 5M13 6l4-4a2.1 2.1 0 0 1 3 3l-4 4M14 7 4 17l-1 4 4-1L17 10M5 16l3 3"></path>',
        text: '<path d="M4 7V4h16v3"></path><path d="M9 20h6"></path><path d="M12 4v16"></path>',
        arrow: '<path d="M4 20 19 5M11 5h8v8" stroke-width="2.2"></path>',
        number: '<circle cx="12" cy="12" r="8"></circle><path d="M10 9.8 12 8v8"></path>',
        mark: '<rect x="3.5" y="5" width="17" height="14" rx=".5"></rect><rect x="7" y="8.5" width="10" height="7" fill="currentColor" opacity=".15" stroke="none"></rect>',
        ellipse: '<circle cx="12" cy="12" r="8.5"></circle>'
    };

    const TOOL_HINTS = {
        select: '拖动标注调整位置；方向键微调，Delete 删除选中标注',
        pan: '拖动画面查看细节；按住空格可临时使用抓手',
        zoom: '单击放大，Alt 单击缩小；Ctrl/⌘ + 0 适屏，Ctrl/⌘ + 1 查看实际像素',
        extend: '向内裁切，向外扩展；Alt 中心对称，Shift 保持比例，Ctrl/⌘ 暂停吸附；Enter 完成',
        mark: 'Alt 从中心绘制；Shift 约束正方形；在提示词中说明修改要求',
        ellipse: 'Alt 从中心绘制；Shift 约束正圆；在提示词中说明修改要求',
        number: '点击放置连续编号；在提示词中用“①、②”对应说明',
        arrow: '拖出箭头指向对象；Shift 约束方向；Alt 从中心绘制',
        brush: 'X 切换橡皮擦；[ ] 调笔刷大小；数字键调不透明度；Alt + 右键横拖调大小、纵拖调不透明度',
        eraser: 'X 切换画笔；只擦除笔迹；文字、箭头和区域框请选中后按 Delete',
        text: '点击添加简短标签；完整修改要求写在提示词框'
    };
    const TOOL_KEYS = { select: 'V', pan: 'H', zoom: 'Z', extend: 'C', brush: 'B', eraser: 'E', text: 'T', mark: 'U', ellipse: 'Shift+U', arrow: 'Shift+U / A', number: 'N' };
    // Session drafts hold editable geometry only, never another copy of source pixels.
    const drafts = new Map();
    const DRAFT_LIMIT = 8;
    const ACTION_ICONS = {
        fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3"></path><path d="M16 3h3a2 2 0 0 1 2 2v3"></path><path d="M8 21H5a2 2 0 0 1-2-2v-3"></path><path d="M16 21h3a2 2 0 0 0 2-2v-3"></path><path d="M8 12h8"></path>',
        reset: '<path d="M3 12a9 9 0 0 1 15.36-6.36"></path><path d="M18 3v6h-6"></path><path d="M21 12a9 9 0 0 1-15.36 6.36"></path><path d="M6 21v-6h6"></path>',
        undo: '<path d="M9 14 4 9l5-5"></path><path d="M4 9h10a6 6 0 0 1 0 12h-4"></path>',
        redo: '<path d="m15 14 5-5-5-5"></path><path d="M20 9H10a6 6 0 0 0 0 12h4"></path>'
    };

    const state = {
        root: null,
        isOpen: false,
        sourceImage: '',
        sourceImageId: '',
        sourceNodeId: '',
        sourceProjectId: '',
        originView: 'list',
        preparedDataUrl: '',
        initialCropState: null,
        onConfirm: null,
        onGenerate: null,
        onCancel: null,
        allowApply: true,
        allowGenerate: true,
        title: '图片标记',
        subtitle: '标明位置，在提示词中说明修改要求',
        applyLabel: '作为参考图',
        applyHint: '完成后回到提示词框继续描述修改要求',
        activeEditTool: 'mark',
        colorPicker: null,
        helpOpen: false,
        annotationsVisible: true,
        viewportScale: 1,
        latestCropState: null,
        draftKey: '',
        restoredDraft: false,
        previousFocus: null,
        inertElements: [],
        loadingError: '',
        editorBrushColor: '#ef4444',
        editorBrushWidth: 200,
        editorBrushWidthMin: 1,
        editorBrushWidthMax: 500,
        editorBrushOpacity: 1,
        editorOutlineColor: '#ffffff',
        editorOutlineWidth: 4,
        editorFillColor: DEFAULT_CROP_FILL_COLOR,
        editorFillPreset: DEFAULT_CROP_FILL_COLOR,
        editorCropRatio: 'free',
        editorCropRatioMode: 'preset',
        editorCustomRatioW: 3,
        editorCustomRatioH: 2,
        editorSelectedType: '',
        editorSelectedId: '',
        editorCanUndo: false,
        editorCanRedo: false,
        editorHasCrop: false,
        editorHasOutpaint: false,
        editorHasMarks: false,
        isApplying: false,
        isGenerating: false,
        isCommitting: false,
        generationError: '',
        generationTargets: { imageModels: [], aiApps: [], workflows: [] },
        selectedGenerationTarget: null,
        generationTargetTab: 'imageModels',
        generationTargetsLoading: false,
        generationTargetMenuOpen: false,
        generationParamsLoading: false,
        generationParamsMenuOpen: false,
        generationImageSizes: ['2K'],
        generationAspectRatios: ['auto'],
        generationImageSize: '2K',
        generationAspectRatio: 'auto',
        customDialogOpen: false,
        confirmed: false,
        previousOverflow: '',
        loadToken: 0
    };

    const inlineEditor = {
        iframe: null,
        ready: false,
        imageWidth: 0,
        imageHeight: 0,
        imageLoaded: false,
        loadRequested: false,
        canUndo: false,
        canRedo: false,
        hasCrop: false,
        hasMarks: false,
        requestSeq: 0,
        pending: new Map(),
        loadTimers: []
    };

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeAttr(value) {
        return escapeHtml(value);
    }

    function initialBrushWidth(options = {}) {
        const saved = window.BrowserStorage?.local.getItem('localEditBrushSize');
        const value = Number(options.brushWidth ?? saved);
        return Number.isFinite(value) && value > 0 ? Math.max(1, Math.min(500, Math.round(value))) : 200;
    }

    function readEditorPreference(key, fallback) {
        try {
            return localStorage.getItem(key) || fallback;
        } catch (_) {
            return fallback;
        }
    }

    // The brush keeps one set of preferences across sessions: colour, size and opacity.
    function initialBrushOpacity(options = {}) {
        const requested = options.brushOpacity !== undefined ? Number(options.brushOpacity) : NaN;
        const value = Number.isFinite(requested) ? requested : Number(readEditorPreference('imageEditorBrushOpacity', 1));
        return Math.max(0.01, Math.min(1, Number.isFinite(value) && value > 0 ? value : 1));
    }

    function writeEditorPreference(key, value) {
        try {
            localStorage.setItem(key, String(value || ''));
        } catch (_) {}
    }

    function notifyUser(message, type = 'info') {
        if (typeof window.notify === 'function') {
            window.notify(message, type);
            return;
        }
        if (type === 'error') console.error(message);
        else console.info(message);
    }

    function normalizeHexColor(color, fallback = '#ffffff') {
        const value = typeof color === 'string' ? color.trim().toLowerCase() : '';
        const short = value.match(/^#([0-9a-f]{3})$/);
        if (short) return '#' + short[1].split('').map(char => char + char).join('');
        if (/^#[0-9a-f]{6}$/.test(value)) return value;
        return fallback;
    }

    function normalizeInlineFillColor(color) {
        const value = typeof color === 'string' ? color.trim() : '';
        if (!value || value === 'transparent') return value || '#ffffff';
        return value;
    }

    function colorToHsv(hex) {
        const channels = normalizeHexColor(hex).slice(1).match(/../g).map(value => parseInt(value, 16) / 255);
        const [r, g, b] = channels, max = Math.max(...channels), min = Math.min(...channels), delta = max - min;
        const h = !delta ? 0 : (max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60;
        return { h: (h + 360) % 360, s: max ? delta / max : 0, v: max };
    }

    function hsvToColor({ h, s, v }) {
        const channel = n => {
            const k = (n + h / 60) % 6;
            return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0');
        };
        return `#${channel(5)}${channel(3)}${channel(1)}`;
    }

    function renderColorControl(id, color, label, extra = '') {
        return `<span class="iep-color-control" ${extra}><input type="hidden" id="${id}" value="${escapeAttr(color)}"><button type="button" class="iep-color-trigger" data-iep-color-trigger="${id}" aria-label="${label}" aria-haspopup="dialog" aria-expanded="false" title="${label}" ${inlineEditor.imageLoaded ? '' : 'disabled'}><span data-iep-color-swatch style="background:${escapeAttr(color)}"></span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg></button></span>`;
    }

    const ANNOTATION_COLORS = [['#000000','黑色'],['#6b7280','灰色'],['#92400e','棕色'],['#ef4444','红色'],['#f97316','橙色'],['#f59e0b','黄色'],['#16a34a','绿色'],['#0d9488','青绿色'],['#06b6d4','青色'],['#2563eb','蓝色'],['#4f46e5','靛蓝色'],['#9333ea','紫色'],['#db2777','粉色']];

    function renderColorPicker() {
        return `<div class="iep-color-picker" data-iep-color-picker hidden role="dialog" aria-label="颜色选择器">
            <div class="iep-color-picker-head"><strong data-iep-color-title>标记颜色</strong><button type="button" data-iep-color-close aria-label="关闭颜色选择器">×</button></div>
            <div class="iep-palette" role="group" aria-label="预设颜色"><button type="button" class="iep-custom-color" data-iep-color-custom aria-label="自定义颜色" title="自定义颜色"></button>${ANNOTATION_COLORS.map(([color,label]) => `<button type="button" data-iep-picker-color="${color}" style="--iep-swatch:${color}" aria-label="${label}" title="${label}" aria-pressed="false"></button>`).join('')}</div>
            <div data-iep-color-advanced>
            <div class="iep-color-plane" data-iep-color-plane role="slider" tabindex="0" aria-label="饱和度与明度，左右调整饱和度，上下调整明度" aria-valuemin="0" aria-valuemax="100"><span data-iep-color-point></span></div>
            <label class="iep-hue-row"><span>色相</span><input type="range" min="0" max="359" step="1" value="0" data-iep-color-hue aria-label="色相"></label>
            <div class="iep-color-values"><label>HEX<input type="text" data-iep-color-hex maxlength="7" spellcheck="false" aria-label="十六进制颜色"></label><label>饱和度<input type="number" min="0" max="100" data-iep-color-saturation aria-label="颜色饱和度百分比"></label><label>明度<input type="number" min="0" max="100" data-iep-color-brightness aria-label="颜色明度百分比"></label></div>
        </div></div>`;
    }

    function syncColorPicker() {
        const picker = state.colorPicker, root = state.root;
        if (!picker || !root) return;
        const color = hsvToColor(picker), plane = root.querySelector('[data-iep-color-plane]');
        root.querySelectorAll('[data-iep-picker-color]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.iepPickerColor === color)));
        plane.style.setProperty('--iep-hue', hsvToColor({ h: picker.h, s: 1, v: 1 }));
        plane.setAttribute('aria-valuenow', Math.round(picker.s * 100));
        plane.setAttribute('aria-valuetext', `饱和度 ${Math.round(picker.s * 100)}%，明度 ${Math.round(picker.v * 100)}%`);
        const point = root.querySelector('[data-iep-color-point]');
        point.style.left = `${picker.s * 100}%`; point.style.top = `${(1 - picker.v) * 100}%`;
        const values = { '[data-iep-color-hue]': Math.round(picker.h), '[data-iep-color-hex]': color.toUpperCase(), '[data-iep-color-saturation]': Math.round(picker.s * 100), '[data-iep-color-brightness]': Math.round(picker.v * 100) };
        for (const [selector, value] of Object.entries(values)) {
            const input = root.querySelector(selector);
            if (input && input !== document.activeElement) input.value = value;
        }
    }

    function applyPickerColor() {
        const picker = state.colorPicker;
        if (!picker) return;
        const property = { iwBrushColor: 'color', iwOutlineColor: 'outlineColor', iwFillColor: 'fillColor' }[picker.target];
        if (property === 'fillColor') state.editorFillPreset = 'custom';
        setInlineBrushOptions({ [property]: hsvToColor(picker) });
    }

    function closeColorPicker(restoreFocus = false) {
        const picker = state.colorPicker;
        state.colorPicker = null;
        const panel = state.root?.querySelector('[data-iep-color-picker]');
        if (panel) panel.hidden = true;
        state.root?.querySelectorAll('[data-iep-color-trigger]').forEach(button => button.setAttribute('aria-expanded', 'false'));
        if (restoreFocus && picker) (picker.anchor || state.root?.querySelector(`[data-iep-color-trigger="${picker.target}"]`))?.focus();
    }

    function openColorPicker(trigger) {
        const target = trigger.dataset.iepColorTrigger;
        if (state.colorPicker?.target === target) { closeColorPicker(true); return; }
        const input = state.root.querySelector(`#${target}`);
        const anchor = trigger.closest('details')?.querySelector('summary') || trigger;
        closeHostedPopovers();
        state.colorPicker = { target, anchor, ...colorToHsv(input.value) };
        closeTopbarSelectMenus();
        const panel = state.root.querySelector('[data-iep-color-picker]');
        panel.hidden = false;
        panel.querySelector('[data-iep-color-advanced]').hidden = Boolean(state.hostOptions);
        state.root.querySelector('[data-iep-color-title]').textContent = trigger.getAttribute('aria-label');
        trigger.setAttribute('aria-expanded', 'true');
        syncColorPicker();
        syncGenerationPopoverPositions();
        (state.hostOptions ? panel.querySelector('[data-iep-picker-color][aria-pressed=true]') || panel.querySelector('[data-iep-color-custom]') : panel.querySelector('[data-iep-color-hex]')).focus();
    }

    function getCropOptionTextColor(hex) {
        const color = normalizeHexColor(hex, '#ffffff');
        const red = parseInt(color.slice(1, 3), 16);
        const green = parseInt(color.slice(3, 5), 16);
        const blue = parseInt(color.slice(5, 7), 16);
        const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
        return luminance > 0.56 ? '#111827' : '#ffffff';
    }

    function getCropFillPresetValue(color) {
        const normalized = normalizeHexColor(normalizeInlineFillColor(color), '#ffffff');
        return CROP_BACKGROUND_PRESETS.some(option => option.value === normalized) ? normalized : 'custom';
    }

    function getSelectedCropFillPresetValue(color = state.editorFillColor) {
        if (state.editorFillPreset === 'custom') return 'custom';
        return getCropFillPresetValue(color);
    }

    function getCropFillPresetLabel(value) {
        if (value === 'custom') return '自定义';
        return CROP_BACKGROUND_PRESETS.find(option => option.value === value)?.label || '自定义';
    }

    function getCropRatioMenuLabel(value) {
        if (value === 'free') return '自由';
        if (value === 'custom') return '自定义';
        return value;
    }

    function formatCropRatioNumber(value) {
        const number = Math.max(0.01, Math.min(999, Number(value) || 1));
        return String(Math.round(number * 100) / 100).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
    }

    function parseInlineCropRatio(value) {
        const text = String(value || 'free').trim();
        if (text === 'free') {
            return { value: 'free', width: state.editorCustomRatioW || 3, height: state.editorCustomRatioH || 2, custom: false };
        }
        const match = text.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
        if (!match) {
            return { value: 'free', width: state.editorCustomRatioW || 3, height: state.editorCustomRatioH || 2, custom: false };
        }
        const width = Number(formatCropRatioNumber(match[1]));
        const height = Number(formatCropRatioNumber(match[2]));
        const normalized = `${formatCropRatioNumber(width)}:${formatCropRatioNumber(height)}`;
        return {
            value: normalized,
            width,
            height,
            custom: !CROP_RATIO_PRESETS.includes(normalized)
        };
    }

    function hasInlineCropChange(cropState) {
        if (!cropState || typeof cropState !== 'object') return false;
        return ['left', 'right', 'top', 'bottom'].some(key => Math.abs(Number(cropState[key]) || 0) > 0.01);
    }

    function hasInlineOutpaint(cropState) {
        if (!cropState || typeof cropState !== 'object') return false;
        return ['left', 'right', 'top', 'bottom'].some(key => (Number(cropState[key]) || 0) > 0.01);
    }

    function getInlineOutpaintSides(cropState) {
        if (!cropState || typeof cropState !== 'object') return [];
        return ['left', 'right', 'top', 'bottom'].filter(key => (Number(cropState[key]) || 0) > 0.01);
    }

    function getInlineOutputAspect(cropState) {
        if (!cropState || typeof cropState !== 'object') return 'auto';
        const width = Math.max(1,
            (Number(cropState.imageWidth) || inlineEditor.imageWidth || 1)
            + (Number(cropState.left) || 0)
            + (Number(cropState.right) || 0));
        const height = Math.max(1,
            (Number(cropState.imageHeight) || inlineEditor.imageHeight || 1)
            + (Number(cropState.top) || 0)
            + (Number(cropState.bottom) || 0));
        return `${Math.round(width)}:${Math.round(height)}`;
    }

    function hasInlineMarks(cropState) {
        if (!cropState || typeof cropState !== 'object') return false;
        if (window.ImageEditorReference) return window.ImageEditorReference.summarize(cropState).hasAnnotations;
        return (Array.isArray(cropState.allPaths) && cropState.allPaths.length > 0)
            || (Array.isArray(cropState.objects) && cropState.objects.length > 0);
    }

    function hasInlineEditorEdits() {
        return Boolean(state.editorHasCrop || state.editorHasMarks);
    }

    function getEditorTheme() {
        return document.documentElement.classList.contains('theme-dark')
            || document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    }

    function getDraftKey(source, options) {
        let hash = 2166136261;
        for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
        return `${window.currentUser?.id || ''}:${options.sourceImageId || options.imageId || options.sourceNodeId || ''}:${source.length}:${hash >>> 0}`;
    }

    function forgetDraftsForSource(source) {
        if (!source) return;
        const userPrefix = `${window.currentUser?.id || ''}:`;
        const sampleKey = getDraftKey(String(source), {});
        const sourceSuffix = sampleKey.slice(sampleKey.indexOf(':', userPrefix.length) + 1);
        for (const key of drafts.keys()) {
            if (key.startsWith(userPrefix) && key.endsWith(`:${sourceSuffix}`)) drafts.delete(key);
        }
        if (state.isOpen && state.sourceImage === source) {
            // Removing an input must not recreate its draft on the next close.
            state.draftKey = '';
        }
    }

    function retainDraft() {
        if (!state.draftKey || !state.latestCropState) return;
        // A restored draft is valid before the iframe has finished loading it.
        if (!inlineEditor.imageLoaded) return;
        if (!hasInlineEditorEdits()) { drafts.delete(state.draftKey); return; }
        drafts.delete(state.draftKey);
        drafts.set(state.draftKey, { cropState: state.latestCropState, tool: state.activeEditTool });
        while (drafts.size > DRAFT_LIMIT) drafts.delete(drafts.keys().next().value);
    }

    function getFocusableElements() {
        return Array.from(state.root?.querySelectorAll('button, input, textarea, select, summary, iframe, [tabindex="0"]') || [])
            .filter(element => !element.disabled && element.tabIndex >= 0 && !element.closest('[hidden]') && element.getClientRects().length);
    }

    function focusPastCanvas(backward) {
        const focusable = getFocusableElements();
        const index = focusable.indexOf(inlineEditor.iframe);
        const next = focusable[(index + (backward ? -1 : 1) + focusable.length) % focusable.length];
        next?.focus({ preventScroll: true });
    }

    function syncReferenceStatus() {
        const root = state.root;
        if (!root || !state.isOpen) return;
        const summary = window.ImageEditorReference?.summarize(state.latestCropState, {
            imageWidth: inlineEditor.imageWidth, imageHeight: inlineEditor.imageHeight
        });
        const setText = (selector, text) => { const element = root.querySelector(selector); if (element) element.textContent = text; };
        setText('[data-iep-tool-hint]', state.annotationsVisible ? TOOL_HINTS[state.activeEditTool] || '' : '正在查看未标记的参考底图；标记仍保留在编辑稿中');
        setText('[data-iep-summary]', summary?.annotationCount ? summary.summaryText : '还没有标记');
        setText('[data-iep-draft]', state.restoredDraft ? '已恢复本页草稿' : hasInlineEditorEdits() ? '关闭后可在本页继续标记' : '原图保持不变');
        setText('[data-iep-size]', inlineEditor.imageLoaded
            ? `输出 ${summary?.output.width || inlineEditor.imageWidth} × ${summary?.output.height || inlineEditor.imageHeight} px` : '正在读取尺寸');
        const size = root.querySelector('[data-iep-size]');
        if (size) size.title = `原图 ${inlineEditor.imageWidth} × ${inlineEditor.imageHeight} px`;
        const zoom = root.querySelector('[data-iep-zoom]');
        if (zoom && document.activeElement !== zoom) zoom.value = Math.round(state.viewportScale * 100);
        root.querySelectorAll('[data-iw-editor-tool]').forEach(button => { button.disabled = !inlineEditor.imageLoaded; });
        root.querySelectorAll('[data-iep-color-trigger], .iw-editor-topbar input, .iw-editor-topbar select, .iw-editor-topbar button, .iep-host-quick input, .iep-host-quick button, .iep-viewport-controls input, .iep-viewport-controls button')
            .forEach(control => { control.disabled = !inlineEditor.imageLoaded; });
        root.querySelectorAll('.iw-top-select-menu').forEach(menu => menu.classList.toggle('is-disabled', !inlineEditor.imageLoaded));
        const apply = root.querySelector('[data-iep-action="apply"]');
        if (apply) apply.disabled = !inlineEditor.imageLoaded || state.isApplying || state.isGenerating;
        const loading = root.querySelector('[data-iep-loading]');
        if (loading) {
            loading.hidden = inlineEditor.imageLoaded;
            setText('[data-iep-loading-copy]', state.loadingError || '正在加载原图…');
            const retry = loading.querySelector('button');
            if (retry) retry.hidden = !state.loadingError;
        }
        const preview = root.querySelector('[data-iep-action="preview"]');
        if (preview) {
            preview.disabled = !inlineEditor.imageLoaded;
            preview.setAttribute('aria-pressed', state.annotationsVisible ? 'false' : 'true');
            preview.textContent = state.annotationsVisible ? '隐藏标记' : '显示标记';
        }
        root.setAttribute('aria-busy', inlineEditor.imageLoaded || state.loadingError ? 'false' : 'true');
    }

    function getEditorBrushOptions() {
        return {
            color: state.editorBrushColor || '#ef4444',
            width: Number(state.editorBrushWidth) || 30,
            opacity: Number(state.editorBrushOpacity) || 1,
            outlineColor: state.editorOutlineColor || '#ffffff',
            outlineWidth: Number(state.editorOutlineWidth) || 0,
            fillColor: state.editorFillColor || DEFAULT_CROP_FILL_COLOR
        };
    }

    async function dataUrlFromBlob(blob) {
        if (window.ImageBlobUtils?.imageBlobToDataUrl) {
            return window.ImageBlobUtils.imageBlobToDataUrl(blob, { invalidMessage: '原图接口没有返回可编辑图片' });
        }
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    async function prepareImageSource(source) {
        const value = String(source || '');
        if (!value) throw new Error('图片地址为空');
        if (/^(data:|blob:)/i.test(value)) return value;
        try {
            const response = await fetch(new URL(value, window.location.href).href, { credentials: 'include' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await dataUrlFromBlob(await response.blob());
        } catch (error) {
            console.warn('裁切编辑器转 dataURL 失败，回退原始地址:', error);
            return value;
        }
    }

    function postInlineEditorMessage(message) {
        const target = inlineEditor.iframe?.contentWindow;
        if (!target) return false;
        target.postMessage(message, '*');
        return true;
    }

    function focusInlineEditorFrame() {
        const iframe = inlineEditor.iframe;
        if (!iframe) return;
        try {
            iframe.focus({ preventScroll: true });
        } catch (_) {
            iframe.focus?.();
        }
        try {
            iframe.contentWindow?.focus?.();
        } catch (_) {}
    }

    function restoreInlineEditorInteractionFocus() {
        if (state.customDialogOpen || state.generationTargetMenuOpen || state.generationParamsMenuOpen) return;
        const focus = () => {
            if (state.customDialogOpen || state.generationTargetMenuOpen || state.generationParamsMenuOpen) return;
            focusInlineEditorFrame();
            postInlineEditorMessage({ type: 'focusSurface' });
        };
        requestAnimationFrame(focus);
        setTimeout(focus, 80);
    }

    function resetInlineEditorRuntimeState() {
        if (inlineEditor.pending.size) {
            const reason = new Error('编辑画布已关闭');
            for (const pending of inlineEditor.pending.values()) {
                pending.cancel?.(reason);
            }
            inlineEditor.pending.clear();
        }
        inlineEditor.iframe = null;
        inlineEditor.ready = false;
        inlineEditor.imageWidth = 0;
        inlineEditor.imageHeight = 0;
        inlineEditor.imageLoaded = false;
        inlineEditor.loadRequested = false;
        inlineEditor.canUndo = false;
        inlineEditor.canRedo = false;
        inlineEditor.hasCrop = false;
        inlineEditor.hasMarks = false;
        inlineEditor.loadTimers.forEach(timer => clearTimeout(timer));
        inlineEditor.loadTimers = [];
        state.editorSelectedType = '';
        state.editorSelectedId = '';
        updateInlineEditorHistoryState({ canUndo: false, canRedo: false, cropState: null });
    }

    function sendInlineImageLoad() {
        if (!state.isOpen || !inlineEditor.iframe || !inlineEditor.ready || !state.preparedDataUrl || inlineEditor.imageLoaded || inlineEditor.loadRequested) return;
        inlineEditor.loadRequested = true;
        inlineEditor.loadPostedToken = state.loadToken;
        scheduleInlineLoadTimeout();
        postInlineEditorMessage({
            type: 'loadImage',
            dataUrl: state.preparedDataUrl,
            cropState: state.initialCropState,
            tool: state.activeEditTool,
            brush: getEditorBrushOptions(),
            theme: getEditorTheme()
        });
    }

    function tryLoadInlineImage() {
        if (!state.isOpen || !inlineEditor.iframe || !state.preparedDataUrl || inlineEditor.imageLoaded) return;
        sendInlineImageLoad();
    }

    function scheduleInlineLoadTimeout() {
        inlineEditor.loadTimers.forEach(timer => clearTimeout(timer));
        const token = state.loadToken;
        inlineEditor.loadTimers = [setTimeout(() => {
            if (!state.isOpen || token !== state.loadToken || inlineEditor.imageLoaded) return;
            state.loadingError = '图片加载较慢或画布未能启动，请重新加载';
            syncReferenceStatus();
        }, 30000)];
    }

    function hydrateInlineEditor() {
        const root = state.root;
        const iframe = root?.querySelector('#iepInlineEditor');
        if (!iframe) return;
        if (inlineEditor.iframe === iframe) {
            tryLoadInlineImage();
            return;
        }
        inlineEditor.iframe = iframe;
        inlineEditor.ready = false;
        inlineEditor.imageLoaded = false;
        scheduleInlineLoadTimeout();
        iframe.addEventListener('load', () => {
            inlineEditor.ready = true;
            tryLoadInlineImage();
        }, { once: true });
    }

    function requestInlineEditorComposite(timeoutMs = 8000, preview = false, includeClean = false) {
        if (!inlineEditor.iframe || !inlineEditor.imageLoaded) return Promise.reject(new Error('编辑画布未就绪'));
        const requestId = `iep-editor-${Date.now()}-${++inlineEditor.requestSeq}`;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                inlineEditor.pending.delete(requestId);
                reject(new Error('编辑画布导出超时'));
            }, timeoutMs);
            inlineEditor.pending.set(requestId, {
                resolve: payload => {
                    clearTimeout(timer);
                    resolve(payload);
                },
                reject,
                cancel: error => {
                    clearTimeout(timer);
                    reject(error);
                }
            });
            if (!postInlineEditorMessage({ type: 'exportComposite', requestId, preferOriginal: !preview, includeClean: !preview && includeClean, previewMaxSide: preview ? 1024 : 0 })) {
                clearTimeout(timer);
                inlineEditor.pending.delete(requestId);
                reject(new Error('编辑画布未就绪'));
            }
        });
    }

    function updateInlineEditorHistoryState(payload = {}) {
        state.editorCanUndo = Boolean(payload.canUndo);
        state.editorCanRedo = Boolean(payload.canRedo);
        inlineEditor.canUndo = state.editorCanUndo;
        inlineEditor.canRedo = state.editorCanRedo;
        if (Object.prototype.hasOwnProperty.call(payload, 'cropState')) {
            state.latestCropState = payload.cropState;
            state.editorHasCrop = hasInlineCropChange(payload.cropState);
            state.editorHasOutpaint = hasInlineOutpaint(payload.cropState);
            state.editorHasMarks = hasInlineMarks(payload.cropState);
            if (payload.cropState?.fillColor) state.editorFillColor = normalizeInlineFillColor(payload.cropState.fillColor);
            state.editorCropRatio = payload.cropState?.selectedRatio ? payload.cropState.selectedRatio : 'free';
            const ratioInfo = parseInlineCropRatio(state.editorCropRatio);
            if (!payload.cropState?.selectedRatio) {
                state.editorCropRatioMode = 'preset';
            } else if (ratioInfo.custom) {
                state.editorCropRatioMode = 'custom';
            } else if (state.editorCropRatioMode !== 'custom') {
                state.editorCropRatioMode = 'preset';
            }
            if (ratioInfo.value !== 'free') {
                state.editorCustomRatioW = ratioInfo.width;
                state.editorCustomRatioH = ratioInfo.height;
            }
            inlineEditor.hasCrop = state.editorHasCrop;
            inlineEditor.hasMarks = state.editorHasMarks;
        }
        syncInlineEditorHistoryButtons();
        syncInlineToolSettingsInputs();
        syncEditorGenerationControls();
        syncReferenceStatus();
        state.hostOptions?.onStateChange?.({ ready: inlineEditor.imageLoaded, hasCrop: state.editorHasCrop, hasOutpaint: state.editorHasOutpaint, hasMarks: state.editorHasMarks, cropState: state.latestCropState });
    }

    function applyInlineEditorStyleState(style = {}) {
        if (!style || typeof style !== 'object') return;
        state.editorSelectedType = style.selectedObjectType || '';
        state.editorSelectedId = style.selectedObjectId || '';
        if (style.color) state.editorBrushColor = String(style.color);
        if (style.widthMin !== undefined) state.editorBrushWidthMin = Math.max(1, parseInt(style.widthMin, 10) || 1);
        if (style.widthMax !== undefined) state.editorBrushWidthMax = Math.max(state.editorBrushWidthMin + 1, parseInt(style.widthMax, 10) || 500);
        if (style.width !== undefined) state.editorBrushWidth = Math.max(state.editorBrushWidthMin, Math.min(state.editorBrushWidthMax, parseInt(style.width, 10) || state.editorBrushWidthMin));
        if (style.opacity !== undefined) {
            const opacity = Number(style.opacity);
            state.editorBrushOpacity = Math.max(0.01, Math.min(1, Number.isFinite(opacity) ? opacity : 1));
        }
        if (style.outlineColor) state.editorOutlineColor = String(style.outlineColor);
        if (style.outlineWidth !== undefined) state.editorOutlineWidth = Math.max(0, Math.min(80, parseInt(style.outlineWidth, 10) || 0));
        if (style.fillColor) state.editorFillColor = normalizeInlineFillColor(style.fillColor);
        if (style.selectedRatio) {
            state.editorCropRatio = String(style.selectedRatio);
            const ratioInfo = parseInlineCropRatio(state.editorCropRatio);
            if (ratioInfo.custom) state.editorCropRatioMode = 'custom';
            else if (state.editorCropRatioMode !== 'custom') state.editorCropRatioMode = 'preset';
        }
        syncInlineToolSettingsInputs();
    }

    function handleInlineEditorMessage(event) {
        if (!inlineEditor.iframe || event.source !== inlineEditor.iframe.contentWindow) return;
        const data = event.data || {};
        if (!data || typeof data !== 'object') return;
        if (data.type === 'cropEditorInteraction') { closeHostedPopovers(); return; }
        if (data.type === 'cropEditorReady') {
            inlineEditor.ready = true;
            tryLoadInlineImage();
            return;
        }
        if (data.type === 'cropEditorImageLoaded') {
            inlineEditor.imageWidth = Number(data.imageWidth) || 0;
            inlineEditor.imageHeight = Number(data.imageHeight) || 0;
            inlineEditor.imageLoaded = true;
            state.loadingError = '';
            inlineEditor.loadTimers.forEach(timer => clearTimeout(timer));
            inlineEditor.loadTimers = [];
            updateInlineEditorHistoryState(data);
            return;
        }
        if (data.type === 'cropEditorImageError') {
            inlineEditor.loadRequested = false;
            state.loadingError = data.error || '原图加载失败，请重试';
            setEditorGenerationError(data.error || '图片加载失败，请重新打开编辑器');
            syncReferenceStatus();
            return;
        }
        if (data.type === 'cropEditorStateChanged') {
            updateInlineEditorHistoryState(data);
            state.initialCropState = data.cropState || state.initialCropState;
            retainDraft();
            return;
        }
        if (data.type === 'cropEditorViewportChanged') {
            state.hostOptions?.onViewportChange?.(data);
            state.viewportScale = Number(data.scale) || state.viewportScale;
            if (typeof data.annotationsVisible === 'boolean') state.annotationsVisible = data.annotationsVisible;
            syncReferenceStatus();
            return;
        }
        if (data.type === 'cropEditorTab') {
            focusPastCanvas(Boolean(data.backward));
            return;
        }
        if (data.type === 'cropEditorSelectionChanged') {
            applyInlineEditorStyleState(data.style || {});
            return;
        }
        if (data.type === 'cropEditorToolChanged') {
            if (data.tool && data.tool !== state.activeEditTool) {
                state.activeEditTool = data.tool;
                syncInlineToolButtons();
                syncEditorTopbarContext();
                syncReferenceStatus();
            }
            return;
        }
        if (data.type === 'cropEditorCancel' || data.type === 'cropEditorEscape') {
            handleEditorEscape();
            return;
        }
        if (data.type === 'cropEditorComposite') {
            const pending = data.requestId ? inlineEditor.pending.get(data.requestId) : null;
            if (!pending) return;
            inlineEditor.pending.delete(data.requestId);
            pending.resolve(data);
        }
    }

    function renderTopSelectMenu({ name, value, options, disabled = false, colorOptions = false, swatchColor = '' }) {
        const ratioThumb = ratio => `<span class="aspect-ratio-thumb" aria-hidden="true"><span class="aspect-ratio-thumb-shape" data-iw-ratio-shape="${escapeAttr(ratio)}"></span></span>`;
        const selectedOption = options.find(option => option.value === value);
        const selectedLabel = selectedOption?.label || (name === 'ratio' ? getCropRatioMenuLabel(value) : getCropFillPresetLabel(value));
        const selectedColor = normalizeHexColor(selectedOption?.color || swatchColor || '#ffffff', '#ffffff');
        const triggerSwatch = colorOptions
            ? `<span class="iw-fill-swatch${selectedColor === '#ffffff' ? ' is-white' : ''}" data-iw-fill-swatch style="--iw-fill-swatch-color:${escapeAttr(selectedColor)}" aria-hidden="true"></span>`
            : name === 'ratio' ? ratioThumb(value) : '';
        const optionHtml = options.map(option => {
            const selected = option.value === value;
            const optionColor = normalizeHexColor(option.color || option.value || swatchColor || '#ffffff', '#ffffff');
            const swatch = colorOptions
                ? `<span class="iw-top-select-option-swatch${optionColor === '#ffffff' ? ' is-white' : ''}" style="--iw-top-option-color:${escapeAttr(optionColor)}" aria-hidden="true"></span>`
                : name === 'ratio' ? ratioThumb(option.value) : '';
            return `
                <button type="button" class="iw-top-select-option${selected ? ' selected' : ''}${colorOptions ? ' has-swatch' : ''}" data-iw-top-select-option="${escapeAttr(name)}" data-value="${escapeAttr(option.value)}" role="option" aria-selected="${selected ? 'true' : 'false'}" ${disabled ? 'disabled' : ''}>
                    ${swatch}
                    <span class="iw-top-select-option-text">${escapeHtml(option.label)}</span>
                </button>
            `;
        }).join('');
        return `
            <div class="iw-top-select-menu${disabled ? ' is-disabled' : ''}" data-iw-top-select="${escapeAttr(name)}">
                <button type="button" class="iw-top-select-trigger" data-iw-top-select-trigger="${escapeAttr(name)}" aria-haspopup="listbox" aria-expanded="false" ${disabled ? 'disabled' : ''}>
                    ${triggerSwatch}
                    <span class="iw-top-select-trigger-label" data-iw-top-select-label="${escapeAttr(name)}">${escapeHtml(selectedLabel)}</span>
                    <span class="iw-top-select-chevron" aria-hidden="true">▼</span>
                </button>
                <div class="iw-top-select-dropdown${colorOptions ? ' has-swatches' : ''}" data-iw-top-select-dropdown="${escapeAttr(name)}" role="listbox">
                    ${optionHtml}
                </div>
            </div>
        `;
    }

    function getEditorTopbarContext() {
        const tool = state.activeEditTool || 'select';
        const selectedType = state.editorSelectedType || '';
        const controls = new Set();
        let label = {
            select: selectedType ? `移动 · ${selectedType === 'text' ? '标签' : selectedType === 'arrow' ? '箭头' : selectedType === 'number' ? '编号' : '区域'}` : '移动标注',
            pan: '抓手',
            zoom: '缩放',
            extend: '裁切 / 扩展',
            brush: '画笔',
            eraser: '橡皮擦',
            text: '文字标签',
            arrow: '箭头',
            number: '编号',
            mark: '矩形标记',
            ellipse: '椭圆标记'
        }[tool] || '编辑';
        let widthLabel = '大小';
        let outlineLabel = '描边宽度';
        const opacityLabel = tool === 'mark' || tool === 'ellipse' || (tool === 'select' && selectedType === 'mark') ? '填充不透明度' : '不透明度';

        if (tool === 'extend') {
            controls.add('ratio');
            controls.add('fill');
        } else if (tool === 'brush') {
            controls.add('color');
            controls.add('width');
            controls.add('opacity');
        } else if (tool === 'eraser') {
            controls.add('width');
            controls.add('opacity');
        } else if (tool === 'text') {
            controls.add('color');
            controls.add('width');
            controls.add('opacity');
            controls.add('outline-color');
            controls.add('outline-width');
            widthLabel = '字号';
        } else if (tool === 'arrow') {
            controls.add('color');
            controls.add('width');
            controls.add('opacity');
            controls.add('outline-color');
            controls.add('outline-width');
            widthLabel = '粗细';
        } else if (tool === 'number') {
            controls.add('color');
            controls.add('width');
            controls.add('opacity');
            controls.add('outline-color');
            controls.add('outline-width');
        } else if (tool === 'mark' || tool === 'ellipse') {
            controls.add('color');
            controls.add('opacity');
            controls.add('outline-color');
            controls.add('outline-width');
            outlineLabel = '边框宽度';
        } else if (tool === 'select' && selectedType) {
            controls.add('color');
            controls.add('opacity');
            if (selectedType !== 'mark') controls.add('width');
            if (selectedType === 'text') widthLabel = '字号';
            if (selectedType === 'arrow') widthLabel = '粗细';
            if (['text', 'arrow', 'number', 'mark'].includes(selectedType)) {
                controls.add('outline-color');
                controls.add('outline-width');
            }
            if (selectedType === 'mark') outlineLabel = '边框宽度';
        }

        return { tool, selectedType, label, controls, widthLabel, outlineLabel, opacityLabel };
    }

    function renderEditorTopbar() {
        const hasImage = inlineEditor.imageLoaded;
        const topbarContext = getEditorTopbarContext();
        // Annotation tools have their own width range (the arrow no longer inherits the
        // brush preference), so the slider bounds follow the engine.
        const widthMin = Math.max(1, Math.round(Number(state.editorBrushWidthMin) || 1));
        const widthMax = Math.max(widthMin + 1, Math.round(Number(state.editorBrushWidthMax) || 500));
        const widthValue = Math.max(widthMin, Math.min(widthMax, Number(state.editorBrushWidth) || widthMin));
        const opacityValue = Math.round(Math.max(0.01, Math.min(1, Number(state.editorBrushOpacity) || 1)) * 100);
        // The hosted toolbar keeps the sliders clean: every hosted slider is drag-only,
        // size / opacity / outline width all drop their numeric fields.
        const numericFields = !state.hostOptions;
        const outlineWidthValue = Math.max(0, Math.min(80, Number(state.editorOutlineWidth) || 0));
        const fillColorValue = normalizeHexColor(state.editorFillColor || DEFAULT_CROP_FILL_COLOR, DEFAULT_CROP_FILL_COLOR);
        const fillPresetValue = getSelectedCropFillPresetValue(fillColorValue);
        const ratioInfo = parseInlineCropRatio(state.editorCropRatio || 'free');
        const ratioSelectValue = state.editorCropRatioMode === 'custom'
            ? 'custom'
            : ratioInfo.value === 'free'
                ? 'free'
                : CROP_RATIO_PRESETS.includes(ratioInfo.value) ? ratioInfo.value : 'custom';
        const ratios = [
            ['free', '自由'],
            ...ASPECT_RATIOS.filter(ratio => ratio !== 'auto').map(ratio => [ratio, ratio]),
            ['custom', '自定义']
        ];

        return `
            <div class="iw-editor-topbar" aria-label="编辑参数">
                <div class="iw-top-mode" data-iw-top-mode title="${escapeAttr(topbarContext.label)}">
                    <svg class="iw-top-mode-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-iw-top-mode-icon>${EDITOR_TOOL_ICONS[topbarContext.tool] || EDITOR_TOOL_ICONS.select}</svg>
                    <span data-iw-top-mode-label>${escapeHtml(topbarContext.label)}</span>
                </div>
                <div class="iw-top-field iw-top-select" data-iw-top-control="ratio">
                    <span class="iw-top-label"><span>比例</span></span>
                    <select id="iwCropRatio" class="iw-top-native-select" aria-hidden="true" tabindex="-1" ${hasImage ? '' : 'disabled'}>
                        ${ratios.map(([value, label]) => `<option value="${escapeAttr(value)}" ${ratioSelectValue === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
                    </select>
                    ${renderTopSelectMenu({
                        name: 'ratio',
                        value: ratioSelectValue,
                        options: ratios.map(([value, label]) => ({ value, label })),
                        disabled: !hasImage
                    })}
                    <span class="iw-ratio-custom${ratioSelectValue === 'custom' ? '' : ' is-hidden'}" data-iw-ratio-custom ${ratioSelectValue === 'custom' ? '' : 'hidden'}>
                        <input class="iw-top-number iw-ratio-number" type="number" id="iwCropRatioWidth" min="0.01" max="999" step="0.01" value="${escapeAttr(formatCropRatioNumber(ratioInfo.width))}" aria-label="自定义比例宽" ${hasImage ? '' : 'disabled'}>
                        <span>:</span>
                        <input class="iw-top-number iw-ratio-number" type="number" id="iwCropRatioHeight" min="0.01" max="999" step="0.01" value="${escapeAttr(formatCropRatioNumber(ratioInfo.height))}" aria-label="自定义比例高" ${hasImage ? '' : 'disabled'}>
                    </span>
                </div>
                <div class="iw-top-field iw-top-fill" data-iw-top-control="fill" title="裁切扩展背景色">
                    <span class="iw-top-label"><span>背景</span></span>
                    <select id="iwFillPreset" class="iw-top-native-select" aria-hidden="true" tabindex="-1" ${hasImage ? '' : 'disabled'}>
                        ${CROP_BACKGROUND_PRESETS.map(option => `<option value="${escapeAttr(option.value)}" ${fillPresetValue === option.value ? 'selected' : ''} style="background-color: ${escapeAttr(option.value)};color: ${escapeAttr(getCropOptionTextColor(option.value))};">${escapeHtml(option.label)}</option>`).join('')}
                        <option value="custom" ${fillPresetValue === 'custom' ? 'selected' : ''}>自定义</option>
                    </select>
                    ${renderColorControl('iwFillColor', fillColorValue, '扩展背景色')}
                </div>
                <div class="iw-top-field iw-top-color" data-iw-top-control="color" title="颜色">
                    <span class="iw-top-label"><span>颜色</span></span>
                    ${renderColorControl('iwBrushColor', state.editorBrushColor || '#ef4444', '标记颜色')}
                    <div class="iep-color-presets" role="group" aria-label="标记常用色">
                        ${[['#ef4444', '红色'], ['#facc15', '黄色'], ['#22d3ee', '青色'], ['#ffffff', '白色']].map(([color, label]) => `<button type="button" data-iep-color="${color}" style="--iep-swatch:${color}" aria-label="${label}标记" title="${label}标记"></button>`).join('')}
                    </div>
                </div>
                <label class="iw-top-field iw-top-range" data-iw-top-control="width" title="大小">
                    <span class="iw-top-label"><span id="iwBrushWidthLabel">大小</span></span>
                    <input type="range" id="iwBrushWidth" min="${widthMin}" max="${widthMax}" value="${escapeAttr(String(widthValue))}" ${hasImage ? '' : 'disabled'}>
                    ${numericFields ? `<input class="iw-top-number" type="number" id="iwBrushWidthNumber" min="${widthMin}" max="${widthMax}" value="${escapeAttr(String(widthValue))}" aria-label="大小数值" ${hasImage ? '' : 'disabled'}>` : ''}
                </label>
                <label class="iw-top-field iw-top-range" data-iw-top-control="opacity" title="不透明度">
                    <span class="iw-top-label"><span id="iwBrushOpacityLabel">${escapeHtml(topbarContext.opacityLabel)}</span></span>
                    <input type="range" id="iwBrushOpacity" min="1" max="100" value="${escapeAttr(String(opacityValue))}" ${hasImage ? '' : 'disabled'}>
                    ${numericFields ? `<input class="iw-top-number" type="number" id="iwBrushOpacityNumber" min="1" max="100" value="${escapeAttr(String(opacityValue))}" aria-label="不透明度百分比" ${hasImage ? '' : 'disabled'}><span>%</span>` : ''}
                </label>
                <div class="iw-top-field iw-top-color" data-iw-top-control="outline-color" title="描边颜色">
                    <span class="iw-top-label"><span>描边颜色</span></span>
                    ${renderColorControl('iwOutlineColor', state.editorOutlineColor || '#ffffff', '描边颜色')}
                </div>
                <label class="iw-top-field iw-top-range" data-iw-top-control="outline-width" title="描边粗细">
                    <span class="iw-top-label"><span id="iwOutlineWidthLabel">描边宽度</span></span>
                    <input type="range" id="iwOutlineWidth" min="0" max="80" value="${escapeAttr(String(outlineWidthValue))}" ${hasImage ? '' : 'disabled'}>
                    ${numericFields ? `<input class="iw-top-number" type="number" id="iwOutlineWidthNumber" min="0" max="80" value="${escapeAttr(String(outlineWidthValue))}" aria-label="描边粗细数值" ${hasImage ? '' : 'disabled'}>` : ''}
                </label>
            </div>
        `;
    }

    function renderToolButton(tool, label, title) {
        // The hosted crop / annotate toolbar keeps the arrow as its own button, where
        // Shift+U cycles rectangles and circles only, so it advertises A alone.
        const keys = state.hostOptions && tool === 'arrow' ? 'A' : TOOL_KEYS[tool];
        title = `${label} (${keys})；${title}`;
        const active = state.activeEditTool === tool;
        const disabled = !state.sourceImage;
        return `
            <button type="button" class="workbench-rail-item iw-tool-btn iw-editor-tool${active ? ' is-active' : ''}" data-iw-editor-tool="${escapeAttr(tool)}" ${disabled ? 'disabled' : ''} title="${escapeAttr(title)}" aria-label="${escapeAttr(label)}" aria-pressed="${active ? 'true' : 'false'}">
                <svg class="workbench-rail-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${EDITOR_TOOL_ICONS[tool]}</svg>
                <span class="workbench-rail-label">${escapeHtml(label)}</span>
            </button>
        `;
    }

    function renderActionTool(action, label, title, icon, enabled = true) {
        return `
            <button type="button" class="workbench-rail-item iw-tool-btn" data-iw-action="${escapeAttr(action)}" ${enabled ? '' : 'disabled'} aria-disabled="${enabled ? 'false' : 'true'}" title="${escapeAttr(title)}" aria-label="${escapeAttr(label)}">
                <svg class="workbench-rail-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg>
                <span class="workbench-rail-label">${escapeHtml(label)}</span>
            </button>
        `;
    }

    function renderTools() {
        if (state.hostOptions) return `<aside class="iw-tools iep-host-tools" aria-label="标注与裁切工具">
            ${renderToolButton('select', '移动', TOOL_HINTS.select)}${renderToolButton('brush', '画笔', TOOL_HINTS.brush)}${renderToolButton('eraser', '橡皮擦', TOOL_HINTS.eraser)}
            <details class="le-shapes iep-host-shapes"><summary data-host-shape title="选择矩形或圆形 (M / Shift+M)；Alt 从中心绘制，Shift 等比">${EDITOR_TOOL_ICONS.mark ? `<svg viewBox="0 0 24 24" aria-hidden="true">${EDITOR_TOOL_ICONS.mark}</svg>` : ''}形状</summary><div>
            ${renderToolButton('mark', '矩形', TOOL_HINTS.mark)}${renderToolButton('ellipse', '圆形', TOOL_HINTS.ellipse)}</div></details>
            ${renderToolButton('arrow', '箭头', TOOL_HINTS.arrow)}${renderToolButton('number', '编号', TOOL_HINTS.number)}${renderToolButton('text', '文字', TOOL_HINTS.text)}${renderToolButton('extend', '裁切 / 扩图', TOOL_HINTS.extend)}${renderToolButton('pan', '抓手', TOOL_HINTS.pan)}</aside>`;
        return `
            <aside class="iw-tools" aria-label="图片标记工具">
                <div class="iw-tool-group" role="group" aria-label="选择与画布">
                    ${renderToolButton('select', '移动', '移动标注 (V) · 选中后可按 Delete 删除')}
                    ${renderToolButton('pan', '抓手', '抓手 (H) · 空格临时移动视图')}
                    ${renderToolButton('zoom', '缩放', '缩放 (Z) · Alt 单击缩小')}
                    ${renderToolButton('extend', '裁切', '裁切 / 扩展 (C) · 向内裁切，向外扩展')}
                </div>
                <div class="iw-tool-group" role="group" aria-label="区域与指向">
                    ${renderToolButton('mark', '矩形', '矩形区域标记 (M) · 配合提示词说明修改范围')}
                    ${renderToolButton('ellipse', '椭圆', '椭圆区域标记 (Shift+M) · 圈出对象')}
                    ${renderToolButton('arrow', '箭头', '指向箭头 (A) · Shift 约束方向')}
                    ${renderToolButton('number', '编号', '连续编号 (N) · 在提示词中按编号说明')}
                </div>
                <div class="iw-tool-group" role="group" aria-label="自由标记">
                    ${renderToolButton('brush', '画笔', '画笔 (B) · 自由画线和圈选')}
                    ${renderToolButton('eraser', '橡皮', '橡皮 (E) · 只擦笔迹，不擦原图')}
                    ${renderToolButton('text', '标签', '文字标签 (T) · 点击添加简短说明')}
                </div>
            </aside>
        `;
    }

    function renderStage() {
        const content = state.sourceImage
            ? `
                <div class="iw-inline-editor-host">
                    <iframe id="iepInlineEditor" class="iw-inline-editor-frame" src="${INLINE_EDITOR_SRC}${state.hostOptions?.sharedStage ? '&sharedStage=1' : ''}" title="图片编辑画布"></iframe>
                </div>
            `
            : '<div class="iw-empty-stage">暂无当前图片</div>';
        return `
            <main class="iw-stage">
                <div class="iw-stage-inner">
                    ${content}
                    <div class="iep-loading" data-iep-loading role="status"><span data-iep-loading-copy>正在加载原图…</span><button type="button" class="iep-action-btn" data-iep-action="retry" hidden>重新加载</button></div>
                </div>
                <div class="iep-canvas-hint" data-iep-tool-hint>${TOOL_HINTS[state.activeEditTool] || ''}</div>
            </main>
        `;
    }

    function renderReferenceFooter() {
        return `<footer class="iep-statusbar" aria-label="参考图状态">
            <div class="iep-status-summary"><span data-iep-summary>还没有标记</span><span data-iep-size>正在读取尺寸</span></div>
            <div class="iep-viewport-controls">
                <button type="button" data-iep-action="zoom-out" aria-label="缩小画布">−</button>
                <label class="iep-zoom-label"><input type="number" min="2" max="500" value="100" data-iep-zoom aria-label="画布缩放百分比"><span>%</span></label>
                <button type="button" data-iep-action="zoom-in" aria-label="放大画布">+</button>
                <button type="button" data-iep-action="zoom-actual" title="查看实际像素 (Ctrl/⌘+1)">100%</button>
                <button type="button" data-iw-action="reset-viewport" title="适合屏幕 (Ctrl/⌘+0)">适屏</button>
                <button type="button" data-iep-action="preview" aria-pressed="false">隐藏标记</button>
            </div>
        </footer>`;
    }

    function render() {
        const root = ensureRoot();
        if (!state.isOpen) return;
        root.innerHTML = `
            <div class="iw-header">
                <div class="iep-document-bar">
                <div class="iep-title">
                    <strong id="iepTitle">${escapeHtml(state.title || '图片标记')}</strong>
                    <span id="iepDescription">${escapeHtml(state.subtitle || '标明位置，在提示词中说明修改要求')}</span>
                </div>
                <div class="iep-history" role="group" aria-label="编辑历史">
                    ${renderActionTool('undo-editor', '撤销', '撤销 (Ctrl/⌘+Z)', ACTION_ICONS.undo, state.editorCanUndo)}
                    ${renderActionTool('redo-editor', '重做', '重做 (Ctrl/⌘+Shift+Z)', ACTION_ICONS.redo, state.editorCanRedo)}
                </div>
                <div class="iep-document-actions" role="group" aria-label="标记操作">
                    <button type="button" class="iep-command" data-iw-action="reset-editor" aria-label="复位画布和标记" title="清除全部标记并复位裁切"><svg viewBox="0 0 24 24" aria-hidden="true">${ACTION_ICONS.reset}</svg><span>复位</span></button>
                    <button type="button" class="iep-command" data-iep-action="help" aria-label="快捷键与说明" title="快捷键与标记说明" aria-controls="iepHelp" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h1m3 0h1m3 0h2M7 12h1m3 0h1m3 0h2M8 15h8"/></svg><span>快捷键</span></button>
                </div>
                </div>
                    ${renderEditorTopbar()}
                    <div class="iep-ai-controls" id="iepAiControls" data-iep-ai-controls ${state.allowGenerate ? '' : 'hidden'}>
                    ${state.allowGenerate ? `
                        <div class="iep-generation-target" data-iep-target-select>
                            <span class="iep-control-caption" data-iep-target-type>生图模型</span>
                            <button type="button" class="iep-generation-target-trigger iep-header-select" data-iep-target-trigger aria-haspopup="dialog" aria-expanded="${state.generationTargetMenuOpen ? 'true' : 'false'}">
                                <span data-iep-target-label>加载可用目标…</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4 4 4-4"></path></svg>
                            </button>
                            <div class="iep-generation-target-menu" data-iep-target-menu role="dialog" aria-label="选择图片编辑模型或应用" ${state.generationTargetMenuOpen ? '' : 'hidden'}>
                                <div class="iep-generation-target-tabs" role="tablist">
                                    <button type="button" role="tab" data-iep-target-tab="imageModels">生图模型</button>
                                    <button type="button" role="tab" data-iep-target-tab="aiApps">AI 应用</button>
                                    <button type="button" role="tab" data-iep-target-tab="workflows">工作流</button>
                                </div>
                                <div class="iep-generation-target-list" data-iep-target-list role="listbox"></div>
                            </div>
                        </div>
                        <div class="iep-generation-params" data-iep-params-select>
                            ${[['imageSize', '清晰度'], ['aspectRatio', '画面比例']].map(([name, label]) => `<div class="iep-direct-param"><span class="iep-control-caption">${label}</span><button type="button" class="iep-header-select" data-iep-param-trigger="${name}" aria-label="${label}" aria-haspopup="listbox" aria-expanded="false"><span data-iep-param-value="${name}">—</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg></button><div class="iep-direct-param-menu" data-iep-param-menu="${name}" data-iep-param-options="${name}" role="listbox" aria-label="${label}选项" hidden></div></div>`).join('')}
                        </div>
                        <div class="iep-generation-wrap">
                            <span class="iep-control-caption">AI 编辑</span>
                            <div class="iep-generation-actions" role="group" aria-label="AI 图片编辑">
                                <button type="button" class="iep-generate-btn" data-iep-generate="remove" aria-label="AI 移除标记区域" ${state.editorHasMarks && !state.isGenerating ? '' : 'disabled'} title="移除标记区域中的内容；其他修改请使用自定义提示词">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 21-4-4 10.7-10.7 4 4L7 21Z"></path><path d="m14 6 2-2a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3l-2 2"></path><path d="M7 21h14"></path></svg><span>移除</span>
                                </button>
                                <button type="button" class="iep-generate-btn" data-iep-generate="outpaint" aria-label="AI 扩展画面" ${state.editorHasOutpaint && !state.isGenerating ? '' : 'disabled'} title="使用裁切工具向任意方向外扩后可用">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"></path><path d="M16 3h3a2 2 0 0 1 2 2v3"></path><path d="M8 21H5a2 2 0 0 1-2-2v-3"></path><path d="M16 21h3a2 2 0 0 0 2-2v-3"></path><path d="M9 9h6v6H9z"></path></svg><span>扩图</span>
                                </button>
                                <button type="button" class="iep-generate-btn" data-iep-generate="custom" aria-label="自定义图片编辑提示词" aria-controls="iepCustomPopover" aria-expanded="${state.customDialogOpen ? 'true' : 'false'}" ${state.isGenerating ? 'disabled' : ''}>
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14l-1 6Z"/></svg><span>自定义</span>
                                </button>
                            </div>
                            <div id="iepCustomPopover" class="iep-custom-dialog" data-iep-custom-dialog ${state.customDialogOpen ? '' : 'hidden'}>
                                <div class="iep-custom-dialog-panel" role="dialog" aria-modal="false" aria-labelledby="iepCustomDialogTitle">
                                    <div class="iep-custom-dialog-copy"><strong id="iepCustomDialogTitle">自定义图片编辑</strong><span>在这里写修改要求，可按图中的编号、箭头或区域说明。标记用于定位。</span></div>
                                    <textarea id="iepCustomPrompt" rows="3" maxlength="2000" placeholder="例如：把标记区域替换成一盆绿植，并保持原有光线和透视"></textarea>
                                    <div class="iep-custom-dialog-error" data-iep-custom-error role="status" aria-live="polite" hidden></div>
                                    <div class="iep-custom-dialog-actions">
                                        <button type="button" class="iep-action-btn" data-iep-action="custom-cancel">取消</button>
                                        <button type="button" class="iep-action-btn is-primary" data-iep-action="custom-submit">开始生成</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                    <span class="iep-header-note" data-iep-draft>原图保持不变</span>
                    </div>
                <div class="iep-commit-actions">
                    <button type="button" class="iep-action-btn iep-close-btn" data-iep-action="cancel" title="关闭后可在本页重新打开继续标记">关闭</button>
                    ${state.allowApply ? `<button type="button" class="iep-action-btn is-primary" data-iep-action="apply" title="${escapeAttr(state.applyHint)}" disabled>${state.isApplying ? '处理中' : escapeHtml(state.applyLabel)}</button>` : ''}
                </div>
            </div>
            <div class="iep-generation-error" role="status" aria-live="polite" ${state.generationError ? '' : 'hidden'}>${escapeHtml(state.generationError)}</div>
            <div class="iw-body">
                ${renderTools()}
                ${renderStage()}
            </div>
            ${renderReferenceFooter()}
            <div class="iep-help" id="iepHelp" data-iep-help hidden role="dialog" aria-labelledby="iepHelpTitle">
                <div class="iep-help-heading"><strong id="iepHelpTitle">让标记和提示词配合</strong><button type="button" data-iep-action="help-close" aria-label="关闭标记说明">×</button></div>
                <p>${state.hostOptions ? '用矩形、圆形或箭头标出要改的位置' : '用框和圈表示范围，箭头指向对象'}，编号区分多处修改。完成后，在已有提示词框中说明各处要怎么修改。</p>
                <dl><dt>V / H / C / Z</dt><dd>移动标注 / 抓手 / 裁切 / 缩放</dd><dt>M / Shift+M</dt><dd>矩形 / 切换矩形与圆形</dd><dt>U / Shift+U</dt><dd>同 M / Shift+M：矩形 / 切换矩形与圆形</dd><dt>裁切 Alt / Shift / Ctrl</dt><dd>中心对称 / 保持比例 / 暂停吸附；可以组合</dd><dt>区域绘制 Alt / Shift</dt><dd>从中心绘制 / 正方形或正圆；可以组合</dd><dt>T / B / E</dt><dd>文字标签 / 画笔 / 擦笔迹</dd><dt>X</dt><dd>切换画笔 / 橡皮擦</dd><dt>[ / ]</dt><dd>减小 / 增大笔刷</dd><dt>1…9 / 0 / 快速 25</dt><dd>不透明度 10…90% / 100% / 25%</dd><dt>Alt + 右键拖动</dt><dd>横向调大小，纵向调不透明度</dd><dt>中键 / 空格 + 拖动</dt><dd>平移画布；滚轮围绕鼠标缩放</dd><dt>Ctrl/⌘ + 0 / 1</dt><dd>适屏 / 100% 实际像素</dd><dt>Ctrl/⌘ + 加减号</dt><dd>放大 / 缩小画布</dd><dt>方向键 / Shift</dt><dd>标注微调 1 / 10 px</dd><dt>Ctrl/⌘ + D</dt><dd>取消选择标注</dd><dt>Ctrl/⌘ + Z</dt><dd>撤销；加 Shift 重做</dd><dt>Enter / Esc</dt><dd>完成裁切 / 逐层取消当前操作</dd><dt>A / N</dt><dd>箭头 / 连续编号</dd></dl>
                <p class="iep-help-note">标记笔保持清晰边缘；纵向拖动采用不透明度调整。Mac 可用 Control + Option 拖动。文字和参数输入时保留正常输入。</p>
                <p class="iep-help-note">标记是给模型的视觉参考，完整修改要求由提示词表达。当前页关闭后可恢复最近的标记草稿。</p>
            </div>
            ${renderColorPicker()}
        `;
        root.classList.add('is-open');
        if (state.hostOptions) {
            const tools = root.querySelector('.iep-host-tools');
            const color = root.querySelector('[data-iw-top-control=color]');
            const outlineColor = root.querySelector('[data-iw-top-control=outline-color]');
            color.classList.add('iep-host-color');
            outlineColor.classList.add('iep-host-color');
            root.querySelector('[data-iw-top-control=fill]').classList.add('iep-host-color');
            // One row owns every per-tool parameter, so the arrow's colour / 粗细 /
            // 描边颜色 / 描边宽度 / 不透明度 are adjusted side by side instead of being
            // split between the header and a submenu. The relative order keeps each
            // swatch next to the slider it belongs to.
            const quick = document.createElement('div');
            quick.className = 'iep-host-quick';
            quick.append(
                color,
                root.querySelector('[data-iw-top-control=width]'),
                outlineColor,
                root.querySelector('[data-iw-top-control=outline-width]'),
                root.querySelector('[data-iw-top-control=opacity]')
            );
            // Crop ratio / extension background stay in the topbar, shown only for the
            // crop tool (every other tool keeps this holder hidden).
            const cropParams = document.createElement('div');
            cropParams.className = 'iep-host-crop-params';
            cropParams.hidden = true;
            cropParams.append(root.querySelector('.iw-editor-topbar'));
            const history = root.querySelector('.iep-history');
            history.classList.add('le-edit-history');
            const extras = document.createElement('div');
            extras.className = 'iep-host-extras';
            extras.append(root.querySelector('[data-iep-action=help]'));
            // 复位 and 快捷键 stay reachable no matter which tool owns the parameters.
            history.append(root.querySelector('[data-iw-action=reset-editor]'), extras);
            root.querySelector('.iw-header').prepend(tools, quick, cropParams, history);
            root.querySelector('[data-iw-action=reset-editor]').setAttribute('aria-label', '复位');
            root.querySelector('.iep-document-bar').hidden = true;
        }
        hydrateInlineEditor();
        syncInlineToolButtons();
        syncInlineEditorHistoryButtons();
        syncInlineToolSettingsInputs();
        syncEditorGenerationControls();
        syncGenerationTargetUi();
        syncGenerationParamsUi();
        syncReferenceStatus();
    }

    function allGenerationTargets() {
        return [
            ...(state.generationTargets.imageModels || []),
            ...(state.generationTargets.aiApps || []),
            ...(state.generationTargets.workflows || [])
        ];
    }

    function targetSupportsAction(action) {
        const target = state.selectedGenerationTarget;
        return Boolean(target && Array.isArray(target.actions) && target.actions.includes(action));
    }

    function generationTargetTypeLabel(target = state.selectedGenerationTarget) {
        if (target?.type === 'ai_app') return 'AI 应用';
        if (target?.type === 'workflow') return '工作流';
        return '生图模型';
    }

    function generationAspectRatioLabel(value) {
        return value === 'auto' ? '自动比例' : String(value || '自动比例');
    }

    function positionGenerationPopover(menu, trigger, { width, align = 'left', zIndex = 140 } = {}) {
        if (!menu || menu.hidden || !trigger || !trigger.getClientRects().length) return;
        const viewport = window.visualViewport;
        const viewportWidth = viewport?.width || document.documentElement.clientWidth || window.innerWidth;
        const viewportHeight = viewport?.height || window.innerHeight || document.documentElement.clientHeight;
        if (!(viewportWidth > 0 && viewportHeight > 0)) return;
        const margin = Math.min(8, viewportWidth / 4, viewportHeight / 4);
        const leftEdge = (viewport?.offsetLeft || 0) + margin;
        const topEdge = (viewport?.offsetTop || 0) + margin;
        const rightEdge = leftEdge + viewportWidth - margin * 2;
        const bottomEdge = topEdge + viewportHeight - margin * 2;
        const anchor = trigger.getBoundingClientRect();
        const popoverWidth = Math.min(width || Math.max(88, anchor.width), rightEdge - leftEdge);
        const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
        // Keep the original DOM parent for keyboard and outside-click handling.
        // Fixed positioning escapes the header's horizontal scroll clipping.
        Object.assign(menu.style, {
            position: 'fixed', boxSizing: 'border-box', zIndex: String(zIndex), margin: '0',
            width: `${popoverWidth}px`, minWidth: '0', maxWidth: `${rightEdge - leftEdge}px`,
            left: `${clamp(align === 'right' ? anchor.right - popoverWidth : anchor.left, leftEdge, rightEdge - popoverWidth)}px`,
            right: 'auto', top: `${topEdge}px`, bottom: 'auto',
            maxHeight: `${bottomEdge - topEdge}px`, overflowY: 'auto'
        });
        const customPanel = menu.querySelector('.iep-custom-dialog-panel');
        if (customPanel) {
            // The outer popover owns scrolling when a virtual keyboard reduces the viewport.
            customPanel.style.maxHeight = 'none';
            customPanel.style.overflowY = 'visible';
        }
        const naturalHeight = menu.scrollHeight || menu.getBoundingClientRect().height;
        const below = Math.max(0, bottomEdge - Math.max(topEdge, anchor.bottom + 6));
        const above = Math.max(0, Math.min(bottomEdge, anchor.top - 6) - topEdge);
        const openAbove = below < naturalHeight && above > below;
        const availableHeight = Math.max(1, openAbove ? above : below);
        const height = Math.min(naturalHeight, availableHeight);
        menu.style.maxHeight = `${availableHeight}px`;
        menu.style.top = `${clamp(openAbove ? anchor.top - 6 - height : anchor.bottom + 6, topEdge, bottomEdge - height)}px`;
    }

    function syncGenerationPopoverPositions() {
        const root = state.root;
        if (!root || !state.isOpen) return;
        positionGenerationPopover(root.querySelector('[data-iep-target-menu]'), root.querySelector('[data-iep-target-trigger]'), { width: 390 });
        root.querySelectorAll('[data-iep-param-trigger]').forEach(trigger => {
            positionGenerationPopover(root.querySelector(`[data-iep-param-menu="${trigger.dataset.iepParamTrigger}"]`), trigger, { align: 'right' });
        });
        positionGenerationPopover(root.querySelector('[data-iep-custom-dialog]'), root.querySelector('[data-iep-generate="custom"]'), { width: 360, align: 'right' });
        root.querySelectorAll('[data-iw-top-select]').forEach(select => {
            if (!select.classList.contains('is-open')) return;
            const trigger = select.querySelector('[data-iw-top-select-trigger]');
            if (!trigger?.getClientRects().length) {
                select.classList.remove('is-open');
                trigger?.setAttribute('aria-expanded', 'false');
                return;
            }
            positionGenerationPopover(select.querySelector('[data-iw-top-select-dropdown]'), trigger, { width: Math.max(132, trigger.getBoundingClientRect().width) });
        });
        if (state.colorPicker) {
            const trigger = state.colorPicker.anchor || root.querySelector(`[data-iep-color-trigger="${state.colorPicker.target}"]`);
            if (!trigger?.getClientRects().length) closeColorPicker();
            else positionGenerationPopover(root.querySelector('[data-iep-color-picker]'), trigger, { width: state.hostOptions ? 320 : 260, zIndex: 160 });
        }
    }

    function handleGenerationPopoverViewportChange(event) {
        // Internal list scrolling must not repeatedly remeasure the popover itself.
        if (event?.type === 'scroll' && event.target !== state.root?.querySelector('.iw-header') && event.target !== window.visualViewport) return;
        syncGenerationPopoverPositions();
    }

    function syncGenerationParamsUi() {
        const root = state.root;
        if (!root) return;
        const isImageModel = state.selectedGenerationTarget?.type === 'ai_image';
        root.querySelectorAll('[data-iep-param-trigger]').forEach(trigger => {
            const name = trigger.dataset.iepParamTrigger;
            const open = state.generationParamsMenuOpen === name;
            trigger.disabled = state.generationParamsLoading || !isImageModel;
            trigger.setAttribute('aria-expanded', String(open));
            trigger.title = isImageModel ? '编辑清晰度和画面比例' : 'AI 应用和工作流按管理员配置执行';
            const menu = root.querySelector(`[data-iep-param-menu="${name}"]`);
            if (menu) menu.hidden = !open || !isImageModel;
            const value = root.querySelector(`[data-iep-param-value="${name}"]`);
            if (value) value.textContent = state.generationParamsLoading ? '加载中…' : !isImageModel ? '按配置' : name === 'imageSize' ? state.generationImageSize : generationAspectRatioLabel(state.generationAspectRatio).replace('比例', '');
        });
        const renderOptions = (name, values, selected) => {
            const container = root.querySelector(`[data-iep-param-options="${name}"]`);
            if (!container) return;
            container.innerHTML = (values || []).map(value => `
                <button type="button" class="iep-generation-param-option${String(value) === String(selected) ? ' is-selected' : ''}" data-iep-param="${escapeAttr(name)}" data-value="${escapeAttr(value)}" role="option" aria-selected="${String(value) === String(selected)}">
                    ${escapeHtml(name === 'aspectRatio' ? generationAspectRatioLabel(value).replace('比例', '') : value)}
                </button>
            `).join('');
        };
        renderOptions('imageSize', state.generationImageSizes, state.generationImageSize);
        renderOptions('aspectRatio', state.generationAspectRatios, state.generationAspectRatio);
        syncGenerationPopoverPositions();
    }

    async function loadGenerationOptionsForSelectedTarget() {
        const token = state.loadToken;
        const target = state.selectedGenerationTarget;
        if (target?.type !== 'ai_image') {
            state.generationParamsLoading = false;
            state.generationParamsMenuOpen = false;
            syncGenerationParamsUi();
            return;
        }
        const targetKey = `${target.type}:${target.id}`;
        state.generationParamsLoading = true;
        syncGenerationParamsUi();
        try {
            const options = await window.getImageEditorGenerationOptions?.(target);
            if (!state.isOpen || token !== state.loadToken || `${state.selectedGenerationTarget?.type}:${state.selectedGenerationTarget?.id}` !== targetKey) return;
            const sizes = Array.isArray(options?.imageSizes) && options.imageSizes.length ? options.imageSizes.map(String) : ['2K'];
            const ratios = Array.isArray(options?.aspectRatios) && options.aspectRatios.length ? options.aspectRatios.map(String) : ['auto'];
            const savedSize = readEditorPreference('imageEditorGenerationImageSize', options?.defaultImageSize || '2K');
            const savedRatio = readEditorPreference('imageEditorGenerationAspectRatio', options?.defaultAspectRatio || 'auto');
            state.generationImageSizes = sizes;
            state.generationAspectRatios = ratios;
            state.generationImageSize = sizes.includes(savedSize) ? savedSize : (sizes.includes(options?.defaultImageSize) ? options.defaultImageSize : sizes[0]);
            state.generationAspectRatio = ratios.includes(savedRatio) ? savedRatio : (ratios.includes(options?.defaultAspectRatio) ? options.defaultAspectRatio : ratios[0]);
        } catch (error) {
            if (!state.isOpen || token !== state.loadToken || `${state.selectedGenerationTarget?.type}:${state.selectedGenerationTarget?.id}` !== targetKey) return;
            console.warn('加载图片编辑生成参数失败:', error);
            state.generationImageSizes = ['2K'];
            state.generationAspectRatios = ['auto'];
            state.generationImageSize = '2K';
            state.generationAspectRatio = 'auto';
        } finally {
            if (state.isOpen && token === state.loadToken && `${state.selectedGenerationTarget?.type}:${state.selectedGenerationTarget?.id}` === targetKey) {
                state.generationParamsLoading = false;
                syncGenerationParamsUi();
            }
        }
    }

    function syncGenerationTargetUi() {
        const root = state.root;
        if (!root) return;
        const target = state.selectedGenerationTarget;
        const label = root.querySelector('[data-iep-target-label]');
        if (label) {
            const text = state.generationTargetsLoading ? '加载可用目标…' : (target?.label || '暂无可用目标');
            if (!state.generationTargetsLoading && target?.type === 'ai_image') window.ImageModelOptions.renderBrandLabel(label, target, text);
            else label.textContent = text;
        }
        const typeLabel = root.querySelector('[data-iep-target-type]');
        if (typeLabel) typeLabel.textContent = generationTargetTypeLabel(target);
        const trigger = root.querySelector('[data-iep-target-trigger]');
        if (trigger) {
            trigger.disabled = state.generationTargetsLoading || !allGenerationTargets().length;
            trigger.setAttribute('aria-expanded', state.generationTargetMenuOpen ? 'true' : 'false');
        }
        const menu = root.querySelector('[data-iep-target-menu]');
        if (menu) menu.hidden = !state.generationTargetMenuOpen;
        root.querySelectorAll('[data-iep-target-tab]').forEach(tab => {
            const active = tab.dataset.iepTargetTab === state.generationTargetTab;
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const list = root.querySelector('[data-iep-target-list]');
        if (list) {
            const targets = state.generationTargets[state.generationTargetTab] || [];
            list.innerHTML = targets.length ? targets.map(item => {
                const selected = target?.type === item.type && String(target?.id) === String(item.id);
                const actionLabels = (item.actions || []).filter(action => action !== 'custom').map(action => action === 'remove' ? '移除' : '扩图').join(' · ');
                const model = item.type === 'ai_image';
                const body = model ? window.ImageModelOptions.brandOptionHtml(item, item.label, { hasReferenceImages: true })
                    : `<span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.subtitle || actionLabels || generationTargetTypeLabel(item))}</small></span>`;
                return `<button type="button" class="iep-generation-target-option${model ? ' model-brand-option' : ''}${selected ? ' is-selected' : ''}" role="option" aria-selected="${selected}" data-iep-target-id="${escapeAttr(item.id)}" data-iep-target-type="${escapeAttr(item.type)}">${body}${actionLabels ? `<em>${escapeHtml(actionLabels)}</em>` : ''}</button>`;
            }).join('') : `<div class="iep-generation-target-empty">${state.generationTargetsLoading ? '正在加载…' : '管理员尚未配置可用项'}</div>`;
        }
        root.classList.toggle('is-non-model-target', Boolean(target && target.type !== 'ai_image'));
        syncGenerationParamsUi();
    }

    async function loadGenerationTargets() {
        const token = state.loadToken;
        state.generationTargetsLoading = true;
        syncGenerationTargetUi();
        try {
            const targets = await window.getImageEditorGenerationTargets?.();
            if (!state.isOpen || token !== state.loadToken) return;
            state.generationTargets = targets || { imageModels: [], aiApps: [], workflows: [] };
            const saved = readEditorPreference('imageEditorGenerationTarget', '');
            const available = allGenerationTargets();
            state.selectedGenerationTarget = available.find(item => `${item.type}:${item.id}` === saved)
                || available.find(item => item.type === 'ai_image')
                || available[0]
                || null;
            if (state.selectedGenerationTarget) {
                state.generationTargetTab = state.selectedGenerationTarget.type === 'ai_app'
                    ? 'aiApps'
                    : state.selectedGenerationTarget.type === 'workflow' ? 'workflows' : 'imageModels';
                writeEditorPreference('imageEditorGenerationTarget', `${state.selectedGenerationTarget.type}:${state.selectedGenerationTarget.id}`);
            }
            await loadGenerationOptionsForSelectedTarget();
        } catch (error) {
            if (!state.isOpen || token !== state.loadToken) return;
            console.error('加载图片编辑目标失败:', error);
            setEditorGenerationError(error.message || '加载图片编辑目标失败');
        } finally {
            if (!state.isOpen || token !== state.loadToken) return;
            state.generationTargetsLoading = false;
            syncGenerationTargetUi();
            syncEditorGenerationControls();
        }
    }

    function syncEditorGenerationControls() {
        const root = state.root;
        if (!root) return;
        const removeBtn = root.querySelector('[data-iep-generate="remove"]');
        const outpaintBtn = root.querySelector('[data-iep-generate="outpaint"]');
        const customBtn = root.querySelector('[data-iep-generate="custom"]');
        if (removeBtn) removeBtn.disabled = !inlineEditor.imageLoaded || state.isGenerating || !state.editorHasMarks || !targetSupportsAction('remove');
        if (outpaintBtn) outpaintBtn.disabled = !inlineEditor.imageLoaded || state.isGenerating || !state.editorHasOutpaint || !targetSupportsAction('outpaint');
        if (customBtn) {
            customBtn.disabled = !inlineEditor.imageLoaded || state.isGenerating || !targetSupportsAction('custom');
            customBtn.title = targetSupportsAction('custom') ? '自定义图片编辑提示词' : '自定义提示词仅适用于生图模型';
            customBtn.setAttribute('aria-expanded', state.customDialogOpen ? 'true' : 'false');
        }
        root.querySelectorAll('[data-iep-action="cancel"], [data-iep-action="apply"]').forEach(button => {
            if (button.dataset.iepAction === 'cancel') button.disabled = state.isCommitting;
            if (button.dataset.iepAction === 'apply') button.disabled = state.isGenerating || state.isApplying || !inlineEditor.imageLoaded;
        });
        const customCancel = root.querySelector('[data-iep-action="custom-cancel"]');
        if (customCancel) customCancel.disabled = state.isGenerating;
        const customDialog = root.querySelector('.iep-custom-dialog-panel');
        if (customDialog) customDialog.setAttribute('aria-busy', state.isGenerating ? 'true' : 'false');
        root.classList.toggle('is-generating', state.isGenerating);
    }

    function syncEditorTopbarContext() {
        const root = state.root;
        const topbar = root?.querySelector('.iw-editor-topbar');
        if (!topbar) return;
        const context = getEditorTopbarContext();
        const cropParams = root.querySelector('.iep-host-crop-params');
        if (cropParams) {
            const crop = context.tool === 'extend';
            const quick = root.querySelector('.iep-host-quick');
            // The quick row owns every annotation parameter; the topbar is only the crop
            // tool's ratio / background, so it collapses for every other tool.
            cropParams.hidden = !crop;
            if (quick) quick.hidden = ![...context.controls].some(name => HOST_QUICK_CONTROLS.has(name));
            root.querySelector('.iep-document-actions').hidden = crop;
        }
        root.dataset.iwActiveEditTool = context.tool;
        root.dataset.iwSelectedObjectType = context.selectedType;
        const mode = topbar.querySelector('[data-iw-top-mode]');
        const modeIcon = topbar.querySelector('[data-iw-top-mode-icon]');
        const modeLabel = topbar.querySelector('[data-iw-top-mode-label]');
        if (mode) mode.setAttribute('title', context.label);
        if (modeIcon) modeIcon.innerHTML = EDITOR_TOOL_ICONS[context.tool] || EDITOR_TOOL_ICONS.select;
        if (modeLabel) modeLabel.textContent = context.label;
        root.querySelectorAll('[data-iw-top-control]').forEach(field => {
            const visible = context.controls.has(field.dataset.iwTopControl);
            field.hidden = !visible;
            field.classList.toggle('is-hidden', !visible);
        });
        // Size and opacity can live in the header quick row, so look them up from the root.
        const widthLabel = root.querySelector('#iwBrushWidthLabel');
        const outlineLabel = root.querySelector('#iwOutlineWidthLabel');
        if (widthLabel) widthLabel.textContent = context.widthLabel;
        if (outlineLabel) outlineLabel.textContent = context.outlineLabel;
        const outlineMin = context.tool === 'mark' || context.tool === 'ellipse' || context.selectedType === 'mark' ? '1' : '0';
        for (const id of ['iwOutlineWidth', 'iwOutlineWidthNumber']) root.querySelector(`#${id}`)?.setAttribute('min', outlineMin);
        const opacityLabel = root.querySelector('#iwBrushOpacityLabel');
        if (opacityLabel) opacityLabel.textContent = context.opacityLabel;
        root.querySelector('#iwBrushOpacityNumber')?.setAttribute('aria-label', `${context.opacityLabel}百分比`);
        syncGenerationPopoverPositions();
    }

    function syncInlineToolButtons() {
        const root = state.root;
        if (!root) return;
        const shapeNames = {mark:'矩形', ellipse:'圆形'};
        const shapeButton = root.querySelector('[data-host-shape]');
        if (shapeButton) {
            const tool = HOST_SHAPE_TOOLS.includes(state.activeEditTool) ? state.activeEditTool : '';
            const label = tool ? shapeNames[tool] : '形状';
            shapeButton.classList.toggle('is-active', Boolean(tool));
            shapeButton.setAttribute('aria-pressed', String(Boolean(tool)));
            if (shapeButton.dataset.shapeTool !== tool) {
                shapeButton.dataset.shapeTool = tool;
                shapeButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${EDITOR_TOOL_ICONS[tool || 'mark']}</svg>${label}`;
                shapeButton.title = tool ? `${label} (${TOOL_KEYS[tool]})；${TOOL_HINTS[tool]}` : '选择矩形或圆形 (M / Shift+M)；Alt 从中心绘制，Shift 等比';
            }
        }
        root.querySelectorAll('[data-iw-editor-tool]').forEach(btn => {
            const active = btn.dataset.iwEditorTool === state.activeEditTool;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    function syncInlineEditorHistoryButtons() {
        const root = state.root;
        if (!root) return;
        const resetBtn = root.querySelector('[data-iw-action="reset-editor"]');
        const undoBtn = root.querySelector('[data-iw-action="undo-editor"]');
        const redoBtn = root.querySelector('[data-iw-action="redo-editor"]');
        if (resetBtn) {
            const canReset = hasInlineEditorEdits();
            resetBtn.disabled = !canReset;
            resetBtn.setAttribute('aria-disabled', canReset ? 'false' : 'true');
        }
        if (undoBtn) {
            undoBtn.disabled = !state.editorCanUndo;
            undoBtn.setAttribute('aria-disabled', state.editorCanUndo ? 'false' : 'true');
        }
        if (redoBtn) {
            redoBtn.disabled = !state.editorCanRedo;
            redoBtn.setAttribute('aria-disabled', state.editorCanRedo ? 'false' : 'true');
        }
    }

    function syncInlineToolSettingsInputs() {
        const root = state.root;
        if (!root) return;
        const color = state.editorBrushColor || '#ef4444';
        const widthMin = Math.max(1, Math.round(Number(state.editorBrushWidthMin) || 1));
        const widthMax = Math.max(widthMin + 1, Math.round(Number(state.editorBrushWidthMax) || 500));
        const width = Math.max(widthMin, Math.min(widthMax, Number(state.editorBrushWidth) || widthMin));
        // Bounds first: a range input clamps its value to the current min / max.
        for (const input of [root.querySelector('#iwBrushWidth'), root.querySelector('#iwBrushWidthNumber')]) {
            if (!input) continue;
            if (input.min !== String(widthMin)) input.min = String(widthMin);
            if (input.max !== String(widthMax)) input.max = String(widthMax);
        }
        const opacity = Math.round(Math.max(0.01, Math.min(1, Number(state.editorBrushOpacity) || 1)) * 100);
        const outlineColor = state.editorOutlineColor || '#ffffff';
        const outlineWidth = Math.max(0, Math.min(80, Number(state.editorOutlineWidth) || 0));
        const fillColor = normalizeHexColor(state.editorFillColor || DEFAULT_CROP_FILL_COLOR, DEFAULT_CROP_FILL_COLOR);
        const fillPresetValue = getSelectedCropFillPresetValue(fillColor);
        const ratio = state.editorCropRatio || 'free';
        const ratioInfo = parseInlineCropRatio(ratio);
        const ratioSelectValue = state.editorCropRatioMode === 'custom'
            ? 'custom'
            : ratioInfo.value === 'free'
                ? 'free'
                : CROP_RATIO_PRESETS.includes(ratioInfo.value) ? ratioInfo.value : 'custom';
        const values = {
            iwBrushColor: color,
            iwBrushWidth: String(width),
            iwBrushWidthNumber: String(width),
            iwBrushOpacity: String(opacity),
            iwBrushOpacityNumber: String(opacity),
            iwOutlineColor: outlineColor,
            iwOutlineWidth: String(outlineWidth),
            iwOutlineWidthNumber: String(outlineWidth),
            iwFillColor: fillColor,
            iwFillPreset: fillPresetValue,
            iwCropRatio: ratioSelectValue,
            iwCropRatioWidth: formatCropRatioNumber(ratioInfo.width),
            iwCropRatioHeight: formatCropRatioNumber(ratioInfo.height)
        };
        for (const [id, value] of Object.entries(values)) {
            const input = root.querySelector(`#${id}`);
            if (input && input !== document.activeElement && input.value !== value) input.value = value;
        }
        root.querySelectorAll('[data-iep-color-trigger]').forEach(button => {
            const colorValue = values[button.dataset.iepColorTrigger];
            if (colorValue) button.querySelector('[data-iep-color-swatch]').style.background = colorValue;
        });
        root.querySelectorAll('[data-iep-color]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.iepColor === color)));
        root.querySelectorAll('.iw-top-range input[type="range"]').forEach(input => {
            const progress = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100;
            input.style.setProperty('--iep-range-progress', `${Math.min(100, Math.max(0, progress))}%`);
            input.setAttribute('aria-label', input.id === 'iwBrushOpacity' ? '不透明度' : input.id === 'iwOutlineWidth' ? '描边粗细' : '大小');
            input.setAttribute('aria-valuetext', `${input.value}${input.id === 'iwBrushOpacity' ? '%' : ' px'}`);
        });
        const ratioCustom = root.querySelector('[data-iw-ratio-custom]');
        if (ratioCustom) {
            const visible = ratioSelectValue === 'custom';
            ratioCustom.hidden = !visible;
            ratioCustom.classList.toggle('is-hidden', !visible);
        }
        const fillCustom = root.querySelector('[data-iw-fill-custom]');
        if (fillCustom) {
            const visible = fillPresetValue === 'custom';
            fillCustom.hidden = !visible;
            fillCustom.classList.toggle('is-hidden', !visible);
        }
        const fillSwatch = root.querySelector('[data-iw-fill-swatch]');
        if (fillSwatch) {
            fillSwatch.style.setProperty('--iw-fill-swatch-color', fillColor);
            fillSwatch.classList.toggle('is-white', fillColor === '#ffffff');
        }
        const ratioLabel = root.querySelector('[data-iw-top-select-label="ratio"]');
        if (ratioLabel) ratioLabel.textContent = getCropRatioMenuLabel(ratioSelectValue);
        root.querySelectorAll('[data-iw-ratio-shape]').forEach(shape => {
            const value = shape.closest('[data-iw-top-select-trigger]') ? state.editorCropRatio : shape.dataset.iwRatioShape;
            window.GenerateOptionsControls?.applyAspectRatioThumbShape?.(shape, value === 'free' || value === 'custom' ? 'auto' : value);
        });
        const fillLabel = root.querySelector('[data-iw-top-select-label="fill"]');
        if (fillLabel) fillLabel.textContent = getCropFillPresetLabel(fillPresetValue);
        root.querySelectorAll('[data-iw-top-select-option="ratio"]').forEach(option => {
            const selected = option.dataset.value === ratioSelectValue;
            option.classList.toggle('selected', selected);
            option.setAttribute('aria-selected', selected ? 'true' : 'false');
        });
        root.querySelectorAll('[data-iw-top-select-option="fill"]').forEach(option => {
            const selected = option.dataset.value === fillPresetValue;
            option.classList.toggle('selected', selected);
            option.setAttribute('aria-selected', selected ? 'true' : 'false');
        });
        syncEditorTopbarContext();
    }

    function setInlineBrushOptions(next = {}, options = {}) {
        if (next.color) {
            state.editorBrushColor = String(next.color);
            writeEditorPreference('imageEditorBrushColor', state.editorBrushColor);
        }
        if (next.width !== undefined) {
            state.editorBrushWidth = Math.max(state.editorBrushWidthMin, Math.min(state.editorBrushWidthMax, parseInt(next.width, 10) || state.editorBrushWidthMin));
            if (['brush','eraser'].includes(state.activeEditTool)) {
                window.BrowserStorage?.local.setItem('localEditBrushSize', String(state.editorBrushWidth));
                const shortEdge = Math.min(Number(inlineEditor.imageWidth), Number(inlineEditor.imageHeight));
                if (shortEdge > 0) window.BrowserStorage?.local.setItem('imageEditorBrushPercent', String(Math.max(.2, Math.min(100, state.editorBrushWidth / shortEdge * 100))));
            }
        }
        if (next.opacity !== undefined) {
            const opacity = Number(next.opacity);
            state.editorBrushOpacity = Math.max(0.01, Math.min(1, Number.isFinite(opacity) ? opacity : 1));
            // Colour, size and opacity are one set of brush preferences: remembering only the
            // first two made a freshly opened editor show a colour the user picked earlier next
            // to an opacity they never chose.
            writeEditorPreference('imageEditorBrushOpacity', String(state.editorBrushOpacity));
        }
        if (next.outlineColor) state.editorOutlineColor = String(next.outlineColor);
        if (next.outlineWidth !== undefined) state.editorOutlineWidth = Math.max(0, Math.min(80, parseInt(next.outlineWidth, 10) || 0));
        if (next.fillColor) {
            state.editorFillColor = normalizeInlineFillColor(next.fillColor);
            writeEditorPreference('imageEditorFillColor', state.editorFillColor);
        }
        syncInlineToolSettingsInputs();
        postInlineEditorMessage({ type: 'setBrush', brush: getEditorBrushOptions() });
        if (options.refocus) restoreInlineEditorInteractionFocus();
    }

    function setInlineCropRatio(ratio = 'free', custom = {}, options = {}) {
        let nextRatio = String(ratio || 'free');
        const isCustomMode = nextRatio === 'custom';
        if (nextRatio === 'custom') {
            const width = custom.width !== undefined ? custom.width : state.editorCustomRatioW;
            const height = custom.height !== undefined ? custom.height : state.editorCustomRatioH;
            nextRatio = `${formatCropRatioNumber(width)}:${formatCropRatioNumber(height)}`;
        }
        const parsed = parseInlineCropRatio(nextRatio);
        state.editorCropRatio = parsed.value;
        state.editorCropRatioMode = isCustomMode || parsed.custom ? 'custom' : 'preset';
        if (parsed.value !== 'free') {
            state.editorCustomRatioW = parsed.width;
            state.editorCustomRatioH = parsed.height;
        }
        syncInlineToolSettingsInputs();
        postInlineEditorMessage({ type: 'setCropRatio', ratio: state.editorCropRatio });
        if (options.refocus) restoreInlineEditorInteractionFocus();
    }

    function setInlineEditorTool(tool) {
        if (!inlineEditor.imageLoaded) return;
        const nextTool = EDITOR_TOOLS.includes(tool) ? tool : 'select';
        if (!state.annotationsVisible) {
            state.annotationsVisible = true;
            postInlineEditorMessage({ type: 'setAnnotationsVisible', visible: true });
        }
        state.activeEditTool = nextTool;
        state.root.querySelectorAll('.le-shapes[open]').forEach(menu => { menu.open = false; });
        syncInlineToolButtons();
        syncEditorTopbarContext();
        postInlineEditorMessage({ type: 'setTool', tool: nextTool, focus: !state.hostOptions?.sharedStage });
        syncReferenceStatus();
        if (!state.hostOptions?.sharedStage) { focusInlineEditorFrame(); requestAnimationFrame(() => focusInlineEditorFrame()); }
    }

    function closeTopbarSelectMenus(except = null) {
        const root = state.root;
        if (!root) return;
        root.querySelectorAll('[data-iw-top-select]').forEach(menu => {
            if (except && menu === except) return;
            menu.classList.remove('is-open');
            menu.querySelector('[data-iw-top-select-trigger]')?.setAttribute('aria-expanded', 'false');
        });
    }

    function chooseTopbarSelectOption(option) {
        if (!option || option.disabled) return;
        const name = option.dataset.iwTopSelectOption;
        const value = option.dataset.value || '';
        const selectId = name === 'ratio' ? 'iwCropRatio' : name === 'fill' ? 'iwFillPreset' : '';
        const nativeSelect = selectId ? state.root?.querySelector(`#${selectId}`) : null;
        if (!nativeSelect) return;
        nativeSelect.value = value;
        closeTopbarSelectMenus();
        nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
        syncInlineToolSettingsInputs();
    }

    async function handleApply() {
        if (!state.isOpen || state.isApplying || state.isGenerating || !inlineEditor.imageLoaded) return;
        const token = state.loadToken;
        state.isApplying = true;
        const applyBtn = state.root?.querySelector('[data-iep-action="apply"]');
        if (applyBtn) {
            applyBtn.disabled = true;
            applyBtn.textContent = '处理中';
        }
        try {
            const payload = await requestInlineEditorComposite();
            if (!state.isOpen || token !== state.loadToken) return;
            state.isCommitting = true;
            syncEditorGenerationControls();
            if (typeof state.onConfirm === 'function') {
                const result = await state.onConfirm(payload.dataUrl, { cropState: payload.cropState || null, unchanged: payload.unchanged === true });
                if (result === false || result?.success === false) throw new Error(result?.error || '参考图未能返回，请重试');
            }
            state.confirmed = true;
            close({ confirmed: true });
        } catch (error) {
            if (!state.isOpen || token !== state.loadToken) return;
            console.error('应用图片编辑失败:', error);
            notifyUser(error.message || '应用失败', 'error');
            state.isApplying = false;
            state.isCommitting = false;
            state.confirmed = false;
            syncEditorGenerationControls();
            if (applyBtn) {
                applyBtn.disabled = false;
                applyBtn.textContent = state.applyLabel;
            }
        }
    }

    function setEditorGenerationError(message = '') {
        state.generationError = String(message || '');
        const errorEl = state.root?.querySelector('.iep-generation-error');
        if (errorEl) {
            errorEl.textContent = state.generationError;
            errorEl.hidden = !state.generationError || state.customDialogOpen;
        }
        const customError = state.root?.querySelector('[data-iep-custom-error]');
        if (customError) {
            customError.textContent = state.customDialogOpen ? state.generationError : '';
            customError.hidden = !state.customDialogOpen || !state.generationError;
        }
    }

    function setEditorGenerationBusy(busy) {
        state.isGenerating = Boolean(busy);
        const submit = state.root?.querySelector('[data-iep-action="custom-submit"]');
        if (submit) {
            submit.disabled = state.isGenerating;
            submit.textContent = state.isGenerating ? '正在创建任务' : '开始生成';
        }
        syncEditorGenerationControls();
    }

    async function loadEditorActionPrompt(action, cropState) {
        const response = await fetch('/api/prompt/editor-action', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action,
                markColor: state.editorBrushColor || DEFAULT_EDITOR_MARK_COLOR,
                fillColor: state.editorFillColor || DEFAULT_CROP_FILL_COLOR,
                extensionSides: getInlineOutpaintSides(cropState)
            })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success || !result.prompt) {
            throw new Error(result.error || '无法读取后台图片编辑提示词');
        }
        return result;
    }

    async function runEditorGeneration(action, customPrompt = '', cardTarget = {}) {
        if (!state.isOpen || state.isGenerating || state.isApplying || !state.sourceImage || !inlineEditor.imageLoaded) return;
        const token = state.loadToken;
        if (action === 'remove' && !state.editorHasMarks) {
            setEditorGenerationError('请先标出需要移除的区域；其他修改请使用自定义提示词。');
            return;
        }
        if (action === 'outpaint' && !state.editorHasOutpaint) {
            setEditorGenerationError('请先用裁切工具把画布向至少一个方向外扩。');
            return;
        }
        const trimmedCustomPrompt = String(customPrompt || '').trim();
        if (action === 'custom' && !trimmedCustomPrompt) {
            setEditorGenerationError('请输入自定义编辑要求。');
            state.root?.querySelector('#iepCustomPrompt')?.focus();
            return;
        }

        setEditorGenerationError('');
        setEditorGenerationBusy(true);
        try {
            const composite = await requestInlineEditorComposite();
            if (!state.isOpen || token !== state.loadToken) return;
            const cropState = composite.cropState || state.initialCropState || null;
            const customContext = window.ImageEditorReference?.buildGuide(cropState, { action }) || '';
            const usesModelPrompt = state.selectedGenerationTarget?.type === 'ai_image';
            const promptResult = action === 'custom'
                ? { prompt: [trimmedCustomPrompt, customContext].filter(Boolean).join('\n'), templateId: null, templateType: 'custom' }
                : usesModelPrompt
                    ? await loadEditorActionPrompt(action, cropState)
                    : { prompt: '', templateId: null, templateType: null };
            if (action !== 'custom' && usesModelPrompt && customContext) {
                promptResult.prompt = [promptResult.prompt, customContext].join('\n');
            }
            if (!state.isOpen || token !== state.loadToken) return;
            const generator = state.onGenerate || window.generateImageFromEditor;
            if (typeof generator !== 'function') throw new Error('图片生成入口尚未加载');
            state.isCommitting = true;
            syncEditorGenerationControls();
            const result = await generator({
                ...cardTarget, action,
                prompt: promptResult.prompt,
                templateId: promptResult.templateId || null,
                templateType: promptResult.templateType || null,
                dataUrl: composite.dataUrl,
                cropState,
                markColor: state.editorBrushColor || DEFAULT_EDITOR_MARK_COLOR,
                fillColor: state.editorFillColor || DEFAULT_CROP_FILL_COLOR,
                extensionSides: getInlineOutpaintSides(cropState),
                placeholderAspectRatio: getInlineOutputAspect(cropState),
                modelLabel: state.selectedGenerationTarget?.label || '',
                imageSize: state.generationImageSize,
                aspectRatio: state.generationAspectRatio,
                target: state.selectedGenerationTarget,
                sourceImageId: state.sourceImageId,
                sourceNodeId: state.sourceNodeId,
                sourceProjectId: state.sourceProjectId,
                originView: state.originView
            });
            if (result !== true && result?.success !== true) {
                throw new Error(result?.error || '图片生成任务创建失败');
            }
            state.confirmed = true;
            close({ confirmed: true });
        } catch (error) {
            if (!state.isOpen || token !== state.loadToken) return;
            state.isCommitting = false;
            console.error('图片编辑生图失败:', error);
            setEditorGenerationError(error.message || '图片生成任务创建失败');
            setEditorGenerationBusy(false);
        }
    }

    function openCustomGenerationDialog() {
        if (!targetSupportsAction('custom')) return;
        state.customDialogOpen = true;
        const dialog = state.root?.querySelector('[data-iep-custom-dialog]');
        if (dialog) dialog.hidden = false;
        state.root?.querySelector('[data-iep-generate="custom"]')?.setAttribute('aria-expanded', 'true');
        setEditorGenerationError('');
        syncGenerationPopoverPositions();
        requestAnimationFrame(() => state.root?.querySelector('#iepCustomPrompt')?.focus());
    }

    function closeCustomGenerationDialog({ restoreFocus = true } = {}) {
        if (state.isGenerating) return;
        state.customDialogOpen = false;
        const dialog = state.root?.querySelector('[data-iep-custom-dialog]');
        if (dialog) dialog.hidden = true;
        state.root?.querySelector('[data-iep-generate="custom"]')?.setAttribute('aria-expanded', 'false');
        setEditorGenerationError('');
        if (restoreFocus) restoreInlineEditorInteractionFocus();
    }

    function handlePointerDown(event) {
        const plane = event.target.closest?.('[data-iep-color-plane]');
        if (plane && state.colorPicker && event.button === 0) {
            event.preventDefault();
            plane.focus();
            plane.setPointerCapture(event.pointerId);
            const update = pointer => {
                if (!state.colorPicker) return;
                const rect = plane.getBoundingClientRect();
                state.colorPicker.s = Math.max(0, Math.min(1, (pointer.clientX - rect.left) / rect.width));
                state.colorPicker.v = Math.max(0, Math.min(1, 1 - (pointer.clientY - rect.top) / rect.height));
                syncColorPicker();
            };
            const finish = pointer => {
                update(pointer); applyPickerColor();
                plane.removeEventListener('pointermove', update);
                plane.removeEventListener('pointerup', finish);
                plane.removeEventListener('pointercancel', finish);
            };
            update(event);
            plane.addEventListener('pointermove', update);
            plane.addEventListener('pointerup', finish);
            plane.addEventListener('pointercancel', finish);
            return;
        }
        const editorToolBtn = event.target.closest?.('[data-iw-editor-tool]');
        if (!editorToolBtn || editorToolBtn.disabled) return;
        if (event.button !== undefined && event.button !== 0) return;
        // A shape button lives inside a native <details> menu. Switching tools closes
        // that menu, so doing it during pointerdown hides the pressed target while
        // Chromium is still dispatching the pointer sequence and can crash the
        // renderer. Let the normal click handler commit menu tool selections.
        if (editorToolBtn.closest?.('.le-shapes')) return;
        setInlineEditorTool(editorToolBtn.dataset.iwEditorTool);
    }

    async function handleClick(event) {
        const colorTrigger = event.target.closest('[data-iep-color-trigger]');
        if (colorTrigger) {
            if (!colorTrigger.disabled) openColorPicker(colorTrigger);
            return;
        }
        const preset = event.target.closest('[data-iep-picker-color]');
        if (preset && state.colorPicker) { Object.assign(state.colorPicker, colorToHsv(preset.dataset.iepPickerColor)); syncColorPicker(); applyPickerColor(); closeColorPicker(true); return; }
        if (event.target.closest('[data-iep-color-custom]') && state.colorPicker) { state.root.querySelector('[data-iep-color-advanced]').hidden = false; syncGenerationPopoverPositions(); state.root.querySelector('[data-iep-color-hex]').focus(); return; }
        if (event.target.closest('[data-iep-color-close]')) { closeColorPicker(true); return; }
        if (state.colorPicker && !event.target.closest('[data-iep-color-picker]')) closeColorPicker();
        const root = state.root;
        const swatch = event.target.closest?.('[data-iep-color]');
        if (swatch) {
            event.preventDefault();
            setInlineBrushOptions({ color: swatch.dataset.iepColor }, { refocus: true });
            return;
        }
        if (state.generationTargetMenuOpen && !event.target.closest?.('[data-iep-target-select]')) {
            state.generationTargetMenuOpen = false;
            syncGenerationTargetUi();
        }
        if (state.generationParamsMenuOpen && !event.target.closest?.('[data-iep-params-select]')) {
            state.generationParamsMenuOpen = false;
            syncGenerationParamsUi();
        }
        if (state.customDialogOpen
            && !event.target.closest?.('[data-iep-custom-dialog]')
            && !event.target.closest?.('[data-iep-generate="custom"]')) {
            closeCustomGenerationDialog({ restoreFocus: false });
        }
        const panelAction = event.target.closest('[data-iep-action]');
        if (panelAction) {
            event.preventDefault();
            event.stopPropagation();
            if (panelAction.disabled) return;
            const action = panelAction.dataset.iepAction;
            if (action === 'preview') {
                state.annotationsVisible = !state.annotationsVisible;
                postInlineEditorMessage({ type: 'setAnnotationsVisible', visible: state.annotationsVisible });
                syncReferenceStatus();
            }
            if (action === 'zoom-actual' || action === 'zoom-in' || action === 'zoom-out') {
                const zoom = action === 'zoom-actual' ? 1 : state.viewportScale * (action === 'zoom-in' ? 1.25 : 0.8);
                postInlineEditorMessage({ type: 'setZoom', zoom });
            }
            if (action === 'help' || action === 'help-close') {
                if (action === 'help') closeHostedPopovers();
                state.helpOpen = action === 'help';
                root.querySelector('[data-iep-help]').hidden = !state.helpOpen;
                root.querySelector('[data-iep-action="help"]')?.setAttribute('aria-expanded', String(state.helpOpen));
                if (state.helpOpen) root.querySelector('[data-iep-action="help-close"]')?.focus();
                else restoreInlineEditorInteractionFocus();
            }
            if (action === 'retry') {
                state.loadingError = '';
                setEditorGenerationError('');
                resetInlineEditorRuntimeState();
                state.latestCropState = state.initialCropState;
                render();
                const token = state.loadToken;
                prepareImageSource(state.sourceImage).then(dataUrl => {
                    if (!state.isOpen || token !== state.loadToken) return;
                    state.preparedDataUrl = dataUrl;
                    tryLoadInlineImage();
                }).catch(error => {
                    if (!state.isOpen || token !== state.loadToken) return;
                    state.loadingError = error.message || '图片加载失败';
                    syncReferenceStatus();
                });
            }
            if (panelAction.dataset.iepAction === 'cancel') close({ cancelled: true });
            if (panelAction.dataset.iepAction === 'apply') await handleApply();
            if (panelAction.dataset.iepAction === 'custom-cancel') closeCustomGenerationDialog();
            if (panelAction.dataset.iepAction === 'custom-submit') {
                await runEditorGeneration('custom', state.root?.querySelector('#iepCustomPrompt')?.value || '', event.detail?.resultGroupId ? event.detail : {});
            }
            return;
        }

        const generationAction = event.target.closest('[data-iep-generate]');
        if (generationAction) {
            event.preventDefault();
            event.stopPropagation();
            if (generationAction.disabled) return;
            const action = generationAction.dataset.iepGenerate;
            if (action === 'custom') {
                if (state.customDialogOpen) closeCustomGenerationDialog();
                else openCustomGenerationDialog();
            }
            else await runEditorGeneration(action, '', event.detail?.resultGroupId ? event.detail : {});
            return;
        }

        const targetTrigger = event.target.closest('[data-iep-target-trigger]');
        if (targetTrigger) {
            event.preventDefault();
            event.stopPropagation();
            if (!targetTrigger.disabled) {
                state.generationTargetMenuOpen = !state.generationTargetMenuOpen;
                state.generationParamsMenuOpen = false;
                syncGenerationTargetUi();
                syncGenerationParamsUi();
            }
            return;
        }
        const paramsTrigger = event.target.closest('[data-iep-param-trigger]');
        if (paramsTrigger) {
            event.preventDefault();
            event.stopPropagation();
            if (!paramsTrigger.disabled) {
                state.generationParamsMenuOpen = state.generationParamsMenuOpen === paramsTrigger.dataset.iepParamTrigger ? false : paramsTrigger.dataset.iepParamTrigger;
                state.generationTargetMenuOpen = false;
                syncGenerationTargetUi();
                syncGenerationParamsUi();
            }
            return;
        }
        const paramOption = event.target.closest('[data-iep-param]');
        if (paramOption) {
            event.preventDefault();
            event.stopPropagation();
            const name = paramOption.dataset.iepParam;
            const value = String(paramOption.dataset.value || '');
            if (name === 'imageSize' && state.generationImageSizes.includes(value)) {
                state.generationImageSize = value;
                writeEditorPreference('imageEditorGenerationImageSize', value);
            }
            if (name === 'aspectRatio' && state.generationAspectRatios.includes(value)) {
                state.generationAspectRatio = value;
                writeEditorPreference('imageEditorGenerationAspectRatio', value);
            }
            state.generationParamsMenuOpen = false;
            syncGenerationParamsUi();
            state.root.querySelector(`[data-iep-param-trigger="${name}"]`)?.focus();
            return;
        }
        const targetTab = event.target.closest('[data-iep-target-tab]');
        if (targetTab) {
            event.preventDefault();
            event.stopPropagation();
            state.generationTargetTab = targetTab.dataset.iepTargetTab || 'imageModels';
            syncGenerationTargetUi();
            return;
        }
        const targetOption = event.target.closest('[data-iep-target-id]');
        if (targetOption) {
            event.preventDefault();
            event.stopPropagation();
            state.selectedGenerationTarget = allGenerationTargets().find(item => item.type === targetOption.dataset.iepTargetType && String(item.id) === targetOption.dataset.iepTargetId) || state.selectedGenerationTarget;
            if (state.selectedGenerationTarget) writeEditorPreference('imageEditorGenerationTarget', `${state.selectedGenerationTarget.type}:${state.selectedGenerationTarget.id}`);
            state.generationTargetMenuOpen = false;
            state.generationParamsMenuOpen = false;
            closeCustomGenerationDialog({ restoreFocus: false });
            syncGenerationTargetUi();
            syncEditorGenerationControls();
            void loadGenerationOptionsForSelectedTarget();
            return;
        }

        const topSelectTrigger = event.target.closest('[data-iw-top-select-trigger]');
        if (topSelectTrigger) {
            event.preventDefault();
            event.stopPropagation();
            if (topSelectTrigger.disabled) return;
            const menu = topSelectTrigger.closest('[data-iw-top-select]');
            const willOpen = !menu?.classList.contains('is-open');
            closeTopbarSelectMenus(menu);
            if (menu) {
                menu.classList.toggle('is-open', willOpen);
                topSelectTrigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            }
            syncGenerationPopoverPositions();
            return;
        }

        const topSelectOption = event.target.closest('[data-iw-top-select-option]');
        if (topSelectOption) {
            event.preventDefault();
            event.stopPropagation();
            chooseTopbarSelectOption(topSelectOption);
            return;
        }

        if (!event.target.closest('[data-iw-top-select]')) closeTopbarSelectMenus();

        const editorToolBtn = event.target.closest('[data-iw-editor-tool]');
        if (editorToolBtn) {
            event.preventDefault();
            event.stopPropagation();
            if (!editorToolBtn.disabled) setInlineEditorTool(editorToolBtn.dataset.iwEditorTool);
            return;
        }

        const actionBtn = event.target.closest('[data-iw-action]');
        if (actionBtn) {
            const action = actionBtn.dataset.iwAction;
            event.preventDefault();
            event.stopPropagation();
            if (actionBtn.disabled || !inlineEditor.imageLoaded) return;
            if (action === 'reset-viewport') {
                postInlineEditorMessage({ type: 'resetViewport' });
            } else if (action === 'reset-editor') {
                if (hasInlineEditorEdits()) postInlineEditorMessage({ type: 'resetEditor' });
            } else if (action === 'undo-editor') {
                if (state.editorCanUndo) postInlineEditorMessage({ type: 'undoEdit' });
            } else if (action === 'redo-editor') {
                if (state.editorCanRedo) postInlineEditorMessage({ type: 'redoEdit' });
            }
            restoreInlineEditorInteractionFocus();
            return;
        }

        if (!root.contains(event.target)) closeTopbarSelectMenus();
    }

    function handleChange(event) {
        const target = event.target;
        if (state.colorPicker && target.closest('[data-iep-color-picker]')) {
            handleInput(event);
            if (target.hasAttribute('data-iep-color-hex') && !/^#?[0-9a-f]{6}$/i.test(target.value)) {
                target.value = hsvToColor(state.colorPicker).toUpperCase();
            }
            applyPickerColor();
            return;
        }
        if (target.matches?.('[data-iep-zoom]')) {
            postInlineEditorMessage({ type: 'setZoom', zoom: Math.max(2, Math.min(500, Number(target.value) || 100)) / 100 });
            restoreInlineEditorInteractionFocus();
            return;
        }
        if (target.id === 'iwBrushColor') {
            setInlineBrushOptions({ color: target.value }, { refocus: true });
            return;
        }
        if (target.id === 'iwOutlineColor') {
            setInlineBrushOptions({ outlineColor: target.value }, { refocus: true });
            return;
        }
        if (target.id === 'iwFillPreset') {
            if (target.value === 'custom') {
                state.editorFillPreset = 'custom';
                const fillCustom = state.root?.querySelector('[data-iw-fill-custom]');
                if (fillCustom) {
                    fillCustom.hidden = false;
                    fillCustom.classList.remove('is-hidden');
                }
                syncInlineToolSettingsInputs();
            } else {
                state.editorFillPreset = target.value;
                setInlineBrushOptions({ fillColor: target.value }, { refocus: true });
            }
            return;
        }
        if (target.id === 'iwFillColor') {
            state.editorFillPreset = 'custom';
            setInlineBrushOptions({ fillColor: target.value }, { refocus: true });
            return;
        }
        if (target.id === 'iwCropRatio') {
            const customWidth = state.root?.querySelector('#iwCropRatioWidth')?.value;
            const customHeight = state.root?.querySelector('#iwCropRatioHeight')?.value;
            setInlineCropRatio(target.value, { width: customWidth, height: customHeight }, { refocus: target.value !== 'custom' });
        }
    }

    function handleInput(event) {
        const target = event.target;
        if (state.colorPicker && target.closest('[data-iep-color-picker]')) {
            if (target.hasAttribute('data-iep-color-hue')) state.colorPicker.h = Number(target.value);
            if (target.hasAttribute('data-iep-color-saturation')) state.colorPicker.s = Math.max(0, Math.min(100, Number(target.value))) / 100;
            if (target.hasAttribute('data-iep-color-brightness')) state.colorPicker.v = Math.max(0, Math.min(100, Number(target.value))) / 100;
            if (target.hasAttribute('data-iep-color-hex') && /^#?[0-9a-f]{6}$/i.test(target.value)) {
                Object.assign(state.colorPicker, colorToHsv(`#${target.value.replace('#', '')}`));
            }
            syncColorPicker();
            return;
        }
        if (target.id === 'iepCustomPrompt') {
            if (state.generationError) setEditorGenerationError('');
            return;
        }
        if (target.id === 'iwCropRatioWidth' || target.id === 'iwCropRatioHeight') {
            const width = state.root?.querySelector('#iwCropRatioWidth')?.value;
            const height = state.root?.querySelector('#iwCropRatioHeight')?.value;
            if (width && height) setInlineCropRatio('custom', { width, height });
            return;
        }
        if (target.id === 'iwBrushWidth' || target.id === 'iwBrushWidthNumber') {
            if (target.value !== '') setInlineBrushOptions({ width: target.value });
            return;
        }
        if (target.id === 'iwBrushOpacity' || target.id === 'iwBrushOpacityNumber') {
            if (target.value !== '') setInlineBrushOptions({ opacity: Number(target.value) / 100 });
            return;
        }
        if (target.id === 'iwOutlineWidth' || target.id === 'iwOutlineWidthNumber') {
            if (target.value !== '') setInlineBrushOptions({ outlineWidth: target.value });
        }
    }

    function handleWheel(event) {
        if (!state.isOpen || !inlineEditor.iframe) return;
        const stageInner = state.root?.querySelector('.iw-stage-inner');
        if (!stageInner) return;
        const hitElement = document.elementFromPoint(event.clientX, event.clientY);
        const isInsideStage = event.target?.closest?.('.iw-stage-inner') || hitElement?.closest?.('.iw-stage-inner');
        if (!isInsideStage) return;
        const rect = inlineEditor.iframe.getBoundingClientRect();
        event.preventDefault();
        event.stopPropagation();
        postInlineEditorMessage({
            type: 'navigateWheel',
            clientX: event.clientX - rect.left,
            clientY: event.clientY - rect.top,
            deltaX: event.deltaX,
            deltaY: event.deltaY,
            deltaMode: event.deltaMode,
            altKey: event.altKey,
            ctrlKey: event.ctrlKey,
            shiftKey: event.shiftKey
        });
    }

    function isShortcutTextTarget(target) {
        if (!target || target === document || target === window) return false;
        if (target.isContentEditable) return true;
        const tagName = String(target.tagName || '').toLowerCase();
        // Only real text entry counts. Range and colour inputs must not swallow keyboard
        // shortcuts, otherwise dragging the size slider kills the opacity digits.
        if (tagName === 'input') return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(String(target.type || '').toLowerCase());
        return ['textarea', 'select'].includes(tagName);
    }

    function handleEditorEscape() {
        if (!state.isOpen) return false;
        if (state.colorPicker) { closeColorPicker(true); return true; }
        const topSelect = state.root?.querySelector('[data-iw-top-select].is-open');
        if (topSelect) {
            closeTopbarSelectMenus();
            topSelect.querySelector('[data-iw-top-select-trigger]')?.focus();
            return true;
        }
        if (state.helpOpen) {
            state.helpOpen = false;
            state.root.querySelector('[data-iep-help]').hidden = true;
            state.root.querySelector('[data-iep-action="help"]')?.setAttribute('aria-expanded', 'false');
            restoreInlineEditorInteractionFocus();
            return true;
        }
        if (state.customDialogOpen) {
            if (!state.isGenerating) closeCustomGenerationDialog();
            return true;
        }
        if (state.generationTargetMenuOpen) {
            state.generationTargetMenuOpen = false;
            syncGenerationTargetUi();
            state.root.querySelector('[data-iep-target-trigger]')?.focus();
            return true;
        }
        if (state.generationParamsMenuOpen) {
            const name = state.generationParamsMenuOpen;
            state.generationParamsMenuOpen = false;
            syncGenerationParamsUi();
            state.root.querySelector(`[data-iep-param-trigger="${name}"]`)?.focus();
            return true;
        }
        const toolMenu = state.root?.querySelector('.le-shapes[open]');
        if (toolMenu) {
            toolMenu.open = false;
            toolMenu.querySelector('summary')?.focus();
            return true;
        }
        if (state.hostOptions) state.hostOptions.onEscape?.();
        else close({ cancelled: true });
        return true;
    }

    function handleKeydown(event) {
        if (!state.isOpen) return;
        const shortcutRoot = state.hostOptions ? state.root.closest('.local-edit-dialog') || state.root : state.root;
        if (state.hostOptions && (state.root.dataset.hostMode === 'erase' || !shortcutRoot.getClientRects().length || state.root.closest('[inert]') || !shortcutRoot.contains(event.target))) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (!event.isComposing && event.key === 'Enter' && state.colorPicker && event.target.closest?.('[data-iep-color-picker]') && event.target.tagName === 'INPUT') {
            event.preventDefault();
            handleChange(event);
            closeColorPicker(true);
            return;
        }
        if (!event.isComposing && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            const trigger = event.target.closest?.('[data-iw-top-select-trigger], [data-iep-param-trigger], [data-iep-target-trigger]');
            if (trigger && !trigger.disabled && trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
            const menu = trigger?.closest('[data-iw-top-select], .iep-direct-param, .iep-generation-target')
                || event.target.closest?.('[data-iw-top-select].is-open, [data-iep-param-menu], [data-iep-target-menu]');
            const options = menu ? Array.from(menu.querySelectorAll('[role="option"], [data-iep-target-id]')).filter(option => !option.disabled && option.getClientRects().length) : [];
            if (options.length) {
                event.preventDefault();
                event.stopPropagation();
                const current = options.indexOf(event.target);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : current < 0
                    ? (event.key === 'ArrowUp' ? options.length - 1 : 0)
                    : (current + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
                options[next].focus({ preventScroll: true });
                options[next].scrollIntoView?.({ block: 'nearest' });
                return;
            }
        }
        if (state.colorPicker && event.target.closest?.('[data-iep-color-plane]') && event.key.startsWith('Arrow')) {
            event.preventDefault();
            const step = event.shiftKey ? .1 : .01;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') state.colorPicker.s = Math.max(0, Math.min(1, state.colorPicker.s + (event.key === 'ArrowRight' ? step : -step)));
            else state.colorPicker.v = Math.max(0, Math.min(1, state.colorPicker.v + (event.key === 'ArrowUp' ? step : -step)));
            syncColorPicker(); applyPickerColor(); return;
        }
        if (event.key === 'Tab') {
            const focusable = getFocusableElements();
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if ((!event.shiftKey && (event.target === last || event.target === state.root))
                || (event.shiftKey && (event.target === first || event.target === state.root))) {
                event.preventDefault();
                (event.shiftKey ? last : first)?.focus({ preventScroll: true });
            }
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (state.colorPicker || state.helpOpen || state.customDialogOpen || state.generationTargetMenuOpen || state.generationParamsMenuOpen || state.root?.querySelector('[data-iw-top-select].is-open') || state.root?.querySelector('.le-shapes[open]') || !inlineEditor.imageLoaded) handleEditorEscape();
            else postInlineEditorMessage({ type: 'editorEscape' });
            return;
        }
        if (event.isComposing || isShortcutTextTarget(event.target) || !inlineEditor.iframe || !inlineEditor.imageLoaded) return;
        if (!shortcutRoot.contains(event.target)) return;
        if (event.key === 'Enter' && state.activeEditTool === 'extend' && event.target.tagName !== 'BUTTON') {
            event.preventDefault();
            postInlineEditorMessage({ type: 'finishCrop' });
            return;
        }
        const key = String(event.key || '').toLowerCase();
        const hasPrimaryModifier = event.ctrlKey || event.metaKey;
        if (hasPrimaryModifier && !event.altKey && ['+', '=', '-', '_'].includes(key)) {
            event.preventDefault();
            event.stopPropagation();
            postInlineEditorMessage({ type: 'setZoom', zoom: state.viewportScale * (['+', '='].includes(key) ? 1.25 : 0.8) });
            return;
        }
        if (hasPrimaryModifier && key === 'd') {
            event.preventDefault();
            postInlineEditorMessage({ type: 'clearSelection' });
            return;
        }
        if (hasPrimaryModifier && event.key === '1') {
            event.preventDefault();
            postInlineEditorMessage({ type: 'setZoom', zoom: 1 });
            return;
        }
        if (!hasPrimaryModifier && key.startsWith('arrow') && state.editorSelectedId) {
            const step = event.shiftKey ? 10 : 1;
            const direction = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
            if (direction) {
                event.preventDefault();
                postInlineEditorMessage({ type: 'nudgeSelected', dx: direction[0], dy: direction[1] });
                return;
            }
        }
        if (hasPrimaryModifier && key === 'z') {
            event.preventDefault();
            if (event.shiftKey) {
                if (state.editorCanRedo) postInlineEditorMessage({ type: 'redoEdit' });
            } else if (state.editorCanUndo) {
                postInlineEditorMessage({ type: 'undoEdit' });
            }
            return;
        }
        if (hasPrimaryModifier && !event.altKey && event.key === '0') {
            event.preventDefault();
            postInlineEditorMessage({ type: 'resetViewport' });
            return;
        }
        const isBrushWidthDown = event.key === '[' || event.key === '【' || event.key === '{' || event.code === 'BracketLeft';
        const isBrushWidthUp = event.key === ']' || event.key === '】' || event.key === '}' || event.code === 'BracketRight';
        if (!hasPrimaryModifier && !event.altKey && !event.shiftKey && (isBrushWidthDown || isBrushWidthUp)) {
            if (state.activeEditTool === 'brush' || state.activeEditTool === 'eraser') {
                event.preventDefault();
                postInlineEditorMessage({ type: 'stepBrushSize', direction: isBrushWidthUp ? 1 : -1 });
            }
            return;
        }
        if (hasPrimaryModifier || event.altKey) return;
        if (key === 'x' && !event.shiftKey && ['brush','eraser'].includes(state.activeEditTool)) {
            event.preventDefault(); event.stopPropagation();
            if (!event.repeat) setInlineEditorTool(state.activeEditTool === 'brush' ? 'eraser' : 'brush');
            return;
        }
        const opacityDigitTarget = OPACITY_DIGIT_TOOLS.includes(state.activeEditTool)
            || (state.activeEditTool === 'select' && Boolean(state.editorSelectedId));
        if (!event.shiftKey && /^\d$/.test(key) && opacityDigitTarget) {
            event.preventDefault();
            postInlineEditorMessage({ type: 'brushOpacityDigit', digit: key });
            return;
        }
        if (key === 'backspace' || key === 'delete') {
            if (!state.editorSelectedId) return;
            event.preventDefault();
            postInlineEditorMessage({ type: 'deleteSelected' });
            return;
        }
        // Rectangle and circle share the U / Shift+U cycle. The arrow is a separate tool
        // with its own A shortcut, so the hosted toolbar's shape menu can stay two items.
        const shapes = state.hostOptions ? HOST_SHAPE_TOOLS : [...HOST_SHAPE_TOOLS, 'arrow'];
        const shortcuts = { v: 'select', h: 'pan', z: 'zoom', c: 'extend', b: 'brush', e: 'eraser', t: 'text', a: 'arrow', n: 'number', u: event.shiftKey ? shapes[(shapes.indexOf(state.activeEditTool) + 1) % shapes.length] : (shapes.includes(state.activeEditTool) ? state.activeEditTool : 'mark'), m: event.shiftKey ? (state.activeEditTool === 'mark' ? 'ellipse' : 'mark') : 'mark' };
        if (shortcuts[key]) {
            event.preventDefault();
            setInlineEditorTool(shortcuts[key]);
        }
    }

    function closeHostedPopovers(target = null) {
        if (!state.hostOptions || !state.root) return;
        state.root.querySelectorAll('.le-shapes[open]').forEach(menu => { if (!menu.contains(target)) menu.open = false; });
        state.root.querySelectorAll('[data-iw-top-select].is-open').forEach(menu => { if (!menu.contains(target)) { menu.classList.remove('is-open'); menu.querySelector('[aria-expanded]')?.setAttribute('aria-expanded','false'); } });
        if (state.helpOpen && !target?.closest?.('[data-iep-help], [data-iep-action=help]')) { state.helpOpen = false; state.root.querySelector('[data-iep-help]').hidden = true; state.root.querySelector('[data-iep-action=help]')?.setAttribute('aria-expanded','false'); }
        if (state.colorPicker && !target?.closest?.('[data-iep-color-picker], [data-iep-color-trigger]')) closeColorPicker();
    }

    function ensureRoot() {
        if (state.root) return state.root;
        const root = document.createElement('div');
        root.id = 'imageEditorPanel';
        root.className = 'iteration-workbench image-editor-panel';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-labelledby', 'iepTitle');
        root.setAttribute('aria-describedby', 'iepDescription');
        root.tabIndex = -1;
        document.body.appendChild(root);
        root.addEventListener('pointerdown', handlePointerDown);
        root.addEventListener('click', handleClick);
        root.addEventListener('change', handleChange);
        root.addEventListener('input', handleInput);
        root.addEventListener('focusin', event => {
            if (state.isOpen && isShortcutTextTarget(event.target)) postInlineEditorMessage({ type: 'resetBrushShortcutSequence' });
        });
        root.addEventListener('compositionstart', () => {
            if (state.isOpen) postInlineEditorMessage({ type: 'resetBrushShortcutSequence' });
        });
        root.addEventListener('focusout', () => {
            if (state.isOpen) window.setTimeout(syncInlineToolSettingsInputs, 0);
        });
        root.addEventListener('wheel', handleWheel, { passive: false });
        root.addEventListener('scroll', handleGenerationPopoverViewportChange, true);
        document.addEventListener('pointerdown', event => closeHostedPopovers(event.target), true);
        document.addEventListener('focusin', event => closeHostedPopovers(event.target));
        document.addEventListener('keydown', handleKeydown, true);
        window.addEventListener('message', handleInlineEditorMessage);
        window.addEventListener('resize', handleGenerationPopoverViewportChange);
        window.visualViewport?.addEventListener('resize', handleGenerationPopoverViewportChange);
        window.visualViewport?.addEventListener('scroll', handleGenerationPopoverViewportChange);
        state.root = root;
        return root;
    }

    function resetStateForOpen(imageDataUrl, options = {}) {
        state.sourceImage = imageDataUrl || '';
        state.sourceImageId = String(options.sourceImageId || options.imageId || '').trim();
        state.sourceNodeId = String(options.sourceNodeId || options.nodeId || '').trim();
        state.sourceProjectId = String(options.sourceProjectId || options.projectId || '').trim();
        state.originView = options.originView === 'canvas' ? 'canvas' : 'list';
        state.preparedDataUrl = '';
        state.draftKey = getDraftKey(String(imageDataUrl || ''), options);
        const draft = drafts.get(state.draftKey);
        state.restoredDraft = Boolean(draft);
        state.initialCropState = draft?.cropState || options.cropState || null;
        state.onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;
        state.onGenerate = typeof options.onGenerate === 'function' ? options.onGenerate : null;
        state.onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
        state.allowApply = options.allowApply !== false;
        state.allowGenerate = options.allowGenerate !== false;
        state.title = options.title && options.title !== '图片编辑' ? options.title : '蒙版';
        state.subtitle = '标明位置，在提示词中说明修改要求';
        state.applyLabel = options.applyLabel || '作为参考图';
        state.applyHint = options.applyHint || '完成后回到提示词框继续描述修改要求';
        state.activeEditTool = draft?.tool || (EDITOR_TOOLS.includes(options.tool) ? options.tool : 'mark');
        state.lastHostedTool = state.activeEditTool;
        state.colorPicker = null;
        state.helpOpen = false;
        state.annotationsVisible = true;
        state.viewportScale = 1;
        state.loadingError = '';
        state.editorBrushColor = options.brushColor || readEditorPreference('imageEditorBrushColor', DEFAULT_EDITOR_MARK_COLOR);
        state.editorBrushWidth = initialBrushWidth(options);
        state.editorBrushOpacity = initialBrushOpacity(options);
        state.editorOutlineColor = options.outlineColor || (['mark', 'ellipse'].includes(state.activeEditTool) ? state.editorBrushColor : '#ffffff');
        state.editorOutlineWidth = Number(options.outlineWidth) || 4;
        state.editorFillColor = normalizeInlineFillColor(options.fillColor || state.initialCropState?.fillColor || readEditorPreference('imageEditorFillColor', DEFAULT_CROP_FILL_COLOR));
        state.editorFillPreset = getCropFillPresetValue(state.editorFillColor);
        state.editorCropRatio = state.initialCropState?.selectedRatio || 'free';
        state.editorCropRatioMode = parseInlineCropRatio(state.editorCropRatio).custom ? 'custom' : 'preset';
        state.editorCustomRatioW = 3;
        state.editorCustomRatioH = 2;
        state.editorSelectedType = '';
        state.editorSelectedId = '';
        state.editorCanUndo = false;
        state.editorCanRedo = false;
        state.editorHasCrop = hasInlineCropChange(state.initialCropState);
        state.editorHasOutpaint = hasInlineOutpaint(state.initialCropState);
        state.editorHasMarks = hasInlineMarks(state.initialCropState);
        state.isApplying = false;
        state.isGenerating = false;
        state.isCommitting = false;
        state.generationError = '';
        state.generationTargets = { imageModels: [], aiApps: [], workflows: [] };
        state.selectedGenerationTarget = null;
        state.generationTargetTab = 'imageModels';
        state.generationTargetsLoading = false;
        state.generationTargetMenuOpen = false;
        state.generationParamsLoading = false;
        state.generationParamsMenuOpen = false;
        state.generationImageSizes = ['2K'];
        state.generationAspectRatios = ['auto'];
        state.generationImageSize = '2K';
        state.generationAspectRatio = 'auto';
        state.customDialogOpen = false;
        state.confirmed = false;
        state.loadToken += 1;
        resetInlineEditorRuntimeState();
        state.latestCropState = state.initialCropState;
    }

    function open(imageDataUrl, options = {}) {
        if(window.ImageLayerEditor&&!options.mount)return window.openCropEditor(imageDataUrl,options);
        if (state.isCommitting) return;
        if (typeof window.closeModal === 'function') {
            try { window.closeModal(); } catch (error) { console.warn('关闭图片弹窗失败:', error); }
        }
        const root = ensureRoot();
        if (!state.isOpen && !options.mount) {
            state.previousOverflow = document.body.style.overflow;
            state.previousFocus = document.activeElement;
            state.inertElements = Array.from(document.body.children)
                .filter(element => element !== root && !['SCRIPT', 'STYLE', 'LINK'].includes(element.tagName))
                .map(element => ({ element, inert: element.inert }));
            state.inertElements.forEach(({ element }) => { element.inert = true; });
        } else retainDraft();
        state.isOpen = true;
        if (!options.mount) document.body.style.overflow = 'hidden';
        resetStateForOpen(imageDataUrl, options);
        state.hostOptions = options.mount ? options : null;
        if (options.mount) options.mount.append(root);
        root.classList.toggle('is-hosted', Boolean(options.mount));
        root.classList.add('is-open');
        render();
        root.focus({ preventScroll: true });
        if (state.allowGenerate) void loadGenerationTargets();
        const token = state.loadToken;
        prepareImageSource(imageDataUrl)
            .then(dataUrl => {
                if (!state.isOpen || token !== state.loadToken) return;
                state.preparedDataUrl = dataUrl;
                tryLoadInlineImage();
            })
            .catch(error => {
                if (!state.isOpen || token !== state.loadToken) return;
                state.loadingError = error.message || '图片加载失败';
                syncReferenceStatus();
                console.error('准备编辑图片失败:', error);
                notifyUser(error.message || '图片加载失败', 'error');
            });
    }

    function close(options = {}) {
        if (!state.isOpen) return;
        // Once the server submission starts, closing cannot undo its writes.
        if (state.isCommitting && !options.confirmed) return;
        const shouldCancel = !options.confirmed && !state.confirmed;
        if (shouldCancel) retainDraft();
        else drafts.delete(state.draftKey);
        state.isOpen = false;
        state.loadToken += 1;
        state.isApplying = false;
        state.isGenerating = false;
        state.isCommitting = false;
        closeTopbarSelectMenus();
        resetInlineEditorRuntimeState();
        if (state.root) {
            state.root.classList.remove('is-open');
            state.root.innerHTML = '';
        }
        if (!state.hostOptions) document.body.style.overflow = state.previousOverflow || '';
        state.inertElements.forEach(({ element, inert }) => { element.inert = inert; });
        state.inertElements = [];
        if (state.previousFocus?.isConnected) state.previousFocus.focus?.({ preventScroll: true });
        state.previousFocus = null;
        if (shouldCancel && typeof state.onCancel === 'function') {
            try { state.onCancel(); } catch (error) { console.error('图片编辑取消回调失败:', error); }
        }
        state.onConfirm = null;
        state.onGenerate = null;
        state.onCancel = null;
        state.sourceImage = '';
        state.sourceImageId = '';
        state.sourceNodeId = '';
        state.sourceProjectId = '';
        state.originView = 'list';
        state.preparedDataUrl = '';
        state.initialCropState = null;
        if (state.hostOptions) {
            document.body.append(state.root);
            state.root.classList.remove('is-hosted');
            state.hostOptions = null;
        }
    }

    window.ImageEditorPanel = { open, close, requestComposite: requestInlineEditorComposite, forgetDraftsForSource,
        requestPreview: () => requestInlineEditorComposite(8000, true),
        command: message => postInlineEditorMessage(message),
        setHostMode: mode => {
            if (!state.hostOptions) return;
            closeHostedPopovers();
            if (state.root.dataset.hostMode !== 'erase') state.lastHostedTool = state.activeEditTool;
            state.root.dataset.hostMode = mode === 'erase' ? 'erase' : 'annotate';
            state.root.querySelector('.iw-body').inert = mode === 'erase';
            state.root.querySelector('.iw-header').hidden = mode === 'erase';
            state.activeEditTool = mode === 'crop' ? 'extend' : mode === 'erase' ? 'brush' : state.lastHostedTool || 'brush';
            postInlineEditorMessage({ type: 'setTool', tool: state.activeEditTool, instant: true, preserveViewport: true, focus: false });
            syncInlineToolButtons(); syncEditorTopbarContext();
        },
        getIconMarkup: key => EDITOR_TOOL_ICONS[key] || ACTION_ICONS[key] || '' };
    window.openCropEditor = function openCropEditor(imageDataUrl, options = {}) {
        if (window.LocalEditPanel) return window.LocalEditPanel.open({ ...options, url: imageDataUrl, imageId: options.sourceImageId || options.imageId, projectId: options.sourceProjectId || options.projectId, forceNew: options.forceNew !== false, mode: options.mode || (options.tool === 'extend' ? 'crop' : 'annotate') });
        open(imageDataUrl, options);
    };
})();
