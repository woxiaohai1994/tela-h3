(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.LocalEditBrush = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
    'use strict';
    const TILE = 128;
    // Streamline interpolation adapted from perfect-freehand (MIT), Stephen Ruiz Ltd.
    // See /js/vendor/perfect-freehand-LICENSE.txt. Equal-distance input makes the filter
    // independent of pointer event batching; midpoint curves soften the joins.
    function createStrokeStream(point, smoothing = .5, step = 2) {
        return { input:point, filtered:point, end:point, carry:0, step,
            smoothing, t:.15 + (1 - smoothing) * .85 };
    }
    function strokePoints(stream, point, complete = false) {
        const out = [], { step } = stream;
        const curve = (control, end) => {
            const start = stream.end, length = Math.hypot(control.x-start.x,control.y-start.y)+Math.hypot(end.x-control.x,end.y-control.y);
            const count = Math.max(1, Math.ceil(length / step));
            for (let i=1;i<=count;i++) { const t=i/count,u=1-t;out.push({x:u*u*start.x+2*u*t*control.x+t*t*end.x,y:u*u*start.y+2*u*t*control.y+t*t*end.y}); }
            stream.end=end;
        };
        if (!stream.smoothing) {
            if (point.x!==stream.end.x||point.y!==stream.end.y) out.push(point);
            stream.input=stream.filtered=stream.end=point;return out;
        }
        const from=stream.input,dx=point.x-from.x,dy=point.y-from.y,length=Math.hypot(dx,dy);
        for (let distance=step-stream.carry;distance<=length;distance+=step) {
            const sample={x:from.x+dx*distance/length,y:from.y+dy*distance/length},previous=stream.filtered;
            const filtered={x:previous.x+(sample.x-previous.x)*stream.t,y:previous.y+(sample.y-previous.y)*stream.t};
            curve(previous,{x:(previous.x+filtered.x)/2,y:(previous.y+filtered.y)/2});
            stream.filtered=filtered;
        }
        stream.carry=(stream.carry+length)%step;stream.input=point;
        // Finish at the actual pointer, even when release carries no new sample.
        if (complete) curve(stream.filtered,point);
        return out;
    }
    function arrowHeadFrame(points, size, length) {
        if (points.length<2||length<size*.5) return [];
        const tip=points.at(-1),head=Math.min(size*3,length*.4),lookback=Math.min(head,Math.max(size,head*.4));
        let previous=tip,distance=0,base=points[0];
        for (let i=points.length-2;i>=0;i--) {
            const p=points[i],segment=Math.hypot(previous.x-p.x,previous.y-p.y);
            if (distance+segment>=lookback) {const t=(lookback-distance)/segment;base={x:previous.x+(p.x-previous.x)*t,y:previous.y+(p.y-previous.y)*t};break;}
            distance+=segment;previous=p;
        }
        const angle=Math.atan2(tip.y-base.y,tip.x-base.x),dx=Math.cos(angle),dy=Math.sin(angle);
        return {tip,head,dx,dy,point:(x,y)=>({x:tip.x+dx*x-dy*y,y:tip.y+dy*x+dx*y})};
    }
    function arrowHeadPoints(points, size, length) {
        const frame=arrowHeadFrame(points,size,length);if(!frame.tip)return [];
        return [frame.point(-frame.head,-frame.head*.5),frame.tip,frame.point(-frame.head,frame.head*.5)];
    }
    function filledArrowPaths(frame, polygon, size) {
        const paths=[polygon.map(([x,y])=>frame.point(x,y)).concat(frame.point(...polygon[0]))],step=Math.max(.75,size*.62);
        const left=Math.min(...polygon.map(([x])=>x)),right=Math.max(...polygon.map(([x])=>x));
        for(let x=left+step/2;x<right;x+=step){
            const crossings=[];
            for(let i=0;i<polygon.length;i++){
                const a=polygon[i],b=polygon[(i+1)%polygon.length];
                if((a[0]<=x&&b[0]>x)||(b[0]<=x&&a[0]>x))crossings.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));
            }
            crossings.sort((a,b)=>a-b);for(let i=0;i+1<crossings.length;i+=2)paths.push([frame.point(x,crossings[i]),frame.point(x,crossings[i+1])]);
        }
        return paths;
    }
    function arrowBrushHeads(tail, size, length, style) {
        const frame=arrowHeadFrame(tail,size,length);if(!frame.tip)return [];
        const h=frame.head;
        if(style==='open')return [[frame.point(-h,-h*.5),frame.tip,frame.point(-h,h*.5)]];
        const polygons={
            triangle:[[0,0],[-h,-h*.5],[-h,h*.5]],
            concave:[[0,0],[-h,-h*.5],[-h*.68,0],[-h,h*.5]],
            narrow:[[0,0],[-h,-h*.28],[-h*.72,0],[-h,h*.28]],
            wide:[[0,0],[-h*.82,-h*.62],[-h*.82,h*.62]]
        };
        return filledArrowPaths(frame,polygons[style]||polygons.triangle,size);
    }
    const gpuRenderers=new WeakMap();
    const featherRenderers=new WeakMap();
    const alphaRenderers=new WeakMap();
    function createGpuRenderer(ctx,width,height) {
        const surface=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):document.createElement('canvas');surface.width=width;surface.height=height;
        const gl=surface.getContext('webgl',{alpha:true,antialias:false,preserveDrawingBuffer:true});
        if(!gl) return null;
        const vertex='attribute vec2 position; varying vec2 uv; void main(){uv=(position+1.0)*0.5;gl_Position=vec4(position,0.,1.);}';
        const program=fragment=>{
            const p=gl.createProgram();
            for(const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
                const shader=gl.createShader(kind);gl.shaderSource(shader,source);gl.compileShader(shader);
                if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error('Brush shader compilation failed');
                gl.attachShader(p,shader);gl.deleteShader(shader);
            }
            gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('Brush shader link failed');return p;
        };
        const brush=program(`precision highp float;varying vec2 uv;uniform sampler2D previous;uniform vec2 resolution;uniform vec4 segment;uniform float radius;uniform float feather;
            void main(){vec2 p=vec2(uv.x,1.-uv.y)*resolution;vec2 a=segment.xy*resolution,b=segment.zw*resolution,d=b-a;
            float t=clamp(dot(p-a,d)/max(dot(d,d),0.00001),0.,1.);float distance=length(p-a-t*d);
            float q=feather>0.?clamp((radius+feather-distance)/feather,0.,1.):step(distance,radius);
            float coverage=max(texture2D(previous,uv).r,q*q*(3.-2.*q));gl_FragColor=vec4(vec3(coverage),1.);}`);
        const composite=program(`precision highp float;varying vec2 uv;uniform sampler2D base;uniform sampler2D coverage;uniform float opacity;uniform float target;
            void main(){float value=mix(texture2D(base,uv).r,target,texture2D(coverage,uv).r*opacity);gl_FragColor=vec4(vec3(value),1.);}`);
        const blur=program(`precision highp float;varying vec2 uv;uniform sampler2D source;uniform vec2 stepSize;
            void main(){float sum=0.,weightSum=0.;for(int i=-30;i<=30;i++){float d=float(i)*0.1,w=exp(-0.5*d*d);sum+=texture2D(source,uv+stepSize*d).r*w;weightSum+=w;}gl_FragColor=vec4(vec3(sum/weightSum),1.);}`);
        const alpha=program('precision highp float;varying vec2 uv;uniform sampler2D source;void main(){float a=texture2D(source,uv).r;gl_FragColor=vec4(a,a,a,a);}');
        const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
        const texture=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);return t;};
        const base=texture(),textures=[texture(),texture()],framebuffer=gl.createFramebuffer();
        const use=p=>{gl.useProgram(p);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const attr=gl.getAttribLocation(p,'position');gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);};
        const bind=(p,name,t,unit)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(gl.getUniformLocation(p,name),unit);};
        gl.viewport(0,0,width,height);
        return {surface,gl,width,height,reset(){
            gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,base);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ctx.canvas);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
            gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.clearColor(0,0,0,1);for(const t of textures){gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);gl.clear(gl.COLOR_BUFFER_BIT);}this.index=0;
        },paint(op){
            use(brush);gl.uniform2f(gl.getUniformLocation(brush,'resolution'),width,height);gl.uniform1f(gl.getUniformLocation(brush,'radius'),op.radius*Math.min(width,height));gl.uniform1f(gl.getUniformLocation(brush,'feather'),(op.feather||0)*Math.min(width,height));
            gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);
            for(let i=op.continuation?1:0;i<op.points.length;i++){
                const a=op.points[Math.max(0,i-1)],b=op.points[i];bind(brush,'previous',textures[this.index],0);
                gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[1-this.index],0);
                gl.uniform4f(gl.getUniformLocation(brush,'segment'),a[0],a[1],b[0],b[1]);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);this.index=1-this.index;
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);use(composite);bind(composite,'base',base,0);bind(composite,'coverage',textures[this.index],1);
            gl.uniform1f(gl.getUniformLocation(composite,'opacity'),Math.max(0,Math.min(1,op.opacity??1)));gl.uniform1f(gl.getUniformLocation(composite,'target'),['hide','erase'].includes(op.tool)?0:1);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        },alpha(source){
            gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,base);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);use(alpha);bind(alpha,'source',base,0);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        },blur(source,sigma){
            gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,base);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
            use(blur);bind(blur,'source',base,0);gl.uniform2f(gl.getUniformLocation(blur,'stepSize'),sigma/width,0);
            gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[0],0);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(blur,'source',textures[0],0);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.uniform2f(gl.getUniformLocation(blur,'stepSize'),0,sigma/height);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        }};
    }
    function maskAlphaPreview(source) {
        let renderer=alphaRenderers.get(source);
        if(renderer && (renderer.width!==source.width || renderer.height!==source.height)) {disposeAlpha(source);renderer=undefined;}
        if(renderer===undefined) {try{renderer=createGpuRenderer({canvas:source},source.width,source.height);}catch{renderer=null;}alphaRenderers.set(source,renderer);}
        if(!renderer || renderer.gl.isContextLost())return null;
        renderer.alpha(source);return renderer.surface;
    }
    function featherPreview(source,sigma) {
        const scale=Math.min(1,Math.max(512/Math.max(source.width,source.height),8/Math.max(1,sigma)));
        const width=Math.max(1,Math.round(source.width*scale)),height=Math.max(1,Math.round(source.height*scale));
        let renderer=featherRenderers.get(source);
        if(renderer && (renderer.width!==width || renderer.height!==height)){renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();renderer=undefined;}
        if(renderer===undefined){try{renderer=createGpuRenderer({canvas:source},width,height);}catch{renderer=null;}featherRenderers.set(source,renderer);}
        if(!renderer || renderer.gl.isContextLost())return null;
        renderer.blur(source,sigma*scale);return renderer.surface;
    }
    // One fixed-size GPU converter for color/eraser coverage tiles. Do not create
    // a WebGL context per tile or read the tile pixels back on every pointermove.
    let coverageRenderer;
    function coverageAlpha(source) {
        try {
            if(coverageRenderer===undefined)coverageRenderer=createGpuRenderer({canvas:source},256,256);
            if(!coverageRenderer||coverageRenderer.gl.isContextLost())return null;
            coverageRenderer.alpha(source);return coverageRenderer.surface;
        } catch {coverageRenderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();coverageRenderer=null;return null;}
    }
    function paintAccelerated(ctx,op,width,height,cache) {
        if(cache && !cache.gpu)return paintCanvas(ctx,op,width,height,cache);
        // Subpixel tips need area coverage; center-only GPU sampling can miss a 1 px brush.
        if(width>1400 || height>1400 || (op.radius+(op.feather||0))*Math.min(width,height)<2)return paintCanvas(ctx,op,width,height,cache);
        let renderer=gpuRenderers.get(ctx);
        if(renderer && (renderer.width!==width || renderer.height!==height)){dispose(ctx);renderer=undefined;}
        if(renderer===undefined){try{renderer=createGpuRenderer(ctx,width,height);}catch{renderer=null;}gpuRenderers.set(ctx,renderer);}
        if(!renderer || renderer.gl.isContextLost()){
            if(cache?.gpu){ctx.save();ctx.globalCompositeOperation='copy';ctx.drawImage(cache.base,0,0);ctx.restore();const points=cache.points.concat(op.points.slice(op.continuation?1:0));release(cache);return paintCanvas(ctx,{...op,continuation:false,points},width,height,null);}
            return paintCanvas(ctx,op,width,height,cache);
        }
        if(!cache){const base=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):document.createElement('canvas');base.width=width;base.height=height;base.getContext('2d').drawImage(ctx.canvas,0,0);cache={gpu:true,base,points:[]};renderer.reset();}
        cache.points.push(...op.points.slice(op.continuation?1:0));renderer.paint(op);
        ctx.save();clipSelection(ctx,op,width,height);ctx.drawImage(renderer.surface,0,0);ctx.restore();
        return cache;
    }
    function clipSelection(ctx,op,width,height) {
        if(!op.selection)return;const sel=op.selection;ctx.beginPath();if(sel.inverse)ctx.rect(0,0,width,height);
        if(sel.shape==='ellipse'){ctx.moveTo((sel.x+sel.width)*width,(sel.y+sel.height/2)*height);ctx.ellipse((sel.x+sel.width/2)*width,(sel.y+sel.height/2)*height,sel.width*width/2,sel.height*height/2,0,0,Math.PI*2);}
        else ctx.rect(sel.x*width,sel.y*height,sel.width*width,sel.height*height);ctx.clip('evenodd');
    }
    // Coverage is a union within one stroke, then blended against its original
    // pixels once. Event frequency and overlapping samples cannot harden an edge.
    function paint(ctx, op, width, height, cache) {
        cache ||= new Map();
        const scale = Math.min(width, height), radius = op.radius * scale;
        const feather = Math.max(0, (op.feather || 0) * scale), outer = radius + feather;
        const opacity = Math.max(0, Math.min(1, op.opacity ?? 1));
        const target = ['hide','erase'].includes(op.tool) ? 0 : 255;
        const selection = op.selection;
        const inside = (x,y) => {
            if (!selection) return true;
            const sx=selection.x*width, sy=selection.y*height, sw=selection.width*width, sh=selection.height*height;
            const hit=selection.shape==='ellipse'
                ? sw>0 && sh>0 && ((x-sx-sw/2)/(sw/2))**2+((y-sy-sh/2)/(sh/2))**2<=1
                : x>=sx && x<=sx+sw && y>=sy && y<=sy+sh;
            return selection.inverse ? !hit : hit;
        };
        if (!opacity || !(outer > 0)) return cache;
        const changed=new Set();
        for (let i=op.continuation ? 1 : 0;i<op.points.length;i++) {
            const a=op.points[Math.max(0,i-1)], b=op.points[i];
            const ax=a[0]*width, ay=a[1]*height, bx=b[0]*width, by=b[1]*height;
            const dx=bx-ax, dy=by-ay, length2=dx*dx+dy*dy;
            const left=Math.max(0,Math.floor(Math.min(ax,bx)-outer)), top=Math.max(0,Math.floor(Math.min(ay,by)-outer));
            const right=Math.min(width,Math.ceil(Math.max(ax,bx)+outer)), bottom=Math.min(height,Math.ceil(Math.max(ay,by)+outer));
            for(let ty=Math.floor(top/TILE)*TILE;ty<bottom;ty+=TILE) for(let tx=Math.floor(left/TILE)*TILE;tx<right;tx+=TILE) {
                const key=ty*width+tx;
                let tile=cache.get(key);
                if(!tile) {
                    const w=Math.min(TILE,width-tx), h=Math.min(TILE,height-ty), pixels=ctx.getImageData(tx,ty,w,h);
                    const base=new Uint8Array(w*h);
                    for(let n=0;n<base.length;n++) base[n]=pixels.data[n*4];
                    tile={x:tx,y:ty,w,h,pixels,base,coverage:new Uint8Array(w*h)};cache.set(key,tile);
                }
                for(let y=Math.max(top,ty);y<Math.min(bottom,ty+tile.h);y++) for(let x=Math.max(left,tx);x<Math.min(right,tx+tile.w);x++) {
                    const px=x+.5, py=y+.5;
                    if(!inside(px,py)) continue;
                    const t=length2 ? Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/length2)) : 0;
                    const distance=Math.hypot(px-ax-t*dx,py-ay-t*dy);
                    if(distance>=outer) continue;
                    const q=feather ? Math.max(0,Math.min(1,(outer-distance)/feather)) : 1;
                    const coverage=Math.round(255*q*q*(3-2*q)), n=(y-ty)*tile.w+x-tx;
                    if(coverage<=tile.coverage[n]) continue;
                    tile.coverage[n]=coverage;
                    const value=Math.round(tile.base[n]+(target-tile.base[n])*coverage/255*opacity), p=n*4;
                    tile.pixels.data[p]=tile.pixels.data[p+1]=tile.pixels.data[p+2]=value;
                    tile.pixels.data[p+3]=255;changed.add(tile);
                }
            }
        }
        for(const tile of changed) ctx.putImageData(tile.pixels,tile.x,tile.y);
        return cache;
    }
    // Browser fast path: opaque grayscale max/min coverage plus screen/multiply
    // reproduces the per-stroke blend entirely in Canvas, without pixel readback.
    function paintCanvas(ctx,op,width,height,cache) {
        const scale=Math.min(width,height), radius=op.radius*scale, feather=Math.max(0,(op.feather||0)*scale), outer=radius+feather;
        const staged=op.cpu&&outer>128&&op.batchMask!==false&&!op.selection,contextOptions=op.cpu&&!staged?{willReadFrequently:true}:undefined,coverageOptions=contextOptions;
        const opacity=Math.max(0,Math.min(1,op.opacity??1)),rgba=Boolean(op.color)||op.tool==='erase-alpha',hide=!rgba&&['hide','erase'].includes(op.tool);
        if(!opacity || !(outer>0)) return cache;
        const make=(w,h)=>{if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
        if(!cache) {
            const size=Math.max(1,Math.ceil(outer*2)+2), samples=outer<2?8:1;
            const stamp=make(size*samples,size*samples), c=stamp.getContext('2d',coverageOptions), center=size/2;
            c.scale(samples,samples);
            c.fillStyle=hide?'#fff':'#000';c.fillRect(0,0,size,size);
            if(feather) {
                const gradient=c.createRadialGradient(center,center,radius,center,center,outer);
                for(let i=0;i<=16;i++) {const q=1-i/16,coverage=q*q*(3-2*q),v=Math.round(255*(hide?1-coverage:coverage));gradient.addColorStop(i/16,`rgb(${v},${v},${v})`);}
                c.fillStyle=gradient;
            } else c.fillStyle=hide?'#000':'#fff';
            c.beginPath();c.arc(center,center,outer,0,Math.PI*2);c.fill();
            let tip=stamp;
            if(samples>1) {
                // Explicit area averaging avoids browser downscalers missing a subpixel tip.
                tip=make(size,size);const output=tip.getContext('2d'),pixels=output.createImageData(size,size);
                const source=c.getImageData(0,0,stamp.width,stamp.height).data;
                for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
                    let total=0;
                    for(let sy=0;sy<samples;sy++)for(let sx=0;sx<samples;sx++)total+=source[((y*samples+sy)*stamp.width+x*samples+sx)*4];
                    const i=(y*size+x)*4,v=Math.round(total/(samples*samples));
                    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;pixels.data[i+3]=255;
                }
                output.putImageData(pixels,0,0);
            }
            cache={tiles:new Map(),stamp:tip,stampSize:size,center,last:null};
        }
        const changed=new Set(), tileSize=256;
        const dot=(x,y)=>{
            const left=Math.max(0,Math.floor(x-outer-1)),top=Math.max(0,Math.floor(y-outer-1));
            const right=Math.min(width,Math.ceil(x+outer+1)),bottom=Math.min(height,Math.ceil(y+outer+1));
            for(let ty=Math.floor(top/tileSize)*tileSize;ty<bottom;ty+=tileSize)for(let tx=Math.floor(left/tileSize)*tileSize;tx<right;tx+=tileSize){
                const key=ty*width+tx;let tile=cache.tiles.get(key);
                if(!tile){const w=Math.min(tileSize,width-tx),h=Math.min(tileSize,height-ty),base=make(w,h),coverage=make(rgba?256:w,rgba?256:h);
                    base.getContext('2d',contextOptions).drawImage(ctx.canvas,tx,ty,w,h,0,0,w,h);
                    const c=coverage.getContext('2d',coverageOptions);c.fillStyle=hide?'#fff':'#000';c.fillRect(0,0,w,h);c.globalCompositeOperation=hide?'darken':'lighten';
                    tile={x:tx,y:ty,w,h,base,coverage,c};cache.tiles.set(key,tile);}
                tile.c.drawImage(cache.stamp,x-cache.center-tx,y-cache.center-ty,cache.stampSize,cache.stampSize);changed.add(tile);
            }
        };
        const spacing=Math.max(1,Math.min(16,Math.max(radius/3,feather/32)));
        for(let i=op.continuation?1:0;i<op.points.length;i++) {
            const a=op.points[Math.max(0,i-1)],b=op.points[i],dx=(b[0]-a[0])*width,dy=(b[1]-a[1])*height;
            const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/spacing));
            for(let n=1;n<=steps;n++)dot(a[0]*width+dx*n/steps,a[1]*height+dy*n/steps);
        }
        // Large CPU-backed masks receive one composed patch per move, rather than
        // synchronizing a GPU coverage tile separately for every tile and stamp.
        // Hard selection clips retain the original two-pass edge compositing.
        const destination=ctx;
        destination.save();clipSelection(destination,op,width,height);
        let stageLeft=0,stageTop=0;
        if(staged&&changed.size){
            stageLeft=Math.min(...[...changed].map(t=>t.x));stageTop=Math.min(...[...changed].map(t=>t.y));
            const w=Math.max(...[...changed].map(t=>t.x+t.w))-stageLeft,h=Math.max(...[...changed].map(t=>t.y+t.h))-stageTop;
            const stage=cache.stage||(cache.stage=make(w,h));if(stage.width<w||stage.height<h){stage.width=w;stage.height=h;}
            ctx=stage.getContext('2d');ctx.clearRect(0,0,stage.width,stage.height);ctx.save();ctx.translate(-stageLeft,-stageTop);
        }
        for(const tile of changed){
            ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
            if(rgba){
                // Restore this stroke's base before applying its maximum coverage once.
                // This preserves source alpha and avoids dark seams where a stroke overlaps itself.
                const color=/^#[0-9a-f]{6}$/i.test(op.color||'')?op.color:'#000000',alpha=coverageAlpha(tile.coverage);
                tile.output||=make(tile.w,tile.h);const output=tile.output.getContext('2d');
                if(alpha){
                    output.globalCompositeOperation='copy';output.drawImage(alpha,0,0,tile.w,tile.h,0,0,tile.w,tile.h);
                    output.globalCompositeOperation='source-in';output.fillStyle=color;output.fillRect(0,0,tile.w,tile.h);output.globalCompositeOperation='source-over';
                }else{
                    const pixels=tile.c.getImageData(0,0,tile.w,tile.h),red=parseInt(color.slice(1,3),16),green=parseInt(color.slice(3,5),16),blue=parseInt(color.slice(5,7),16);
                    for(let i=0;i<pixels.data.length;i+=4){pixels.data[i+3]=pixels.data[i];pixels.data[i]=red;pixels.data[i+1]=green;pixels.data[i+2]=blue;}
                    output.putImageData(pixels,0,0);
                }
                ctx.clearRect(tile.x,tile.y,tile.w,tile.h);ctx.drawImage(tile.base,tile.x,tile.y);
                ctx.globalAlpha=opacity;ctx.globalCompositeOperation=op.tool==='erase-alpha'?'destination-out':'source-over';ctx.drawImage(tile.output,tile.x,tile.y);
            }else{ctx.drawImage(tile.base,tile.x,tile.y);ctx.globalAlpha=opacity;ctx.globalCompositeOperation=hide?'multiply':'screen';ctx.drawImage(tile.coverage,tile.x,tile.y);}
            ctx.restore();
        }
        if(ctx!==destination){ctx.restore();destination.globalAlpha=1;destination.globalCompositeOperation='source-over';destination.drawImage(cache.stage,stageLeft,stageTop);}
        destination.restore();
        return cache;
    }
    function release(cache) {
        if(cache?.gpu){cache.base.width=cache.base.height=1;cache.points=[];return;}
        if(!cache?.tiles)return;
        cache.stamp.width=cache.stamp.height=1;if(cache.stage)cache.stage.width=cache.stage.height=1;
        for(const tile of cache.tiles.values()) {tile.base.width=tile.base.height=tile.coverage.width=tile.coverage.height=1;if(tile.output)tile.output.width=tile.output.height=1;}
        cache.tiles.clear();
    }
    function dispose(ctx){const renderer=gpuRenderers.get(ctx);renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();gpuRenderers.delete(ctx);}
    function disposeFeather(source){featherRenderers.get(source)?.gl.getExtension('WEBGL_lose_context')?.loseContext();featherRenderers.delete(source);}
    function disposeAlpha(source){alphaRenderers.get(source)?.gl.getExtension('WEBGL_lose_context')?.loseContext();alphaRenderers.delete(source);}
    return {createStrokeStream,strokePoints,arrowHeadPoints,arrowBrushHeads,paint,paintCanvas,paintAccelerated,featherPreview,maskAlphaPreview,release,dispose,disposeFeather,disposeAlpha};
});
