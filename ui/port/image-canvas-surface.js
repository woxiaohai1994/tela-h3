(function (root, factory) {
    'use strict';
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./crop-interaction'));
    else root.ImageCanvasSurface = factory(root.CropInteraction);
})(typeof window !== 'undefined' ? window : globalThis, function (crop) {
    'use strict';
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    // Outpaint and layered composition share the viewport, artboard and pointer
    // lifecycle. Their adapters retain their own image/document constraints.
    function fit(rect, stage) {
        return crop.fit(rect, rect, {width: Math.max(1, stage.width), height: Math.max(1, stage.height)}, {minZoom: 0});
    }
    function point(event, bounds, view) {
        return {x: (event.clientX - bounds.left - view.pan.x) / view.zoom, y: (event.clientY - bounds.top - view.pan.y) / view.zoom};
    }
    function wheelDelta(event, height) {
        return event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    }
    function wheelFactor(event, height, sensitivity = .002) {
        return Math.exp(-clamp(wheelDelta(event, height), -200, 200) * sensitivity);
    }
    // Each surface owns its gesture history: slow turns stay precise, while a
    // sustained fast gesture gradually gains speed. Pauses/reversals reset it.
    function createWheelScaler() {
        let previousTime = null, direction = 0, speed = 0;
        return (event, height) => {
            const delta = wheelDelta(event, height);
            if (!Number.isFinite(delta) || delta === 0) return 1;
            const time = event.timeStamp, elapsed = previousTime === null ? 100 : time - previousTime;
            const continuing = elapsed > 0 && elapsed < 160 && direction === Math.sign(delta);
            const rate = Math.abs(clamp(delta, -200, 200)) / (continuing ? Math.max(16, elapsed) : 100);
            speed = continuing ? speed * .65 + rate * .35 : rate;
            previousTime = time; direction = Math.sign(delta);
            const sensitivity = .0002 + .00055 * clamp((speed - .5) / 5.5, 0, 1);
            return wheelFactor(event, height, sensitivity);
        };
    }
    function zoomAt(view, anchor, factor, min = .01, max = 32) {
        const zoom = clamp(view.zoom * factor, min, max);
        return {zoom, pan: {x: view.pan.x + anchor.x * (view.zoom - zoom), y: view.pan.y + anchor.y * (view.zoom - zoom)}};
    }
    function mount(stage, existingFrame) {
        const frame = existingFrame || stage.ownerDocument.createElement('div');
        stage.classList.add('image-canvas-stage'); frame.classList.add('image-canvas-artboard');
        if (!existingFrame) { frame.setAttribute('aria-hidden', 'true'); stage.prepend(frame); }
        return {
            render(rect, view) {
                Object.assign(frame.style, {width: `${rect.width * view.zoom}px`, height: `${rect.height * view.zoom}px`, left: `${view.pan.x + rect.x * view.zoom}px`, top: `${view.pan.y + rect.y * view.zoom}px`});
            },
            destroy() { if (!existingFrame) frame.remove(); stage.classList.remove('image-canvas-stage'); }
        };
    }
    function bindPointer(target, {start, move, end}) {
        const controller = new AbortController(), options = {signal: controller.signal};
        let pointerId = null;
        const finish = (event, cancel = false) => {
            if (pointerId === null || event.pointerId !== pointerId) return;
            const id = pointerId; pointerId = null;
            try { end(event, cancel); }
            finally { if (target.hasPointerCapture(id)) target.releasePointerCapture(id); }
        };
        target.addEventListener('pointerdown', event => {
            if (pointerId !== null || !start(event)) return;
            pointerId = event.pointerId; target.setPointerCapture(pointerId); event.preventDefault();
        }, options);
        target.addEventListener('pointermove', event => { if (pointerId === null || pointerId === event.pointerId) move(event); }, options);
        target.addEventListener('pointerup', event => finish(event), options);
        for (const name of ['pointercancel', 'lostpointercapture']) target.addEventListener(name, event => finish(event, true), options);
        target.ownerDocument?.defaultView?.addEventListener('blur', () => finish({pointerId}, true), options);
        return () => { finish({pointerId}, true); controller.abort(); };
    }
    function bounds(layer) {
        const [a,b,c,d,e,f] = layer.transform;
        const points = [[0,0],[layer.width,0],[layer.width,layer.height],[0,layer.height]].map(([x,y]) => ({x:a*x+c*y+e,y:b*x+d*y+f}));
        const x = Math.min(...points.map(p=>p.x)), y = Math.min(...points.map(p=>p.y));
        return {x,y,width:Math.max(...points.map(p=>p.x))-x,height:Math.max(...points.map(p=>p.y))-y};
    }
    function alignment(rect, canvas, mode) {
        const dx = {left:canvas.x-rect.x,center:canvas.x+(canvas.width-rect.width)/2-rect.x,right:canvas.x+canvas.width-rect.width-rect.x};
        const dy = {top:canvas.y-rect.y,middle:canvas.y+(canvas.height-rect.height)/2-rect.y,bottom:canvas.y+canvas.height-rect.height-rect.y};
        return {x:dx[mode] ?? 0,y:dy[mode] ?? 0};
    }
    function snap(rect, targets, threshold, axes = {x:true,y:true}) {
        const result = {x:0,y:0,guides:[]};
        for (const axis of ['x','y']) {
            if (!axes[axis] || !(threshold > 0)) continue;
            const size = axis === 'x' ? 'width' : 'height', other = axis === 'x' ? 'y' : 'x', otherSize = axis === 'x' ? 'height' : 'width';
            let best;
            for (const target of targets) for (const t of [0,.5,1]) for (const r of [0,.5,1]) {
                const value = target[axis]+target[size]*t, delta = value-rect[axis]-rect[size]*r, distance = Math.abs(delta);
                if (distance <= threshold && (!best || distance < best.distance)) best = {axis,value,delta,distance,from:Math.min(rect[other],target[other]),to:Math.max(rect[other]+rect[otherSize],target[other]+target[otherSize])};
            }
            if (best) { result[axis] = best.delta; result.guides.push(best); }
        }
        return result;
    }
    function setImageDragPreview(event, image, {compact = false} = {}) {
        if (!event.dataTransfer?.setDragImage || !image) return;
        const {ownerDocument} = image;
        const preview = ownerDocument.createElement('div');
        preview.className = 'image-drag-preview';
        const clone = image.cloneNode();
        clone.removeAttribute('id');
        clone.removeAttribute('loading');
        const rect = image.getBoundingClientRect();
        const width = Math.max(1, image.naturalWidth || rect.width);
        const height = Math.max(1, image.naturalHeight || rect.height);
        const scale = Math.min(1, (compact ? 56 : 128) / width, (compact ? 56 : 88) / height);
        const minSize = compact ? 16 : 32;
        clone.style.width = `${Math.max(minSize, Math.round(width * scale))}px`;
        clone.style.height = `${Math.max(minSize, Math.round(height * scale))}px`;
        preview.appendChild(clone);
        ownerDocument.body.appendChild(preview);
        try {
            event.dataTransfer.setDragImage(preview, 8, 8);
        } finally {
            setTimeout(() => preview.remove(), 0);
        }
    }
    return {fit,point,wheelFactor,createWheelScaler,zoomAt,mount,bindPointer,bounds,alignment,snap,setImageDragPreview};
});
