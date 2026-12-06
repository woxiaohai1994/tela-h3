(function (root) {
    'use strict';
    // Keep local move history editable; submit only the existing rect/brush protocol.
    function resolveSelection(history) {
        let selection = [];
        for (const op of history) {
            if (op.type === 'clear') { selection = []; continue; }
            if (op.type !== 'move') { selection.push(op); continue; }
            const shift = p => [p[0] + op.dx, p[1] + op.dy];
            selection = selection.map(shape => shape.type === 'rect' ? {...shape, x:shape.x+op.dx, y:shape.y+op.dy}
                : {...shape, points:shape.points.map(shift), ...(shape.fillRegions ? {fillRegions:shape.fillRegions.map(region=>region.map(shift))} : {})});
        }
        return selection;
    }
    function moveSelection(history, dx, dy, width, height) {
        const selection = resolveSelection(history);
        if (!selection.length) return null;
        let minX=1,minY=1,maxX=0,maxY=0;
        const include=(x,y,rx=0,ry=0)=>{minX=Math.min(minX,x-rx);minY=Math.min(minY,y-ry);maxX=Math.max(maxX,x+rx);maxY=Math.max(maxY,y+ry);};
        for (const op of selection) {
            if (op.type === 'rect') { include(op.x,op.y); include(op.x+op.w,op.y+op.h); }
            else if (op.tool !== 'erase') {
                const radius=op.radius*Math.min(width,height);
                op.points.forEach(p=>include(p[0],p[1],radius/width,radius/height));
                op.fillRegions?.forEach(region=>region.forEach(p=>include(p[0],p[1])));
            }
        }
        if (minX>maxX || minY>maxY) return null;
        dx=Math.max(Math.min(0,-minX),Math.min(Math.max(0,1-maxX),dx));
        dy=Math.max(Math.min(0,-minY),Math.min(Math.max(0,1-maxY),dy));
        return Math.abs(dx)+Math.abs(dy)>1e-8 ? {type:'move',dx,dy} : null;
    }
    function mapSelection(selection, width, height, crop = {}) {
        // Local reset is undoable, but only the operations after it reach the API.
        selection = resolveSelection(selection);
        const left = Math.round(Number(crop.left) || 0), top = Math.round(Number(crop.top) || 0);
        const right = Math.round(Number(crop.right) || 0), bottom = Math.round(Number(crop.bottom) || 0);
        const w = width + left + right, h = height + top + bottom;
        if (w < 1 || h < 1 || w * h > 36000000) throw new Error('裁切后的画布尺寸无效或超过 3600 万像素');
        const clamp = n => Math.max(0, Math.min(1, n));
        const point = p => [clamp((p[0] * width + left) / w), clamp((p[1] * height + top) / h)];
        const shapes = selection.map(op => {
            if (op.type === 'rect') {
                const [x,y] = point([op.x,op.y]), [xx,yy] = point([op.x+op.w,op.y+op.h]);
                return { type:'rect', x,y,w:xx-x,h:yy-y };
            }
            return { ...op, radius: Math.min(1, op.radius * Math.min(width,height) / Math.min(w,h)), points: op.points.map(point), ...(op.fillRegions ? { fillRegions:op.fillRegions.map(region => region.map(point)) } : {}) };
        }).filter(op => op.type !== 'rect' || op.w > 0 && op.h > 0);
        const markedSelection = shapes.slice();
        // All newly exposed canvas is required AI content; overlap at corners is intentional.
        if (left > 0) shapes.push({type:'rect',x:0,y:0,w:Math.min(1,left/w),h:1});
        if (right > 0) shapes.push({type:'rect',x:Math.max(0,1-right/w),y:0,w:Math.min(1,right/w),h:1});
        if (top > 0) shapes.push({type:'rect',x:0,y:0,w:1,h:Math.min(1,top/h)});
        if (bottom > 0) shapes.push({type:'rect',x:0,y:Math.max(0,1-bottom/h),w:1,h:Math.min(1,bottom/h)});
        return { width:w, height:h, selection:shapes, markedSelection, originalRect:{x:left,y:top,width,height}, hasOutpaint:[left,right,top,bottom].some(n => n>0) };
    }
    // Annotation geometry to fusion core. Only brush strokes, rectangles and
    // ellipses describe "the area to change"; arrows, text and numbers are
    // instructions for the model and stay out of the mask.
    function selectionFromAnnotations(cropState, width, height) {
        const shapes = [];
        if (!cropState || !(width > 0) || !(height > 0)) return shapes;
        const clamp = n => Math.max(0, Math.min(1, n));
        const minSide = Math.min(width, height);
        for (const object of Array.isArray(cropState.objects) ? cropState.objects : []) {
            if (!object || object.type !== 'mark') continue;
            if (Number.isFinite(Number(object.opacity)) && Number(object.opacity) <= 0) continue;
            const rawX = Number(object.x) || 0, rawY = Number(object.y) || 0;
            const rawW = Number(object.w) || 0, rawH = Number(object.h) || 0;
            const x = Math.min(rawX, rawX + rawW), y = Math.min(rawY, rawY + rawH);
            const w = Math.abs(rawW), h = Math.abs(rawH);
            if (w <= 0 || h <= 0) continue;
            if (object.shape === 'ellipse') {
                const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
                shapes.push({ type:'brush', tool:'brush', closed:true, radius:.5 / minSide,
                    points: Array.from({ length:96 }, (_, i) => [clamp((cx + rx * Math.cos(i * Math.PI / 48)) / width), clamp((cy + ry * Math.sin(i * Math.PI / 48)) / height)]) });
            } else {
                shapes.push({ type:'rect', x:clamp(x / width), y:clamp(y / height), w:clamp(w / width), h:clamp(h / height) });
            }
        }
        for (const path of Array.isArray(cropState.allPaths) ? cropState.allPaths : []) {
            const points = (Array.isArray(path) ? path : []).filter(p => Number.isFinite(Number(p?.x)) && Number.isFinite(Number(p?.y)));
            if (!points.length) continue;
            const meta = path[0] || {};
            if (Number.isFinite(Number(meta.opacity)) && Number(meta.opacity) <= 0) continue;
            const radius = Math.max(1, Number(meta.width) || 1) / 2 / minSide;
            const normalized = points.map(p => [clamp(Number(p.x) / width), clamp(Number(p.y) / height)]);
            const erase = meta.op === 'destination-out';
            // A stroke is only ever the stroke itself: no filling of whatever it happens to
            // enclose, so the area the model is told to change always matches the paint.
            shapes.push({ type:'brush', tool: erase ? 'erase' : 'brush', closed:false, radius:Math.min(1, radius), points:normalized });
        }
        return shapes;
    }
    // Fill bounded background components of the actual brush footprint. This
    // handles concave loops, crossings and tails without joining open endpoints.
    function enclosedRegions(points, width, height, radius) {
        if (points.length < 3) return [];
        const scale=Math.min(1,1024/Math.max(width,height)), pad=Math.ceil(radius*scale)+2;
        const w=Math.ceil(width*scale)+pad*2,h=Math.ceil(height*scale)+pad*2;
        const ink=new Uint8Array(w*h), outside=new Uint8Array(w*h), queue=new Int32Array(w*h);
        const p=points.map(([x,y])=>[x*width*scale+pad,y*height*scale+pad]), r=Math.max(.6,radius*scale);
        for(let i=1;i<p.length;i++) {
            const [ax,ay]=p[i-1],[bx,by]=p[i],dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
            // Stamp short pieces to avoid scanning the bounding box of a long diagonal.
            const steps=Math.max(1,Math.ceil(Math.sqrt(len)/Math.max(.5,r/2)));
            for(let n=0;n<=steps;n++) {
                const cx=ax+dx*n/steps,cy=ay+dy*n/steps;
                for(let y=Math.max(0,Math.floor(cy-r));y<Math.min(h,Math.ceil(cy+r));y++) for(let x=Math.max(0,Math.floor(cx-r));x<Math.min(w,Math.ceil(cx+r));x++)
                    if((x+.5-cx)**2+(y+.5-cy)**2<=r*r) ink[y*w+x]=1;
            }
        }
        let head=0,tail=0;
        const add=i=>{if(!ink[i]&&!outside[i]){outside[i]=1;queue[tail++]=i;}};
        add(0);
        while(head<tail){const i=queue[head++];if(i%w)add(i-1);if(i%w<w-1)add(i+1);if(i>=w)add(i-w);if(i+w<w*h)add(i+w);}
        const edges=new Map(),stride=w+1,result=[];
        const edge=(x,y,xx,yy)=>{const a=y*stride+x,b=yy*stride+xx;if(!edges.has(a))edges.set(a,[]);edges.get(a).push(b);};
        const inside=i=>!ink[i]&&!outside[i];
        for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(!inside(i))continue;
            if(!inside(i-w))edge(x,y,x+1,y);if(!inside(i+1))edge(x+1,y,x+1,y+1);if(!inside(i+w))edge(x+1,y+1,x,y+1);if(!inside(i-1))edge(x,y+1,x,y);
        }
        while(edges.size){let vertex=edges.keys().next().value;const start=vertex,region=[];
            do{region.push([vertex%stride,Math.floor(vertex/stride)]);const exits=edges.get(vertex);if(!exits)break;const next=exits.pop();if(!exits.length)edges.delete(vertex);vertex=next;}while(vertex!==start);
            const simplified=region.filter((b,i)=>{const a=region[(i+region.length-1)%region.length],c=region[(i+1)%region.length];return(b[0]-a[0])*(c[1]-b[1])!==(b[1]-a[1])*(c[0]-b[0]);});
            if(simplified.length>=3)result.push(simplified.map(([x,y])=>[Math.max(0,Math.min(1,(x-pad)/(width*scale))),Math.max(0,Math.min(1,(y-pad)/(height*scale)))]));
        }
        return result;
    }
    const api = { mapSelection, selectionFromAnnotations, enclosedRegions, resolveSelection, moveSelection };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.LocalEditGeometry = api;
})(typeof window !== 'undefined' ? window : globalThis);
