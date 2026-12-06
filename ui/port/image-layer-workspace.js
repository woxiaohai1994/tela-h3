(function(){
    'use strict';
    const M=window.ImageLayerDocument;
    const make=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
    const clone=x=>JSON.parse(JSON.stringify(x));
    const marks={arrow:'arrow',text:'text',number:'number',markRect:'rect',markEllipse:'ellipse',layoutRect:'rect'};
    const names={brush:'画笔标记',arrow:'箭头',text:'文字',number:'编号',rect:'矩形标记',ellipse:'圆形标记'};
    const load=src=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('图片无法读取'));i.src=src;});
    function smartEditAnnotationImage(canvas, imageSize) {
        return window.ImageBlobUtils.jpegDataUrl(canvas, {maxSide: imageSize === '4K' ? 4096 : imageSize === '1K' ? 1024 : 2048});
    }
    function layoutInstructionText(annotation,items){
        if(annotation?.purpose==='layout-target'&&Array.isArray(annotation.instructionDocument))return window.PromptImageReferenceDocument.compile(annotation.instructionDocument,items||[]).text;
        return String(annotation?.instruction||'');
    }
    // Draw in document coordinates for both the interactive viewport and the submitted PNG.
    function drawLayoutRegion(ctx,doc,layer,imageLabels,part='all'){
        const crop=doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height};
        const polygon=window.ReferencePreparation.markerGeometry({referenceCrop:crop},layer)?.polygon;
        if(!polygon)return;
        const xs=polygon.map(p=>p.x),ys=polygon.map(p=>p.y);
        const left=Math.min(...xs),top=Math.min(...ys);
        const width=Math.max(...xs)-left,height=Math.max(...ys)-top;
        const side=Math.min(crop.width,crop.height);
        ctx.save();
        ctx.globalAlpha=layer.opacity*layer.annotation.opacity;
        ctx.beginPath();
        polygon.forEach((point,index)=>index?ctx.lineTo(point.x,point.y):ctx.moveTo(point.x,point.y));
        ctx.closePath();
        ctx.clip();
        if(part!=='label'){
            ctx.strokeStyle='#000';
            ctx.lineWidth=2*Math.min(side*.006,width*.08,height*.08);
            ctx.stroke();
        }
        if(part==='outline'){ctx.restore();return;}

        const a=layer.annotation;
        const source=a.instructionDocument?.find(node=>node.type==='image_reference');
        const reference=source&&imageLabels?.get(source.imageItemId);
        const lines=[`R${a.markerNumber}`,a.elementName?.trim(),reference&&`参考${reference}`].filter(Boolean);
        const base=side*.06;
        if(height<base*3&&width>height*2)lines.splice(0,lines.length,lines.join(' '));
        const sizes=lines.map((_,index)=>index===0?base:base*.7);
        const font=size=>`${size}px Arial, "PingFang SC", "Microsoft YaHei", sans-serif`;
        const textWidth=Math.max(...lines.map((line,index)=>{
            ctx.font=font(sizes[index]);
            return ctx.measureText(line).width;
        }));
        const textHeight=sizes.reduce((total,size)=>total+size*1.25,0);
        const scale=Math.min(1,width*.88/textWidth,height*.82/textHeight);
        let y=top+(height-textHeight*scale)/2;
        ctx.fillStyle='#000';
        ctx.textAlign='center';
        ctx.textBaseline='middle';
        lines.forEach((line,index)=>{
            const size=sizes[index]*scale,lineHeight=size*1.25;
            ctx.font=font(size);
            ctx.strokeStyle='#fff';
            ctx.lineJoin='round';
            ctx.lineWidth=Math.max(.8,size*.2);
            ctx.strokeText(line,left+width/2,y+lineHeight/2);
            ctx.fillText(line,left+width/2,y+lineHeight/2);
            y+=lineHeight;
        });
        ctx.restore();
    }
    function drawMark(ctx,a,w,h,layerOpacity=1){
        ctx.save();ctx.globalAlpha=a.opacity*layerOpacity;ctx.fillStyle=a.color;ctx.strokeStyle=a.color;ctx.lineWidth=a.size;ctx.lineCap='round';ctx.lineJoin='round';
        if(a.type==='text'){ctx.font=`600 ${a.size}px system-ui,sans-serif`;ctx.textBaseline='top';const lines=a.text.split('\n');for(let i=0;i<lines.length;i++){ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(1,a.size*.08);ctx.strokeText(lines[i],4,4+i*a.size*1.22);ctx.fillText(lines[i],4,4+i*a.size*1.22);}}
        else if(a.type==='number'){const r=Math.min(w,h)/2-2;ctx.beginPath();ctx.arc(w/2,h/2,r,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#fff';ctx.font=`800 ${r}px system-ui,sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(a.text,w/2,h/2);}
        else if(a.type==='arrow'){
            const p=a.start,q=a.end,angle=Math.atan2(q.y-p.y,q.x-p.x),len=Math.hypot(q.x-p.x,q.y-p.y),adaptive=a.autoAppearance===1;
            if(len<.000001){ctx.restore();return;}
            const width=adaptive?Math.min(a.size,len/5):a.size,head=adaptive?Math.min(len*.48,width*4.2):Math.min(len*.65,Math.max(a.outline===false?0:12,a.size*3)),neck={x:q.x-Math.cos(angle)*head,y:q.y-Math.sin(angle)*head};
            if(adaptive){
                // One silhouette shares the numbered badge's black fill and white edge.
                const dx=Math.cos(angle),dy=Math.sin(angle),edge=(point,r)=>({x:point.x-dy*r,y:point.y+dx*r});
                const points=[edge(p,width/2),edge(neck,width/2),edge(neck,head*.48),q,edge(neck,-head*.48),edge(neck,-width/2),edge(p,-width/2)];
                ctx.beginPath();points.forEach((point,i)=>i?ctx.lineTo(point.x,point.y):ctx.moveTo(point.x,point.y));ctx.closePath();
                ctx.fillStyle='#090909';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=width*.55;ctx.stroke();ctx.restore();return;
            }
            ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(neck.x,neck.y);
            if(a.outline!==false){ctx.strokeStyle='#fff';ctx.lineWidth=a.size+2;ctx.stroke();}
            ctx.strokeStyle=a.color;ctx.lineWidth=width;ctx.stroke();ctx.beginPath();ctx.moveTo(q.x,q.y);ctx.lineTo(neck.x+Math.sin(angle)*head*.48,neck.y-Math.cos(angle)*head*.48);ctx.lineTo(neck.x-Math.sin(angle)*head*.48,neck.y+Math.cos(angle)*head*.48);ctx.closePath();
            if(a.outline!==false){ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();}ctx.fill();
        }
        else if(a.type==='rect'||a.type==='ellipse'){const g=a.geometry||{x:0,y:0,width:w,height:h},stroke=a.strokeWidth??a.size,pad=Math.min(stroke/2,Math.min(g.width,g.height)/2);ctx.lineWidth=stroke;ctx.beginPath();if(a.type==='ellipse')ctx.ellipse(g.x+g.width/2,g.y+g.height/2,Math.max(0,g.width/2-pad),Math.max(0,g.height/2-pad),0,0,Math.PI*2);else ctx.rect(g.x+pad,g.y+pad,Math.max(0,g.width-pad*2),Math.max(0,g.height-pad*2));if(a.fillColor){ctx.globalAlpha=(a.fillOpacity??a.opacity)*layerOpacity;ctx.fillStyle=a.fillColor;ctx.fill();}ctx.globalAlpha=layerOpacity;if(stroke>0){if(a.autoAppearance===1&&a.type==='ellipse'){ctx.strokeStyle='#090909';ctx.lineWidth=stroke*2.2;ctx.stroke();ctx.strokeStyle='#fff';ctx.lineWidth=stroke*1.65;ctx.stroke();ctx.strokeStyle=a.color;ctx.lineWidth=stroke;}ctx.stroke();}}
        ctx.restore();
    }
    function syncReferenceLayout(s){
        if(!s.options.referenceMode||s.drag)return;
        if(!s.doc.referenceCrop){delete s.doc.referenceMarkerLayout;return;}
        s.referenceLayoutCache||=new Map();
        s.doc.referenceMarkerLayout=window.ReferencePreparation.computeMarkerLayout(s.doc,(layer,crop,geometry)=>{
            const key=JSON.stringify([crop,layer.transform,layer.width,layer.height]),cached=s.referenceLayoutCache.get(layer.id);
            if(cached?.key===key&&cached.source===layer.source)return cached.point;
            const c=make(crop.width,crop.height),ctx=c.getContext('2d',{willReadFrequently:true}),m=layer.transform;
            ctx.setTransform(m[0],m[1],m[2],m[3],m[4]-crop.x,m[5]-crop.y);ctx.drawImage(s.assets.get(layer.source),0,0,layer.width,layer.height);
            const pixels=ctx.getImageData(0,0,c.width,c.height).data;let point=null,distance=Infinity;
            for(let i=3;i<pixels.length;i+=4)if(pixels[i]){const p=(i-3)/4,x=p%c.width+crop.x+.5,y=Math.floor(p/c.width)+crop.y+.5,d=(x-geometry.x)**2+(y-geometry.y)**2;if(d<distance){distance=d;point={x,y};}}
            c.width=c.height=1;s.referenceLayoutCache.set(layer.id,{key,source:layer.source,point});return point;
        });
        const ids=new Set(s.doc.layers.map(l=>l.id));for(const id of s.referenceLayoutCache.keys())if(!ids.has(id))s.referenceLayoutCache.delete(id);
    }
    function drawCropFrames(ctx,doc){
        if(!doc.referenceCrop)return;
        const c=doc.referenceCrop;
        for(const layer of window.ReferencePreparation.visibleMarks(doc)){
            const a=layer.annotation;if(a.type!=='rect'||!a.geometry||(doc.referenceLayout&&a.purpose==='layout-target'))continue;
            const g=a.geometry,m=layer.transform,original=[M.point(m,g.x,g.y),M.point(m,g.x+g.width,g.y),M.point(m,g.x+g.width,g.y+g.height),M.point(m,g.x,g.y+g.height)];
            if(original.every(p=>p.x>=c.x&&p.y>=c.y&&p.x<=c.x+c.width&&p.y<=c.y+c.height))continue;
            const polygon=window.ReferencePreparation.markerGeometry(doc,layer)?.polygon;if(!polygon?.length)continue;
            ctx.save();ctx.beginPath();polygon.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.strokeStyle=a.color;ctx.lineWidth=(a.strokeWidth??a.size)*Math.hypot(m[0],m[1]);ctx.globalAlpha=layer.opacity*a.opacity;ctx.stroke();ctx.restore();
        }
    }
    function drawBadges(ctx,doc,stable=false){if(stable)drawCropFrames(ctx,doc);for(const entry of M.markerEntries(doc).filter(({layer})=>stable||layer.annotation.type==='number').map((item,index)=>stable?item:{...item,number:index+1})){
            if(doc.referenceLayout&&entry.layer.annotation.purpose==='layout-target')continue;
            if(stable)entry.number=entry.layer.annotation.markerNumber;
            const located=stable&&doc.referenceCrop?doc.referenceMarkerLayout?.markers.find(m=>m.id===entry.layer.id):null;if(stable&&doc.referenceCrop&&!located)continue;
            const a=entry.layer.annotation,p=located||M.point(entry.layer.transform,a.anchor.x,a.anchor.y),scale=Math.hypot(entry.layer.transform[0],entry.layer.transform[1]),size=located?.size||M.markerBadgeSize(doc,a)*scale;

            ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,size/2,0,Math.PI*2);ctx.fillStyle='#090909';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(.5,size*.07);ctx.stroke();ctx.fillStyle='#fff';ctx.font=`800 ${size*.53}px Arial,sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(entry.number),p.x,p.y+size*.025);ctx.restore();
        }}
    function attach(s,api){
        const {value,layer,change,refresh,render,status,resource,maskCanvas,drawLayer,finishTransform,fit,icon,record,trimResources,hit,select,updateLayoutElement,duplicateLayoutElement,removeLayoutElement,finishSubmitted}=api;
        const annotationMode=M.usesAnnotationTools(s.options);
        const automatic=Boolean(s.options.referenceMode||s.options.toolProfile==='smart-edit');
        const automaticStyle=automatic&&!s.options.inputSlot;
        const originalRegions=automatic&&window.ImageAnnotationTools.isOriginalRegionEditor(s.options);
        const adaptiveMetrics=()=>M.adaptiveAnnotationMetrics(s.doc.width,s.doc.height,s.stage.clientWidth,s.stage.clientHeight);
        let smartRectOverride=false,smartArrowOverride=false,smartBadgeOverride=false;
        const q=key=>value(s,key),note=(text,error=false)=>status(s,text,error);
        const toolbar=s.dialog.querySelector('.ile-toolbar');
        for(const [key,label,oldIcon] of [['arrow','箭头 (A)','arrow'],['text','文字 (T)','text'],['number','编号 (N)','number'],['markRect','矩形标记 (U)','mark'],['markEllipse','椭圆标记','ellipse']]){const b=document.createElement('button');b.dataset.tool=key;b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon(oldIcon);toolbar.append(b);}
        if(s.options.referenceMode&&!originalRegions){const b=document.createElement('button');b.dataset.tool='layoutRect';b.title='布局框 (Shift+U)：指定元素位置、大小和参考图片';b.setAttribute('aria-label','布局框');b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="1"/></svg>';toolbar.append(b);}
        const options=document.createElement('span');options.dataset.markOptions='';options.hidden=true;options.innerHTML='<label>标记颜色 <input type="color" data-mark-color value="#ef4444" aria-label="标记颜色"></label><label>大小 <input type="range" data-mark-size min="1" max="1000" value="28" aria-label="标记大小"><output data-mark-size-output>28 px</output></label><label>不透明度 <input type="range" data-mark-opacity min="0" max="100" value="100" aria-label="标记不透明度"><output data-mark-opacity-output>100%</output></label><label data-text-option>文字 <input data-mark-text maxlength="2000" value="文字" aria-label="标记文字"></label>';
        s.dialog.querySelector('.ile-options').append(options);
        const shapeOptions=document.createElement('span');shapeOptions.dataset.shapeOptions='';shapeOptions.hidden=true;shapeOptions.innerHTML='<label>描边 <input data-shape-stroke type="color" value="#ef4444" aria-label="形状描边颜色"></label><label>宽度 <input data-shape-width type="number" min="0" max="1000" value="4" aria-label="形状描边宽度"> px</label><label>填充 <input data-shape-fill type="color" value="#ef4444" aria-label="形状填充颜色"></label><button data-shape-no-fill title="无填充" aria-label="无填充" aria-pressed="true" class="ile-no-fill"></button><label>填充不透明度 <input data-shape-opacity type="range" min="0" max="100" value="100" aria-label="形状填充不透明度"><output data-shape-opacity-output>100%</output></label>';options.after(shapeOptions);
        let shapeFill=null,shapeBound=null;
        const selectedShape=()=>{const l=layer(s);return s.target==='image'&&['move','markRect','markEllipse','layoutRect'].includes(s.tool)&&['rect','ellipse'].includes(l?.annotation?.type)?l:null;};
        const sizeScale=()=>annotationMode?Math.min(s.doc.width,s.doc.height)/100:1;
        function shapeStyle(){
            if(originalRegions&&s.tool==='markRect')return {color:'#ef4444',strokeWidth:adaptiveMetrics().rectangle,fillColor:null,opacity:1,fillOpacity:0,autoAppearance:1};
            return {color:q('shape-stroke').value,strokeWidth:automatic&&!smartRectOverride?adaptiveMetrics().rectangle:Math.max(0,Math.min(Number(q('shape-width').max),Number(q('shape-width').value)||0))*sizeScale(),fillColor:automatic?null:shapeFill,opacity:1,fillOpacity:automatic?0:Number(q('shape-opacity').value)/100,...(automatic?{autoAppearance:1}:{})};}
        function shapeGeometry(l){if(l.annotation.geometry)return l.annotation.geometry;const c=make(l.width,l.height),ctx=c.getContext('2d');ctx.drawImage(s.assets.get(l.source),0,0,l.width,l.height);const data=ctx.getImageData(0,0,l.width,l.height).data;let x=l.width,y=l.height,right=0,bottom=0;for(let i=0;i<l.width*l.height;i++)if(data[i*4+3]){x=Math.min(x,i%l.width);y=Math.min(y,Math.floor(i/l.width));right=Math.max(right,i%l.width+1);bottom=Math.max(bottom,Math.floor(i/l.width)+1);}return right>x?{x,y,width:right-x,height:bottom-y}:{x:0,y:0,width:l.width,height:l.height};}
        // A live property gesture owns one new source; never overwrite an undo source.
        let styleEdit=null;
        const rememberedBrushOpacity=s.options.brushOpacityPercent;
        const referenceOpacities={brush:Number.isFinite(rememberedBrushOpacity)?Math.max(0,Math.min(100,Math.round(rememberedBrushOpacity))):45,...(originalRegions?{}:{markRect:100}),markEllipse:100};
        let shortcutDialog=null;
        function showShortcutHelp(){
            if(!s.options.referenceMode)return;
            if(!shortcutDialog){
                shortcutDialog=document.createElement('dialog');shortcutDialog.className='ile-shortcut-dialog';shortcutDialog.setAttribute('aria-label','参考图片快捷键');
                const rows=[['选择 / 移动工具','V'],['画笔工具','B'],['橡皮擦工具','E'],['裁切工具','C'],['矩形工具','U'],['抓手工具','H'],['编号工具（自定义）','N'],['临时拖动图片','按住空格并拖动'],['减小画笔或描边','['],['增大画笔或描边',']'],['设置不透明度','1–9：10–90%；0：100%'],['设置精确不透明度','快速输入两位数，如 45；00 为 0%'],['撤销','Ctrl + Z'],['重做','Ctrl + Shift + Z'],['放大图片','Ctrl + 加号'],['缩小图片','Ctrl + 减号'],['适应窗口','Ctrl + 0'],['实际大小','Ctrl + 1'],['保存标记说明','Ctrl/⌘ + Enter（Enter 换行）'],['关闭标记说明','Esc（保留布局框；空普通标记删除）'],['删除当前标记','Delete'],[originalRegions?'矩形工具':'布局框工具','Shift + U'],['复制当前布局框','Ctrl + J'],['增减布局框选择','Ctrl + 点击'],['追加选择','Shift + 点击'],['框选布局框','V 后拖动画布空白处'],['全选布局框','Ctrl + A'],['清空布局框选择','Esc'],['微移选中框','方向键；Shift 为 10 像素'],['重做','Ctrl + Y']];
                const tools=['move','brush','eraser','crop','markRect','pan','number','pan'];
                const symbols={smaller:'<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>',larger:'<circle cx="12" cy="12" r="8"/><path d="M8 12h8m-4-4v8"/>',opacity:'<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none"/>',zoomOut:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M7 10h6"/>',save:'<path d="m4 12 5 5L20 6"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>'};
                const names=['smaller','larger','opacity','opacity','undo','redo','zoom','zoomOut','fit','fit','save','close','delete'];
                const shortcutIcon=index=>{if(index<tools.length)return s.dialog.querySelector('[data-tool="'+tools[index]+'"] svg')?.outerHTML||icon(tools[index]);const name=names[index-tools.length];return symbols[name]?'<svg viewBox="0 0 24 24" aria-hidden="true">'+symbols[name]+'</svg>':icon(name);};
                shortcutDialog.innerHTML='<div class="ile-shortcut-heading"><h2>快捷键</h2><button type="button" data-shortcuts-close aria-label="关闭快捷键说明">×</button></div><p>适用于参考图片与提示词窗口；Mac 将 Ctrl 替换为 ⌘。</p><dl>'+rows.map(([label,key],index)=>'<div><dt><span class="ile-shortcut-icon" aria-hidden="true">'+shortcutIcon(index)+'</span><span>'+label+'</span></dt><dd>'+key+'</dd></div>').join('')+'</dl>';
                s.dialog.append(shortcutDialog);
                const close=()=>{shortcutDialog.close();s.dialog.querySelector('[data-action=help]').focus({preventScroll:true});};
                shortcutDialog.querySelector('[data-shortcuts-close]').addEventListener('click',close);
                shortcutDialog.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();close();});
                shortcutDialog.addEventListener('keydown',event=>event.stopPropagation());
                shortcutDialog.addEventListener('click',event=>{event.stopPropagation();const r=shortcutDialog.getBoundingClientRect();if(event.target===shortcutDialog&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom))close();});
            }
            if(!shortcutDialog.open)shortcutDialog.showModal();
        }

        if(s.options.referenceMode){const help=s.dialog.querySelector('[data-action=help]');help.style.order='99';help.textContent='?';help.title='快捷键';help.setAttribute('aria-label','快捷键');toolbar.append(help);}
        const referenceOpacityOptions=document.createElement('label');referenceOpacityOptions.dataset.referenceOpacityOptions='';referenceOpacityOptions.hidden=true;
        referenceOpacityOptions.innerHTML='<span data-reference-opacity-preview aria-hidden="true"></span>不透明度 <input data-reference-opacity type="range" min="0" max="100" step="1" value="45" aria-label="标记不透明度"><output>45%</output>';
        if(s.options.referenceMode)s.dialog.querySelector('.ile-options').append(referenceOpacityOptions);
        const referenceOpacityInput=referenceOpacityOptions.querySelector('input');
        function referenceOpacityLayer(){const l=layer(s);return l?.kind==='annotation'&&(s.tool==='brush'?l.annotation?.type==='brush' && (l.annotation.editAction==='remove')===Boolean(s.smartEraseActive):s.tool in referenceOpacities&&['rect','ellipse'].includes(l.annotation?.type))?l:null;}
        function syncReferenceOpacity(){
            referenceOpacityOptions.hidden=!s.options.referenceMode||!(s.tool in referenceOpacities);
            const l=referenceOpacityLayer();if(l)referenceOpacities[s.tool]=Math.round(l.opacity*100);
            const n=referenceOpacities[s.tool]??100;referenceOpacityInput.value=n;referenceOpacityInput.disabled=s.busy||Boolean(l?.locked);
            const preview=referenceOpacityOptions.querySelector('[data-reference-opacity-preview]');preview.style.opacity=n/100;preview.style.backgroundColor=q(s.tool==='brush'?'paint-color':'shape-stroke').value;
            referenceOpacityInput.style.setProperty('--ile-range-progress',`${n}%`);referenceOpacityInput.nextElementSibling.textContent=`${n}%`;
        }
        function setReferenceOpacity(percent){
            if(!annotationMode||!(s.tool in referenceOpacities)||s.busy)return;
            const l=referenceOpacityLayer();if(l?.locked)return;
            const n=Math.max(0,Math.min(100,Math.round(percent)));referenceOpacities[s.tool]=n;
            if(l&&l.opacity!==n/100){if(styleEdit&&(styleEdit.kind!=='reference-opacity'||styleEdit.id!==l.id))finishStyleEdit();if(!styleEdit)styleEdit={kind:'reference-opacity',id:l.id,before:clone(s.doc),dirty:s.dirty};l.opacity=n/100;s.dirty=true;}
            syncReferenceOpacity();if(s.tool==='brush'){q('brush-opacity').value=n;q('brush-opacity-output').textContent=n+'%';}render(s);
        }
        q('brush-opacity').addEventListener('input',()=>{if(annotationMode&&s.tool==='brush')setReferenceOpacity(Number(q('brush-opacity').value));});
        for(const event of ['change','blur'])q('brush-opacity').addEventListener(event,()=>finishStyleEdit());
        referenceOpacityInput.addEventListener('input',()=>setReferenceOpacity(Number(referenceOpacityInput.value)));
        for(const event of ['change','blur'])referenceOpacityInput.addEventListener(event,()=>finishStyleEdit());
        function finishStyleEdit(cancel=false){if(!styleEdit)return;const edit=styleEdit;styleEdit=null;if(cancel){s.doc=edit.before;s.dirty=edit.dirty;trimResources(s);refresh(s);}else record(s,edit.before);}
        function liveStyle(l,a,c){
            if(styleEdit&&(styleEdit.id!==l.id||styleEdit.kind==='reference-opacity'))finishStyleEdit();
            if(!styleEdit){finishTransform(s);styleEdit={id:l.id,before:clone(s.doc),dirty:s.dirty,source:resource(s,c),mask:null};}
            s.assets.set(styleEdit.source,c);l.source=styleEdit.source;l.annotation=a;s.dirty=true;render(s);
        }
        function updateShape(){const l=selectedShape();if(!l||s.busy||(originalRegions&&l.annotation.type==='rect'))return;if(l.locked){note('请先解锁当前图层');refresh(s);return;}const a={...l.annotation,...shapeStyle(),geometry:shapeGeometry(l)};if(JSON.stringify(a)===JSON.stringify(l.annotation))return;const c=make(l.width,l.height);drawMark(c.getContext('2d'),a,c.width,c.height);liveStyle(l,a,c);}
        function shapeInput(e){if(automatic&&e.target===q('shape-width'))smartRectOverride=true;if(e.target===q('shape-fill'))shapeFill=q('shape-fill').value;q('shape-no-fill').setAttribute('aria-pressed',String(!shapeFill));q('shape-opacity-output').textContent=q('shape-opacity').value+'%';q('shape-opacity').style.setProperty('--ile-range-progress',q('shape-opacity').value+'%');if(annotationMode)q('shape-opacity').disabled=s.busy||Boolean(selectedShape()?.locked)||!shapeFill;updateShape();}
        shapeOptions.addEventListener('input',shapeInput);
        shapeOptions.addEventListener('change',e=>{shapeInput(e);finishStyleEdit();});
        shapeOptions.addEventListener('focusout',()=>finishStyleEdit());
        q('shape-no-fill').onclick=()=>{shapeFill=shapeFill?null:q('shape-fill').value;shapeInput({target:null});finishStyleEdit();};
        const file=document.createElement('details');file.className='ile-file-menu';file.innerHTML='<summary>文件</summary><div><button data-workspace="import">导入图片…</button><button data-workspace="open-project">打开编辑工程…</button><button data-workspace="project">保存编辑工程…</button><button data-workspace="export">导出 PNG…</button><button data-workspace="new-reference">干净结果作为新参考</button><button data-workspace="crop">按选区裁切画布</button><label>画布宽 <input data-canvas-width type="number" min="1" aria-label="画布宽度"></label><label>画布高 <input data-canvas-height type="number" min="1" aria-label="画布高度"></label><button data-workspace="resize">调整画布大小</button></div>';
        s.dialog.querySelector('header').prepend(file);file.querySelector('[data-workspace=new-reference]').hidden=typeof window.addCleanImageEditorReference!=='function';
        const picker=document.createElement('input');picker.type='file';picker.multiple=true;picker.accept='image/png,image/jpeg,image/webp';picker.hidden=true;s.dialog.append(picker);
        const projectPicker=document.createElement('input');projectPicker.type='file';projectPicker.accept='.aiedit.json,application/json';projectPicker.hidden=true;s.dialog.append(projectPicker);
        const footer=document.createElement('div');footer.className='ile-generation';footer.innerHTML='<div class="ile-marker-prompts" data-marker-prompts aria-label="标记修改要求" hidden></div><textarea data-prompt rows="1" maxlength="4000" aria-label="补充修改要求" placeholder="补充整图要求（可选）"></textarea><div><select data-model aria-label="模型"></select><select data-resolution aria-label="清晰度"></select><select data-ratio aria-label="比例"></select><span data-generation-hint></span><button data-workspace="generate" class="ile-primary">开始修改</button></div>';
        const dock=s.dialog.querySelector('footer'),row=footer.lastElementChild,params=document.createElement('span');params.className='ile-generation-params';for(const child of Array.from(row.children))if(!child.matches('button'))params.append(child);row.prepend(params);params.hidden=!s.options.onGenerate;footer.querySelector('textarea').hidden=!s.options.onGenerate;row.querySelector('[data-workspace=generate]').hidden=!s.options.onGenerate;
        for(const b of Array.from(dock.querySelectorAll('button')))row.insertBefore(b,row.querySelector('[data-workspace=generate]'));const statusEl=dock.querySelector('[data-status]');dock.append(footer);s.dialog.querySelector('header').insertBefore(statusEl,s.dialog.querySelector('[data-action=undo]'));
        for(const model of s.options.models||[]){const o=document.createElement('option');o.value=model.key;o.textContent=model.name;q('model').append(o);}
        function modelOptions(){const m=(s.options.models||[]).find(x=>x.key===q('model').value);for(const [key,values] of [['resolution',m?.imageSizes||[]],['ratio',m?.aspectRatios||['auto']]]){const v=q(key).value;q(key).replaceChildren();for(const item of values){const option=document.createElement('option');option.value=item;option.textContent=item==='auto'?'自动':item;q(key).append(option);}if(values.includes(v))q(key).value=v;else if(key==='resolution'&&values.includes('2K'))q(key).value='2K';}s.dialog.querySelector('[data-workspace=generate]').disabled=!m;}
        const markerLayers=()=>M.markerEntries(s.doc).filter(entry=>annotationMode?(!s.doc.referenceCrop||s.doc.referenceMarkerLayout?.markers.some(m=>m.id===entry.layer.id)):entry.layer.annotation.type==='number').map((entry,index)=>({...entry,number:annotationMode?entry.layer.annotation.markerNumber:index+1}));
        function freePrompt(){const g=s.doc.generation;return g?.freePrompt!==undefined?g.freePrompt:(s.options.toolProfile==='smart-edit'?'':g?.prompt||'');}
        function annotationSnapshot(options={}){return s.options.toolProfile==='smart-edit'
            ?window.ReferencePreparation.freezeSmartEdit({document:s.doc,userPrompt:q('prompt').value,...options})
            :window.ReferencePreparation.freeze([{type:'text',text:q('prompt').value}],[{imageItemId:'edited-image',referencePreparation:{document:s.doc}}]);}
        function updateReferenceQuote() {
            if (!s.options.onReferenceCountChange) return;
            s.options.onReferenceCountChange(1 + window.ReferencePreparation.smartEditInputState(s.doc).auxiliaryCount);
        }
        function userPromptText(){if(s.options.toolProfile==='smart-edit')return annotationSnapshot().userPrompt;return [q('prompt').value,...markerLayers().map(entry=>entry.layer.annotation.instruction||'')].map(text=>text.trim()).filter(Boolean).join('\n');}
        function promptText(){if(s.options.toolProfile==='manual-edit')return '';if(automatic)return annotationSnapshot().compiledPrompt;const doc=s.options.referenceMode?s.doc:{...s.doc,referenceCrop:null,layers:s.doc.layers.filter(l=>!l.annotation?.markerNumber||l.annotation.type==='number')};return M.markerPrompt(doc,q('prompt').value);}
        const coordinateDocument=()=>annotationMode?s.doc:{width:s.doc.width,height:s.doc.height};
        function syncGeneration(){if(s.options.referenceMode||s.options.hostedToolbar||s.options.toolProfile==='manual-edit')return;s.doc.generation={prompt:promptText().slice(0,4000),freePrompt:q('prompt').value,model:q('model').value,imageSize:q('resolution').value,aspectRatio:q('ratio').value};s.dirty=true;}
        function restoreGeneration(){const g=s.doc.generation;if(!g)return;if(document.activeElement!==q('prompt'))q('prompt').value=freePrompt();if((s.options.models||[]).some(m=>m.key===g.model)){q('model').value=g.model;modelOptions();}for(const [key,field] of [['resolution','imageSize'],['ratio','aspectRatio']])if(Array.from(q(key).options).some(o=>o.value===g[field]))q(key).value=g[field];}
        q('model').onchange=modelOptions;modelOptions();restoreGeneration();
        footer.addEventListener('input',syncGeneration);
        footer.addEventListener('change',syncGeneration);
        function markLabels(){for(const key of ['mark-size','mark-opacity']){const input=q(key);q(key+'-output').textContent=input.value+(key==='mark-size'&&!annotationMode?' px':'%');input.style.setProperty('--ile-range-progress',`${100*(Number(input.value)-Number(input.min))/(Number(input.max)-Number(input.min))}%`);}}options.addEventListener('input',markLabels);
        let preview=null,operation=null,lastTool=null;const toolStyles={markBrush:{size:28,min:1,max:1000},arrow:annotationMode?{size:1,min:.05,max:8}:{size:10,min:2,max:80},text:annotationMode?{size:5,min:.5,max:15}:{size:34,min:12,max:240},number:{size:34,min:16,max:240},markRect:{size:4,min:1,max:80},markEllipse:{size:4,min:1,max:80}};
        function checkedSize(w,h){if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>36000000)throw Error('画布或图层不能超过 3600 万像素');}
        function add(c,name,kind='image',annotation=null,matrix=null){
            checkedSize(c.width,c.height);if(s.doc.layers.length>=32)throw Error('最多支持 32 个图层');if(s.doc.layers.reduce((n,l)=>n+l.width*l.height,0)+c.width*c.height>144000000)throw Error('图层像素总量超过限制');
            const scale=Math.min(1,s.doc.width/c.width,s.doc.height/c.height),transform=matrix||[scale,0,0,scale,(s.doc.width-c.width*scale)/2,(s.doc.height-c.height*scale)/2];
            const l={id:`layer-${M.uid()}`,kind,annotation,name,width:c.width,height:c.height,source:resource(s,c),transform,maskTransform:[...transform],mask:null,opacity:1,visible:true,locked:false,linked:true,blend:'normal',feather:0};maskCanvas(s,l);s.doc.layers.push(l);s.doc.activeId=l.id;s.target='image';return l;
        }
        const markerOverlay=document.createElement('div');markerOverlay.className='ile-marker-overlay';s.stage.append(markerOverlay);
        const markerEditor=document.createElement('div');markerEditor.className='ile-marker-editor';markerEditor.hidden=true;markerEditor.innerHTML='<textarea data-marker-instruction rows="1" maxlength="1000" aria-label="此标记的修改要求" placeholder="添加标记…"></textarea><button type="button" data-marker-confirm aria-label="保存标记说明"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 L9 17 L20 6"/></svg></button><span class="ile-marker-divider" aria-hidden="true"></span><button type="button" data-marker-remove aria-label="删除此标记">×</button>';
        if(!annotationMode){const field=markerEditor.querySelector('[data-marker-instruction]'),input=document.createElement('input');input.type='text';for(const attr of field.attributes)if(attr.name!=='rows')input.setAttribute(attr.name,attr.value);field.replaceWith(input);}
        const markerCoordinates=document.createElement('div');markerCoordinates.dataset.markerCoordinates='';markerCoordinates.hidden=true;markerEditor.prepend(markerCoordinates);
        if(annotationMode){
            const heading=document.createElement('div');heading.className='ile-marker-heading';
            const remove=markerEditor.querySelector('[data-marker-remove]');remove.title='删除此标记';
            remove.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg><span>删除</span>';
            const confirm=markerEditor.querySelector('[data-marker-confirm]');confirm.title='保存标记说明';
            heading.append(markerCoordinates,remove,confirm);markerEditor.prepend(heading);
        }
        if(s.options.referenceMode)markerEditor.querySelector('[data-marker-instruction]').placeholder='这里要改成什么';s.stage.append(markerEditor);
        const attachment=document.createElement('div');attachment.className='ile-marker-attachment';attachment.hidden=true;
        const thumb=document.createElement('img');thumb.alt='区域参考图';
        const editReference=document.createElement('button');editReference.type='button';editReference.className='ile-marker-reference-edit';
        editReference.title='裁切参考图';editReference.setAttribute('aria-label',editReference.title);editReference.append(thumb);
        const detach=document.createElement('button');detach.className='ile-marker-reference-detach';detach.type='button';detach.textContent='×';detach.setAttribute('aria-label','取消图片替换');detach.title='取消图片替换';attachment.append(editReference,detach);markerEditor.append(attachment);
        const uploadHolder=document.createElement('div');if(!['manual-edit','annotation-edit'].includes(s.options.toolProfile))uploadHolder.innerHTML=window.ReferenceSourceMenu.addButtonHTML({dataAttribute:'data-marker-upload'});const upload=uploadHolder.firstElementChild||document.createElement('button');
        const removeObject=document.createElement('button');removeObject.type='button';removeObject.dataset.markerEraseObject='';removeObject.title='移除原图中此处的物品';removeObject.setAttribute('aria-label','移除物品');removeObject.innerHTML=icon('smartErase');
        const uploadInput=document.createElement('input');uploadInput.type='file';uploadInput.accept='image/png,image/jpeg,image/webp';uploadInput.hidden=true;
        const uploadRow=document.createElement('div');uploadRow.className='ile-marker-images';uploadRow.append(attachment);markerEditor.append(uploadInput);
        if(annotationMode){
            upload.classList.add('ile-region-upload');
            upload.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 18H5a2.5 2.5 0 0 1-2.5-2.5v-10A2.5 2.5 0 0 1 5 3h11a2.5 2.5 0 0 1 2.5 2.5v3M3 14l4.3-4.2a1.2 1.2 0 0 1 1.7 0l2.6 2.5"/><circle cx="7" cy="7" r="1"/><path d="M14 14h8m-2.5-2.5L22 14l-2.5 2.5M21 20h-8m2.5-2.5L13 20l2.5 2.5"/></svg>';
            for(const [button,description] of [[upload,'上传参考图，替换此处内容'],[removeObject,'智能擦除，生成时移除目标并补全背景']]){
                const hint=document.createElement('span');hint.className='ile-marker-action-hint';hint.textContent=description;hint.setAttribute('aria-hidden','true');
                button.removeAttribute('title');button.setAttribute('aria-label',description);button.append(hint);
            }
            const line=document.createElement('div');line.className='ile-marker-compose-line';
            line.append(markerEditor.querySelector('[data-marker-instruction]'),upload,removeObject);
            markerEditor.append(uploadRow,line);
        }else{uploadRow.append(upload);markerEditor.prepend(uploadRow);markerEditor.append(removeObject);}
        markerEditor.classList.toggle('ile-marker-composer',annotationMode);
        upload.hidden=removeObject.hidden=!annotationMode;
        function patchMarker(id,patch,historyKey){const l=s.doc.layers.find(l=>l.id===id);if(!l?.annotation||l.locked||s.closed)return;change(s,()=>{Object.assign(l.annotation,patch);syncGeneration();},historyKey);renderMarkers();renderPromptRows();}
        function markerViewport(){
            const rect=s.dialog.getBoundingClientRect(),insets=s.options.getFitInsets?.(s);
            if(!insets)return rect;
            const stage=s.stage.getBoundingClientRect();
            const left=stage.left+insets.left,right=stage.right-insets.right,top=stage.top+insets.top,bottom=stage.bottom-insets.bottom;
            return {left,right,top,bottom,width:right-left,height:bottom-top};
        }
        function resizeMarkerInput(bounds=markerViewport()){
            if(!annotationMode||markerEditor.hidden)return;
            const field=markerEditor.querySelector('[data-marker-instruction]'),style=getComputedStyle(markerEditor);
            const minimum=parseFloat(getComputedStyle(field).minHeight)||44;
            const extraRows=Array.from(markerEditor.querySelectorAll('.ile-region-suggestions:not([hidden])'));
            const chrome=parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+2+(attachment.hidden?0:uploadRow.offsetHeight+parseFloat(style.rowGap))+extraRows.reduce((height,row)=>height+row.offsetHeight+parseFloat(style.rowGap),0);
            const available=Math.max(minimum,Math.min(window.innerHeight,bounds.height)-chrome-80);
            // Measure at the final width, without a stretched grid row retaining the old height.
            field.style.height='0px';
            const content=Math.max(minimum,field.scrollHeight);
            field.style.height=Math.min(content,available)+'px';
            field.style.overflowY=content>available?'auto':'hidden';
        }
        function renderMarkerAttachment(l){
            const a=l.annotation, image=editingGroup||a.editAction==='remove'?null:a.referenceImage;
            upload.hidden=removeObject.hidden=!annotationMode||editingGroup;
            markerEditor.querySelector('[data-marker-remove]').hidden=editingGroup;
            if(editingGroup)markerCoordinates.textContent=`已选 ${s.layoutSelection.length} 个框`;
            attachment.hidden=!image;
            uploadRow.hidden=annotationMode&&!image;
            markerEditor.classList.toggle('has-reference-image',Boolean(image));
            const field=markerEditor.querySelector('[data-marker-instruction]');
            if(annotationMode){
                const targets=window.ReferencePreparation.regionSelection(s.doc,l);
                if(editingGroup)field.placeholder='填写所有选中区域的修改要求';
                else if(image)field.placeholder='补充替换要求（选填）';
                else if(targets.length>1)field.placeholder='填写这些目标的共同修改要求';
                else if(targets[0]?.type==='text')field.placeholder='输入新文案或文字样式要求';
                else if(targets[0]?.type==='object' && a.purpose!=='layout-target')field.placeholder='填写物品的修改要求';
                else field.placeholder=a.purpose==='layout-target'?'描述这个框中的元素':'这里要改成什么';
            }
            if(image){
                if(thumb.getAttribute('src')!==image.dataUrl)thumb.src=image.dataUrl;
                thumb.alt=image.name;
            }
            removeObject.setAttribute('aria-pressed',String(a.editAction==='remove'));
            editReference.disabled=upload.disabled=removeObject.disabled=detach.disabled=markerEditor.querySelector('[data-marker-remove]').disabled=s.busy||Boolean(l.locked);
        }
        upload.addEventListener('click',()=>{
            const id=editingMarkerId;uploadInput.dataset.layerId=id;
            window.ReferenceSourceMenu.openInput(upload,{input:()=>{uploadInput.dataset.cropFirst='';return uploadInput;},maxSelection:1,
                extraChoices:[['crop-upload','裁切后上传','M6 3v12a3 3 0 0 0 3 3h12M3 6h12a3 3 0 0 1 3 3v12']],
                extraActions:{'crop-upload':()=>{if(editingMarkerId===id&&!s.closed){uploadInput.dataset.cropFirst='yes';uploadInput.value='';uploadInput.click();}}},
                isCurrent:()=>!s.closed && !s.busy && editingMarkerId===id,
                ...(window.AssetApi ? {onReferences:async ([item],current)=>{
                    const epoch=Symbol();markerInputs.set(id,epoch);
                    const data=await window.AssetApi.storedReference(item.originalUrl||item.url);
                    if (!current() || markerInputs.get(id)!==epoch) return false;
                    originalFiles.delete(id);
                    patchMarker(id,{referenceImage:M.validateMarkerImage({dataUrl:data.url,name:item.name}),editAction:undefined});
                    return true;
                }} : {}),
                onFiles:(files,isCurrent)=>receiveMarkerImage(id,files[0],isCurrent),onError:error=>{if(!s.closed)note(error.message,true);}});
        });
        uploadInput.addEventListener('change',()=>{
            const id=uploadInput.dataset.layerId,file=uploadInput.files[0];uploadInput.value='';
            if(file)void receiveMarkerImage(id,file,()=>!s.closed && editingMarkerId===id,uploadInput.dataset.cropFirst==='yes');
        });
        const markerInputs=new Map(), originalFiles=new Map();
        async function attachPrepared(id,result,name,current) {
            if (!current()) return false;
            const url=window.AssetApi ? (await window.AssetApi.storeReference(result.file)).url :
                await window.ImageBlobUtils.imageBlobToDataUrl(result.file);
            if (!current()) return false;
            patchMarker(id,{referenceImage:M.validateMarkerImage({dataUrl:url,name}),editAction:undefined});
            return true;
        }
        async function openMarkerCrop(id,file,name,current,alreadyAttached=false) {
            const previewImage=await window.GenerationReference.prepare(file,null,{preview:true});
            if (!current()) return false;
            const url=URL.createObjectURL(previewImage.file);
            try {
                const editor=await window.ImageLayerEditor.openReferenceCrop({
                    parentEditor:s,cropCoordinatesOnly:true,url,applyLabel:alreadyAttached?'确认裁切':'裁切并上传',
                    shouldOpen:current,
                    onApply:async(_dataUrl,{unchanged,referenceCrop})=>{
                        if (!current()) throw Error('当前标记已变化，请重新选择');
                        if (alreadyAttached && unchanged) return;
                        const final=await window.GenerationReference.prepare(file,unchanged?undefined:referenceCrop);
                        if (!await attachPrepared(id,final,name,current)) return false;
                        if (unchanged) originalFiles.set(id,{file,url:s.doc.layers.find(l=>l.id===id).annotation.referenceImage.dataUrl});
                        else originalFiles.delete(id);
                    },
                    onClose:()=>{s.markerReferenceEditor=null;editReference.focus({preventScroll:true});}
                });
                if (editor) s.markerReferenceEditor=editor;
                return Boolean(editor);
            } finally { URL.revokeObjectURL(url); }
        }
        async function receiveMarkerImage(id,file,isCurrent=()=>!s.closed,cropFirst=false) {
            const epoch=Symbol(); markerInputs.set(id,epoch);
            const current=()=>isCurrent() && !s.closed && markerInputs.get(id)===epoch && s.doc.layers.some(l=>l.id===id&&!l.locked);
            try {
                if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择 PNG、JPG 或 WebP 图片');
                if (cropFirst) return await openMarkerCrop(id,file,file.name,current);
                const result=await window.GenerationReference.prepare(file);
                if (await attachPrepared(id,result,file.name,current)) {
                    const url=s.doc.layers.find(l=>l.id===id).annotation.referenceImage.dataUrl;
                    originalFiles.set(id,{file,url});
                    return true;
                }
                return false;
            } catch(error) { if(current())note(error.message,true);return false; }
        }
        attachment.addEventListener('keydown',event=>{
            if(event.key===' ' || event.key==='Enter')event.stopPropagation();
        });
        let openingReference=false;
        editReference.addEventListener('click',async()=>{
            const id=editingMarkerId, image=s.doc.layers.find(l=>l.id===id)?.annotation?.referenceImage;
            if(!image || openingReference || s.markerReferenceEditor)return;
            const isCurrent=()=>!s.closed && editingMarkerId===id && s.doc.layers.find(l=>l.id===id)?.annotation?.referenceImage===image;
            openingReference=true;
            try{
                let file=originalFiles.get(id)?.url===image.dataUrl ? originalFiles.get(id).file : null;
                if (!file) {
                    const response=await fetch(image.dataUrl);
                    if (!response.ok) throw Error('无法读取标记参考图，请重试');
                    const blob=await response.blob();
                    file=new File([blob],image.name,{type:blob.type});
                }
                await openMarkerCrop(id,file,image.name,isCurrent,true);
            }catch(error){if(!s.closed)note(error.message,true);}
            finally{openingReference=false;}
        });
        detach.addEventListener('click',()=>{markerInputs.delete(editingMarkerId);originalFiles.delete(editingMarkerId);patchMarker(editingMarkerId,{referenceImage:undefined});});
        removeObject.addEventListener('click',async()=>{
            const l=s.doc.layers.find(l=>l.id===editingMarkerId);
            if(!l)return;
            markerInputs.delete(l.id);originalFiles.delete(l.id);
            patchMarker(l.id,{editAction:'remove',referenceImage:undefined,...(!l.annotation.regionRecognition?{originalText:undefined}:{})});
            const pending=recognition?.created(l.id);
            if(pending)await pending;
            if(editingMarkerId===l.id&&!s.closed)closeMarkerEditor();
        });
        let editingMarkerId=null,editingGroup=false;
        const recognition=window.ImageAnnotationTools?.mountRegionRecognition(s,markerEditor,(id,patch)=>{
            const layer=s.doc.layers.find(l=>l.id===id);
            if(layer?.annotation.purpose==='layout-target'&&'elementName' in patch)updateLayoutElement(s,id,patch);
            else patchMarker(id,patch,'target-name:'+id);
        },drawLayer,()=>{
            renderMarkers();renderPromptRows();s.options.onReferenceRefresh?.(s);
        });
        const nextMarkerNumber=()=>annotationMode?M.nextMarkerNumber(s.doc,s.options.getReferenceMarkerNumbers?.()||[]):Math.max(0,...s.doc.layers.filter(l=>l.annotation?.type==='number').map(l=>Number(l.annotation.markerNumber)||0))+1;
        const defaultBadgePercent=10;let smartBadgePercent=defaultBadgePercent;
        function markerMeta(anchor,numberOnly=false){
            if(['manual-edit','annotation-edit'].includes(s.options.toolProfile)&&!numberOnly)return {};
            if(!annotationMode&&!numberOnly || s.tool==='arrow' && !numberOnly && !recognition?.enabled)return {};
            const markerNumber=nextMarkerNumber();if(automatic)return {markerNumber,autoAppearance:1,badgeSize:s.tool==='number'&&smartBadgeOverride?Math.max(1,smartBadgePercent*sizeScale()):adaptiveMetrics().badge,...(s.tool==='number'&&smartBadgeOverride?{badgePercent:smartBadgePercent}:{}),instruction:'',anchor};const badgePercent=s.doc.referenceBadgePercent??smartBadgePercent;
            return {markerNumber,badgePercent,badgeSize:Math.max(1,Math.min(s.doc.width,s.doc.height)*badgePercent/100),instruction:'',anchor};
        }
        function markerPosition(entry){
            if(s.doc.referenceLayout&&entry.layer.annotation.purpose==='layout-target'){
                const crop=s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height};
                const bounds=window.ReferencePreparation.layoutBounds(s.doc,entry.layer);
                if(bounds)return {x:s.pan.x+(crop.x+crop.width*(bounds.x+bounds.width/2)/100)*s.zoom,
                    y:s.pan.y+(crop.y+crop.height*(bounds.y+bounds.height/2)/100)*s.zoom,size:24};
            }
            const a=entry.layer.annotation,located=s.options.referenceMode&&s.doc.referenceCrop?s.doc.referenceMarkerLayout?.markers.find(m=>m.id===entry.layer.id):null,p=located||M.point(entry.layer.transform,a.anchor.x,a.anchor.y),scale=Math.hypot(entry.layer.transform[0],entry.layer.transform[1]);return {x:s.pan.x+p.x*s.zoom,y:s.pan.y+p.y*s.zoom,size:(located?.size||M.markerBadgeSize(s.doc,a)*scale)*s.zoom};}
        const markerPromptList=q('marker-prompts');
        s.options.markerPromptHost?.append(markerPromptList);
        function renderPromptRows(){
            const list=markerPromptList;list.replaceChildren();const entries=['manual-edit','annotation-edit'].includes(s.options.toolProfile)?[]:markerLayers();list.hidden=!entries.length||!(s.options.onGenerate||s.options.markerPromptHost);
            const selected=window.ImageLayerEditor.selectedLayoutLayers(s);
            if(!s.options.referenceMode&&selected.length>1){
                const edit=document.createElement('button');edit.type='button';edit.className='ile-marker-prompt-row';edit.dataset.editSelectedRegions='';
                edit.textContent=`统一编辑 ${selected.length} 个框`;edit.addEventListener('click',()=>openMarkerEditor(s.doc.activeId,true));list.append(edit);
            }
            const images=document.createElement('div');images.className='ile-marker-prompt-images';
            for(const [index,entry] of entries.entries()){const row=document.createElement('button');row.type='button';row.className='ile-marker-prompt-row';row.dataset.markerId=entry.layer.id;
                if(annotationMode){
                    const a=entry.layer.annotation,label=document.createElement('strong');const badge=document.createElement('span');badge.className='annotation-prompt-number';badge.textContent=a.markerNumber;label.append(badge,document.createTextNode(' '+window.ReferencePreparation.markerSummaryLabel(s.doc,entry.layer)));row.append(label,document.createTextNode(' '));
                    if(a.referenceImage&&a.editAction!=='remove'){const img=document.createElement('img');img.src=a.referenceImage.dataUrl;img.alt=a.referenceImage.name;const thumb=document.createElement('button');thumb.type='button';thumb.title=`${window.ReferencePreparation.markerTitle(s.doc,entry.layer)} · ${M.markerActionLabel(a)}`;thumb.setAttribute('aria-label',thumb.title);thumb.append(img);thumb.addEventListener('click',()=>openMarkerEditor(entry.layer.id));images.append(thumb);}
                    const text=document.createElement('span'),action=M.markerActionLabel(a),instruction=a.instruction?.trim();
                    if(action){
                        const summary=document.createElement('span');summary.className='ile-marker-action-summary';summary.textContent=action;summary.title=action;text.append(summary);
                        if(instruction)text.append(document.createTextNode(' · '));
                    }
                    if(instruction||!action)text.append(document.createTextNode(instruction||'添加要求'));
                    row.append(text);if(!/[，。！？；,.!?;]$/.test(text.textContent))row.append(document.createTextNode(index===entries.length-1?'。':'，'));
                    row.setAttribute('aria-label',[`编辑${window.ReferencePreparation.markerTitle(s.doc,entry.layer)}的修改要求`,action,instruction].filter(Boolean).join('，'));row.title=action||'点击查看或修改说明';}

                else row.textContent=`${entry.number}. ${M.markerInstructionLabel(coordinateDocument(),entry.layer,entry.number)}：${entry.layer.annotation.instruction?.trim()||'点击填写修改要求'}`;
                row.addEventListener('click',event=>{
                    if(originalRegions&&entry.layer.annotation.type==='rect'&&(event.ctrlKey||event.metaKey||event.shiftKey)){
                        const ids=selected.map(l=>l.id),remove=(event.ctrlKey||event.metaKey)&&ids.includes(entry.layer.id);
                        window.ImageLayerEditor.selectLayoutElements(s,remove?ids.filter(id=>id!==entry.layer.id):[...ids,entry.layer.id]);return;
                    }
                    if(s.options.markerPromptHost)return locateReferenceMarker(entry.layer.id);
                    if(s.options.toolProfile==='smart-edit')s.stage.scrollIntoView({block:'nearest'});
                    openMarkerEditor(entry.layer.id);
                });
                const group=document.createElement('div');group.className='ile-marker-prompt-item';group.append(row);
                const remove=document.createElement('button');remove.type='button';remove.className='ile-marker-prompt-delete';remove.textContent='×';remove.setAttribute('aria-label',`删除${window.ReferencePreparation.markerTitle(s.doc,entry.layer)}`);remove.disabled=s.busy||entry.layer.locked;remove.addEventListener('click',()=>removeMarker(entry.layer.id));group.append(remove);list.append(group,document.createTextNode(' '));}
            if(images.childElementCount)list.prepend(images);

        }
        function renderLayoutDescription(entry,instruction){
            const a=entry.layer.annotation;
            if(a.purpose!=='layout-target')return;
            // Use actual text first for text boxes,
            // otherwise the description. This overlay is an editing aid, not image text.
            const body=(a.elementType==='text'&&a.contentText?.trim())||instruction.trim();
            const text=[a.elementName?.trim(),body].filter((value,index,values)=>value&&values.indexOf(value)===index).join('\n');
            if(!text)return;
            const doc=s.doc,clip=doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height};
            const polygon=window.ReferencePreparation.markerGeometry({...doc,referenceCrop:clip},entry.layer)?.polygon;
            if(!polygon?.length)return;
            const left=Math.min(...polygon.map(p=>p.x)),top=Math.min(...polygon.map(p=>p.y));
            const width=(Math.max(...polygon.map(p=>p.x))-left)*s.zoom,height=(Math.max(...polygon.map(p=>p.y))-top)*s.zoom;
            if(width<20||height<20)return;
            const box=document.createElement('div');box.className='ile-layout-description';box.dataset.layoutDescription=entry.layer.id;box.setAttribute('aria-hidden','true');
            Object.assign(box.style,{left:`${s.pan.x+left*s.zoom}px`,top:`${s.pan.y+top*s.zoom}px`,width:`${width}px`,height:`${height}px`,clipPath:`polygon(${polygon.map(p=>`${(p.x-left)*s.zoom}px ${(p.y-top)*s.zoom}px`).join(',')})`});
            const label=document.createElement('span');label.textContent=text;
            const fontSize=Math.min(14,Math.max(10,height*.12)),lineHeight=fontSize*1.4;
            label.style.fontSize=`${fontSize}px`;label.style.lineHeight=`${lineHeight}px`;label.style.webkitLineClamp=String(Math.max(1,Math.floor((height-16)/lineHeight)));
            box.append(label);markerOverlay.append(box);
        }
        function renderMarkers(){
            recognition?.refresh();
            markerOverlay.replaceChildren();
            for(const entry of markerLayers()){
                const {x,y,size}=markerPosition(entry),a=entry.layer.annotation,instruction=layoutInstructionText(a,s.options.getReferenceItems?.());
                const region=s.doc.referenceLayout&&a.purpose==='layout-target';
                if(!region)renderLayoutDescription(entry,instruction);
                const marker=document.createElement('button');marker.type='button';marker.className='ile-marker-label';marker.dataset.markerId=entry.layer.id;const hitSize=Math.max(24,size);marker.style.left=`${x-hitSize/2}px`;marker.style.top=`${y-hitSize/2}px`;marker.style.width=`${hitSize}px`;marker.style.height=`${hitSize}px`;marker.style.setProperty('--ile-badge-size',`${size}px`);marker.setAttribute('aria-label',`${annotationMode?window.ReferencePreparation.markerTitle(s.doc,entry.layer):M.markerInstructionLabel(coordinateDocument(),entry.layer,entry.number)}：${instruction||'填写修改要求'}`);
                if(region)marker.setAttribute('aria-label',[window.ReferencePreparation.layoutInstructionLabel(s.doc,entry.layer),instruction].filter(Boolean).join('：'));
                else {
                    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 60 60');svg.setAttribute('aria-hidden','true');svg.innerHTML=`<circle cx="30" cy="30" r="27" fill="#090909" stroke="#fff" stroke-width="3"/><text x="30" y="31" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-family="Arial,sans-serif" font-size="30" font-weight="800" stroke="none">${entry.number}</text>`;
                    marker.append(svg);
                }
                if(s.referenceLocatedId===entry.layer.id)marker.classList.add('is-reference-located');
                const labelText=a.purpose==='layout-target'?a.elementName?.trim():annotationMode?window.ReferencePreparation.markerTitle(s.doc,entry.layer):a.instruction?.trim();
                if(!region&&labelText&&entry.layer.id!==editingMarkerId){const caption=document.createElement('span');caption.className='ile-marker-caption';caption.textContent=labelText;marker.append(caption);}
                if(annotationMode){marker.style.pointerEvents=['move','number','brush','eraser','markRect','layoutRect','crop','text','arrow'].includes(s.tool)?'none':'auto';}
                if(annotationMode&&s.tool==='move')marker.style.pointerEvents='none';
                marker.addEventListener('click',()=>{if(!s.options.referenceMode&&editingMarkerId===entry.layer.id)closeMarkerEditor();else openMarkerEditor(entry.layer.id);});markerOverlay.append(marker);
                const caption=marker.querySelector('.ile-marker-caption');if(caption){const stageRect=s.stage.getBoundingClientRect(),dialogRect=s.dialog.getBoundingClientRect(),right=dialogRect.right-stageRect.left-x-hitSize/2-20,left=x-hitSize/2-(dialogRect.left-stageRect.left)-20,desired=Math.min(560,caption.scrollWidth+40),flipped=right<desired&&left>right;marker.classList.toggle('is-flipped',flipped);caption.style.maxWidth=`${Math.max(80,Math.min(560,flipped?left:right))}px`;}
            }
            if(editingMarkerId){const entry=markerLayers().find(item=>item.layer.id===editingMarkerId);if(entry){const region=window.MarkerTargetCoordinates.regionFromLayer(coordinateDocument(),entry.layer);markerCoordinates.hidden=annotationMode?false:!region;markerCoordinates.textContent=annotationMode?window.ReferencePreparation.markerTitle(s.doc,entry.layer):window.MarkerTargetCoordinates.formatRegion(region);markerEditor.classList.toggle('has-coordinates',Boolean(region));renderMarkerAttachment(entry.layer);const {x,y,size}=markerPosition(entry),stageRect=s.stage.getBoundingClientRect(),dialogRect=markerViewport(),right=dialogRect.right-stageRect.left-12,leftEdge=dialogRect.left-stageRect.left+12,preferred=x+size/2+12,rightWidth=right-preferred,leftWidth=x-size/2-12-leftEdge,onRight=rightWidth>=240||rightWidth>=leftWidth,width=Math.min(420,Math.max(220,onRight?rightWidth:leftWidth),dialogRect.width-32);markerEditor.style.width=`${width}px`;resizeMarkerInput(dialogRect);const height=markerEditor.offsetHeight||60;markerEditor.style.left=`${Math.max(leftEdge,Math.min(right-width,onRight?preferred:x-size/2-width-12))}px`;markerEditor.style.top=`${Math.max(dialogRect.top-stageRect.top+(annotationMode&&!s.options.getFitInsets?64:8),Math.min(dialogRect.bottom-stageRect.top-height-8,y-height/2))}px`;}else closeMarkerEditor();}
        }
        function referenceMarkerHit(p){
            if(!annotationMode)return null;
            const x=s.pan.x+p.x*s.zoom,y=s.pan.y+p.y*s.zoom;
            for(const entry of markerLayers().reverse()){const marker=markerPosition(entry),radius=Math.max(24,marker.size)/2;if(Math.abs(x-marker.x)<=radius&&Math.abs(y-marker.y)<=radius)return entry.layer;}
            return null;
        }
        function closeMarkerEditor(){s.smartDrawing?.commit();const returnToCanvas=s.options.referenceMode&&markerEditor.contains(document.activeElement);s.options.onReferenceMarkerClose?.();editingMarkerId=null;editingGroup=false;recognition?.showPopup(null);markerEditor.hidden=true;renderMarkers();if(returnToCanvas)s.canvas.focus({preventScroll:true});}
        function locateReferenceMarker(layerId){
            const entry=markerLayers().find(item=>item.layer.id===layerId);if(!entry)return;
            const p=markerPosition(entry),r=s.stage.getBoundingClientRect();
            const view=s.options.getFitInsets?markerViewport():r,left=view.left-r.left,top=view.top-r.top;
            if(p.x<left+32||p.y<top+32||p.x>left+view.width-32||p.y>top+view.height-32){s.pan.x+=left+view.width/2-p.x;s.pan.y+=top+view.height/2-p.y;s.referenceAutoFit=false;render(s);}
            s.referenceLocatedId=layerId;clearTimeout(s.referenceLocateTimer);s.referenceLocateTimer=setTimeout(()=>{s.referenceLocatedId=null;if(!s.closed)renderMarkers();},1200);openMarkerEditor(layerId);
        }
        function openMarkerEditor(layerId,group=false){if(['manual-edit','annotation-edit'].includes(s.options.toolProfile))return;
            if(layerId!==s.doc.activeId)s.smartDrawing?.commit();
            const arrow = s.doc.layers.find(l=>l.id===layerId);
            if (recognition && arrow?.annotation?.type==='arrow' && !arrow.annotation.markerNumber && !arrow.locked) {
                change(s,()=>Object.assign(arrow.annotation,markerMeta(arrow.annotation.start,true)));
            }
            const entry=markerLayers().find(item=>item.layer.id===layerId);if(!entry)return;
            editingMarkerId=layerId;editingGroup=group;s.doc.activeId=layerId;s.target='image';
            if(!group&&(entry.layer.annotation.purpose==='layout-target'||originalRegions))select(s,layerId,'image');
            const input=markerEditor.querySelector('[data-marker-instruction]');input.placeholder=entry.layer.annotation.purpose==='layout-target'?'描述这个框中的元素':'这里要改成什么';input.value=group?'':layoutInstructionText(entry.layer.annotation,s.options.getReferenceItems?.());markerEditor.querySelector('[data-marker-confirm]').disabled=!annotationMode&&!input.value.trim();markerEditor.hidden=false;s.options.onReferenceMarker?.(layerId,markerEditor);recognition?.showPopup(group?null:entry.layer);renderMarkers();
            if(!markerEditor.hidden){input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);}
        }
        markerEditor.querySelector('[data-marker-confirm]').addEventListener('click',()=>{
            const layer=s.doc.layers.find(l=>l.id===editingMarkerId);if(!layer)return closeMarkerEditor();
            const instruction=markerEditor.querySelector('[data-marker-instruction]').value.trim();if(!instruction&&!annotationMode)return;
            if(editingGroup){
                if(instruction){window.ImageLayerEditor.updateLayoutSelection(s,{instruction});syncGeneration();}
                closeMarkerEditor();return;
            }
            if(s.options.referenceMode){closeMarkerEditor();return;}
            change(s,()=>{layer.annotation.instruction=instruction;syncGeneration();});closeMarkerEditor();renderPromptRows();
        });
        function removeMarker(id){
            const target=s.doc.layers.find(item=>item.id===id);if(!target||s.busy)return;
            if(target.locked)return note('请先解锁当前标记',true);
            if(s.doc.layers.length===1)return note('至少保留一个图层',true);
            change(s,()=>{const index=s.doc.layers.findIndex(item=>item.id===id);s.doc.layers.splice(index,1);s.doc.activeId=s.doc.layers[Math.min(index,s.doc.layers.length-1)].id;syncGeneration();});
            if(editingMarkerId===id)closeMarkerEditor();renderPromptRows();
        }
        markerEditor.querySelector('[data-marker-remove]').addEventListener('click',()=>{try{removeMarker(editingMarkerId);}catch(error){note(error.message,true);}});
        const markerInput=markerEditor.querySelector('[data-marker-instruction]');markerInput.addEventListener('input',()=>{if(annotationMode)renderMarkers();});markerInput.addEventListener('input',()=>{markerEditor.querySelector('[data-marker-confirm]').disabled=!annotationMode&&!markerInput.value.trim();});
        markerInput.addEventListener('input',()=>{if(!annotationMode||s.options.referenceMode||editingGroup)return;const l=s.doc.layers.find(item=>item.id===editingMarkerId);if(l&&!l.locked&&l.annotation.instruction!==markerInput.value)change(s,()=>{l.annotation.instruction=markerInput.value;syncGeneration();});});
        markerInput.addEventListener('blur',()=>{if(s.referencePendingSpace)window.ImageLayerEditor.setReferenceSpacePan(s,false);});
        s.dialog.addEventListener('keydown',event=>{
            if(event.target.closest('.ile-shortcut-dialog')||!annotationMode||event.isComposing||event.keyCode===229||event.ctrlKey||event.metaKey||event.altKey||s.drag||markerEditor.hidden||!['Escape','Enter','Delete'].includes(event.key))return;
            if(event.target.closest('input,textarea,select,[contenteditable=true]')&&!markerEditor.contains(event.target))return;
            if(event.target.closest('.ile-region-suggestions')&&event.key!=='Escape')return;
            if(event.key==='Enter'&&attachment.contains(event.target))return;
            if(['Enter','Delete'].includes(event.key)&&event.target.matches('textarea'))return;
            if(editingGroup&&event.key!=='Enter'){event.preventDefault();event.stopImmediatePropagation();closeMarkerEditor();s.canvas.focus();return;}
            event.preventDefault();event.stopImmediatePropagation();
            const layout=s.doc.layers.find(l=>l.id===editingMarkerId)?.annotation?.purpose==='layout-target';
            const annotation=s.doc.layers.find(l=>l.id===editingMarkerId)?.annotation;
            const remove=event.key==='Delete'||event.key==='Escape'&&!markerInput.value.trim()&&!layout&&!annotation?.referenceImage&&!annotation?.originalText&&!annotation?.regionRecognition&&!recognition?.isPending(editingMarkerId)&&!annotation?.selectedTargets?.length&&annotation?.editAction!=='remove';
            markerEditor.querySelector(remove?'[data-marker-remove]':'[data-marker-confirm]').click();s.canvas.focus({preventScroll:true});
        },true);
        markerInput.addEventListener('keydown',event=>{if(event.isComposing||event.keyCode===229)return;if(event.key==='Escape'){event.stopPropagation();closeMarkerEditor();s.canvas.focus();}else if(event.key==='Enter'&&(markerInput.tagName!=='TEXTAREA'||event.ctrlKey||event.metaKey)){event.preventDefault();markerEditor.querySelector('[data-marker-confirm]').click();}});
        const badgeOptions=document.createElement('label');badgeOptions.dataset.markerBadgeOptions='';badgeOptions.hidden=true;badgeOptions.innerHTML='序号大小 <input data-marker-badge-size type="number" min="0.1" max="100" step="0.1" aria-label="标记序号大小（占图片短边百分比）"> %';s.dialog.querySelector('.ile-options').append(badgeOptions);
        function updateSmartBadge(){
            if(!annotationMode||s.tool!=='number'||s.busy)return;
            const input=q('marker-badge-size'),l=layer(s);smartBadgePercent=Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value)||smartBadgePercent));input.value=smartBadgePercent;smartBadgeOverride=true;
            if(l?.annotation?.type!=='number'||l.locked||l.annotation.autoAppearance===1&&l.annotation.badgePercent===smartBadgePercent)return;
            if(styleEdit&&(styleEdit.kind!=='badge-size'||styleEdit.id!==l.id))finishStyleEdit();
            if(!styleEdit)styleEdit={kind:'badge-size',id:l.id,before:clone(s.doc),dirty:s.dirty};
            l.annotation.markerNumber||=Number(l.annotation.text)||nextMarkerNumber();l.annotation.autoAppearance=1;l.annotation.badgePercent=smartBadgePercent;l.annotation.badgeSize=Math.max(1,smartBadgePercent*sizeScale());l.annotation.size=l.annotation.badgeSize;s.dirty=true;render(s);
        }
        badgeOptions.querySelector('input').addEventListener('input',updateSmartBadge);
        badgeOptions.querySelector('input').addEventListener('blur',()=>finishStyleEdit());
        badgeOptions.querySelector('input').addEventListener('change',event=>{if(annotationMode){updateSmartBadge();finishStyleEdit();return;}const l=layer(s);if(!l?.annotation?.markerNumber)return;const percent=Math.max(.1,Math.min(100,Number(event.target.value)||l.annotation.badgePercent||defaultBadgePercent));change(s,()=>{l.annotation.badgePercent=percent;l.annotation.badgeSize=Math.max(1,Math.min(s.doc.width,s.doc.height)*percent/100);});});
        async function imageCanvas(blob){if(!['image/png','image/jpeg','image/webp'].includes(blob.type))throw Error('支持 PNG、JPEG、WebP 图片');if(blob.size>40*1024*1024)throw Error('单张导入图片不能超过 40 MiB');const bitmap=await createImageBitmap(blob);try{checkedSize(bitmap.width,bitmap.height);const c=make(bitmap.width,bitmap.height);c.getContext('2d').drawImage(bitmap,0,0);return c;}finally{bitmap.close();}}
        async function importFiles(files,isCurrent=()=>true){if(!isCurrent()||s.closed||s.busy||s.options.cropOnly||s.options.toolProfile==='smart-edit')return;s.busy=true;try{if(files.length+s.doc.layers.length>32)throw Error('最多支持 32 个图层');const canvases=[];let loadedPixels=s.doc.layers.reduce((n,l)=>n+l.width*l.height,0);for(const f of files){const c=await imageCanvas(f);if(s.closed||!isCurrent())return;loadedPixels+=c.width*c.height;if(loadedPixels>144000000)throw Error('图层像素总量超过限制');canvases.push({c,name:f.name||'粘贴图片'});}if(!canvases.length)return;const total=canvases.reduce((n,x)=>n+x.c.width*x.c.height,0)+s.doc.layers.reduce((n,l)=>n+l.width*l.height,0);if(total>144000000||canvases.length+s.doc.layers.length>32)throw Error('导入后超过图层或像素限制');s.busy=false;change(s,()=>{for(const {c,name} of canvases)add(c,name);});s.tool='move';refresh(s);note(`已导入 ${canvases.length} 张图片，可移动或 Ctrl+T 调整`);return canvases.length;}catch(e){note(e.message,true);}finally{s.busy=false;if(!s.closed)refresh(s);}}
        function openImport(anchor){
            const doc=s.doc,owner=String(window.currentUser?.id||'');
            window.ReferenceSourceMenu.openInput(anchor,{input:picker,
                isCurrent:()=>!s.closed&&s.doc===doc&&owner===String(window.currentUser?.id||''),
                maxSelection:()=>Math.max(0,32-s.doc.layers.length),
                onFiles:(files,isCurrent)=>importFiles(files,isCurrent),onError:error=>note(error.message,true)});
        }
        picker.onchange=()=>{void importFiles(Array.from(picker.files));picker.value='';};
        s.dialog.addEventListener('dragover',e=>{if(Array.from(e.dataTransfer?.types||[]).includes('Files'))e.preventDefault();});
        s.dialog.addEventListener('drop',e=>{if(s.options.toolProfile==='smart-edit'){e.preventDefault();return;}if(s.options.referenceMode)return;if(e.dataTransfer?.files.length){e.preventDefault();e.stopPropagation();void importFiles(Array.from(e.dataTransfer.files));}});
        s.dialog.addEventListener('paste',e=>{if(s.options.referenceMode||s.options.toolProfile==='smart-edit')return;if(e.target.closest('input,textarea,[contenteditable=true]'))return;const files=Array.from(e.clipboardData?.items||[]).filter(x=>x.kind==='file').map(x=>x.getAsFile()).filter(Boolean);if(files.length){e.preventDefault();void importFiles(files);}});
        function drawBadgeCanvas(ctx){drawBadges(ctx,s.doc,annotationMode);}
        function refreshReferenceBadges(){syncReferenceLayout(s);render(s);}
        function composite(annotations=true){finishStyleEdit();const output=s.controls.cropOutput?.();if(s.crop&&!output&&!s.controls.endCrop(true))throw Error('请先完成有效的裁切范围');finishTransform(s);const c=make(s.doc.width,s.doc.height),ctx=c.getContext('2d'),background=output?output.background:s.doc.canvasBackground;if(background){ctx.fillStyle=background;ctx.fillRect(0,0,c.width,c.height);}for(const l of s.doc.layers)if(l.visible&&(annotations||l.kind!=='annotation')&&!(annotations&&l.annotation?.type==='number'&&l.annotation.markerNumber))drawLayer(s,l,ctx,M.identity());if(annotations)drawBadgeCanvas(ctx);if(!output)return c;const result=make(output.width,output.height),resultContext=result.getContext('2d');if(output.background){resultContext.fillStyle=output.background;resultContext.fillRect(0,0,result.width,result.height);}resultContext.drawImage(c,-output.x,-output.y);c.width=c.height=1;return result;}
        function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
        function serialize(snapshot) {
            finishStyleEdit();
            // A host-owned immutable base can be reopened by identity. Project
            // export calls serialize() without a snapshot and stays self-contained.
            const layers = s.doc.layers.map(layer => snapshot && layer.source === snapshot.url
                ? {...layer, source: snapshot.key} : layer);
            let doc = clone({...s.doc, layers});
            const refs = new Map();
            for (const layer of doc.layers) {
                if (s.options.referenceMode && layer.kind !== 'annotation') continue;
                for (const key of ['source', 'mask', 'gradientBase']) {
                    const ref = layer[key];
                    if (!ref || (snapshot && key === 'source' && ref === snapshot.key)) continue;
                    if (!refs.has(ref)) {
                        const canvas = make(layer.width, layer.height);
                        try {
                            canvas.getContext('2d').drawImage(s.assets.get(ref), 0, 0, layer.width, layer.height);
                            refs.set(ref, canvas.toDataURL('image/png'));
                        } finally { canvas.width = canvas.height = 1; }
                    }
                    layer[key] = refs.get(ref);
                }
            }
            doc = s.controls.outputDocument?.(doc) || doc;
            return M.validate(doc);
        }
        async function saveProject(){if(s.crop&&!s.controls.endCrop(true))throw Error('请先完成有效的裁切范围');finishTransform(s);syncGeneration();const doc=serialize(),inline=new Map();for(const layer of doc.layers){const image=layer.annotation?.referenceImage;if(!image?.dataUrl.startsWith('/uploads/'))continue;const url=image.dataUrl;if(!inline.has(url)){const response=await fetch(url);if(!response.ok)throw Error('区域参考图读取失败');inline.set(url,await window.ImageBlobUtils.imageBlobToDataUrl(await response.blob()));}image.dataUrl=inline.get(url);}const contents=JSON.stringify({format:'ai-image-editor',version:1,document:doc,prompt:promptText()}),blob=new Blob([contents],{type:'application/json'});if(blob.size>60*1024*1024)throw Error('工程超过 60 MiB，请减少图层后重试');download(blob,'图片编辑.aiedit.json');s.dirty=false;note('已导出可继续编辑的工程文件');return true;}
        async function openProject(blob){if(s.busy)return;s.busy=true;refresh(s);try{if(blob.size>60*1024*1024)throw Error('工程超过 60 MiB');const input=JSON.parse(await blob.text());if(input.format!=='ai-image-editor'||input.version!==1)throw Error('不是有效的图片编辑工程');const doc=M.validate(input.document),assets=new Map();for(const l of doc.layers)for(const key of ['source','mask','gradientBase'])if(l[key]&&!assets.has(l[key])){if(!/^data:image\/(png|jpeg|webp);base64,/.test(l[key]))throw Error('工程素材必须嵌入文件');const i=await load(l[key]);checkedSize(i.naturalWidth,i.naturalHeight);const c=make(l.width,l.height);c.getContext('2d').drawImage(i,0,0,c.width,c.height);assets.set(l[key],c);}s.busy=false;s.workspace.recognition?.clear();change(s,()=>{for(const [ref,c] of assets)s.assets.set(ref,c);s.doc=doc;for(const l of doc.layers)maskCanvas(s,l);});s.edit={base_url:doc.layers[0].source,geometry_json:'{}'};if(!doc.generation&&input.prompt){s.doc.generation={prompt:String(input.prompt).slice(0,4000),model:q('model').value,imageSize:q('resolution').value,aspectRatio:q('ratio').value};}restoreGeneration();fit(s);note('工程已打开；确定将下载工程文件，不覆盖图库图片');}finally{s.busy=false;refresh(s);}}
        projectPicker.onchange=async()=>{try{if(projectPicker.files[0])await openProject(projectPicker.files[0]);}catch(e){note(e.message,true);}finally{projectPicker.value='';}};
        function crop(){const sel=s.selection;if(!sel||sel.inverse||sel.shape!=='rect')throw Error('请先用矩形选区选择要保留的画布范围');const x=Math.floor(sel.x*s.doc.width),y=Math.floor(sel.y*s.doc.height),w=Math.max(1,Math.round(sel.width*s.doc.width)),h=Math.max(1,Math.round(sel.height*s.doc.height));change(s,()=>{s.doc.width=w;s.doc.height=h;for(const l of s.doc.layers){l.transform=M.multiply([1,0,0,1,-x,-y],l.transform);l.maskTransform=M.multiply([1,0,0,1,-x,-y],l.maskTransform);}s.selection=null;});fit(s);}
        const regionLayers=()=>s.doc.layers.filter(l=>l.visible&&l.opacity>0&&l.annotation?.opacity>0&&l.kind==='annotation'&&['brush','rect','ellipse'].includes(l.annotation.type));
        function markedRegion(){
            const layers=regionLayers();if(!layers.length)return null;
            const legacy=s.options.toolProfile==='annotation-edit';
            const c=make(s.doc.width,s.doc.height),ctx=c.getContext('2d');for(const l of layers){if((automatic&&l.annotation.type==='rect'||legacy&&['rect','ellipse'].includes(l.annotation.type))&&l.annotation.geometry){const g=l.annotation.geometry;ctx.save();ctx.setTransform(...l.transform);ctx.fillStyle='#fff';if(l.annotation.type==='ellipse'){ctx.beginPath();ctx.ellipse(g.x+g.width/2,g.y+g.height/2,g.width/2,g.height/2,0,0,Math.PI*2);ctx.fill();}else ctx.fillRect(g.x,g.y,g.width,g.height);ctx.restore();}else drawLayer(s,l,ctx,M.identity(),!legacy);}
            const pixels=ctx.getImageData(0,0,c.width,c.height).data;let any=false;for(let i=3;i<pixels.length;i+=4)if(pixels[i]){any=true;break;}if(!any)return null;
            ctx.globalCompositeOperation='source-in';ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#000';ctx.fillRect(0,0,c.width,c.height);return c.toDataURL('image/png');
        }
        async function generate(cardTarget){
            if(!s.options.onGenerate||s.busy||s.inputResult?.blocksGeneration())return;if(s.crop&&!s.controls.endCrop(true))return;
            if(!q('model').value)throw Error('当前没有可用的图片编辑模型');
            s.smartTextSession?.finish(true);if(s.smartTextSession)return;
            s.smartDrawing?.commit();finishStyleEdit();finishTransform(s);
            const compact=s.options.toolProfile==='smart-edit',imageSize=q('resolution').value;
            if(!compact&&s.selection?.inverse)throw Error('AI 修改暂不支持反选区域，请取消反选后提交');
            const missing=!annotationMode&&markerLayers().find(entry=>!entry.layer.annotation.instruction?.trim());
            if(missing){openMarkerEditor(missing.layer.id);throw Error(`请填写标记 ${missing.number} 的修改要求`);}
            const maxReferences=Number((s.options.models||[]).find(model=>model.key===q('model').value)?.maxReferenceImages);
            const waiting=recognition?.settle();
            if(waiting){await waiting;if(s.busy||s.closed)return;}
            const snapshot=compact?annotationSnapshot({limit:Number.isFinite(maxReferences)?maxReferences:Infinity}):null;
            if(snapshot&&!snapshot.hasInstructions)throw Error('请填写修改要求，或添加标记说明');
            const compiledPrompt=snapshot?snapshot.compiledPrompt:promptText();
            if(compiledPrompt.length>4000)throw Error('修改要求、标记说明与编辑规则合计超过 4000 字，请缩短说明后重试');
            syncGeneration();
            // Smart Edit marks locate user intent; they are not hard pixel masks.
            // Keep the complete model result, including edits named by numbers or arrows.
            const sel=compact?null:s.selection,selection=sel?(sel.shape==='rect'?[{type:'rect',x:sel.x,y:sel.y,w:sel.width,h:sel.height}]:[{type:'brush',tool:'brush',closed:true,radius:.5/Math.min(s.doc.width,s.doc.height),points:Array.from({length:96},(_,i)=>[sel.x+sel.width/2+sel.width/2*Math.cos(i*Math.PI/48),sel.y+sel.height/2+sel.height/2*Math.sin(i*Math.PI/48)])}]):[{type:'rect',x:0,y:0,w:1,h:1}],selectionMaskDataUrl=compact||sel?null:markedRegion();
            const regionReferences=snapshot?.regionReferences||[];
            let source=null;
            s.busy=true;s.options.onPreparing?.(true);refresh(s);
            try {
                const cleanLayers=s.doc.layers.filter(l=>l.kind!=='annotation'&&l.visible&&l.opacity>0),base=cleanLayers[0];
                const identity=m=>JSON.stringify(m)===JSON.stringify(M.identity());
                if(compact&&cleanLayers.length===1&&base.source===s.options.url&&base.width===s.doc.width&&base.height===s.doc.height&&base.opacity===1&&base.blend==='normal'&&!s.doc.canvasBackground&&!base.gradient&&identity(base.transform)&&(!base.mask||s.assets.get(base.mask)?.ileSolidWhite&&identity(base.maskTransform))) {
                    source=s.options.isHostSnapshot?.(base.source)
                        ? {hostSnapshot:true,width:base.width,height:base.height}
                        : await window.ImageBlobUtils.resolveStoredSource(base.source,s.options.sourceImageId);
                    if(source&&(source.width!==s.doc.width||source.height!==s.doc.height))source=null;
                }
                const request={width:s.doc.width,height:s.doc.height,...(source?.hostSnapshot?{useHostSnapshot:true}:source?{sourceUrl:source.url}: {dataUrl:compact?window.ImageBlobUtils.jpegDataUrl(composite(false),{quality:.95}):composite(false).toDataURL('image/png')}),
                    ...(!compact?{annotationDataUrl:composite(true).toDataURL('image/png')}:snapshot.hasAnnotations?{annotationDataUrl:smartEditAnnotationImage(composite(true),imageSize)}:{}),
                    ...(compact?{userPrompt:snapshot.userPrompt,smartEditProtocol:snapshot.protocol,compactReference:true,...(regionReferences.length?{regionReferences}:{})}:{}),selection,...(selectionMaskDataUrl?{selectionMaskDataUrl}:{}),fullImage:!sel&&!selectionMaskDataUrl,prompt:compiledPrompt||(compact?'':'根据标记修改图片，去掉所有标记'),model:q('model').value,imageSize,aspectRatio:q('ratio').value||'auto'};
            if(compact&&s.options.generationPolicy?.mode==='fixed')request.modelParams=s.options.generationPolicy.modelParams;
            note('正在提交修改任务…');await s.options.onGenerate({...request,...cardTarget});note(s.options.inputSlot?'':'修改任务已提交');return true;}finally{s.busy=false;s.options.onPreparing?.(false);if(!s.closed)refresh(s);}}
        s.dialog.addEventListener('click',async e=>{const action=e.target.closest('[data-workspace]')?.dataset.workspace;if(!action||s.busy)return;file.open=false;try{if(action==='new-reference'){const c=composite(false);await window.addCleanImageEditorReference(c.toDataURL('image/png'));note('干净结果已加入参考列表；未复制旧用途、标记和提示词');}else if(action==='import')openImport(file.querySelector('summary'));else if(action==='open-project')projectPicker.click();else if(action==='project')await saveProject();else if(action==='export'){const c=composite();download(await new Promise(resolve=>c.toBlob(resolve,'image/png')),'合成图片.png');note('已导出当前可见图层');}else if(action==='crop')crop();else if(action==='resize'){const w=Number(q('canvas-width').value),h=Number(q('canvas-height').value);checkedSize(w,h);change(s,()=>{s.doc.width=w;s.doc.height=h;s.selection=null;});fit(s);}else if(action==='generate'&&await generate(e.detail?.resultGroupId ? e.detail : null))await finishSubmitted();}catch(error){note(error.message,true);}});
        function currentStyle(type){const a={type,color:q('mark-color').value,size:Math.max(Number(q('mark-size').min),Math.min(Number(q('mark-size').max),Number(q('mark-size').value)||1)),opacity:Math.max(0,Math.min(1,Number(q('mark-opacity').value)/100)),text:q('mark-text').value||'文字',...(['rect','ellipse'].includes(type)?shapeStyle():{})};if(type==='arrow'&&automatic)Object.assign(a,{autoAppearance:1,size:smartArrowOverride?Math.max(.05,a.size*sizeScale()):adaptiveMetrics().arrow,...(automaticStyle?{color:'#090909',opacity:1}:{})});if(type==='number'&&automatic)Object.assign(a,{autoAppearance:1,size:smartBadgeOverride?Math.max(1,smartBadgePercent*sizeScale()):adaptiveMetrics().badge,opacity:1});if(type==='arrow'&&annotationMode&&!automatic)a.size*=sizeScale();if(type==='text'&&annotationMode)Object.assign(a,{size:a.size*sizeScale(),...(automaticStyle?{opacity:1}:{}),textEngine:'fabric'});if(['rect','ellipse'].includes(type)&&annotationMode)a.size=Math.max(automatic?.05:1,a.strokeWidth);if(s.tool==='layoutRect')Object.assign(a,{purpose:'layout-target',elementType:'obj',elementName:'',contentText:'',color:s.doc.referenceLayout?'#000000':'#6366f1',size:3,strokeWidth:3,fillColor:null,fillOpacity:0,opacity:1,text:''});return a;}
        function textSurface(a){if(a.textEngine==='fabric')return window.ImageSmartText.surface(a);const c=make(1,1),ctx=c.getContext('2d');ctx.font=`600 ${a.size}px system-ui,sans-serif`;const lines=a.text.split('\n'),w=Math.ceil(Math.max(1,...lines.map(t=>ctx.measureText(t).width))+8),h=Math.ceil(lines.length*a.size*1.22+8);checkedSize(w,h);const out=make(w,h);drawMark(out.getContext('2d'),a,w,h);return out;}
        async function smartTextEdit(p,l=null,pointer=null){
            if(l?.locked)return;
            finishStyleEdit();finishTransform(s);
            if(!l)s.smartDrawing?.begin();else s.smartDrawing?.commit();
            if(l){s.doc.activeId=l.id;s.target='image';s.workspace.toolChanged();refresh(s);}
            const annotation=l?{...l.annotation,textEngine:'fabric'}:{...currentStyle('text'),text:''};
            try{await window.ImageSmartText.edit(s,{annotation,position:l?{x:l.transform[4],y:l.transform[5]}:p,layerId:l?.id,pointer,render:()=>render(s),reportError:message=>note(message,true),commit:a=>{
                if(!a){if(l)change(s,()=>{s.doc.layers=s.doc.layers.filter(item=>item.id!==l.id);s.doc.activeId=s.doc.layers[0].id;});return;}
                const c=textSurface(a);checkedSize(c.width,c.height);
                change(s,()=>{if(l){l.annotation=a;l.name=a.text.slice(0,20);l.source=resource(s,c);l.width=c.width;l.height=c.height;l.mask=null;l.gradient=null;l.gradientBase=null;}else add(c,a.text.slice(0,20),'annotation',a,[1,0,0,1,p.x,p.y]);});
                q('mark-text').value=a.text;s.workspace.toolChanged();refresh(s);
            }});}catch(error){s.smartDrawing?.commit();note(error.message,true);}
        }
        function textAt(p){const a=currentStyle('text'),c=textSurface(a);change(s,()=>add(c,a.text.slice(0,20),'annotation',a,[1,0,0,1,p.x,p.y]));refresh(s);}
        function textHit(p){const pixel=hit(s,p),floor=pixel?s.doc.layers.indexOf(pixel):-1;for(let i=s.doc.layers.length-1;i>=Math.max(0,floor);i--){const l=s.doc.layers[i];if(!l.visible||!l.opacity||l.annotation?.type!=='text')continue;const local=M.point(M.inverse(l.transform),p.x,p.y);if(local.x>=0&&local.y>=0&&local.x<l.width&&local.y<l.height)return l;}return null;}
        function editText(l,pointer=null){if(!l||l.annotation?.type!=='text')return false;if(annotationMode){s.tool='text';void smartTextEdit(null,l,pointer);return true;}finishStyleEdit();finishTransform(s);s.doc.activeId=l.id;s.target='image';s.tool='text';s.controls?.toolChanged();s.workspace.toolChanged();refresh(s);if(!l.locked){q('mark-text').focus();q('mark-text').select();}return true;}
        function updateText(){const l=layer(s);if(l?.kind!=='annotation'||l.annotation?.type!=='text'||l.locked)return;const a=currentStyle('text');a.text=annotationMode?l.annotation.text:q('mark-text').value;if(JSON.stringify(a)===JSON.stringify(l.annotation))return;const c=textSurface(a);liveStyle(l,a,c);if(annotationMode){l.width=c.width;l.height=c.height;return;}const original=styleEdit.before.layers.find(x=>x.id===l.id),oldMask=s.assets.get(original.mask),mask=make(c.width,c.height),ctx=mask.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);if(oldMask)ctx.drawImage(oldMask,0,0);if(!styleEdit.mask)styleEdit.mask=resource(s,mask);else s.assets.set(styleEdit.mask,mask);l.mask=styleEdit.mask;l.width=c.width;l.height=c.height;l.gradient=null;l.gradientBase=null;}
        function updateArrow(){
            const l=layer(s);if(!annotationMode||l?.annotation?.type!=='arrow'||l.locked)return;
            const size=Math.max(.05,Number(q('mark-size').value)*sizeScale()),color=automaticStyle?'#090909':q('mark-color').value,opacity=automaticStyle?1:Number(q('mark-opacity').value)/100;if(l.annotation.size===size&&l.annotation.color===color&&l.annotation.opacity===opacity)return;
            const original=styleEdit?.id===l.id?styleEdit.before.layers.find(item=>item.id===l.id):l;
            const a={...original.annotation,size,color,opacity,...(automatic?{autoAppearance:1}:{})},pad=Math.ceil(size*3.5)+2;
            const x=Math.floor(Math.min(a.start.x,a.end.x)-pad),y=Math.floor(Math.min(a.start.y,a.end.y)-pad);
            const w=Math.ceil(Math.max(a.start.x,a.end.x)+pad)-x,h=Math.ceil(Math.max(a.start.y,a.end.y)+pad)-y;
            checkedSize(w,h);a.start={x:a.start.x-x,y:a.start.y-y};a.end={x:a.end.x-x,y:a.end.y-y};
            if (a.anchor) a.anchor={x:a.anchor.x-x,y:a.anchor.y-y};
            const c=make(w,h);drawMark(c.getContext('2d'),a,w,h);
            const transform=M.multiply(original.transform,[1,0,0,1,x,y]);
            const oldMask=s.assets.get(original.mask);
            liveStyle(l,a,c);l.width=w;l.height=h;l.transform=transform;l.gradient=null;l.gradientBase=null;
            if(oldMask){const mask=make(w,h);mask.getContext('2d').drawImage(oldMask,-x,-y);if(!styleEdit.mask)styleEdit.mask=resource(s,mask);else s.assets.set(styleEdit.mask,mask);l.mask=styleEdit.mask;l.maskTransform=M.multiply(original.maskTransform,[1,0,0,1,x,y]);}
            render(s);
        }
        for(const k of ['mark-text','mark-color','mark-size','mark-opacity']){const input=q(k);for(const event of ['input','change'])input.addEventListener(event,()=>{try{if(!s.busy&&s.tool==='text')updateText();if(!s.busy&&annotationMode&&s.tool==='arrow'&&(k==='mark-size'||!automaticStyle&&['mark-color','mark-opacity'].includes(k))){smartArrowOverride=true;updateArrow();}if(event==='change')finishStyleEdit();}catch(e){finishStyleEdit(true);note(e.message,true);}});input.addEventListener('focusout',()=>finishStyleEdit());}
        q('mark-text').addEventListener('keydown',e=>{if(e.isComposing)return;if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();finishStyleEdit(e.key==='Escape');s.canvas.focus();}});
        function pointerDown(p){const type=marks[s.tool],bounds=s.tool==='layoutRect'?(s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height}):{x:0,y:0,width:s.doc.width,height:s.doc.height};if(!type||p.x<bounds.x||p.y<bounds.y||p.x>=bounds.x+bounds.width||p.y>=bounds.y+bounds.height)return false;if(type==='text'){const found=textHit(p);if(annotationMode){if(found)select(s,found.id,'image');else void smartTextEdit(p);return true;}if(found)editText(found);else{textAt(p);editText(layer(s));}return true;}if(type==='number'){s.smartDrawing?.begin();const a=currentStyle(type);a.text=String(nextMarkerNumber());a.color='#090909';const c=make(Math.max(20,Math.round(a.size)),Math.max(20,Math.round(a.size)));drawMark(c.getContext('2d'),a,c.width,c.height);Object.assign(a,markerMeta({x:c.width/2,y:c.height/2},true));change(s,()=>add(c,`编号 ${a.text}`,'annotation',a,[1,0,0,1,p.x-c.width/2,p.y-c.height/2]));openMarkerEditor(s.doc.activeId);return true;}
            const a=currentStyle(type),active=layer(s),existing=type==='brush'&&active?.annotation?.type==='brush'&&!active.locked&&active.visible?active:null;
            s.smartDrawing?.begin();operation={a,start:p,last:p,points:[p],before:clone(s.doc),existing};s.drag={type:'annotation'};preview=make(s.doc.width,s.doc.height);paintPreview();refresh(s);return true;}
        function paintPreview(){if(!operation)return;if(operation.a.purpose==='layout-target'){render(s);return;}const {a,start,last,points}=operation,ctx=preview.getContext('2d');ctx.clearRect(0,0,preview.width,preview.height);ctx.save();if(a.type==='brush'){ctx.globalAlpha=a.opacity;ctx.strokeStyle=a.color;ctx.fillStyle=a.color;ctx.lineWidth=a.size;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);for(const p of points.slice(1))ctx.lineTo(p.x,p.y);if(points.length===1){ctx.arc(start.x,start.y,a.size/2,0,Math.PI*2);ctx.fill();}else ctx.stroke();}else if(a.type==='arrow')drawMark(ctx,{...a,start,end:last},preview.width,preview.height);else{const left=Math.min(start.x,last.x),top=Math.min(start.y,last.y);ctx.translate(left,top);drawMark(ctx,a,Math.abs(last.x-start.x),Math.abs(last.y-start.y));}ctx.restore();window.ImageLayerControls.constrain(s,preview);render(s);}
        function pointerMove(p,e){if(!operation)return;let end=p;if(e.shiftKey&&operation.a.type!=='brush'){const dx=p.x-operation.start.x,dy=p.y-operation.start.y;if(operation.a.type==='arrow'){const angle=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4,len=Math.hypot(dx,dy);end={x:operation.start.x+Math.cos(angle)*len,y:operation.start.y+Math.sin(angle)*len};}else{const n=Math.max(Math.abs(dx),Math.abs(dy));end={x:operation.start.x+Math.sign(dx||1)*n,y:operation.start.y+Math.sign(dy||1)*n};}}if(operation.a.purpose==='layout-target'){const b=s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height};end={x:Math.max(b.x,Math.min(b.x+b.width,end.x)),y:Math.max(b.y,Math.min(b.y+b.height,end.y))};}operation.last=end;if(operation.a.type==='brush')operation.points.push(end);paintPreview();}
        function pointerEnd(cancel){if(!operation)return;const op=operation,c=preview;operation=null;preview=null;s.drag=null;if(cancel){render(s);return;}
            if(op.a.purpose==='layout-target'){
                const x=Math.min(op.start.x,op.last.x),y=Math.min(op.start.y,op.last.y),width=Math.abs(op.last.x-op.start.x),height=Math.abs(op.last.y-op.start.y);if(width<4||height<4){render(s);return;}
                let createdId;change(s,()=>{const pad=Math.ceil(op.a.strokeWidth/2)+2,a={...op.a,geometry:{x:pad,y:pad,width,height},...markerMeta({x:pad,y:pad})},surface=make(Math.ceil(width+pad*2),Math.ceil(height+pad*2));drawMark(surface.getContext('2d'),a,surface.width,surface.height);const l=add(surface,`布局框 ${a.markerNumber}`,'annotation',a,[1,0,0,1,x-pad,y-pad]);createdId=l.id;});s.options.onReferenceSelection?.(createdId);openMarkerEditor(createdId);void recognition?.created(createdId);return;
            }
            let createdId=null;change(s,()=>{if(op.existing){const l=op.existing,source=make(l.width,l.height),ctx=source.getContext('2d');ctx.drawImage(s.assets.get(l.source),0,0);ctx.setTransform(...M.inverse(l.transform));ctx.drawImage(c,0,0);l.source=resource(s,source);createdId=l.id;}else{const bounds=op.points.reduce((b,p)=>({left:Math.min(b.left,p.x),top:Math.min(b.top,p.y),right:Math.max(b.right,p.x),bottom:Math.max(b.bottom,p.y)}),{left:op.last.x,top:op.last.y,right:op.last.x,bottom:op.last.y}),pad=op.a.size*(op.a.autoAppearance===1&&op.a.type==='arrow'?3.5:2)+2;const left=Math.max(0,Math.floor(bounds.left-pad)),top=Math.max(0,Math.floor(bounds.top-pad)),right=Math.min(s.doc.width,Math.ceil(bounds.right+pad)),bottom=Math.min(s.doc.height,Math.ceil(bounds.bottom+pad));if(right<=left||bottom<=top)return;const cropped=op.a.type==='brush'?c:make(right-left,bottom-top);if(cropped!==c)cropped.getContext('2d').drawImage(c,left,top,cropped.width,cropped.height,0,0,cropped.width,cropped.height);const a={...op.a};if(['rect','ellipse'].includes(a.type))a.geometry={x:Math.min(op.start.x,op.last.x)-left,y:Math.min(op.start.y,op.last.y)-top,width:Math.abs(op.last.x-op.start.x),height:Math.abs(op.last.y-op.start.y)};if(a.type==='arrow'){a.start={x:op.start.x-left,y:op.start.y-top};a.end={x:op.last.x-left,y:op.last.y-top};}Object.assign(a,markerMeta(op.a.type==='arrow'?a.start:{x:Math.min(op.start.x,op.last.x)-left,y:Math.min(op.start.y,op.last.y)-top}));if(['rect','ellipse'].includes(a.type)){const raw=make(cropped.width,cropped.height);drawMark(raw.getContext('2d'),a,raw.width,raw.height);const l=add(raw,names[a.type],'annotation',a,[1,0,0,1,left,top]);createdId=l.id;if(s.selection){const mask=make(l.width,l.height),mc=mask.getContext('2d');mc.fillStyle='#000';mc.fillRect(0,0,mask.width,mask.height);mc.drawImage(window.ImageLayerControls.coverage(s),-left,-top);l.mask=resource(s,mask);}}else{const l=add(cropped,names[a.type],'annotation',a,op.a.type==='brush'?M.identity():[1,0,0,1,left,top]);createdId=l.id;}}});if(createdId&&annotationMode&&s.doc.layers.find(l=>l.id===createdId)?.annotation?.markerNumber){openMarkerEditor(createdId);void recognition?.created(createdId);}}
        return {recognition,removeMarker,nextMarkerNumber,updateLayoutElement:(layerId,patch)=>updateLayoutElement(s,layerId,patch),duplicateLayoutElement:layerId=>duplicateLayoutElement(s,layerId),removeLayoutElement:layerId=>removeLayoutElement(s,layerId),locateLayoutElement:layerId=>locateReferenceMarker(layerId),showShortcutHelp,referenceMarkerHit,setReferenceOpacity,getReferenceOpacity:()=>referenceOpacityLayer()?Math.round(referenceOpacityLayer().opacity*100):(referenceOpacities[s.tool]??100),refreshReferenceBadges,syncReferenceLayout:()=>syncReferenceLayout(s),editText,textHit,finishStyleEdit,renderMarkers,openMarkerEditor,locateReferenceMarker,closeMarkerEditor,syncGeneration,promptText,updateReferenceQuote,createBrushLayer(p){const size=Number(q('size').value),pixelSize=annotationMode?Math.max(1,Math.min(s.doc.width,s.doc.height)*size/100):size,l=add(make(s.doc.width,s.doc.height),'画笔标记','annotation',{type:'brush',color:q('paint-color').value,size:pixelSize,opacity:1,text:'',...markerMeta({x:p.x,y:p.y})},M.identity());if(annotationMode)l.opacity=referenceOpacities.brush/100;return l;},openImport,importFiles,openProject,saveProject,serialize,composite,crop,generate,pointerDown,pointerMove,pointerEnd,
            draw(ctx,v){if(operation?.a.purpose==='layout-target'){const {start,last,a}=operation;ctx.save();ctx.setTransform(...v);drawMark(ctx,{...a,geometry:{x:Math.min(start.x,last.x),y:Math.min(start.y,last.y),width:Math.abs(last.x-start.x),height:Math.abs(last.y-start.y)}},s.doc.width,s.doc.height);ctx.restore();}if(s.options.referenceMode&&s.doc.referenceCrop){ctx.save();ctx.setTransform(...v);drawCropFrames(ctx,s.doc);ctx.restore();}if(preview){ctx.save();ctx.setTransform(...v);ctx.drawImage(preview,0,0);ctx.restore();}},
            toolChanged(){if(automatic&&s.tool==='markRect'&&!smartRectOverride)q('shape-width').value=adaptiveMetrics().rectangle/sizeScale();if(lastTool&&toolStyles[lastTool])toolStyles[lastTool].size=Number(q('mark-size').value);if(toolStyles[s.tool]){const style=toolStyles[s.tool];q('mark-size').min=style.min;q('mark-size').max=style.max;q('mark-size').value=style.size;}lastTool=s.tool;const l=layer(s);if(automatic&&s.tool==='arrow')q('mark-size').value=l?.annotation?.type==='arrow'?l.annotation.size/sizeScale():smartArrowOverride?toolStyles.arrow.size:adaptiveMetrics().arrow/sizeScale();if(s.tool==='text'&&l?.annotation?.type==='text'){q('mark-text').value=l.annotation.text;q('mark-color').value=l.annotation.color;q('mark-size').value=l.annotation.size/sizeScale();q('mark-opacity').value=l.annotation.opacity*100;}},
             refresh(){if(annotationMode)q('mark-size').disabled=s.busy||Boolean(s.tool==='arrow'&&layer(s)?.annotation?.type==='arrow'&&layer(s).locked);if(automatic&&s.tool==='arrow'){const l=layer(s);if(l?.annotation?.type==='arrow'&&!styleEdit){q('mark-size').value=l.annotation.size/sizeScale();if(!automaticStyle){q('mark-color').value=l.annotation.color;q('mark-opacity').value=l.annotation.opacity*100;}}else if(!smartArrowOverride)q('mark-size').value=adaptiveMetrics().arrow/sizeScale();q('mark-size').disabled=s.busy||Boolean(l?.annotation?.type==='arrow'&&l.locked);}syncReferenceOpacity();if(annotationMode&&s.tool==='brush'){q('brush-opacity').value=referenceOpacityLayer()?Math.round(referenceOpacityLayer().opacity*100):referenceOpacities.brush;q('brush-opacity-output').textContent=q('brush-opacity').value+'%';}restoreGeneration();renderPromptRows();markLabels();const shape=selectedShape(),shapeActive=Boolean(shape)||['markRect','markEllipse'].includes(s.tool);shapeOptions.hidden=!shapeActive||(s.options.referenceMode&&(s.tool==='layoutRect'||shape?.annotation?.purpose==='layout-target'));q('mark-options').hidden=!marks[s.tool]||shapeActive||s.tool==='layoutRect';
                if(shape&&shapeBound!==JSON.stringify([shape.id,shape.annotation])){const a=shape.annotation;q('shape-stroke').value=a.color;q('shape-width').value=Number(((a.strokeWidth??a.size)/sizeScale()).toFixed(3));shapeFill=a.fillColor||null;q('shape-fill').value=shapeFill||(annotationMode?q('shape-fill').value:a.color);q('shape-opacity').value=(a.fillOpacity??a.opacity)*100;shapeBound=JSON.stringify([shape.id,a]);}else if(!shape){shapeBound=null;if(automatic&&!smartRectOverride)q('shape-width').value=adaptiveMetrics().rectangle/sizeScale();}
                 q('shape-no-fill').setAttribute('aria-pressed',String(!shapeFill));q('shape-opacity-output').textContent=q('shape-opacity').value+'%';q('shape-opacity').style.setProperty('--ile-range-progress',q('shape-opacity').value+'%');for(const el of shapeOptions.querySelectorAll('input,button'))el.disabled=s.busy||Boolean(shape?.locked);q('text-option').hidden=s.tool!=='text';q('canvas-width').value=s.doc.width;q('canvas-height').value=s.doc.height;const activeMarker=layer(s)?.annotation;q('marker-badge-options').hidden=!activeMarker?.markerNumber;if(activeMarker?.markerNumber)q('marker-badge-size').value=Number((M.markerBadgeSize(s.doc,activeMarker)/Math.min(s.doc.width,s.doc.height)*100).toFixed(1));if(annotationMode){shapeOptions.hidden=!['markRect','markEllipse'].includes(s.tool)||(originalRegions&&s.tool==='markRect');q('shape-opacity').disabled=s.busy||Boolean(shape?.locked)||!shapeFill;q('mark-options').hidden=!['arrow','text'].includes(s.tool);q('text-option').hidden=true;q('marker-badge-options').hidden=s.tool!=='number';if(automatic&&activeMarker?.type!=='number')q('marker-badge-size').value=smartBadgeOverride?smartBadgePercent:adaptiveMetrics().badge/sizeScale();else if(!activeMarker?.markerNumber)q('marker-badge-size').value=smartBadgePercent;q('marker-badge-size').disabled=s.busy||Boolean(activeMarker?.type==='number'&&layer(s).locked);}q('generation-hint').textContent=s.options.toolProfile==='smart-edit'?(window.ReferencePreparation.visibleMarks(s.doc).length?'按全部标记和修改要求编辑图片':'根据你的要求修改整张图片'):(s.selection?'AI 修改选区，标记用于说明':regionLayers().length?'AI 修改标记区域，自动蒙版保留原图细节':'未限定范围：AI 修改整图');s.dialog.querySelector('[data-workspace=generate]').title=q('generation-hint').textContent;q('prompt').placeholder=s.options.toolProfile==='smart-edit'?'想改哪里、改成什么？也可以用序号逐处说明。':'补充整图要求（可选）';s.dialog.querySelector('[data-workspace=generate]').disabled=s.busy||!q('model').value||Boolean(s.inputResult?.blocksGeneration());},isMark:tool=>Boolean(marks[tool])};
    }
    window.ImageLayerWorkspace={smartEditAnnotationImage,attach,drawMark,drawBadges,drawLayoutRegion,syncReferenceLayout,layoutInstructionText};
})();
