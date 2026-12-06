(function(root,factory){
    'use strict';
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else if(root)root.CropInteraction=api;
})(typeof window!=='undefined'?window:globalThis,function(){
    'use strict';
    // Shared crop engine. Rectangles use source-image pixels; each editor only
    // adapts its UI state and output format to this geometry.
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    const handles=['tl','t','tr','r','br','b','bl','l'];
    function fromOffsets(offsets,width,height){
        return {x:-offsets.left||0,y:-offsets.top||0,width:width+offsets.left+offsets.right,height:height+offsets.top+offsets.bottom};
    }
    function toOffsets(rect,width,height){
        return {left:-rect.x||0,top:-rect.y||0,right:rect.x+rect.width-width,bottom:rect.y+rect.height-height};
    }
    function rasterRect(rect){
        const x=Math.round(rect.x),y=Math.round(rect.y);
        return {x,y,width:Math.round(rect.x+rect.width)-x,height:Math.round(rect.y+rect.height)-y};
    }
    function validateRect(rect,{maxArea=Infinity,maxCoordinate=Infinity,offset=null}={}){
        if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite))throw Error('裁切范围无效');
        const pixels=rasterRect(rect),x=pixels.x+(Number(offset?.x)||0),y=pixels.y+(Number(offset?.y)||0),result={x,y,width:pixels.width,height:pixels.height};
        if(result.width<1||result.height<1||result.width*result.height>maxArea||[result.x,result.y,result.x+result.width,result.y+result.height].some(value=>!Number.isFinite(value)||Math.abs(value)>maxCoordinate))throw Error('裁切尺寸须大于 0，且不超过 3600 万像素');
        return result;
    }
    function parseRatio(value,custom=null,{maxPart=Infinity,minRatio=0,maxRatio=Infinity}={}){
        if(value==null||value===''||value==='free'||value==='auto')return null;
        const parts=Array.isArray(value)?value:String(value)==='custom'?custom:String(value).split(':');
        if(!Array.isArray(parts)||parts.length!==2)return null;
        const width=Number(parts[0]),height=Number(parts[1]),ratio=width/height;
        return [width,height,ratio].every(Number.isFinite)&&width>0&&height>0&&width<=maxPart&&height<=maxPart&&ratio>=minRatio&&ratio<=maxRatio?ratio:null;
    }
    function resizeToRatio(rect,ratio,{strategy='area',source=null,maxArea=Infinity}={}){
        if(!rect||![rect.x,rect.y,rect.width,rect.height,ratio].every(Number.isFinite)||rect.width<=0||rect.height<=0||ratio<=0)return rect?{...rect}:null;
        // The standalone editor historically reapplies preset ratios around the
        // source center; interactive ratio changes preserve the current crop's
        // center. Both behaviors live here instead of being reimplemented by UI.
        const cx=strategy==='contain'&&source?.width>0?source.width/2:rect.x+rect.width/2;
        const cy=strategy==='contain'&&source?.height>0?source.height/2:rect.y+rect.height/2;
        let width,height;
        if(strategy==='contain'&&source?.width>0&&source?.height>0){
            if(source.width/source.height>=ratio){height=source.height;width=height*ratio;}else{width=source.width;height=width/ratio;}
        }else{const area=Math.min(rect.width*rect.height,maxArea);width=Math.sqrt(area*ratio);height=width/ratio;}
        if(width*height>maxArea){const scale=Math.sqrt(maxArea/(width*height));width*=scale;height*=scale;}
        return {x:cx-width/2,y:cy-height/2,width,height};
    }
    function fitWithinSource(rect,source){
        const width=Math.max(1,rect.width),height=Math.max(1,rect.height);
        const scale=Math.min(1,source.width/width,source.height/height);
        const fittedWidth=clamp(width*scale,1,source.width),fittedHeight=clamp(height*scale,1,source.height);
        return {x:clamp(rect.x,0,source.width-fittedWidth),y:clamp(rect.y,0,source.height-fittedHeight),width:fittedWidth,height:fittedHeight};
    }
    function handlePoint(rect,handle='center'){
        const x=rect.x,y=rect.y,right=x+rect.width,bottom=y+rect.height,cx=x+rect.width/2,cy=y+rect.height/2;
        return ({tl:{x,y},t:{x:cx,y},tr:{x:right,y},r:{x:right,y:cy},br:{x:right,y:bottom},b:{x:cx,y:bottom},bl:{x,y:bottom},l:{x,y:cy},center:{x:cx,y:cy},move:{x:cx,y:cy}})[handle]||{x:cx,y:cy};
    }
    function nearest(values,guides,limit){
        let best=null;
        for(const value of values)for(const guide of guides){const distance=Math.abs(value-guide);if(distance<=limit&&(!best||distance<best.distance))best={guide,delta:guide-value,distance};}
        return best;
    }
    function snapRect(rect,handle,source,threshold){
        if(!(threshold>0))return {rect,guides:{x:null,y:null}};
        const c={...rect},guides={x:null,y:null},right=c.x+c.width,bottom=c.y+c.height;
        const horizontal=handle==='move'?['left','center','right']:handle.includes('l')?['left']:handle.includes('r')?['right']:[];
        const vertical=handle==='move'?['top','center','bottom']:handle.includes('t')?['top']:handle.includes('b')?['bottom']:[];
        const x=nearest(horizontal.map(key=>key==='left'?c.x:key==='right'?right:c.x+c.width/2),[0,source.width/2,source.width],threshold);
        const y=nearest(vertical.map(key=>key==='top'?c.y:key==='bottom'?bottom:c.y+c.height/2),[0,source.height/2,source.height],threshold);
        if(x){guides.x=x.guide;if(handle==='move')c.x+=x.delta;else if(horizontal[0]==='left'){c.x+=x.delta;c.width-=x.delta;}else c.width+=x.delta;}
        if(y){guides.y=y.guide;if(handle==='move')c.y+=y.delta;else if(vertical[0]==='top'){c.y+=y.delta;c.height-=y.delta;}else c.height+=y.delta;}
        return {rect:c,guides};
    }
    // Gesture coordinates and viewport coordinates are independent. The same
    // pointer position must produce the same crop, irrespective of event count.
    function beginGesture(rect,point,view){
        return {base:{...rect},start:{...point},view:{zoom:view.zoom,pan:{...view.pan}}};
    }
    function gesturePoint(gesture,point,{handle=null,symmetric=false,centered=false}={}){
        const x=(point.x-gesture.view.pan.x)/gesture.view.zoom,y=(point.y-gesture.view.pan.y)/gesture.view.zoom;
        // A centered crop moves the image underneath it. For edge resizing,
        // doubling the delta compensates for the preview's center translation.
        const factor=!centered||!handle||handle==='draw'?1:handle==='move'?-1:symmetric?1:2;
        return {x:gesture.start.x+(x-gesture.start.x)*factor,y:gesture.start.y+(y-gesture.start.y)*factor};
    }
    function drag({base,start,current,handle,source,ratio=null,symmetric=false,snap=true,snapThreshold=8,limitToSource=true,bounds=null,minSize=null,maxArea=Infinity,minOverlap=0}){
        const dx=current.x-start.x,dy=current.y-start.y;
        if(![dx,dy,base.x,base.y,base.width,base.height].every(Number.isFinite))return {rect:{...base},guides:{x:null,y:null}};
        const expansion={x:Math.max(256,source.width*3),y:Math.max(256,source.height*3)};
        const limits=bounds|| (limitToSource?{x:Math.min(-expansion.x,base.x),y:Math.min(-expansion.y,base.y),right:Math.max(source.width+expansion.x,base.x+base.width),bottom:Math.max(source.height+expansion.y,base.y+base.height)}:{x:-Infinity,y:-Infinity,right:Infinity,bottom:Infinity});
        const guides={x:null,y:null};
        const minimum=minSize||{width:Math.min(48,Math.max(1,source.width)),height:Math.min(48,Math.max(1,source.height))};
        if(handle==='move'){
            const xMin=Math.max(limits.x,minOverlap?Math.min(minOverlap,source.width,base.width)-base.width:-Infinity);
            const xMax=Math.min(limits.right-base.width,minOverlap?source.width-Math.min(minOverlap,source.width,base.width):Infinity);
            const yMin=Math.max(limits.y,minOverlap?Math.min(minOverlap,source.height,base.height)-base.height:-Infinity);
            const yMax=Math.min(limits.bottom-base.height,minOverlap?source.height-Math.min(minOverlap,source.height,base.height):Infinity);
            let rect={...base,x:clamp(base.x+dx,xMin,xMax),y:clamp(base.y+dy,yMin,yMax)};
            const snapped=snap?snapRect(rect,'move',source,snapThreshold):{rect,guides};
            rect={...snapped.rect,x:clamp(snapped.rect.x,xMin,xMax),y:clamp(snapped.rect.y,yMin,yMax)};
            return {rect,guides:{x:rect.x===snapped.rect.x?snapped.guides.x:null,y:rect.y===snapped.rect.y?snapped.guides.y:null}};
        }
        const drawing=handle==='draw',horizontal=drawing||/[lr]/.test(handle),vertical=drawing||/[tb]/.test(handle);
        const ax=symmetric?.5:drawing?(dx<0?1:0):handle.includes('l')?1:handle.includes('r')?0:.5;
        const ay=symmetric?.5:drawing?(dy<0?1:0):handle.includes('t')?1:handle.includes('b')?0:.5;
        const anchor=drawing?{x:clamp(start.x,limits.x,limits.right),y:clamp(start.y,limits.y,limits.bottom)}:{x:base.x+base.width*ax,y:base.y+base.height*ay};
        const factor=symmetric?2:1;
        let width=drawing?Math.abs(dx)*factor:base.width+(horizontal?dx*(handle.includes('l')?-1:1)*factor:0);
        let height=drawing?Math.abs(dy)*factor:base.height+(vertical?dy*(handle.includes('t')?-1:1)*factor:0);
        const maxAt=(origin,fraction,low,high)=>Math.min(fraction>0?(origin-low)/fraction:Infinity,fraction<1?(high-origin)/(1-fraction):Infinity);
        const maxWidth=Math.max(0,maxAt(anchor.x,ax,limits.x,limits.right)),maxHeight=Math.max(0,maxAt(anchor.y,ay,limits.y,limits.bottom));
        if(!maxWidth||!maxHeight||!(maxArea>0))return {rect:{...base},guides};
        const fixedRatio=Number.isFinite(ratio)&&ratio>0?ratio:null;
        let preferX=horizontal&&(!vertical||Math.abs(dx)>=Math.abs(dy));
        const fitSize=()=>{
            if(fixedRatio){
                const minWidth=Math.max(minimum.width,minimum.height*fixedRatio);
                const maximum=Math.min(maxWidth,maxHeight*fixedRatio,Math.sqrt(maxArea*fixedRatio));
                width=clamp(preferX?width:height*fixedRatio,Math.min(minWidth,maximum),maximum);height=width/fixedRatio;
            }else{
                width=clamp(width,Math.min(minimum.width,maxWidth),maxWidth);
                height=clamp(height,Math.min(minimum.height,maxHeight),maxHeight);
                if(width*height>maxArea){if(horizontal&&!vertical)width=maxArea/height;else if(vertical&&!horizontal)height=maxArea/width;else{const scale=Math.sqrt(maxArea/(width*height));width*=scale;height*=scale;}}
            }
        };
        fitSize();
        let rect={x:anchor.x-width*ax,y:anchor.y-height*ay,width,height};
        if(snap&&!drawing){
            const snapped=snapRect(rect,handle,source,snapThreshold);
            const x=snapped.guides.x,y=snapped.guides.y;
            if(x!==null){width=(x-anchor.x)/(handle.includes('l')?-ax:1-ax);guides.x=x;}
            if(y!==null){height=(y-anchor.y)/(handle.includes('t')?-ay:1-ay);guides.y=y;}
            if(fixedRatio&&(x!==null||y!==null))preferX=x!==null&&(y===null||preferX);
            fitSize();rect={x:anchor.x-width*ax,y:anchor.y-height*ay,width,height};
            if(guides.x!==null&&Math.abs((handle.includes('l')?rect.x:rect.x+width)-guides.x)>1e-6)guides.x=null;
            if(guides.y!==null&&Math.abs((handle.includes('t')?rect.y:rect.y+height)-guides.y)>1e-6)guides.y=null;
        }
        return {rect,guides};
    }
    function fit(rect,source,stage,{multiplier=1,embedded=true,minZoom=.02,insets={left:0,right:0,top:0,bottom:0}}={}){
        const factor=embedded?.9:.7;
        const width=Math.max(1,stage.width-insets.left-insets.right),height=Math.max(1,stage.height-insets.top-insets.bottom);
        const fitZoom=Math.min(width*factor/Math.max(1,rect.width),height*factor/Math.max(1,rect.height),2);
        const zoom=Math.max(minZoom,Math.min(fitZoom*multiplier,5));
        return {zoom,pan:{x:insets.left+(width-rect.width*zoom)/2-rect.x*zoom,y:insets.top+(height-rect.height*zoom)/2-rect.y*zoom}};
    }
    function centeredPreview(rect,stage,view,insets={left:0,right:0,top:0,bottom:0}){
        const fitted=fit(rect,null,stage,{minZoom:0,insets}),zoom=Math.min(view.zoom,fitted.zoom);
        return {zoom,pan:{x:(stage.width+insets.left-insets.right)/2-(rect.x+rect.width/2)*zoom,y:(stage.height+insets.top-insets.bottom)/2-(rect.y+rect.height/2)*zoom}};
    }
    function follow(rect,stage,view,{handle='center',pointer=null,embedded=true}={}){
        const padding={x:Math.max(18,Math.min(embedded?36:56,stage.width*.08)),y:Math.max(18,Math.min(embedded?40:64,stage.height*.1))};
        const active=pointer&&handle!=='center'&&handle!=='move';
        const reserve={x:active&&/[lr]/.test(handle)?Math.max(28,Math.min(embedded?72:96,stage.width*.12)):0,y:active&&/[tb]/.test(handle)?Math.max(32,Math.min(embedded?88:112,stage.height*.16)):0};
        const safeW=Math.max(1,stage.width-2*padding.x-reserve.x),safeH=Math.max(1,stage.height-2*padding.y-reserve.y);
        const zoom=Math.max(.01,Math.min(view.zoom,safeW/Math.max(1,rect.width),safeH/Math.max(1,rect.height),5));
        let pan={...view.pan};
        if(zoom<view.zoom-.001){
            const anchor=handlePoint(rect,handle),raw=pointer||{x:pan.x+anchor.x*view.zoom,y:pan.y+anchor.y*view.zoom};
            const target=pointer?{x:clamp(raw.x,padding.x+8,stage.width-padding.x-8),y:clamp(raw.y,padding.y+8,stage.height-padding.y-8)}:raw;
            pan={x:target.x-anchor.x*zoom,y:target.y-anchor.y*zoom};
        }
        const inset={x:padding.x+reserve.x,y:padding.y+reserve.y};
        const shift=(origin,size,total,pad)=>{
            const visible=origin,sizePx=size*zoom,available=total-2*pad;
            if(sizePx>available)return(total-sizePx)/2-visible;
            if(visible<pad)return pad-visible;
            if(visible+sizePx>total-pad)return total-pad-visible-sizePx;
            return 0;
        };
        pan.x+=shift(pan.x+rect.x*zoom,rect.width,stage.width,inset.x);
        pan.y+=shift(pan.y+rect.y*zoom,rect.height,stage.height,inset.y);
        return {zoom,pan};
    }
    function expansionRects(crop,image){
        const left=crop.x,top=crop.y,right=left+crop.width,bottom=top+crop.height;
        const ix=Math.max(left,image.x),iy=Math.max(top,image.y),ir=Math.min(right,image.x+image.width),ib=Math.min(bottom,image.y+image.height);
        if(ir<=ix||ib<=iy)return [[left,top,crop.width,crop.height]];
        return [[left,top,crop.width,Math.max(0,iy-top)],[left,ib,crop.width,Math.max(0,bottom-ib)],[left,iy,Math.max(0,ix-left),ib-iy],[ir,iy,Math.max(0,right-ir),ib-iy]].filter(r=>r[2]>0&&r[3]>0);
    }
    // Explicit canvas rectangles may crop the source; keep only their intersection.
    // Legacy normalized placement remains contain-only.
    function outpaintLayout(source,aspectRatio,{size=4096,scale=.8,x=.5,y=.5,canvasRect=null}={}){
        if(canvasRect){
            const c=canvasRect,ratio=c.width/c.height,max=Math.max(source.width,source.height)*32;
            if(![source.width,source.height,c.width,c.height].every(n=>Number.isFinite(n)&&n>0)||![c.x,c.y].every(Number.isFinite)
                ||c.x>=source.width||c.y>=source.height||c.x+c.width<=0||c.y+c.height<=0
                ||c.width<source.width/4||c.height<source.height/4
                ||c.width>max||c.height>max||ratio<1/8-1e-8||ratio>8+1e-8||![2048,4096].includes(size))throw Error('扩图范围无效，请保留部分原图后重试');
            const factor=size/Math.max(c.width,c.height),width=Math.max(1,Math.round(c.width*factor)),height=Math.max(1,Math.round(c.height*factor));
            const scaledRect={x:Math.round(-c.x*factor),y:Math.round(-c.y*factor),width:Math.max(1,Math.round(source.width*factor)),height:Math.max(1,Math.round(source.height*factor))};
            const left=Math.max(0,scaledRect.x),top=Math.max(0,scaledRect.y);
            const w=Math.min(width,scaledRect.x+scaledRect.width)-left,h=Math.min(height,scaledRect.y+scaledRect.height)-top;
            if(w<1||h<1)throw Error('扩图范围无效，请保留部分原图后重试');
            return {width,height,scaledRect,originalRect:{x:left,y:top,width:w,height:h},offsets:toOffsets({x:-left,y:-top,width,height},w,h)};
        }
        const ratio=parseRatio(aspectRatio,null,{minRatio:1/8,maxRatio:8}),parts=String(aspectRatio).split(':').map(Number);
        if(![source.width,source.height,...parts].every(n=>Number.isFinite(n)&&n>0)||parts.length!==2||!ratio
            ||![2048,4096].includes(size)||!Number.isFinite(scale)||scale<.5||scale>1
            ||![x,y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw Error('扩图范围无效，请重新调整');
        const width=ratio>=1?size:Math.max(1,Math.round(size*ratio)),height=ratio>=1?Math.max(1,Math.round(size/ratio)):size;
        const factor=Math.min(width/source.width,height/source.height)*scale;
        const w=Math.max(1,Math.min(width,Math.round(source.width*factor))),h=Math.max(1,Math.min(height,Math.round(source.height*factor)));
        const left=Math.round((width-w)*x),top=Math.round((height-h)*y);
        return {width,height,originalRect:{x:left,y:top,width:w,height:h},
            offsets:toOffsets({x:-left,y:-top,width,height},w,h)};
    }
    // Keep the source at (0, 0); adjust its surrounding canvas with the same handles as crop.
    function resizeOutpaint({base,start,current,handle,source,ratio=null,symmetric=false,snapThreshold=8}){
        // Center resizing stops at the center instead of flipping past it.
        const point=symmetric?{
            x:handle.includes('l')?Math.min(current.x,start.x+base.width/2-1):handle.includes('r')?Math.max(current.x,start.x-base.width/2+1):current.x,
            y:handle.includes('t')?Math.min(current.y,start.y+base.height/2-1):handle.includes('b')?Math.max(current.y,start.y-base.height/2+1):current.y
        }:current;
        const candidate=drag({base,start,current:point,handle,source,ratio,symmetric,snapThreshold,limitToSource:false}).rect;
        const ax=symmetric?.5:handle.includes('l')?1:handle.includes('r')?0:.5,ay=symmetric?.5:handle.includes('t')?1:handle.includes('b')?0:.5;
        const anchor={x:base.x+base.width*ax,y:base.y+base.height*ay};
        let width=Math.max(source.width/4,candidate.width),height=Math.max(source.height/4,candidate.height);
        if(ratio){width=Math.max(width,height*ratio);height=width/ratio;}
        else {width=Math.max(width,height/8);height=Math.max(height,width/8);}
        const max=Math.max(source.width,source.height)*32;
        if(width>max||height>max)return {...base};
        const rect={x:anchor.x-width*ax,y:anchor.y-height*ay,width,height};
        if(rect.x>=source.width||rect.y>=source.height||rect.x+width<=0||rect.y+height<=0)return {...base};
        return rect;
    }
    return {handles,fromOffsets,toOffsets,rasterRect,validateRect,parseRatio,resizeToRatio,fitWithinSource,handlePoint,beginGesture,gesturePoint,drag,fit,centeredPreview,follow,expansionRects,outpaintLayout,resizeOutpaint};
});
