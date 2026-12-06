(function (global) {
    'use strict';
    let loading;
    function load() {
        if (global.fabric?.IText) return Promise.resolve(global.fabric);
        if (!loading) loading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/ui/port/fabric-7.4.0.min.js';
            script.onload = () => resolve(global.fabric);
            script.onerror = () => { script.remove(); loading = null; reject(Error('文字组件加载失败，请重试')); };
            document.head.append(script);
        });
        return loading;
    }
    function textObject(a) {
        return new global.fabric.IText(a.text, { fontFamily: 'system-ui, sans-serif', fontWeight: 600,
            fontSize: a.size, fill: a.color, strokeWidth: 0, lineHeight: 1.22,
            originX: 'left', originY: 'top', padding: 0, objectCaching: false });
    }
    function surface(a) {
        const text = textObject(a);
        if (text.width * text.height > 36000000 || text.width > 32760 || text.height > 32760) {
            text.dispose(); throw Error('文字太长或字号太大，请缩短文字或调小字号');
        }
        const result = text.toCanvasElement({ enableRetinaScaling: false, multiplier: 1 });
        text.dispose(); return result;
    }
    async function edit(s, { annotation, position, layerId, pointer, commit, render, reportError }) {
        if (s.smartTextSession || s.smartTextLoading) return;
        s.smartTextLoading = true;
        let F;
        try { F = await load(); } finally { s.smartTextLoading = false; }
        if (s.closed || !['text', 'move'].includes(s.tool) || (s.options.toolProfile === 'smart-edit' || s.smartDrawing) && !layerId && !s.smartDrawing?.active) return;
        F.config.disableStyleCopyPaste = true;
        const host = document.createElement('div'); host.className = 'image-smart-text-editor';
        const element = document.createElement('canvas'); host.append(element); s.stage.append(host);
        const canvas = new F.Canvas(element, { width: s.stage.clientWidth, height: s.stage.clientHeight,
            selection: false, renderOnAddRemove: false, preserveObjectStacking: true });
        canvas.setViewportTransform([s.zoom, 0, 0, s.zoom, s.pan.x, s.pan.y]);
        const text = textObject(annotation);
        text.set({ left: position.x, top: position.y, hasControls: false, lockMovementX: true, lockMovementY: true,
            hiddenTextareaContainer: host });
        canvas.add(text); canvas.setActiveObject(text);
        let finished = false;
        function finish(save) {
            if (finished) return;
            if (save) {
                if (text.text.length > 2000) { reportError('文字最多 2000 字，请缩短后再完成'); return; }
                try { commit(text.text.trim() ? { ...annotation, text: text.text } : null); }
                catch (error) { reportError(error.message); return; }
            }
            finished = true; s.smartDrawing?.commit(); s.smartTextSession = null; s.smartTextLayerId = null;
            document.removeEventListener('pointerdown', outside, true);
            s.dialog.removeEventListener('cancel', escape, true);
            observer.disconnect(); text.exitEditing(); void canvas.dispose(); host.remove(); render(); s.canvas.focus({ preventScroll: true });
        }
        function outside(event) { if (event.target.closest('.image-smart-edit-cancel-drawing')) return; if (!host.contains(event.target)) { finish(true); if (!finished) { event.preventDefault(); event.stopImmediatePropagation(); } } }
        function escape(event) { event.preventDefault(); event.stopImmediatePropagation(); finish(false); }
        host.addEventListener('keydown', event => {
            if (event.isComposing) return;
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
            else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); finish(true); }
        }, true);
        canvas.on('mouse:down', event => { if (!event.target) finish(true); });
        const observer = new ResizeObserver(() => {
            canvas.setDimensions({ width: s.stage.clientWidth, height: s.stage.clientHeight });
            requestAnimationFrame(() => { if (!finished) { canvas.setViewportTransform([s.zoom, 0, 0, s.zoom, s.pan.x, s.pan.y]); text.setCoords(); text.updateTextareaPosition(); canvas.renderAll(); } });
        });
        observer.observe(s.stage);
        s.smartTextSession = { finish, text, canvas }; s.smartTextLayerId = layerId; render();
        document.addEventListener('pointerdown', outside, true); s.dialog.addEventListener('cancel', escape, true);
        const scrollPositions = []; for (let node = host; node; node = node.parentElement) scrollPositions.push([node, node.scrollLeft, node.scrollTop]);
        text.enterEditing();
        if (text.hiddenTextarea) { text.hiddenTextarea.setAttribute('aria-label', '输入文字'); text.hiddenTextarea.style.position = 'fixed'; }
        for (const [node, left, top] of scrollPositions) { node.scrollLeft = left; node.scrollTop = top; }
        canvas.calcOffset(); if (pointer) text.setCursorByClick(pointer); text.updateTextareaPosition(); text.renderCursorOrSelection(); canvas.requestRenderAll();
    }
    global.ImageSmartText = { load, surface, edit };
})(window);
