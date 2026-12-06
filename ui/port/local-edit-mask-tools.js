(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.LocalEditMaskTools = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
    'use strict';
    // Three separable box passes approximate Gaussian feathering. Edge clamping
    // keeps full-white/full-black masks constant, including at the image border.
    // Shared by the browser preview and server; raw mask pixels stay untouched.
    function feather(values, width, height, sigma, workspace, constantRegion) {
        if (!Number.isFinite(sigma) || sigma < 0 || sigma > 500) throw new Error('全局羽化须为 0–500 像素');
        if (values.length !== width * height) throw new Error('蒙版尺寸无效');
        if (!sigma || constantRegion && (constantRegion.bounds.right<=constantRegion.bounds.left || constantRegion.bounds.bottom<=constantRegion.bounds.top)) return values;
        let lower = Math.floor(Math.sqrt(4 * sigma * sigma + 1));
        if (!(lower % 2)) lower--;
        lower = Math.max(1, lower);
        const count = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
        const work=workspace||{},length=values.length;
        const a=work.a?.length>=length?work.a:(work.a=new Float32Array(length)),b=work.b?.length>=length?work.b:(work.b=new Float32Array(length));a.set(values);
        // Bounds contain every nonconstant input pixel and expand monotonically.
        let region=constantRegion?.bounds;if(region)b.fill(constantRegion.value,0,length);
        for (let pass = 0; pass < 3; pass++) {
            const radius = ((pass < count ? lower : lower + 2) - 1) / 2;
            if (!radius) continue;
            const divisor = 2 * radius + 1;
            if(region){
                const left=Math.max(0,region.left-radius),right=Math.min(width,region.right+radius),top=Math.max(0,region.top-radius),bottom=Math.min(height,region.bottom+radius);
                for(let y=region.top;y<region.bottom;y++){
                    const row=y*width;let sum=0;for(let x=left-radius;x<=left+radius;x++)sum+=a[row+Math.max(0,Math.min(width-1,x))];
                    for(let x=left;x<right;x++){b[row+x]=sum/divisor;sum+=a[row+Math.min(width-1,x+radius+1)]-a[row+Math.max(0,x-radius)];}
                }
                const sums=work.sums?.length>=width?work.sums:(work.sums=new Float64Array(width));sums.fill(0,left,right);
                for(let y=top-radius;y<=top+radius;y++){const row=Math.max(0,Math.min(height-1,y))*width;for(let x=left;x<right;x++)sums[x]+=b[row+x];}
                for(let y=top;y<bottom;y++){const row=y*width,add=Math.min(height-1,y+radius+1)*width,remove=Math.max(0,y-radius)*width;for(let x=left;x<right;x++){a[row+x]=sums[x]/divisor;sums[x]+=b[add+x]-b[remove+x];}}
                region={left,top,right,bottom};continue;
            }
            for (let y = 0; y < height; y++) {
                const row = y * width; let sum = radius * a[row];
                for (let x = 0; x <= radius; x++) sum += a[row + Math.min(width - 1, x)];
                for (let x = 0; x < width; x++) {
                    b[row + x] = sum / divisor;
                    sum += a[row + Math.min(width - 1, x + radius + 1)] - a[row + Math.max(0, x - radius)];
                }
            }
            const sums=work.sums?.length>=width?work.sums:(work.sums=new Float64Array(width));
            for(let x=0;x<width;x++) sums[x]=radius*b[x];
            for(let y=0;y<=radius;y++) {const row=Math.min(height-1,y)*width;for(let x=0;x<width;x++) sums[x]+=b[row+x];}
            for(let y=0;y<height;y++) {
                const row=y*width, add=Math.min(height-1,y+radius+1)*width, remove=Math.max(0,y-radius)*width;
                for(let x=0;x<width;x++) {a[row+x]=sums[x]/divisor;sums[x]+=b[add+x]-b[remove+x];}
            }
        }
        const buffer=work.result?.length>=length?work.result:(work.result=new Uint8Array(length)),result=buffer.subarray(0,length);
        for(let i=0;i<result.length;i++) result[i]=Math.round(a[i]);
        return result;
    }
    function featherPixels(pixels,w,h,sigma,work={}){
        if(!work.values||work.values.length<w*h)work.values=new Uint8Array(w*h);const values=work.values.subarray(0,w*h);let constantRegion;
        if(sigma>=64){const background=pixels[0];let left=w,top=h,right=0,bottom=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,v=pixels[i*4];values[i]=v;if(v!==background){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);}}if(right<=left||(right-left)*(bottom-top)<w*h*.75)constantRegion={value:background,bounds:{left,top,right,bottom}};}
        else for(let i=0;i<values.length;i++)values[i]=pixels[i*4];
        const softened=feather(values,w,h,sigma,work,constantRegion);
        for(let i=0;i<values.length;i++){pixels[i*4]=pixels[i*4+1]=pixels[i*4+2]=255;pixels[i*4+3]=softened[i];}return pixels;
    }
    // Same full-resolution kernel off the UI thread; no lower-quality preview.
    function createFeatherWorker(){
        if(typeof Worker==='undefined')return null;
        let worker,pending=null,disposed=false;
        const finish=(error,buffer)=>{if(!pending)return;const job=pending;pending=null;clearTimeout(job.timer);if(error)job.reject(error);else job.resolve(new Uint8ClampedArray(buffer));};
        const dispose=()=>{if(disposed)return;disposed=true;worker?.terminate();finish(new Error('Feather worker disposed'));};
        try{
            worker=new Worker('/js/utils/local-edit-feather-worker.js?v=20260920a');
            worker.onmessage=({data})=>finish(data.error?new Error(data.error):null,data.buffer);
            worker.onerror=event=>{event.preventDefault();finish(new Error('Feather worker failed'));dispose();};worker.onmessageerror=()=>{finish(new Error('Feather worker message failed'));dispose();};
            return {run(pixels,width,height,sigma){if(disposed||pending)return Promise.reject(new Error('Feather worker unavailable'));return new Promise((resolve,reject)=>{pending={resolve,reject,timer:setTimeout(dispose,10000)};try{worker.postMessage({buffer:pixels.buffer,width,height,sigma},[pixels.buffer]);}catch(error){finish(error);dispose();}});},dispose};
        }catch{dispose();return null;}
    }
    // Exact finite support of the same three box passes used by feather().
    function featherPadding(sigma) {
        if (!Number.isFinite(sigma) || sigma < 0 || sigma > 500) throw new Error('全局羽化须为 0–500 像素');
        if (!sigma) return 0;
        let lower = Math.floor(Math.sqrt(4 * sigma * sigma + 1));
        if (!(lower % 2)) lower--;
        lower = Math.max(1, lower);
        const count = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
        let padding = 0;
        for (let pass = 0; pass < 3; pass++) padding += ((pass < count ? lower : lower + 2) - 1) / 2;
        return padding;
    }
    function selectionPath(ctx, selection, w, h) {
        ctx.beginPath();
        if (selection.inverse) ctx.rect(0, 0, w, h);
        const {x, y, width, height} = selection;
        if (selection.shape === 'ellipse') {
            ctx.moveTo((x+width)*w,(y+height/2)*h);
            ctx.ellipse((x + width / 2) * w, (y + height / 2) * h, width * w / 2, height * h / 2, 0, 0, Math.PI * 2);
        } else ctx.rect(x * w, y * h, width * w, height * h);
    }
    function clip(ctx, selection, w, h) {
        if (!selection) return;
        selectionPath(ctx, selection, w, h); ctx.clip('evenodd');
    }
    function draw(ctx, op, w, h) {
        ctx.save(); clip(ctx, op.selection, w, h);
        if (op.type === 'mask-fill') ctx.fillStyle = op.value ? '#fff' : '#000';
        else {
            const [x, y] = op.start, [xx, yy] = op.end;
            const gradient = op.radial
                ? ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, Math.max(.01, Math.hypot((xx-x)*w, (yy-y)*h)))
                : ctx.createLinearGradient(x*w, y*h, xx*w, yy*h);
            gradient.addColorStop(0, op.reverse ? '#fff' : '#000');
            gradient.addColorStop(1, op.reverse ? '#000' : '#fff'); ctx.fillStyle = gradient;
        }
        ctx.fillRect(0, 0, w, h); ctx.restore();
    }
    // Scanline flood fill of the raw mask, never the composited image. The iterator
    // lets the editor yield between bounded chunks without reducing resolution.
    function* bucketMask(pixels,w,h,options={}) {
        const {x,y,selection}=options,opacity=Math.max(0,Math.min(1,options.opacity??1)),value=options.value?255:0;
        if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=w||y>=h||!opacity)return null;
        const seed=y*w+x,reference=pixels[seed*4],tolerance=Math.max(0,Math.min(255,Number(options.tolerance)||0)),selected=new Uint8Array(w*h);
        const matches=i=>(!selection||selection[i*4+3]>0)&&Math.abs(pixels[i*4]-reference)<=tolerance;
        if(!matches(seed))return null;
        let work=0;
        if(options.contiguous===false){for(let i=0;i<selected.length;i++){if(matches(i))selected[i]=255;if(++work>=131072){work=0;yield;}}}
        else{
            const stack=[seed];
            while(stack.length){
                const start=stack.pop();if(selected[start]||!matches(start))continue;
                const row=Math.floor(start/w),left=row*w,right=left+w;let i=start,above=false,below=false;
                while(i>left&&!selected[i-1]&&matches(i-1))i--;
                for(;i<right&&!selected[i]&&matches(i);i++){
                    selected[i]=255;
                    const a=row>0&&!selected[i-w]&&matches(i-w),b=row<h-1&&!selected[i+w]&&matches(i+w);
                    if(a&&!above)stack.push(i-w);if(b&&!below)stack.push(i+w);above=a;below=b;
                    if(++work>=131072){work=0;yield;}
                }
            }
        }
        let bounds=null;
        for(let row=0;row<h;row++)for(let col=0;col<w;col++){
            const i=row*w+col;
            if(selected[i]){
                // Smooth only the inside edge: a one-pixel wall must never leak.
                const coverage=options.antialias===false?1:(4+(col===0||selected[i-1]?1:0)+(col===w-1||selected[i+1]?1:0)+(row===0||selected[i-w]?1:0)+(row===h-1||selected[i+w]?1:0))/8;
                const p=i*4,next=Math.round(pixels[p]+(value-pixels[p])*opacity*coverage*(selection?selection[p+3]/255:1));
                if(next!==pixels[p]){pixels[p]=pixels[p+1]=pixels[p+2]=next;pixels[p+3]=255;if(!bounds)bounds={left:col,top:row,right:col+1,bottom:row+1};else{bounds.left=Math.min(bounds.left,col);bounds.right=Math.max(bounds.right,col+1);bounds.bottom=row+1;}}
            }
            if(++work>=131072){work=0;yield;}
        }
        return bounds;
    }
    return {feather, featherPixels, createFeatherWorker, featherPadding, clip, draw, selectionPath, bucketMask};
});
