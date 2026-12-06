(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ImageEditorReference = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const EDGES = ['left', 'right', 'top', 'bottom'];
    const MAX_VALUE = 10000000;
    const MAX_COLORS = 32;
    const MAX_NUMBERS = 64;
    const TYPE_LABELS = {
        brush: '画笔', arrow: '箭头', number: '编号', text: '文字',
        rectangle: '矩形', ellipse: '椭圆'
    };
    const GUIDE_LABELS = {
        brush: 'brush strokes', arrow: 'arrows', number: 'number badges',
        text: 'annotation text', rectangle: 'rectangles', ellipse: 'ellipses'
    };

    function finiteNumber(value) {
        if (typeof value !== 'number' && typeof value !== 'string') return null;
        if (typeof value === 'string' && !value.trim()) return null;
        const number = Number(value);
        return Number.isFinite(number) && Math.abs(number) <= MAX_VALUE ? number : null;
    }

    function dimension(value, fallback) {
        const number = finiteNumber(value);
        const alternate = finiteNumber(fallback);
        return number > 0 ? Math.max(1, Math.round(number))
            : alternate > 0 ? Math.max(1, Math.round(alternate)) : null;
    }

    // The editor uses hex color inputs. Accept legacy RGB values without copying
    // arbitrary CSS or user text into model instructions.
    function color(value) {
        if (typeof value !== 'string') return null;
        const normalized = value.trim().toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(normalized)) return normalized;
        if (/^#[0-9a-f]{3}$/.test(normalized)) {
            return '#' + normalized.slice(1).split('').map(part => part + part).join('');
        }
        const rgb = normalized.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0(?:\.\d+)?|1(?:\.0+)?|\.\d+))?\s*\)$/);
        if (!rgb || rgb.slice(1, 4).some(part => Number(part) > 255) || (rgb[4] !== undefined && Number(rgb[4]) === 0)) return null;
        return '#' + rgb.slice(1, 4).map(part => Number(part).toString(16).padStart(2, '0')).join('');
    }

    function visibleOpacity(object) {
        const opacity = finiteNumber(object.opacity);
        return opacity === null || opacity > 0;
    }

    function hasPoint(object, x = 'x', y = 'y') {
        return finiteNumber(object[x]) !== null && finiteNumber(object[y]) !== null;
    }

    function objectType(object) {
        if (!object || typeof object !== 'object' || !visibleOpacity(object)) return null;
        if (object.type === 'arrow') {
            if (!hasPoint(object, 'x1', 'y1') || !hasPoint(object, 'x2', 'y2')) return null;
            return Number(object.x1) !== Number(object.x2) || Number(object.y1) !== Number(object.y2) ? 'arrow' : null;
        }
        if (!hasPoint(object)) return null;
        if (object.type === 'number') return 'number';
        if (object.type === 'text') return typeof object.text === 'string' && object.text.trim() ? 'text' : null;
        if (['mark', 'rect', 'rectangle', 'ellipse'].includes(object.type)) {
            const width = finiteNumber(object.w);
            const height = finiteNumber(object.h);
            if (width === null || height === null || !width || !height) return null;
            return object.type === 'ellipse' || object.shape === 'ellipse' ? 'ellipse' : 'rectangle';
        }
        return null;
    }

    function summarize(cropState, options = {}) {
        const state = cropState && typeof cropState === 'object' ? cropState : {};
        const original = {
            width: dimension(state.imageWidth, options.imageWidth),
            height: dimension(state.imageHeight, options.imageHeight)
        };
        const edges = {};
        for (const side of EDGES) edges[side] = finiteNumber(state[side]) || 0;
        const output = {
            width: original.width === null ? null : Math.max(1, Math.round(original.width + edges.left + edges.right)),
            height: original.height === null ? null : Math.max(1, Math.round(original.height + edges.top + edges.bottom))
        };
        const extensionSides = EDGES.filter(side => edges[side] > 0.01);
        const cropSides = EDGES.filter(side => edges[side] < -0.01);
        const counts = { brush: 0, arrow: 0, number: 0, text: 0, rectangle: 0, ellipse: 0 };
        const primaryColors = new Set();
        const outlineColors = new Set();
        const numberLabels = new Set();
        const addColor = (set, value) => { const parsed = color(value); if (parsed) set.add(parsed); };
        let hasErasedStrokes = false;

        for (const path of Array.isArray(state.allPaths) ? state.allPaths : []) {
            if (!Array.isArray(path) || !path.length || !path[0] || typeof path[0] !== 'object') continue;
            const first = path[0];
            if (!hasPoint(first) || !visibleOpacity(first) || !(finiteNumber(first.width) > 0)) continue;
            if (first.op === 'destination-out') {
                hasErasedStrokes = true;
                continue;
            }
            if (first.op && first.op !== 'source-over') continue;
            counts.brush += 1;
            // Renderer takes each path's style from its first point, not the
            // currently selected toolbar color or every point in the path.
            addColor(primaryColors, first.color);
        }

        for (const object of Array.isArray(state.objects) ? state.objects : []) {
            const type = objectType(object);
            if (!type) continue;
            counts[type] += 1;
            addColor(primaryColors, object.color || (type === 'number' ? object.markerFillColor : null));
            if (type === 'rectangle' || type === 'ellipse') addColor(primaryColors, object.strokeColor);
            if (finiteNumber(object.outlineWidth || object.markerStrokeWidth) > 0) {
                addColor(outlineColors, object.outlineColor || object.markerStrokeColor);
            }
            if (type === 'number') {
                const number = object.number || object.numberLabel || '1';
                if ((typeof number === 'number' || typeof number === 'string') && /^\d{1,6}$/.test(String(number))) numberLabels.add(String(number));
            }
        }

        for (const layer of Array.isArray(state.layerDocument?.layers) ? state.layerDocument.layers : []) {
            const a=layer.annotation;
            if(layer.kind!=='annotation'||layer.visible===false||layer.opacity===0||!a||a.opacity===0)continue;
            const type=a.type==='rect'?'rectangle':a.type;
            if(!Object.hasOwn(counts,type))continue;
            counts[type]++;addColor(primaryColors,a.color);
            if(type==='number'&&/^\d{1,6}$/.test(a.text))numberLabels.add(a.text);
        }

        const annotationCount = Object.values(counts).reduce((total, count) => total + count, 0);
        const colors = Array.from(primaryColors).sort();
        const numbers = Array.from(numberLabels).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
        const fillColor = state.fillColor === 'transparent' ? 'transparent' : color(state.fillColor);
        const details = Object.keys(counts).filter(type => counts[type]).map(type => `${TYPE_LABELS[type]} ${counts[type]}`);
        const summary = [];
        if (output.width && output.height) summary.push(`${output.width} × ${output.height} px`);
        if (annotationCount) summary.push(`${annotationCount} 项标注（${details.join('、')}）`);
        else summary.push('无标注');
        if (extensionSides.length) summary.push(`${extensionSides.length} 边扩展`);
        if (cropSides.length) summary.push(`${cropSides.length} 边裁切`);

        return {
            original, output, edges, extensionSides, cropSides, fillColor,
            hasAnnotations: annotationCount > 0,
            hasOutpaint: extensionSides.length > 0,
            hasCrop: extensionSides.length > 0 || cropSides.length > 0,
            counts, annotationCount,
            colors: colors.slice(0, MAX_COLORS), colorCount: colors.length,
            colorsTruncated: colors.length > MAX_COLORS,
            outlineColors: Array.from(outlineColors).sort().slice(0, MAX_COLORS),
            numbers: numbers.slice(0, MAX_NUMBERS), numberCount: numbers.length,
            numbersTruncated: numbers.length > MAX_NUMBERS,
            // Stored strokes can be partly or wholly erased later. This pure
            // metadata summary does not claim pixel-level visibility detection.
            hasErasedStrokes,
            summaryText: summary.join(' · ')
        };
    }

    function buildGuide(cropState, options = {}) {
        const metadata = summarize(cropState, options);
        if (!metadata.hasAnnotations && !metadata.hasCrop) return '';
        const action = ['remove', 'outpaint'].includes(options.action) ? options.action : 'custom';
        const lines = ['Reference-image guidance:'];
        if (metadata.hasAnnotations) {
            const types = Object.keys(metadata.counts).filter(type => metadata.counts[type]).map(type => GUIDE_LABELS[type]);
            lines.push(`User-added ${types.join(', ')} are location guides. Follow the user's written editing requirements; a guide color alone never defines a removal operation.`);
            if (metadata.colors.length) lines.push(`Recorded primary guide colors: ${metadata.colors.slice(0, 8).join(', ')}${metadata.colorCount > 8 ? ' (plus other guide colors)' : ''}.`);
            if (metadata.counts.arrow) lines.push('Arrowheads point toward the intended location; the arrow itself is a guide.');
            if (metadata.numbers.length) lines.push(`Numbered locations: ${metadata.numbers.slice(0, 16).join(', ')}${metadata.numberCount > 16 ? ' (and other numbered locations)' : ''}. Match numbers to the written requirements when referenced.`);
            lines.push('Do not retain user-added strokes, shapes, arrows, number badges or annotation text in the final image. Preserve real scene content, including objects or text with those same colors, unless the written edit explicitly changes it.');
            if (metadata.hasErasedStrokes) lines.push('Some guide strokes have been erased; use only the guides still visible in the reference.');
        }
        if (metadata.output.width && metadata.output.height) lines.push(`The prepared reference canvas is ${metadata.output.width} x ${metadata.output.height} pixels; preserve its composition and framing.`);
        if (metadata.cropSides.length) lines.push(`The reference already crops the ${metadata.cropSides.join(', ')} edge(s); do not restore cropped content unless requested.`);
        if (metadata.hasOutpaint) {
            const fill = metadata.fillColor === 'transparent' ? 'transparent' : metadata.fillColor || 'placeholder';
            lines.push(`Added ${fill} canvas on the ${metadata.extensionSides.join(', ')} edge(s) is an expansion guide. Continue the scene into that added area according to the written request, matching perspective, lighting and texture; do not treat real scene content with the same color as an expansion guide.`);
        }
        if (action === 'remove' && metadata.hasAnnotations) lines.push('For the selected Remove action, remove the scene content indicated by the visible guides and reconstruct the background naturally. Leave other content unchanged unless the written request specifies more edits.');
        if (action === 'outpaint' && metadata.hasOutpaint) lines.push('For the selected Expand action, fill the added canvas naturally and preserve the existing scene. Any existing annotations remain guides and must also be absent from the final result.');
        return lines.join('\n');
    }

    return Object.freeze({ summarize, buildGuide });
});
