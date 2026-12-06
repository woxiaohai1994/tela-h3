(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./marker-target-coordinates'):root.MarkerTargetCoordinates);if(typeof module==='object'&&module.exports)module.exports=api;else root.ImageLayerDocument=api;})(typeof window==='undefined'?globalThis:window,function(Coordinates){
    'use strict';
    const blends=['normal','multiply','screen','overlay','darken','lighten','difference'];
    const uid=()=>globalThis.crypto?.randomUUID?.()||`${Date.now().toString(36)}-${Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(36)).join('-')}`;
    const identity=()=>[1,0,0,1,0,0];
    const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
    const point=(m,x,y)=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]});
    function inverse(m){const d=m[0]*m[3]-m[1]*m[2];if(Math.abs(d)<1e-8)throw Error('图层变换不可逆');return [m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d];}
    function around(x,y,scale,angle){const c=Math.cos(angle)*scale,s=Math.sin(angle)*scale;return [c,s,-s,c,x-c*x+s*y,y-s*x-c*y];}
    function matrix(m){if(!Array.isArray(m)||m.length!==6||m.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6))throw Error('图层变换参数无效');inverse(m);if(Math.hypot(m[0],m[1])<.001||Math.hypot(m[2],m[3])<.001||Math.hypot(m[0],m[1])>100||Math.hypot(m[2],m[3])>100)throw Error('图层缩放超出范围');return [...m];}
    const handles=[[0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5]];
    function transformPoints(m,w,h){return handles.map(([x,y])=>point(m,x*w,y*h));}
    function scaleDelta(m,w,h,index,start,end,{alt=false,shift=false,linked=true,ctrl=false}={}){
        const inv=inverse(m),p=point(inv,end.x,end.y),q=point(inv,start.x,start.y),[hx,hy]=handles[index],ax=alt?w/2:(1-hx)*w,ay=alt?h/2:(1-hy)*h;
        const dx=p.x-q.x,dy=p.y-q.y,translation=(x,y)=>[1,0,0,1,x,y];let local;
        if(ctrl&&index%2){
            // Edge skew remains affine, preserving an independently linked mask.
            local=index===1||index===5?[1,0,dx/(hy*h-ay),1,0,0]:[1,dy/(hx*w-ax),0,1,0,0];
        }else{
            let sx=hx===.5?1:(hx*w+dx-ax)/(hx*w-ax),sy=hy===.5?1:(hy*h+dy-ay)/(hy*h-ay);
            if(linked!==shift){const f=hx===.5?sy:hy===.5?sx:Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;sx=sy=f;}
            const safe=v=>Math.sign(v||1)*Math.max(.001,Math.min(100,Math.abs(v)));local=[safe(sx),0,0,safe(sy),0,0];
        }
        return multiply(m,multiply(translation(ax,ay),multiply(local,multiply(translation(-ax,-ay),inv))));
    }
    function resizeCursor(m,w,h,index){const [hx,hy]=handles[index],dx=2*hx-1,dy=2*hy-1,nx=Math.hypot(m[0],m[1]),ny=Math.hypot(m[2],m[3]),a=Math.atan2(m[1]/nx*dx+m[3]/ny*dy,m[0]/nx*dx+m[2]/ny*dy);return ['ew-resize','nwse-resize','ns-resize','nesw-resize'][((Math.round(a/(Math.PI/4))%4)+4)%4];}
    function validateSelection(s){if(!s)return null;if((s.feather!==undefined&&(!Number.isFinite(s.feather)||s.feather<0||s.feather>500))||!['rect','ellipse'].includes(s.shape)||!['x','y','width','height'].every(k=>Number.isFinite(s[k])&&s[k]>=0&&s[k]<=1)||s.x+s.width>1.000001||s.y+s.height>1.000001)throw Error('选区参数无效');return {shape:s.shape,x:s.x,y:s.y,width:s.width,height:s.height,inverse:Boolean(s.inverse),feather:s.feather??0};}
    function validateMarkerImage(image){
        if (/^\/uploads\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(image.dataUrl)) {
            return {dataUrl:image.dataUrl,name:String(image.name||'参考图').slice(0,120)};
        }
        const header = typeof image.dataUrl === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.exec(image.dataUrl);
        if (!header || image.dataUrl.length > 12_000_032 || image.dataUrl.length === header[0].length ||
            /[^A-Za-z0-9+/=]/.test(image.dataUrl.slice(header[0].length))) throw Error('区域参考图无效或超过处理后的传输上限');
        return {dataUrl:image.dataUrl,name:String(image.name||'参考图').slice(0,120)};
    }
    function markerDisplayLabel(annotation, kind = ['rect','ellipse','brush'].includes(annotation.type)?'区域':'标签'){
        const n=Number(annotation.markerNumber)||1,digits='零一二三四五六七八九';
        const number=n<10?digits[n]:n<20?'十'+(n%10?digits[n%10]:''):n<100?digits[Math.floor(n/10)]+'十'+(n%10?digits[n%10]:''):String(n);
        return kind+number;
    }
    function markerActionLabel(annotation){
        if(annotation.editAction==='remove')return '移除物品';
        if(!annotation.referenceImage)return '';
        const name=annotation.referenceImage.name;
        return '替换为'+(globalThis.ProjectImageNames?.imageDisplayName(name)||name||'所选图片');
    }
    function validateAnnotation(a){
        if(!['brush','arrow','text','number','rect','ellipse'].includes(a.type))throw Error('标记类型无效');
        const number=(v,min,max)=>{if(!Number.isFinite(v)||v<min||v>max)throw Error('标记参数无效');return v;};
        if(!/^#[0-9a-f]{6}$/i.test(a.color||''))throw Error('标记颜色无效');
        const shape=['rect','ellipse'].includes(a.type)?{fillColor:a.fillColor??null,fillOpacity:number(a.fillOpacity??a.opacity,0,1),strokeWidth:number(a.strokeWidth??a.size,0,1000),...(a.geometry?{geometry:{x:number(a.geometry.x,-36000000,36000000),y:number(a.geometry.y,-36000000,36000000),width:number(a.geometry.width,0,36000000),height:number(a.geometry.height,0,36000000)}}:{})}:{};if(shape.fillColor!==undefined&&shape.fillColor!==null&&!/^#[0-9a-f]{6}$/i.test(shape.fillColor))throw Error('形状填充颜色无效');
        const marker=a.markerNumber==null?{}:{
            markerNumber:number(a.markerNumber,1,999),
            badgeSize:number(a.badgeSize??54,1,6000),
            ...(a.badgePercent==null?{}:{badgePercent:number(a.badgePercent,.1,100)}),
            instruction:String(a.instruction||'').slice(0,1000),
            ...(a.editAction==='remove'?{editAction:'remove'}:{}),
            ...(a.referenceImage?{referenceImage:validateMarkerImage(a.referenceImage)}:{}),
            ...(Array.isArray(a.instructionDocument)?{instructionDocument:JSON.parse(JSON.stringify(a.instructionDocument))}:{}),
            anchor:{x:number(a.anchor?.x,-36000000,36000000),y:number(a.anchor?.y,-36000000,36000000)}
        };
        const field=(value,max)=>{if(value!==undefined&&typeof value!=='string'||String(value??'').length>max)throw Error('布局元素内容过长或无效');return value??'';};
        let layout=a.type==='rect'&&a.elementName!==undefined?{elementName:field(a.elementName,80)}:{};
        if(a.purpose!==undefined){
            if(a.purpose!=='layout-target'||a.type!=='rect'||!a.geometry||a.geometry.width<=0||a.geometry.height<=0)throw Error('布局框参数无效');
            if(a.elementType!==undefined&&!['obj','text'].includes(a.elementType))throw Error('布局元素类型无效');
            layout={purpose:'layout-target',elementType:a.elementType||'obj',elementName:field(a.elementName,80),contentText:field(a.contentText,4000)};
        }
        if (a.type === 'rect' || (a.markerNumber != null && ['number','arrow'].includes(a.type))) {
            if (Array.isArray(a.selectedTargets)) {
                marker.selectedTargets=a.selectedTargets.slice(0,22).filter(t=>t && ['object','text'].includes(t.type) && typeof t.value==='string' && t.value.trim())
                    .map(t=>({type:t.type,value:field(t.value,t.type==='text'?500:80),...(t.type==='text' && t.position?{position:field(t.position,40)}:{})}));
            }
            const info=a.regionRecognition;
            if (info && typeof info.signature==='string' && info.signature.length<=1600) {
                const strings=(values,count,limit)=>Array.isArray(values)?values.filter(v=>typeof v==='string' && v.trim() && v.length<=limit).slice(0,count):[];
                marker.regionRecognition={signature:info.signature,...(info.onDemand===true?{onDemand:true}:{}),...(info.manualOnly===true?{manualOnly:true}:{}),candidates:strings(info.candidates,4,80),texts:strings(info.texts,6,500),
                    ...(Array.isArray(info.textPositions)?{textPositions:info.textPositions.slice(0,12).filter(p=>p && typeof p.text==='string' && p.text.length<=500 && typeof p.position==='string' && p.position.length<=40).map(({text,position})=>({text,position}))}:{}),
                    ...(typeof info.receipt==='string' && info.receipt.length<=40000?{receipt:info.receipt}:{})};
            }
            if(a.originalText && a.originalTextPosition)marker.originalTextPosition=field(a.originalTextPosition,40);
            if (a.originalText !== undefined) marker.originalText = field(a.originalText,500);
            // Early saved trials stored the copy and the note separately. Reopen both in the normal note.
            else if (a.textReplacement?.original) {
                marker.originalText = field(a.textReplacement.original,500);
                const replacement = field(a.textReplacement.replacement,1000);
                if (replacement.trim()) {
                    const prefix = '改为' + JSON.stringify(replacement);
                    const note = marker.instruction || '';
                    marker.instruction = [prefix, note].filter(Boolean).join('\n');
                    if (marker.instructionDocument) marker.instructionDocument.unshift({type:'text',text:prefix+'\n'});
                }
            }
        }
        return {...shape,...marker,...layout,...(a.type==='number'&&a.markerNumber==null?{badgeSize:number(a.badgeSize??a.size,1,6000),anchor:{x:number(a.anchor?.x??0,-36000000,36000000),y:number(a.anchor?.y??0,-36000000,36000000)}}:{}),...(a.autoAppearance===1?{autoAppearance:1}:{}),...(a.type==='text'&&a.textEngine==='fabric'?{textEngine:'fabric'}:{}),type:a.type,text:String(a.text||'').slice(0,2000),color:a.color,size:number(a.size,a.autoAppearance===1?.05:1,a.autoAppearance===1&&a.type==='number'?6000:1000),opacity:number(a.opacity,0,1),...(a.type==='arrow'?{start:{x:number(a.start?.x,-36000000,36000000),y:number(a.start?.y,-36000000,36000000)},end:{x:number(a.end?.x,-36000000,36000000),y:number(a.end?.y,-36000000,36000000)}}:{})};
    }
    function layoutRatioSize(width,height){
        const w=Number(width),h=Number(height),ratio=w/h;
        if(![w,h].every(n=>Number.isFinite(n)&&n>=.000001&&n<=1000000))throw Error('请填写大于 0 的宽高比，例如 4:3。');
        if(ratio<1/16||ratio>16)throw Error('画布宽高比须在 1:16 到 16:1 之间。');
        return {width:Math.round(1024*w/Math.max(w,h)),height:Math.round(1024*h/Math.max(w,h)),aspectRatio:`${w}:${h}`};
    }
    function validateReferenceLayout(layout){
        if(!layout||layout.version!==1)throw Error('结构化画布版本无效');
        const result={version:1};
        for(const [key,max]of [['aesthetics',4000],['lighting',4000],['background',8000]]){
            const value=layout[key]??'';
            if(typeof value!=='string'||value.length>max)throw Error('结构化画布描述过长或无效');
            result[key]=value;
        }
        if(Number.isSafeInteger(layout.ratioRevision) && layout.ratioRevision>0) result.ratioRevision=layout.ratioRevision;
        if(layout.aspectRatio!==undefined){
            if(layout.aspectRatio==='auto')result.aspectRatio='auto';
            else{
                if(typeof layout.aspectRatio!=='string'||!/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(layout.aspectRatio))throw Error('画布宽高比无效');
                result.aspectRatio=layoutRatioSize(...layout.aspectRatio.split(':')).aspectRatio;
            }
        }
        return result;
    }
    function validateGradient(g){
        if(!g)return null;
        const p=v=>{if(!v||!Number.isFinite(v.x)||!Number.isFinite(v.y)||Math.abs(v.x)>1e6||Math.abs(v.y)>1e6)throw Error('渐变控制点无效');return {x:v.x,y:v.y};};
        if(!Number.isInteger(g.width)||!Number.isInteger(g.height)||g.width<1||g.height<1||g.width*g.height>36000000||!Number.isFinite(g.midpoint)||g.midpoint<.01||g.midpoint>.99)throw Error('渐变参数无效');
        return {start:p(g.start),end:p(g.end),midpoint:g.midpoint,radial:Boolean(g.radial),reverse:Boolean(g.reverse),selection:validateSelection(g.selection),selectionMatrix:matrix(g.selectionMatrix),width:g.width,height:g.height};
    }
    function validate(doc){
        if(doc?.version!==1||!Number.isInteger(doc.width)||!Number.isInteger(doc.height)||doc.width<1||doc.height<1||doc.width*doc.height>36000000)throw Error('图层文档尺寸无效');
        if(!Array.isArray(doc.layers)||!doc.layers.length||doc.layers.length>32)throw Error('图层数量须为 1–32');
        const canvasBackground=doc.canvasBackground??null;if(canvasBackground!==null&&!/^#[0-9a-f]{6}$/i.test(canvasBackground))throw Error('画布背景颜色无效');
        const ids=new Set();let pixels=0;
        const layers=doc.layers.map(l=>{
            if(typeof l.id!=='string'||!l.id||l.id.length>80||ids.has(l.id))throw Error('图层标识无效');ids.add(l.id);
            if(!Number.isInteger(l.width)||!Number.isInteger(l.height)||l.width<1||l.height<1||l.width*l.height>36000000||(pixels+=l.width*l.height)>144000000)throw Error('图层像素总量超过限制');
            if(!Number.isFinite(l.opacity)||l.opacity<0||l.opacity>1||!blends.includes(l.blend)||!Number.isFinite(l.feather)||l.feather<0||l.feather>500)throw Error('图层参数无效');
            const asset=v=>{if(typeof v!=='string'||v.length>64*1024*1024)throw Error('图层图片无效');return v;};
            const annotation=l.annotation?validateAnnotation(l.annotation):null,gradient=validateGradient(l.gradient);if(Boolean(gradient)!==Boolean(l.gradientBase))throw Error('渐变底图无效');
            return {kind:l.kind==='annotation'?'annotation':'image',annotation,id:l.id,name:String(l.name||'图层').slice(0,80),width:l.width,height:l.height,gradient,gradientBase:l.gradientBase?asset(l.gradientBase):null,source:asset(l.source),mask:l.mask?asset(l.mask):null,transform:matrix(l.transform),maskTransform:matrix(l.maskTransform||l.transform),opacity:l.opacity,visible:l.visible!==false,locked:l.locked===true,linked:l.linked!==false,blend:l.blend,feather:l.feather};
        });
        let referenceCrop;
        if(doc.referenceCrop){const c=doc.referenceCrop;if(!['x','y','width','height'].every(k=>Number.isInteger(c[k]))||c.width<1||c.height<1||c.width*c.height>36000000||[c.x,c.y,c.x+c.width,c.y+c.height].some(v=>Math.abs(v)>1000000))throw Error('参考裁切范围无效');referenceCrop={x:c.x,y:c.y,width:c.width,height:c.height};}
        const layoutNumber=(v,min,max)=>{if(!Number.isFinite(v)||v<min||v>max)throw Error("参考标记定位无效");return v;};
        const referenceBadge=doc.referenceBadgePercent==null?{}:{referenceBadgePercent:layoutNumber(doc.referenceBadgePercent,.1,100)};
        let referenceMarkerLayout;
        if(referenceCrop&&doc.referenceMarkerLayout){const layout=doc.referenceMarkerLayout;if(JSON.stringify(layout.crop)===JSON.stringify(referenceCrop)&&Array.isArray(layout.markers)&&layout.markers.length<=32){const seen=new Set();referenceMarkerLayout={crop:{...referenceCrop},markers:layout.markers.map(m=>{if(!ids.has(m.id)||seen.has(m.id))throw Error('参考标记定位无效');seen.add(m.id);return {id:m.id,x:layoutNumber(m.x,referenceCrop.x,referenceCrop.x+referenceCrop.width),y:layoutNumber(m.y,referenceCrop.y,referenceCrop.y+referenceCrop.height),size:layoutNumber(m.size,.1,Math.min(referenceCrop.width,referenceCrop.height))};})};}}
        const referenceLayout=doc.referenceLayout===undefined?null:validateReferenceLayout(doc.referenceLayout);
        const selection=validateSelection(doc.selection),generation=doc.generation?{prompt:String(doc.generation.prompt||'').slice(0,4000),...(doc.generation.freePrompt!==undefined?{freePrompt:String(doc.generation.freePrompt||'').slice(0,4000)}:{}),model:String(doc.generation.model||'').slice(0,255),imageSize:String(doc.generation.imageSize||'').slice(0,32),aspectRatio:String(doc.generation.aspectRatio||'auto').slice(0,32)}:null;return {version:1,width:doc.width,height:doc.height,...referenceBadge,...(referenceLayout?{referenceLayout}:{}),...(referenceCrop?{referenceCrop}:{}),...(referenceMarkerLayout?{referenceMarkerLayout}:{}),canvasBackground,selection,generation,activeId:ids.has(doc.activeId)?doc.activeId:layers.at(-1).id,layers};
    }
    function initial(edit,baseWidth,baseHeight){
        const g=JSON.parse(edit.geometry_json||'{}');if(g.layerDocument)return validate(g.layerDocument);
        const layout=g.layerCanvas,w=layout?.width||baseWidth,h=layout?.height||baseHeight;
        const r=layout?.baseRect||{left:0,top:0,width:w,height:h};
        const common={opacity:1,visible:true,locked:false,linked:true,blend:'normal',feather:0,mask:null,maskTransform:identity()};
        const layers=[
            {...common,id:'original',name:'原图',width:baseWidth,height:baseHeight,source:edit.base_url,locked:true,transform:[r.width/baseWidth,0,0,r.height/baseHeight,r.left,r.top]},
            {...common,id:'ai',name:'AI 修改',width:w,height:h,source:edit.generated_url,mask:edit.mask_url,opacity:edit.opacity??1,feather:g.maskFeather||0,transform:identity()}
        ];
        if(g.singleImage){layers.pop();layers[0].name='背景';layers[0].locked=false;}
        return {version:1,width:w,height:h,canvasBackground:null,activeId:g.singleImage?'original':'ai',layers};
    }
    const usesAnnotationTools=options=>Boolean(options?.referenceMode||['smart-edit','manual-edit','annotation-edit'].includes(options?.toolProfile));
    function nextMarkerNumber(doc,reserved=[]){
        const used=new Set([...(doc?.layers||[]).map(l=>Number(l.annotation?.markerNumber)||(l.annotation?.type==='number'?Number(l.annotation.text):0)||0),...reserved.map(Number)]);
        let next=1;while(used.has(next))next+=1;return next;
    }
    function markerEntries(doc){
        return (doc?.layers||[]).map((layer,index)=>({layer,index})).filter(({layer})=>layer.kind==='annotation'&&layer.visible!==false&&layer.opacity>0&&layer.annotation?.opacity>0&&Number.isInteger(layer.annotation.markerNumber)&&layer.annotation.anchor).sort((a,b)=>a.layer.annotation.markerNumber-b.layer.annotation.markerNumber||a.index-b.index).map((entry,index)=>({...entry,number:index+1}));
    }
    function markerBadgeSize(doc,annotation){
        if(annotation.autoAppearance===1)return annotation.badgeSize;
        const percent=doc.referenceBadgePercent??annotation.badgePercent;
        return percent==null?annotation.badgeSize:Math.max(1,Math.min(doc.width,doc.height)*percent/100);
    }
    function adaptiveAnnotationMetrics(width,height,viewportWidth,viewportHeight){
        const zoom=Math.max(.001,Math.min((Math.max(96,viewportWidth||640)-48)/width,(Math.max(96,viewportHeight||480)-48)/height));
        const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
        return {zoom,arrow:clamp(3.5/zoom,.05,1000),rectangle:clamp(2.5/zoom,.05,1000),badge:clamp(26/zoom,1,6000)};
    }
    function adaptiveAnnotationColor(samples){
        const luminance=rgb=>rgb.map(v=>{const n=Math.max(0,Math.min(255,v))/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
        const backgrounds=samples.filter(rgb=>Array.isArray(rgb)&&rgb.length>=3&&rgb.slice(0,3).every(Number.isFinite)).map(rgb=>luminance(rgb.slice(0,3)));
        if(!backgrounds.length)return '#2563eb';
        let best='#2563eb',bestScore=-Infinity;
        for(const color of ['#2563eb','#e11d48','#f59e0b','#06b6d4']){
            const ink=luminance([1,3,5].map(i=>parseInt(color.slice(i,i+2),16)));
            const contrast=backgrounds.map(bg=>(Math.max(ink,bg)+.05)/(Math.min(ink,bg)+.05)).sort((a,b)=>a-b);
            const score=contrast.reduce((sum,n)=>sum+Math.log(n),0)/contrast.length+Math.log(contrast[Math.floor((contrast.length-1)*.2)])*.5;
            if(score>bestScore){best=color;bestScore=score;}
        }
        return best;
    }
    function markerColorName(hex){
        const rgb=[1,3,5].map(i=>parseInt(String(hex||'#ef4444').slice(i,i+2),16));
        if(rgb.some(v=>!Number.isFinite(v)))return '彩色';
        const [r,g,b]=rgb,max=Math.max(...rgb),min=Math.min(...rgb),delta=max-min;
        if(max<55)return '黑色';if(min>210&&delta<35)return '白色';if(delta<28)return '灰色';
        const hue=max===r?((g-b)/delta+6)%6:max===g?(b-r)/delta+2:(r-g)/delta+4;
        return ['红色','橙色','黄色','绿色','青色','蓝色','紫色','粉色','红色'][Math.min(8,Math.round(hue*8/6))];
    }
    function markerPrompt(doc,freePrompt=''){
        const lines=markerEntries(doc).filter(({layer})=>String(layer.annotation.instruction||'').trim()).map(({layer,number})=>`${number}. ${markerInstructionLabel(doc,layer,number)}：${String(layer.annotation.instruction).trim().replace(/\s+/g,' ')}`);
        return [lines.join('\n'),String(freePrompt||'').trim()].filter(Boolean).join('\n');
    }
    function markerLabel(annotation,number){if(annotation.purpose==='layout-target')return `${annotation.elementType==='text'?'文字框':'布局框'}${number}${annotation.elementName?' · '+annotation.elementName:''}`;return `${markerColorName(annotation.color)}${annotation.type==='number'?`序号${number}`:['rect','ellipse','brush'].includes(annotation.type)?'区域':'标记'}`;}
    function markerInstructionLabel(doc,layer,number){const target=Coordinates.fromLayer(doc,layer);return target?`序号${number}${Coordinates.format(target)}`:markerLabel(layer.annotation,number)+Coordinates.formatRegion(Coordinates.regionFromLayer(doc,layer));}
    function resizeLayout(doc,width,height,aspectRatio){
        if(!doc.referenceLayout)throw Error('当前图片不是布局画布');
        if(!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width>8192||height>8192||width*height>36000000)throw Error('宽高须为 64–8192 的整数，画布不超过 3600 万像素。');
        const next=JSON.parse(JSON.stringify(doc)),scale=[width/doc.width,0,0,height/doc.height,0,0];
        for(const layer of next.layers){layer.transform=multiply(scale,layer.transform);if(layer.maskTransform)layer.maskTransform=multiply(scale,layer.maskTransform);}
        if(next.referenceCrop){const c=next.referenceCrop;next.referenceCrop={x:Math.round(c.x*scale[0]),y:Math.round(c.y*scale[3]),width:Math.max(1,Math.round(c.width*scale[0])),height:Math.max(1,Math.round(c.height*scale[3]))};}
        next.width=width;next.height=height;next.selection=null;delete next.referenceMarkerLayout;
        if(aspectRatio)next.referenceLayout.aspectRatio=aspectRatio;
        else if(next.referenceLayout.aspectRatio!=='auto')delete next.referenceLayout.aspectRatio;
        validate(next);return next;
    }
    return {adaptiveAnnotationMetrics,adaptiveAnnotationColor,validateMarkerImage,markerDisplayLabel,markerActionLabel,usesAnnotationTools,nextMarkerNumber,layoutRatioSize,resizeLayout,validateReferenceLayout,validateGradient,transformPoints,scaleDelta,resizeCursor,uid,validateAnnotation,validateSelection,blends,identity,multiply,point,inverse,around,matrix,validate,initial,markerEntries,markerBadgeSize,markerColorName,markerLabel,markerInstructionLabel,markerPrompt};
});
