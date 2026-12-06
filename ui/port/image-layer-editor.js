(function(){
    'use strict';
    const M=window.ImageLayerDocument;
    const labels={normal:'正常',multiply:'正片叠底',screen:'滤色',overlay:'叠加',darken:'变暗',lighten:'变亮',difference:'差值'};
    const make=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
    const copy=c=>{const out=make(c.width,c.height);out.getContext('2d').drawImage(c,0,0);return out;};
    const clone=x=>JSON.parse(JSON.stringify(x));
    const id=()=>`layer-${M.uid()}`;
    const layerSymbols={'eye': 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'lock': 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v12H5zM12 14v4', 'link': 'M10 8l3-3a4 4 0 0 1 6 6l-3 3M14 16l-3 3a4 4 0 0 1-6-6l3-3M8 16l8-8', 'up': 'm6 15 6-6 6 6', 'down': 'm6 9 6 6 6-6'};
    function icon(key){
        const mapped={move:'select',rect:'mark',restore:'brush',hide:'eraser',eraser:'eraser',transform:'fit',crop:'extend'}[key]||key;
        const markup=window.ImageEditorPanel?.getIconMarkup(mapped);
        if(markup)return `<svg viewBox="0 0 24 24" aria-hidden="true">${markup}</svg>`;
        if(['copy','delete'].includes(key))return window.ImageActionIconRegistry?.get(key)||'';
        if(key==='gradient'||key==='mask'||key==='annotate')return window.LocalEditPanel?.getIconMarkup(key)||'';
        return layerSymbols[key]?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${layerSymbols[key]}"/></svg>`:'';
    }
    let active=null;
    const brushStyles=new Set(['plain','open','triangle','concave','narrow','wide']);
    function rememberedBrush(options){
        if(!M.usesAnnotationTools(options))return null;
        const storage=window.BrowserStorage?.local;
        if(!storage)return null;
        const color=storage.getItem('imageEditorBrushColor'),opacityValue=storage.getItem('imageEditorBrushOpacity'),sizeValue=storage.getItem('imageEditorBrushPercent'),style=storage.getItem('imageEditorBrushArrowStyle'),opacity=opacityValue==null||opacityValue===''?NaN:Number(opacityValue),sizePercent=sizeValue==null||sizeValue===''?NaN:Number(sizeValue);
        return {
            color:/^#[0-9a-f]{6}$/i.test(color||'')?color.toLowerCase():null,
            opacity:Number.isFinite(opacity)&&opacity>=0&&opacity<=1?opacity*100:null,
            sizePercent:Number.isFinite(sizePercent)&&sizePercent>=.2&&sizePercent<=100?sizePercent:null,
            style:brushStyles.has(style)?style:null
        };
    }
    const load=src=>new Promise((resolve,reject)=>{const image=new Image(),timer=setTimeout(()=>{image.onload=image.onerror=null;reject(Error('图层图片读取超时，请重试'));},30000);image.onload=()=>{clearTimeout(timer);resolve(image);};image.onerror=()=>{clearTimeout(timer);reject(Error('图层图片读取失败'));};image.src=src;});
    function ui(embedded=false){
        const d=document.createElement(embedded?'div':'dialog');d.className='image-layer-editor';d.setAttribute('aria-label','蒙版');
        d.innerHTML=`<header><strong>蒙版</strong><span data-caption>图层与蒙版</span><button data-action="close" aria-label="关闭蒙版">×</button></header>
        <div class="ile-toolbar" role="toolbar" aria-label="编辑工具">
        <button data-tool="move" title="移动 (V)；点击画布自动选择图层">移动 V</button><button data-tool="rect" title="矩形选区 (M)">矩形 M</button><button data-tool="ellipse" title="椭圆选区 (Shift+M)">椭圆</button>
        <button data-tool="brush" title="画笔 (B)：绘制选中的图片或蒙版">画笔 B</button><button data-tool="eraser" title="橡皮擦 (E)：擦除选中的图片；蒙版使用背景色">橡皮擦 E</button><button data-tool="gradient" title="渐变蒙版 (G / Shift+G)">渐变 G</button><button data-tool="bucket" title="蒙版油漆桶 (G / Shift+G)">油漆桶 G</button><button data-tool="pan" title="抓手 (H / 空格)">抓手 H</button>
        <button data-action="transform" title="自由变换 (Ctrl/⌘+T)">自由变换</button><button data-action="undo" title="Ctrl/⌘+Z">撤销</button><button data-action="redo" title="Ctrl/⌘+Shift+Z">重做</button><button data-action="help">快捷键</button>
        </div>
        <div class="ile-options"><label><input type="checkbox" data-auto checked>自动选择图层</label><span data-target hidden></span>
        <span data-paint-targets class="ile-segments" role="group" aria-label="画笔作用对象" hidden><button data-paint-target="image" aria-pressed="true" title="选择当前图层的图片">图层</button><button data-paint-target="mask" aria-pressed="false" title="选择当前图层的蒙版">蒙版</button></span><span data-paint-colors hidden><span>颜色</span><span data-image-color><input data-paint-color type="color" value="#ef4444" aria-label="画笔颜色"><input data-background-color type="color" value="#ffffff" aria-label="背景颜色" title="背景色；X 交换前景与背景"></span><span data-mask-colors hidden><button data-action="mask-black" aria-label="黑色" title="黑色" class="ile-color-swatch" style="--swatch:#000"></button><button data-action="mask-white" aria-label="白色" title="白色" class="ile-color-swatch" style="--swatch:#fff"></button></span><button data-action="swap-colors" class="ile-color-swap" aria-label="交换前景色与背景色" title="交换前景色与背景色 (X)">X</button><span data-paint-purpose hidden></span></span><span data-brush-options hidden><span data-brush-style class="ile-segments" role="group" aria-label="箭头端点"><button type="button" data-brush-style-value="plain" aria-label="无箭头" aria-pressed="true" title="无箭头"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button><button type="button" data-brush-style-value="open" aria-label="开放箭头" aria-pressed="false" title="开放箭头"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 4 10 8-10 8"/></svg></button><button type="button" data-brush-style-value="triangle" aria-label="实心三角箭头" aria-pressed="false" title="实心三角箭头"><svg class="is-filled" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12 5 4v16z"/></svg></button><button type="button" data-brush-style-value="concave" aria-label="内凹箭头" aria-pressed="false" title="内凹箭头"><svg class="is-filled" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12 5 4l4 8-4 8z"/></svg></button><button type="button" data-brush-style-value="narrow" aria-label="窄箭头" aria-pressed="false" title="窄箭头"><svg class="is-filled" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12 5 7l5 5-5 5z"/></svg></button><button type="button" data-brush-style-value="wide" aria-label="宽箭头" aria-pressed="false" title="宽箭头"><svg class="is-filled" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12 4 2v20z"/></svg></button></span><label>平滑 <input data-brush-smoothing type="range" min="0" max="100" value="50" aria-label="画笔平滑" title="0 关闭平滑；数值越大，笔迹越平滑"><output data-brush-smoothing-output>50%</output></label><span data-tip-preview class="ile-tip-preview" title="笔刷硬度、颜色与不透明度预览" aria-hidden="true"></span><label>大小 <input data-size type="range" min="1" max="1000" value="200" aria-label="画笔大小"><output data-size-output>200 px</output></label><label>硬度 <input data-hardness type="range" min="0" max="100" step="0.01" value="67" aria-label="画笔硬度"><output data-hardness-output>67%</output></label><label>不透明度 <input data-brush-opacity aria-label="画笔不透明度" type="range" min="0" max="100" value="100"><output data-brush-opacity-output>100%</output></label></span>
        <span data-selection-options hidden><button data-action="copy">复制到新图层</button><button data-action="deselect">取消选区</button><button data-action="inverse">反选</button></span>
        <label data-brush-feather-options hidden>画笔羽化 <input data-brush-feather type="number" min="0" max="100" step="any" aria-label="画笔羽化"> px</label><label data-mask-options>蒙版羽化 <input data-feather type="number" min="0" max="500" aria-label="蒙版羽化"> px</label><span data-gradient-options hidden><select data-gradient aria-label="渐变类型"><option value="linear">线性渐变</option><option value="radial">径向渐变</option></select><label><input type="checkbox" data-reverse>反转</label></span>
        </div>
        <div class="ile-transform" hidden><span hidden><label>X <input data-x type="number" step="1"></label><label>Y <input data-y type="number" step="1"></label><label>大小 <input data-scale type="number" min="1" max="10000" step="1">%</label><label>角度 <input data-angle type="number" step="1">°</label></span><button data-action="transform-link" aria-label="保持比例" aria-pressed="true" title="保持比例；Shift 临时切换"></button><button data-action="commit-transform" title="Enter">完成</button><button data-action="cancel-transform" title="Esc">取消</button></div>
        <main><div class="ile-stage"><canvas tabindex="0" aria-label="图层画布"></canvas><div class="ile-brush-viewport" aria-hidden="true"><div data-brush-cursor class="ile-brush-cursor" hidden></div></div></div><aside aria-label="图层面板">
        <div class="ile-layer-controls"><select data-blend aria-label="混合模式">${M.blends.map(b=>`<option value="${b}">${labels[b]}</option>`).join('')}</select><div class="ile-opacity-control"><span>不透明度</span><span class="ile-opacity-field"><input data-opacity aria-label="图层不透明度" type="number" min="0" max="100" value="100"><span>%</span><button data-opacity-toggle aria-label="展开不透明度滑块" aria-expanded="false">${icon("down")}</button></span></div></div>
        <div data-mask-actions class="ile-mask-actions" role="group" aria-label="蒙版填充与反相" hidden><button data-action="fill-foreground" title="填充前景色 (Alt/Option+Backspace/Delete)"><i data-fill-foreground-swatch></i>填充前景色</button><button data-action="fill-background" title="填充背景色 (Ctrl/⌘+Backspace/Delete)"><i data-fill-background-swatch></i>填充背景色</button><button data-action="invert-mask" title="蒙版反相 (Ctrl/⌘+I)">反相</button></div><div data-layers role="list" aria-label="图层，从上到下"></div>
        <div class="ile-layer-actions ile-layer-bottom"><button data-action="copy" title="复制图层或选区 (Ctrl/⌘+J)">复制</button><button data-action="up" title="上移图层">上移</button><button data-action="down" title="下移图层">下移</button><button data-action="delete" title="删除当前图层">删除</button></div>
        </aside></main><footer><span data-status role="status" aria-live="polite"></span><button data-action="fit" title="Ctrl/⌘+0">适屏</button><button data-action="actual" title="Ctrl/⌘+1">100%</button><button data-action="confirm" class="ile-primary">确定</button></footer>`;
        const toolbar=d.querySelector('.ile-toolbar'),header=d.querySelector('header'),aside=d.querySelector('aside');
        const eyedropper=document.createElement('button');eyedropper.dataset.tool='eyedropper';eyedropper.title='吸管 (I)；Alt/Option 临时取色';eyedropper.textContent='吸管 I';toolbar.append(eyedropper);
        const sampleOptions=document.createElement('span');sampleOptions.dataset.sampleOptions='';sampleOptions.hidden=true;sampleOptions.innerHTML='<select data-sample-size aria-label="取样大小"><option value="1">取样点</option><option value="3">3 × 3 平均</option><option value="5">5 × 5 平均</option></select><select data-sample-layers aria-label="取样图层"><option value="all">所有可见图层</option><option value="current">当前图层</option></select>';d.querySelector('.ile-options').append(sampleOptions);
        d.querySelector('main').prepend(toolbar);
        for(const action of ['undo','redo','help','fit','actual'])header.insertBefore(d.querySelector(`[data-action=${action}]`),header.lastElementChild);
        toolbar.querySelectorAll('button').forEach(b=>{const text=b.textContent;b.setAttribute('aria-label',text);b.innerHTML=icon(b.dataset.tool||b.dataset.action);});

        const layerHeading=document.createElement('div');layerHeading.className='ile-layer-heading';layerHeading.textContent='图层';aside.prepend(layerHeading);
        const bottom=d.querySelector('.ile-layer-bottom');bottom.querySelectorAll('button').forEach(b=>{b.setAttribute('aria-label',b.textContent);b.innerHTML=icon(b.dataset.action);});aside.append(bottom);
        const bucketOptions=document.createElement('span');bucketOptions.dataset.bucketOptions='';bucketOptions.hidden=true;bucketOptions.innerHTML='<label>不透明度 <input data-bucket-opacity type="range" min="0" max="100" value="100" aria-label="油漆桶不透明度"><output data-bucket-opacity-output>100%</output></label><label>容差 <input data-bucket-tolerance type="number" min="0" max="255" value="32" aria-label="油漆桶容差"></label><label><input data-bucket-antialias type="checkbox" checked>消除锯齿</label><label><input data-bucket-contiguous type="checkbox" checked>连续</label>';d.querySelector('.ile-options').append(bucketOptions);
        d.querySelector('[data-action=transform-link]').innerHTML=icon('link');d.querySelector('.ile-options').append(d.querySelector('.ile-transform'));document.body.append(d);return d;
    }
    const layer=s=>s.doc.layers.find(l=>l.id===s.doc.activeId);
    const value=(s,key)=>s.dialog.querySelector(`[data-${key}]`);
    const annotationTools=s=>M.usesAnnotationTools(s.options);
    const isSmartEraser=s=>annotationTools(s)&&s.tool==='eraser';
    function smartParameter(s,kind){
        const plain=s.options.inputSlot||['manual-edit','annotation-edit'].includes(s.options.toolProfile);
        if(s.tool==='markRect'&&window.ImageAnnotationTools?.isOriginalRegionEditor?.(s.options))return null;
        if(annotationTools(s)&&s.tool==='markRect'&&kind==='opacity'&&!plain)return null;
        const keys=kind==='size'?{brush:'size',eraser:'size',number:'marker-badge-size',markRect:'shape-width',markEllipse:'shape-width',arrow:'mark-size',text:'mark-size'}:{brush:'brush-opacity',markRect:'shape-opacity',...(plain?{markEllipse:'shape-opacity',arrow:'mark-opacity',text:'mark-opacity'}:{})};
        const key=keys[s.tool];return key?value(s,key):null;
    }
    function setSmartParameter(input,amount,commit=true){
        if(!input||input.disabled)return;const step=Number(input.step)||1;
        input.value=String(Number(Math.max(Number(input.min),Math.min(Number(input.max),Math.round(amount/step)*step)).toFixed(3)));
        input.dispatchEvent(new Event('input',{bubbles:true}));if(commit)input.dispatchEvent(new Event('change',{bubbles:true}));
    }

    const referenceBrushPixels=(percent,width,height)=>Math.max(1,Math.min(width,height)*Number(percent)/100);
    const brushSizePixels=s=>{const amount=Number(value(s,'size').value);return M.usesAnnotationTools(s.options)&&s.doc?referenceBrushPixels(amount,s.doc.width,s.doc.height):amount;};
    const brushSizeLabel=s=>{const amount=Number(value(s,'size').value);return M.usesAnnotationTools(s.options)?`${Number.isInteger(amount)?amount:amount.toFixed(1)}%`:`${amount} px`;};
    function rememberBrush(s){
        const annotation=M.usesAnnotationTools(s.options),size=brushSizePixels(s),sizePercent=annotation?Number(value(s,'size').value):null,hardness=Number(value(s,'hardness').value),color=value(s,'paint-color').value,opacity=annotation?(s.workspace?.getReferenceOpacity?.()??Number(value(s,'brush-opacity').value)):Number(value(s,'brush-opacity').value),brushStyle=brushStyles.has(s.brushStyle)?s.brushStyle:'plain';
        if(annotation){
            const storage=window.BrowserStorage?.local;
            storage?.setItem('imageEditorBrushColor',color);
            storage?.setItem('imageEditorBrushOpacity',String(opacity/100));
            storage?.setItem('imageEditorBrushPercent',String(sizePercent));
            storage?.setItem('imageEditorBrushArrowStyle',brushStyle);
            storage?.setItem('localEditBrushSize',String(Math.max(1,Math.round(size))));
        }
        s.options.onBrushChange?.({size,sizePercent,hardness,color,opacity,brushStyle});
    }
    function brushLabels(s,commitFeather=false){
        const feather=value(s,'brush-feather'),size=value(s,'size').value,hardness=value(s,'hardness').value,opacity=annotationTools(s)&&s.tool==='brush'?(s.workspace?.getReferenceOpacity?.()??45):value(s,'brush-opacity').value,radius=brushSizePixels(s)/2;
        if(feather.max!==String(radius))feather.max=radius;
        const featherValue=String(Number((radius*(1-Number(hardness)/100)).toFixed(3)));
        if((commitFeather||document.activeElement!==feather)&&feather.value!==featherValue)feather.value=featherValue;
        const color=s.target==='mask'?(s.tool==='eraser'?(s.maskForeground==='#ffffff'?'#000000':'#ffffff'):s.maskForeground||'#ffffff'):value(s,'paint-color').value;
        const key=[size,hardness,opacity,color,value(s,'brush-smoothing').value].join(':');if(s.brushLabelKey===key)return;s.brushLabelKey=key;
        for(const name of ['size','hardness','brush-opacity','brush-smoothing']){const input=value(s,name),label=name==='size'?brushSizeLabel(s):input.value+'%',output=value(s,name+'-output');if(output.textContent!==label)output.textContent=label;if(name==='size')input.setAttribute('aria-valuetext',label);input.style.setProperty('--ile-range-progress',`${100*(Number(input.value)-Number(input.min))/(Number(input.max)-Number(input.min))}%`);}
        const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
        value(s,'tip-preview').style.backgroundImage=`radial-gradient(circle closest-side,rgba(${rgb.join(',')},${Number(opacity)/100}) ${hardness}%,transparent 100%),conic-gradient(#aaa 25%,#eee 0 50%,#aaa 0 75%,#eee 0)`;
    }
    function textPreviewFontSize(s){
        const selected=layer(s),scale=selected?.annotation?.type==='text'?Math.hypot(selected.transform[0],selected.transform[1]):1;
        return Number(value(s,'mark-size').value)*Math.min(s.doc.width,s.doc.height)/100*s.zoom*scale;
    }
    // The cursor has no image pixels. Moving it must never recompose the document.
    function brushCursor(s){
        const numberPreview=s.tool==='number'&&annotationTools(s)&&s.brushSizePreview;
        const rectanglePreview=annotationTools(s)&&s.tool==='markRect'&&s.brushSizePreview;
        const arrowPreview=annotationTools(s)&&s.tool==='arrow'&&s.brushSizePreview;
        const textPreview=annotationTools(s)&&s.tool==='text'&&s.brushSizePreview;
        const cursor=s.brushCursor||(s.brushCursor=value(s,'brush-cursor')),point=s.brushSizePreview?s.brushSizePreviewPoint:s.hover,visible=Boolean(point&&!s.space&&!s.alt&&!s.closed&&(['brush','eraser'].includes(s.tool)||numberPreview||rectanglePreview||arrowPreview||textPreview));
        cursor.classList.toggle('is-number-preview',Boolean(numberPreview));cursor.classList.toggle('is-paint-preview',annotationTools(s)&&s.tool==='brush');
        cursor.classList.toggle('is-rectangle-preview',Boolean(rectanglePreview));
        cursor.classList.toggle('is-arrow-preview',Boolean(arrowPreview));
        cursor.classList.toggle('is-text-preview',Boolean(textPreview));
        if(!numberPreview&&cursor.dataset.previewNumber||!rectanglePreview&&cursor.dataset.previewRectangle||!arrowPreview&&cursor.dataset.previewArrow||!textPreview&&cursor.dataset.previewText){cursor.replaceChildren();delete cursor.dataset.previewNumber;delete cursor.dataset.previewRectangle;delete cursor.dataset.previewArrow;delete cursor.dataset.previewText;}
        cursor.classList.toggle('is-size-preview',Boolean(visible&&s.brushSizePreview));
        if(cursor.hidden===visible)cursor.hidden=!visible;if(!visible)return;
        if(textPreview){
            const fontSize=textPreviewFontSize(s);
            cursor.style.width='max-content';cursor.style.height='auto';cursor.style.fontSize=`${fontSize}px`;cursor.style.color=value(s,'mark-color').value;
            cursor.style.transform=`translate(${s.pan.x+point.x*s.zoom}px,${s.pan.y+point.y*s.zoom}px) translate(-50%,-50%)`;
            if(!cursor.dataset.previewText){cursor.textContent='Aa';cursor.dataset.previewText='1';}
            cursor.style.backgroundImage='';s.brushCursorPreviewKey=null;return;
        }
        if(arrowPreview){
            const selected=layer(s),scale=selected?.annotation?.type==='arrow'?Math.hypot(selected.transform[0],selected.transform[1]):1;
            const stroke=Number(value(s,'mark-size').value)*Math.min(s.doc.width,s.doc.height)/100*s.zoom*scale;
            const width=Math.max(120,stroke*10),height=Math.max(42,stroke*5),key=[width,height,stroke].join(':');
            cursor.style.width=`${width}px`;cursor.style.height=`${height}px`;
            cursor.style.transform=`translate(${s.pan.x+point.x*s.zoom-width/2}px,${s.pan.y+point.y*s.zoom-height/2}px)`;
            if(cursor.dataset.previewArrow!==key){const c=make(Math.ceil(width*devicePixelRatio),Math.ceil(height*devicePixelRatio)),ctx=c.getContext('2d');ctx.scale(devicePixelRatio,devicePixelRatio);window.ImageLayerWorkspace.drawMark(ctx,{type:'arrow',autoAppearance:1,color:'#090909',size:stroke,opacity:1,start:{x:stroke,y:height/2},end:{x:width-stroke,y:height/2}},width,height);cursor.replaceChildren(c);cursor.dataset.previewArrow=key;}
            cursor.style.backgroundImage='';s.brushCursorPreviewKey=null;return;
        }
        if(rectanglePreview){
            const selected=layer(s),scale=selected?.annotation?.type==='rect'?Math.hypot(selected.transform[0],selected.transform[1]):1;
            const stroke=Number(value(s,'shape-width').value)*Math.min(s.doc.width,s.doc.height)/100*s.zoom*scale;
            const width=s.rectanglePreviewSize?.width||Math.max(112,stroke*3),height=s.rectanglePreviewSize?.height||Math.max(76,stroke*3),color=value(s,'shape-stroke').value,key=[width,height,stroke,color].join(':');
            cursor.style.width=`${width}px`;cursor.style.height=`${height}px`;
            cursor.style.transform=`translate(${s.pan.x+point.x*s.zoom-width/2}px,${s.pan.y+point.y*s.zoom-height/2}px)`;
            if(cursor.dataset.previewRectangle!==key){cursor.innerHTML=`<svg viewBox="0 0 ${width} ${height}" aria-hidden="true"><rect x="${stroke/2}" y="${stroke/2}" width="${width-stroke}" height="${height-stroke}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linejoin="round"/></svg>`;cursor.dataset.previewRectangle=key;}
            cursor.style.backgroundImage='';s.brushCursorPreviewKey=null;return;
        }
        const selected=layer(s),selectedBadge=annotationTools(s)?selected?.annotation?.type==='number':Boolean(selected?.annotation?.markerNumber),badge=numberPreview?smartParameter(s,'size'):null,scale=numberPreview&&selectedBadge?Math.hypot(selected.transform[0],selected.transform[1]):1;
        const diameter=(numberPreview?referenceBrushPixels(badge?.value||10,s.doc.width,s.doc.height)*scale:brushSizePixels(s))*s.zoom,size=`${diameter}px`;
        if(cursor.style.width!==size||cursor.style.height!==size){cursor.style.width=size;cursor.style.height=size;}
        cursor.style.transform=`translate(${s.pan.x+point.x*s.zoom-diameter/2}px,${s.pan.y+point.y*s.zoom-diameter/2}px)`;
        if(numberPreview){
            const number=String(selectedBadge&&selected.annotation.markerNumber||s.workspace?.nextMarkerNumber()||1);
            const badgePixels=referenceBrushPixels(badge?.value||10,s.doc.width,s.doc.height),border=Math.max(.5,badgePixels*.07)/badgePixels*60,key=`${number}:${border}`;
            if(cursor.dataset.previewNumber!==key){cursor.innerHTML=`<svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="30" fill="#090909" stroke="#fff" stroke-width="${border}"/><text x="30" y="31.5" text-anchor="middle" dominant-baseline="middle" fill="#fff" stroke="none" font-family="Arial,sans-serif" font-size="31.8" font-weight="800">${number}</text></svg>`;cursor.dataset.previewNumber=key;}
            cursor.style.backgroundImage='';s.brushCursorPreviewKey=null;return;
        }
        const actualBrush=annotationTools(s)&&s.tool==='brush',adjusting=actualBrush||s.drag?.type==='adjust'||s.brushSizePreview,hardness=Number(value(s,'hardness').value),opacity=isSmartEraser(s)?1:annotationTools(s)&&s.tool==='brush'?(s.workspace?.getReferenceOpacity?.()??45)/100:Number(value(s,'brush-opacity').value)/100,color=annotationTools(s)&&s.tool==='brush'?value(s,'paint-color').value:'#ef4444',rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)),key=adjusting?`${hardness}:${opacity}:${color}`:'';
        if(s.brushCursorPreviewKey!==key){
            s.brushCursorPreviewKey=key;
            // Match the paint stamp's smoothstep falloff without reading or repainting image pixels.
            // Red is a temporary coverage overlay, also visible for black/white masks and erasers.
            const stops=[];
            if(adjusting)for(let i=0;i<=16;i++){const q=1-i/16,alpha=(actualBrush||s.options.referenceMode?1:.45)*opacity*q*q*(3-2*q);stops.push(`rgba(${rgb.join(',')},${alpha}) ${hardness+(100-hardness)*i/16}%`);}
            cursor.style.backgroundImage=adjusting?`radial-gradient(circle closest-side,${stops.join(',')})`:'';
        }
    }
    function showBrushSizePreview(s){
        if(!['brush','eraser'].includes(s.tool)&&!(s.tool==='number'&&annotationTools(s))&&!(['markRect','arrow','text'].includes(s.tool)&&annotationTools(s)))return;clearTimeout(s.brushSizePreviewTimer);const r=s.canvas.getBoundingClientRect();
        let center={x:r.left+r.width/2,y:r.top+r.height/2};
        if(['markRect','text'].includes(s.tool)){
            const text=s.tool==='text';
            const selected=layer(s),scale=selected?.annotation?.type==='rect'?Math.hypot(selected.transform[0],selected.transform[1]):1;
            const stroke=Number(value(s,'shape-width').value)*Math.min(s.doc.width,s.doc.height)/100*s.zoom*scale;
            let width=Math.max(112,stroke*3),height=Math.max(76,stroke*3);
            if(text){
                const fontSize=textPreviewFontSize(s),ctx=s.textPreviewContext||(s.textPreviewContext=make(1,1).getContext('2d'));
                ctx.font=`600 ${fontSize}px system-ui,sans-serif`;width=ctx.measureText('Aa').width;height=fontSize*1.22;
            }
            const popup=s.dialog.querySelector('.image-smart-edit-color-panel:popover-open,.image-smart-edit-param-slider:popover-open')?.getBoundingClientRect();
            if(popup&&center.x+width/2>popup.left&&center.x-width/2<popup.right&&center.y+height/2>popup.top&&center.y-height/2<popup.bottom){
                const areas=[{left:r.left,right:popup.left-4,top:r.top,bottom:r.bottom},{left:popup.right+4,right:r.right,top:r.top,bottom:r.bottom},{left:r.left,right:r.right,top:r.top,bottom:popup.top-4},{left:r.left,right:r.right,top:popup.bottom+4,bottom:r.bottom}];
                const choices=areas.filter(a=>a.right-a.left>=(text?width:Math.max(48,stroke*2+4))&&a.bottom-a.top>=(text?height:Math.max(32,stroke*2+4))).map(a=>{
                    const w=Math.min(width,a.right-a.left),h=Math.min(height,a.bottom-a.top);
                    const x=Math.max(a.left+w/2,Math.min(a.right-w/2,center.x)),y=Math.max(a.top+h/2,Math.min(a.bottom-h/2,center.y));
                    return {x,y,width:w,height:h,distance:(x-center.x)**2+(y-center.y)**2};
                }).sort((a,b)=>a.distance-b.distance);
                if(choices.length){center=choices[0];width=center.width;height=center.height;}
            }
            if(!text)s.rectanglePreviewSize={width,height};
        }
        s.brushSizePreviewPoint=world(s,{clientX:center.x,clientY:center.y});s.brushSizePreview=true;brushCursor(s);
    }
    function hideBrushSizePreview(s,delay=350){clearTimeout(s.brushSizePreviewTimer);s.brushSizePreviewTimer=setTimeout(()=>{s.brushSizePreview=false;brushCursor(s);},delay);}
    function swapColors(s){if(s.target==='mask')s.maskForeground=s.maskForeground==='#000000'?'#ffffff':'#000000';else{const a=value(s,'paint-color'),b=value(s,'background-color');[a.value,b.value]=[b.value,a.value];rememberBrush(s);}refresh(s);}
    function status(s,message,error=false){if(message)s.options.onStatus?.(message,error);if(s.options.referenceMode&&message)s.options.onReferenceStatus?.(message);value(s,'status').textContent=message;value(s,'status').classList.toggle('is-error',error);}
    function resource(s,canvas){const key=`memory:${id()}`;s.assets.set(key,canvas);return key;}
    function snapshot(s){return clone(s.doc);}
    function trimResources(s){
        const refs=docs=>new Set(docs.flatMap(d=>d.layers.flatMap(l=>[l.source,l.mask,l.gradientBase]).filter(Boolean)));
        const bytes=keys=>{const seen=new Set();let total=0;for(const key of keys){const c=s.assets.get(key);if(c&&!seen.has(c)){seen.add(c);total+=(c.width||c.naturalWidth)*(c.height||c.naturalHeight)*4;}}return total;};
        const budget=bytes(refs([s.doc]))+128*1024*1024;
        while(s.undo.length>1&&(s.undo.length>80||bytes(refs([s.doc,...s.undo,...s.redo]))>budget)){s.undo.shift();}
        if(s.thumbnails){const ids=new Set(s.doc.layers.flatMap(l=>[`${l.id}:image`,`${l.id}:mask`]));for(const key of s.thumbnails.keys())if(!ids.has(key))s.thumbnails.delete(key);}
        const keep=refs([s.doc,...s.undo,...s.redo,...(s.smartDrawing?.retainedDocuments()||[])]);for(const [key,c] of s.assets)if(!keep.has(key)){window.LocalEditBrush.disposeAlpha(c);s.gpuMasks?.delete(c);s.assets.delete(key);}
        const currentMasks=new Set(s.doc.layers.map(l=>`${l.mask}:${l.feather}`));for(const key of s.alpha.keys())if(!currentMasks.has(key))s.alpha.delete(key);if(s.alphaDirty)for(const key of s.alphaDirty.keys())if(!currentMasks.has(key))s.alphaDirty.delete(key);
    }
    function record(s,before,refreshView=true,historyKey){if(JSON.stringify(before)===JSON.stringify(s.doc))return;s.undo.push(before);s.redo=[];s.dirty=true;s.workspace?.syncReferenceLayout();trimResources(s);s.options.onReferenceRecord?.(s,before,historyKey);s.options.onReferenceChange?.();if(refreshView)refresh(s);}
    function change(s,fn,historyKey){if(s.busy)return;s.workspace?.finishStyleEdit();finishTransform(s);const before=snapshot(s);try{fn();M.validate(s.doc);record(s,before,true,historyKey);}catch(error){s.doc=before;refresh(s);throw error;}}
    function maskCanvas(s,l){if(annotationTools(s))return null;if(l.mask)return s.assets.get(l.mask);const c=make(l.width,l.height);const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);c.ileSolidWhite=true;l.mask=resource(s,c);l.maskTransform=[...l.transform];return c;}
    function editableMask(s,l,seedPreview=false){
        l.gradient=null;l.gradientBase=null;const old=maskCanvas(s,l),c=seedPreview?make(old.width,old.height):copy(old);
        if(seedPreview){const ctx=c.getContext('2d',{willReadFrequently:true});if(old.ileSolidWhite){ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);}else ctx.drawImage(old,0,0);}
        const key=`${l.mask}:${l.feather}`,job=s.alphaJob?.key===key&&!s.alphaJob.invalid?s.alphaJob:null,dirty=unionBounds(s.alphaDirty?.get(key),job?.dirty),preview=seedPreview?(s.alpha.get(key)||(old.ileSolidWhite?copy(old):null)):null;
        // Carry unfinished regions to the new raw-mask snapshot instead of
        // forcing a large synchronous filter between consecutive strokes.
        if(job)job.invalid=true;s.alpha.delete(key);s.alphaDirty?.delete(key);window.LocalEditBrush.disposeAlpha(old);s.gpuMasks?.delete(old);l.mask=resource(s,c);
        if(preview){const next=`${l.mask}:${l.feather}`;s.alpha.set(next,preview);if(dirty){s.alphaDirty||=new Map();s.alphaDirty.set(next,dirty);}}return c;
    }
    function maskDirty(s,l,bounds){
        const key=`${l.mask}:${l.feather}`;if(!s.alpha.has(key))return;
        s.alphaDirty||=new Map();const old=s.alphaDirty.get(key);s.alphaDirty.set(key,old?{left:Math.min(old.left,bounds.left),top:Math.min(old.top,bounds.top),right:Math.max(old.right,bounds.right),bottom:Math.max(old.bottom,bounds.bottom)}:bounds);
    }
    function alphaRegion(source,dirty,sigma){
        const padding=window.LocalEditMaskTools.featherPadding(sigma),expand=(b,p)=>({left:Math.max(0,Math.floor(b.left-p)),top:Math.max(0,Math.floor(b.top-p)),right:Math.min(source.width,Math.ceil(b.right+p)),bottom:Math.min(source.height,Math.ceil(b.bottom+p))}),out=expand(dirty,padding),input=expand(out,padding),w=input.right-input.left,h=input.bottom-input.top;
        return w>0&&h>0&&out.right>out.left&&out.bottom>out.top?{out,input,w,h}:null;
    }
    function uploadAlpha(output,region,pixels,work){
        const {w,h,out,input}=region,patch=work.patch||(work.patch=make(1,1));if(patch.width<w||patch.height<h){patch.width=Math.ceil(w/64)*64;patch.height=Math.ceil(h/64)*64;}patch.getContext('2d').putImageData(pixels,0,0);const ctx=output.getContext('2d');ctx.save();ctx.beginPath();ctx.rect(out.left,out.top,out.right-out.left,out.bottom-out.top);ctx.clip();ctx.globalCompositeOperation='copy';ctx.drawImage(patch,out.left-input.left,out.top-input.top,out.right-out.left,out.bottom-out.top,out.left,out.top,out.right-out.left,out.bottom-out.top);ctx.restore();
    }
    function updateAlphaRegion(source,output,dirty,sigma,workspace){
        const region=alphaRegion(source,dirty,sigma);if(!region)return;const {input,w,h}=region,work=workspace||(output.ileAlphaWorkspace||(output.ileAlphaWorkspace={})),pixels=source.getContext('2d').getImageData(input.left,input.top,w,h);
        window.LocalEditMaskTools.featherPixels(pixels.data,w,h,sigma,work);uploadAlpha(output,region,pixels,work);
    }
    function unionBounds(a,b){return !a?b:!b?a:{left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)};}
    function queueAlpha(s,l,key,cached,dirty){
        if(s.alphaWorkerFailed)return false;if(s.alphaJob)return true;
        s.alphaWorker??=window.LocalEditMaskTools.createFeatherWorker();if(!s.alphaWorker){s.alphaWorkerFailed=true;return false;}
        const source=s.assets.get(l.mask),region=alphaRegion(source,dirty,l.feather);if(!region){s.alphaDirty.delete(key);return true;}const {input,w,h}=region,pixels=source.getContext('2d').getImageData(input.left,input.top,w,h),job={key,cached,dirty,invalid:false};s.alphaJob=job;s.alphaDirty.delete(key);
        s.alphaWorker.run(pixels.data,w,h,l.feather).then(data=>{if(!s.closed&&!job.invalid&&s.alpha.get(key)===cached)uploadAlpha(cached,region,new ImageData(data,w,h),s.alphaWorkspace||(s.alphaWorkspace={}));}).catch(()=>{if(s.closed)return;s.alphaWorkerFailed=true;s.alphaWorker?.dispose();s.alphaWorker=null;if(!job.invalid&&s.alpha.get(key)===cached)s.alphaDirty.set(key,unionBounds(s.alphaDirty.get(key),dirty));}).finally(()=>{if(s.alphaJob===job)s.alphaJob=null;if(!s.closed)render(s);});return true;
    }
    function alpha(s,l,interactive=false){
        if(!l.mask)return null;const key=`${l.mask}:${l.feather}`;if(s.alpha.has(key)){
            const cached=s.alpha.get(key),job=s.alphaJob;let dirty=s.alphaDirty?.get(key);
            // Export and history operations synchronously flush the latest raw mask;
            // a late worker reply must never overwrite the authoritative result.
            if(!interactive&&job?.key===key&&!job.invalid){dirty=unionBounds(dirty,job.dirty);job.invalid=true;}
            if(dirty){if(interactive&&l.feather>=64&&l.width*l.height>=1000000&&queueAlpha(s,l,key,cached,dirty))return cached;updateAlphaRegion(s.assets.get(l.mask),cached,dirty,l.feather,s.alphaWorkspace||(s.alphaWorkspace={}));s.alphaDirty.delete(key);}return cached;
        }
        const c=s.assets.get(l.mask);if(c.ileSolidWhite)return c;
        if(!l.feather){
            s.gpuMasks||=new Set();s.gpuMasks.delete(c);s.gpuMasks.add(c);while(s.gpuMasks.size>4){const old=s.gpuMasks.values().next().value;window.LocalEditBrush.disposeAlpha(old);s.gpuMasks.delete(old);}
            const gpu=window.LocalEditBrush.maskAlphaPreview(c);if(gpu){if(s.drag?.mask===c)return gpu;const cached=make(c.width,c.height);cached.getContext('2d').drawImage(gpu,0,0);s.alpha.set(key,cached);return cached;}
        }
        const out=make(c.width,c.height),ctx=out.getContext('2d'),pixels=c.getContext('2d').getImageData(0,0,c.width,c.height),values=new Uint8Array(c.width*c.height);
        for(let i=0;i<values.length;i++)values[i]=pixels.data[i*4];
        const softened=window.LocalEditMaskTools.feather(values,c.width,c.height,l.feather);
        for(let i=0;i<values.length;i++){pixels.data[i*4]=pixels.data[i*4+1]=pixels.data[i*4+2]=255;pixels.data[i*4+3]=softened[i];}
        ctx.putImageData(pixels,0,0);s.alpha.set(key,out);return out;
    }
    const isLayoutLayer=l=>l?.annotation?.purpose==='layout-target'&&l.annotation.type==='rect';
    const regionEditor=s=>s.options.referenceMode||window.ImageAnnotationTools?.isOriginalRegionEditor?.(s.options);
    const isRegionFrame=(s,l)=>isLayoutLayer(l)||Boolean(l?.annotation?.type==='rect'&&l.annotation.markerNumber&&l.annotation.geometry&&regionEditor(s)&&!s.doc.referenceLayout);
    const regionSelectionTool=s=>regionEditor(s)&&['move','layoutRect','markRect'].includes(s.tool);
    const layoutCanvasBounds=doc=>doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height};
    function layoutBounds(doc,l){
        if(l?.annotation?.type!=='rect')return null;
        const g=l.annotation.geometry||{x:0,y:0,width:l.width,height:l.height},m=l.transform||M.identity(),points=[[g.x,g.y],[g.x+g.width,g.y],[g.x+g.width,g.y+g.height],[g.x,g.y+g.height]].map(([x,y])=>M.point(m,x,y));
        const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
        return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
    }
    function layoutVisibleBounds(doc,l){const r=layoutBounds(doc,l);if(!r)return null;const b=layoutCanvasBounds(doc),x=Math.max(r.x,b.x),y=Math.max(r.y,b.y),right=Math.min(r.x+r.width,b.x+b.width),bottom=Math.min(r.y+r.height,b.y+b.height);return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;}
    const layoutHandles=r=>[{x:r.x,y:r.y},{x:r.x+r.width/2,y:r.y},{x:r.x+r.width,y:r.y},{x:r.x+r.width,y:r.y+r.height/2},{x:r.x+r.width,y:r.y+r.height},{x:r.x+r.width/2,y:r.y+r.height},{x:r.x,y:r.y+r.height},{x:r.x,y:r.y+r.height/2}];
    const layoutHandleNames=['nw','n','ne','e','se','s','sw','w'];
    function layoutResize(doc,l,handle,start,end){
        const r=layoutBounds(doc,l),bounds=layoutCanvasBounds(doc),name=typeof handle==='number'?layoutHandleNames[handle]:handle,min=Math.max(1,Math.min(8,bounds.width,bounds.height));
        if(!r||!name)return r;
        let left=r.x,top=r.y,right=r.x+r.width,bottom=r.y+r.height;
        const dx=end.x-start.x,dy=end.y-start.y;
        if(name.includes('w'))left=Math.max(bounds.x,Math.min(right-min,left+dx));
        if(name.includes('e'))right=Math.min(bounds.x+bounds.width,Math.max(left+min,right+dx));
        if(name.includes('n'))top=Math.max(bounds.y,Math.min(bottom-min,top+dy));
        if(name.includes('s'))bottom=Math.min(bounds.y+bounds.height,Math.max(top+min,bottom+dy));
        return {x:left,y:top,width:right-left,height:bottom-top};
    }
    function layoutHandleAt(s,p){
        if(!regionSelectionTool(s)||s.crop)return -1;
        const r=layoutGroupBounds(s);if(!r)return -1;
        return layoutHandles(r).findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<=9/s.zoom);
    }
    function setLayoutGeometry(s,l,r,rebuild=true){
        const pad=Math.ceil((l.annotation.strokeWidth??l.annotation.size)/2)+2;
        l.width=Math.max(1,Math.ceil(r.width+pad*2));l.height=Math.max(1,Math.ceil(r.height+pad*2));
        l.annotation.geometry={x:pad,y:pad,width:r.width,height:r.height};l.annotation.anchor={x:pad,y:pad};
        l.transform=[1,0,0,1,r.x-pad,r.y-pad];l.maskTransform=[...l.transform];
        if(rebuild){const c=make(l.width,l.height);window.ImageLayerWorkspace.drawMark(c.getContext('2d'),l.annotation,l.width,l.height);l.source=resource(s,c);}
    }
    function transformRegion(s,l,base,from,to,preview=false){
        if(isLayoutLayer(l)){setLayoutGeometry(s,l,to,!preview);return;}
        // Work in image coordinates so cropped rectangles keep their off-canvas pixels,
        // and existing transforms, anchor positions and linked masks survive edits.
        const sx=to.width/from.width,sy=to.height/from.height;
        const delta=[sx,0,0,sy,to.x-from.x*sx,to.y-from.y*sy];
        applyDelta(s,l,delta,base);
    }
    function selectedLayoutLayers(s){
        const ids=s.layoutSelection===undefined?[s.doc.activeId]:s.layoutSelection;
        return s.doc.layers.filter(l=>ids.includes(l.id)&&isRegionFrame(s,l)&&l.visible&&!l.locked&&layoutVisibleBounds(s.doc,l));
    }
    function layoutGroupBounds(s,layers=selectedLayoutLayers(s)){
        const bounds=layers.map(l=>layoutVisibleBounds(s.doc,l)).filter(Boolean);if(!bounds.length)return null;
        const x=Math.min(...bounds.map(r=>r.x)),y=Math.min(...bounds.map(r=>r.y));
        return {x,y,width:Math.max(...bounds.map(r=>r.x+r.width))-x,height:Math.max(...bounds.map(r=>r.y+r.height))-y};
    }
    function selectLayoutElements(s,ids){
        s.workspace?.closeMarkerEditor();s.layoutSelection=[...new Set(ids)].filter(id=>s.doc.layers.some(l=>l.id===id&&isRegionFrame(s,l)&&l.visible&&!l.locked));
        s.doc.activeId=s.layoutSelection.at(-1)||s.doc.layers.find(l=>!isRegionFrame(s,l))?.id;s.target='image';
        refresh(s);s.options.onReferenceSelection?.(s.doc.activeId);
    }
    function beginLayoutGesture(s,p,event={}){
        if(!regionSelectionTool(s))return false;
        const toggle=event.ctrlKey||event.metaKey,add=toggle||event.shiftKey;
        const handle=add?-1:layoutHandleAt(s,p);
        if(s.tool==='markRect'&&handle<0&&!toggle)return false; // Shift draws a square, including inside another region.
        const found=handle>=0?layer(s):s.workspace?.referenceMarkerHit?.(p)||hit(s,p);
        if(!isRegionFrame(s,found)){
            const insideImage=p.x>=0&&p.y>=0&&p.x<s.doc.width&&p.y<s.doc.height;
            if(s.tool!=='move'||found?.kind==='annotation'||!s.doc.layers.some(l=>isRegionFrame(s,l))||insideImage&&!add)return false;
            s.workspace?.closeMarkerEditor();s.drag={type:'layout-marquee',start:p,last:p,initial:selectedLayoutLayers(s).map(l=>l.id),add,toggle};return true;
        }
        if(found.locked)return true;
        const selected=selectedLayoutLayers(s).map(l=>l.id);
        if(add){selectLayoutElements(s,toggle&&selected.includes(found.id)?selected.filter(id=>id!==found.id):[...selected,found.id]);return true;}
        if(!selected.includes(found.id))selectLayoutElements(s,[found.id]);else s.workspace?.closeMarkerEditor();
        const layers=selectedLayoutLayers(s),bounds=layoutGroupBounds(s,layers);if(!bounds)return true;
        const resizeBase={annotation:{purpose:'layout-target',type:'rect',geometry:{x:0,y:0,width:bounds.width,height:bounds.height}},transform:[1,0,0,1,bounds.x,bounds.y]};
        s.drag={type:'layout',start:p,clickedId:found.id,before:snapshot(s),bases:layers.map(l=>({id:l.id,layer:clone(l),bounds:layoutVisibleBounds(s.doc,l)})),resizeBase,bounds,handle};return true;
    }
    function moveLayoutSelection(s,dx,dy){
        const layers=selectedLayoutLayers(s),r=layoutGroupBounds(s,layers),b=layoutCanvasBounds(s.doc);if(!r)return false;
        dx=Math.max(b.x-r.x,Math.min(b.x+b.width-r.x-r.width,dx));dy=Math.max(b.y-r.y,Math.min(b.y+b.height-r.y-r.height,dy));
        change(s,()=>{for(const l of layers){const g=layoutVisibleBounds(s.doc,l);transformRegion(s,l,l,g,{...g,x:g.x+dx,y:g.y+dy});}});return true;
    }
    function removeLayoutSelection(s){
        if(s.busy||s.drag)return false;const ids=new Set(selectedLayoutLayers(s).map(l=>l.id));if(!ids.size)return false;
        s.workspace?.closeMarkerEditor();change(s,()=>{s.doc.layers=s.doc.layers.filter(l=>!ids.has(l.id));s.layoutSelection=[];s.doc.activeId=s.doc.layers.find(l=>!isRegionFrame(s,l))?.id;});s.options.onReferenceSelection?.(s.doc.activeId);return true;
    }
    function updateLayoutSelection(s,patch){
        if(s.busy||s.drag)return false;const layers=selectedLayoutLayers(s);if(!layers.length)return false;
        if(patch.elementType&&!['obj','text'].includes(patch.elementType))throw Error('布局元素类型无效');
        const nodes=patch.instructionDocument===undefined?null:window.PromptImageReferenceDocument.normalizeNodes(patch.instructionDocument);
        if(nodes&&layers.some(isLayoutLayer)&&new Set(nodes.filter(node=>node.type==='image_reference').map(node=>node.imageItemId)).size>1)throw Error('每个框只能引用一张图片');
        change(s,()=>{
            for(const layer of layers){
                if(patch.elementType&&isLayoutLayer(layer))layer.annotation.elementType=patch.elementType;
                if(nodes)setInstructionDocument(s,layer.annotation,nodes);
                else if(typeof patch.instruction==='string'){
                    layer.annotation.instruction=patch.instruction;
                    delete layer.annotation.instructionDocument;
                }
            }
        });
        return true;
    }
    function updateLayoutElement(s,layerId,patch={}){
        const l=s.doc.layers.find(item=>item.id===layerId);if(!isLayoutLayer(l)||s.busy||s.drag)return false;if(l.locked)throw Error('请先解锁当前布局框');
        change(s,()=>{
            for(const key of ['elementType','elementName','contentText'])if(Object.prototype.hasOwnProperty.call(patch,key)){if(key==='elementType'&&!['obj','text'].includes(patch[key]))throw Error('布局元素类型无效');l.annotation[key]=String(patch[key]??'');}
            if('originalText' in patch)l.annotation.originalText=patch.originalText;
            if('originalTextPosition' in patch)l.annotation.originalTextPosition=patch.originalTextPosition;
            if('selectedTargets' in patch)l.annotation.selectedTargets=patch.selectedTargets;
            if('regionRecognition' in patch)l.annotation.regionRecognition=patch.regionRecognition;
            if('editAction' in patch)l.annotation.editAction=patch.editAction;
            if(patch.geometry){const r=patch.geometry,b=layoutCanvasBounds(s.doc);if(!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.width<1||r.height<1||r.x<b.x||r.y<b.y||r.x+r.width>b.x+b.width||r.y+r.height>b.y+b.height)throw Error('布局框超出画布范围');setLayoutGeometry(s,l,r);}
            l.name=l.annotation.elementName.trim()||`布局框 ${l.annotation.markerNumber}`;
        },`layout:${layerId}:${Object.keys(patch).sort().join(',')}`);return true;
    }
    function duplicateLayoutElement(s,layerId){
        const l=s.doc.layers.find(item=>item.id===layerId);if(!isRegionFrame(s,l)||!l.visible||l.locked||s.busy||s.drag)return false;
        if(s.doc.layers.length>=32)throw Error('最多支持 32 个图层');let next;
        change(s,()=>{next={...clone(l),id:id(),locked:false};next.annotation.markerNumber=s.workspace.nextMarkerNumber();const r=layoutVisibleBounds(s.doc,next);if(!r)throw Error('当前布局框不在画布范围内');const b=layoutCanvasBounds(s.doc),offset=Math.min(20,Math.min(b.width,b.height)*.03);
            const x=Math.max(b.x,Math.min(b.x+b.width-r.width,r.x+offset)),y=Math.max(b.y,Math.min(b.y+b.height-r.height,r.y+offset));
            s.target='image';transformRegion(s,next,l,r,{...r,x,y});
            if(isLayoutLayer(next))next.name=next.annotation.elementName||`布局框 ${next.annotation.markerNumber}`;
            s.doc.layers.splice(s.doc.layers.indexOf(l)+1,0,next);s.doc.activeId=next.id;s.layoutSelection=[next.id];s.tool='move';});
        s.options.onReferenceSelection?.(next.id);s.workspace.openMarkerEditor(next.id);return next.id;
    }
    function removeLayoutElement(s,layerId){
        const l=s.doc.layers.find(item=>item.id===layerId);if(!isLayoutLayer(l)||s.busy||s.drag)return false;if(l.locked)throw Error('请先解锁当前布局框');
        s.workspace.closeMarkerEditor();change(s,()=>{const index=s.doc.layers.indexOf(l);s.doc.layers.splice(index,1);s.doc.activeId=s.doc.layers[Math.min(index,s.doc.layers.length-1)]?.id;});s.options.onReferenceSelection?.(s.doc.activeId);return true;
    }
    function drawLayoutLabels(s,ctx,view){
        if(!s.doc.referenceLayout)return;
        ctx.save();
        ctx.setTransform(...view);
        for(const layer of s.doc.layers){
            if(layer.visible&&isLayoutLayer(layer)&&!layer.mask){
                window.ImageLayerWorkspace.drawLayoutRegion(ctx,s.doc,layer,s.layoutImageLabels,'label');
            }
        }
        ctx.restore();
    }
    function drawLayer(s,l,ctx,view,opacity=true,interactive=false,scratch=s,layoutPart='all'){
        if(s.doc.referenceLayout&&isLayoutLayer(l)&&!l.mask){
            ctx.save();
            ctx.setTransform(...view);
            window.ImageLayerWorkspace.drawLayoutRegion(ctx,s.doc,l,s.layoutImageLabels,layoutPart);
            ctx.restore();
            return;
        }
        if(isLayoutLayer(l)&&!l.mask){ctx.save();ctx.setTransform(...M.multiply(view,l.transform));window.ImageLayerWorkspace.drawMark(ctx,l.annotation,l.width,l.height,opacity?l.opacity:1);ctx.restore();return;}
        const w=ctx.canvas.width,h=ctx.canvas.height,patch=scratch.patch||(scratch.patch=make(w,h));if(patch.width!==w||patch.height!==h){patch.width=w;patch.height=h;}
        const c=patch.getContext('2d');c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,w,h);c.globalCompositeOperation='source-over';c.setTransform(...M.multiply(view,l.transform));c.drawImage(s.assets.get(l.source),0,0,l.width,l.height);
        if(interactive&&s.drag?.headPreview&&l.id===s.doc.activeId)c.drawImage(s.drag.headPreview,s.drag.headX,s.drag.headY);
        if(l.mask){c.globalCompositeOperation='destination-in';const mask=alpha(s,l,interactive);
            // Render the whole mask viewport so pixels outside its bounds become transparent.
            const temp=scratch.maskPatch||(scratch.maskPatch=make(w,h));if(temp.width!==w||temp.height!==h){temp.width=w;temp.height=h;}
            const mc=temp.getContext('2d');mc.setTransform(1,0,0,1,0,0);mc.clearRect(0,0,w,h);mc.setTransform(...M.multiply(view,l.maskTransform));mc.drawImage(mask,0,0,l.width,l.height);
            c.setTransform(1,0,0,1,0,0);c.drawImage(temp,0,0);c.globalCompositeOperation='source-over';}
        ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=opacity?l.opacity:1;ctx.globalCompositeOperation=opacity&&l.blend!=='normal'?l.blend:'source-over';ctx.drawImage(patch,0,0);ctx.restore();
    }
    function corners(s,l){const m=s.target==='mask'?l.maskTransform:l.transform;return [[0,0],[l.width,0],[l.width,l.height],[0,l.height]].map(([x,y])=>M.point(m,x,y));}
    function transformControlsVisible(s){const l=layer(s);return Boolean(l&&(s.transforming||s.tool==='move'&&s.showTransformControls&&l.visible&&!l.locked));}
    function transformHit(s,p){
        const l=layer(s),m=s.target==='mask'?l.maskTransform:l.transform,points=M.transformPoints(m,l.width,l.height),handle=points.findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<=9/s.zoom),q=M.point(M.inverse(m),p.x,p.y);
        const outside=q.x<0||q.y<0||q.x>l.width||q.y>l.height,edge=M.point(m,Math.max(0,Math.min(l.width,q.x)),Math.max(0,Math.min(l.height,q.y)));
        // Passive controls only claim a narrow outer band so other layers remain clickable.
        return {handle,rotate:handle<0&&outside&&(Boolean(s.transforming)||Math.hypot(edge.x-p.x,edge.y-p.y)<=18/s.zoom),matrix:m};
    }
    const usesReferenceCropView=s=>s.options.referenceMode||s.options.cropOnly;
    function updateCursor(s){
        s.dialog.classList.toggle('is-space-panning',Boolean(s.space));
        let cursor=s.space?'grab':['brush','eraser'].includes(s.tool)?'none':['move','pan'].includes(s.tool)?'move':'crosshair';
        if(cursor==='none' && s.hover && (s.hover.x<0 || s.hover.y<0 || s.hover.x>=s.doc.width || s.hover.y>=s.doc.height)) cursor='default';
        if(!s.space&&s.hover){if(transformControlsVisible(s)){const hit=transformHit(s,s.hover),l=layer(s);if(s.drag?.type==='move'){hit.handle=s.drag.handle;hit.rotate=s.drag.rotate;}cursor=hit.handle>=0?M.resizeCursor(hit.matrix,l.width,l.height,hit.handle):hit.rotate?'url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8">'+window.ImageEditorPanel.getIconMarkup('reset')+'</svg>')+'") 12 12, crosshair':'move';}else cursor=s.gradientTool?.cursor(s.hover)||s.controls?.cursor(s.hover)||cursor;}
        if(!s.space&&s.options.referenceMode&&s.tool==='number'&&s.hover&&s.workspace?.referenceMarkerHit(s.hover))cursor='move';
        if(!s.space&&regionSelectionTool(s)&&s.hover){const handle=s.drag?.type==='layout'?s.drag.handle:layoutHandleAt(s,s.hover);if(handle>=0)cursor=['nwse-resize','ns-resize','nesw-resize','ew-resize','nwse-resize','ns-resize','nesw-resize','ew-resize'][handle];else if(s.tool!=='markRect'&&isRegionFrame(s,hit(s,s.hover)))cursor='move';}
        if(!s.space&&(s.tool==='eyedropper'||s.alt&&['brush','eraser','bucket'].includes(s.tool)))cursor='crosshair';
        if(!s.space&&annotationTools(s)&&s.tool==='text')cursor=s.drag?.type==='move'||s.hover&&s.workspace?.textHit(s.hover)?'move':'text';
        if(s.drag?.type==='pan')cursor=s.space||usesReferenceCropView(s)?'grabbing':'move';
        if(s.canvas.style.cursor!==cursor)s.canvas.style.cursor=cursor;brushCursor(s);
    }
    function fillReferenceExtension(ctx,crop,width,height){
        ctx.fillStyle='#ff0000';
        for(const rect of window.CropInteraction.expansionRects(crop,{x:0,y:0,width,height}))ctx.fillRect(...rect);
    }
    function syncZoomLabel(s){const button=s.dialog.querySelector('[data-action=actual]');if(!button)return;const percent=Math.max(0,Number(s.zoom||0)*100),amount=percent>=10?Math.round(percent):Number(percent.toFixed(percent>=1?1:2)),label=`${amount}%`;if(button.textContent!==label)button.textContent=label;button.setAttribute('aria-label',`当前缩放 ${label}；点击恢复 100%`);button.title=`当前缩放 ${label} · 点击恢复 100% (Ctrl/⌘+1)`;}
    function render(s,immediate=false){
        syncCanvasSource(s);syncZoomLabel(s);brushLabels(s);brushCursor(s);
        if(s.closed)return;
        if(immediate===true){
            if(s.renderFrame)cancelAnimationFrame(s.renderFrame);
            paintViewport(s);
        }else if(!s.renderFrame){
            s.renderFrame=requestAnimationFrame(()=>paintViewport(s));
        }
    }
    function paintViewport(s){
        s.renderFrame=0;
        if(s.closed)return;
        s.stage.classList.toggle('canvas-workspace-surface',Boolean(s.options.referenceMode&&(s.doc.referenceLayout||s.doc.layers.some(isLayoutLayer))));
        const rect=stageSize(s),dpr=window.devicePixelRatio||1,w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));if(s.canvas.width!==w||s.canvas.height!==h){s.canvas.width=w;s.canvas.height=h;}
        const brushViewport=s.brushCursor.parentElement;
        const brushTool=s.tool==='brush'||s.tool==='eraser';
        brushViewport.classList.toggle('is-bounded',brushTool);
        if(brushTool){
            // The DOM preview shares the canvas's document-to-stage transform in CSS pixels.
            const right=s.pan.x+s.doc.width*s.zoom, bottom=s.pan.y+s.doc.height*s.zoom;
            brushViewport.style.clipPath=`inset(${Math.max(0,s.pan.y)}px ${Math.max(0,rect.width-right)}px ${Math.max(0,rect.height-bottom)}px ${Math.max(0,s.pan.x)}px)`;
        }
        const ctx=s.canvas.getContext('2d'),v=[s.zoom*dpr,0,0,s.zoom*dpr,s.pan.x*dpr,s.pan.y*dpr];ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,w,h);s.fusion?.drawSurface(ctx,v);
        ctx.save();ctx.setTransform(...v);ctx.beginPath();
        const crop=s.crop||(s.options.referenceMode?s.doc.referenceCrop:null);
        const left=Math.min(0,crop?.x??0),top=Math.min(0,crop?.y??0);
        const width=Math.max(s.doc.width,crop?crop.x+crop.width:0)-left;
        const height=Math.max(s.doc.height,crop?crop.y+crop.height:0)-top;
        if(s.options.previewRadius>0){
            const radius=Math.min(s.options.previewRadius/s.zoom,Math.min(width,height)*.08);
            ctx.roundRect(left,top,width,height,radius);
        }else ctx.rect(left,top,width,height);
        ctx.clip();
        const background=s.options.referenceMode?s.doc.canvasBackground:crop?s.cropBackground:s.doc.canvasBackground;if(background&&!s.options.sourceOnCanvas){ctx.fillStyle=background;ctx.fillRect(crop?.x||0,crop?.y||0,crop?.width||s.doc.width,crop?.height||s.doc.height);}
        if(usesReferenceCropView(s)&&crop)fillReferenceExtension(ctx,crop,s.doc.width,s.doc.height);
        const guidance=s.options.referenceMode?s.options.getCanvasBackground?.():null;
        let guidanceDrawn=false;
        const drawGuidance=()=>{if(guidanceDrawn||!guidance?.image||guidance.hidden)return;guidanceDrawn=true;const image=guidance.image,scale=Math.min(s.doc.width/image.naturalWidth,s.doc.height/image.naturalHeight),width=image.naturalWidth*scale,height=image.naturalHeight*scale;ctx.save();ctx.setTransform(...v);ctx.globalAlpha=guidance.opacity;ctx.drawImage(image,(s.doc.width-width)/2,(s.doc.height-height)/2,width,height);ctx.restore();};
        if(s.doc.referenceLayout)s.layoutImageLabels=window.PromptImageReferenceDocument.buildReferenceLabelMap(s.options.getReferenceItems?.()||[]);
        for(const l of s.doc.layers){if(s.options.sourceOnCanvas&&l.kind!=='annotation')continue;if(l.kind==='annotation')drawGuidance();if(l.visible&&l.id!==s.smartTextLayerId&&!(l.annotation?.type==='number'&&l.annotation.markerNumber))drawLayer(s,l,ctx,v,true,true,s,'outline');}
        drawGuidance();
        drawLayoutLabels(s,ctx,v);
        s.workspace?.draw(ctx,v);ctx.restore();
        if(s.options.referenceMode && s.doc.referenceLayout){
            // Editor chrome uses screen pixels so zoom never changes the outline thickness.
            const x=Math.round(s.pan.x), y=Math.round(s.pan.y);
            const right=Math.round(s.pan.x+s.doc.width*s.zoom), bottom=Math.round(s.pan.y+s.doc.height*s.zoom);
            ctx.save();
            ctx.setTransform(dpr,0,0,dpr,0,0);
            ctx.lineWidth=1;
            ctx.strokeStyle='#000';
            ctx.setLineDash([]);
            ctx.strokeRect(x+.5,y+.5,Math.max(0,right-x-1),Math.max(0,bottom-y-1));
            ctx.restore();
        }
        const l=layer(s);ctx.setTransform(...v);
        ctx.lineWidth=1/s.zoom;ctx.strokeStyle='#fff';ctx.setLineDash([]);s.fusion?.drawBoundary(ctx);
        if(s.selection){window.LocalEditMaskTools.selectionPath(ctx,s.selection,s.doc.width,s.doc.height);ctx.stroke();ctx.strokeStyle='#111';ctx.setLineDash([4/s.zoom,4/s.zoom]);ctx.stroke();ctx.setLineDash([]);}
        if(transformControlsVisible(s)){const m=s.target==='mask'?l.maskTransform:l.transform,pts=M.transformPoints(m,l.width,l.height);ctx.beginPath();[0,2,4,6].forEach((i,n)=>n?ctx.lineTo(pts[i].x,pts[i].y):ctx.moveTo(pts[i].x,pts[i].y));ctx.closePath();ctx.strokeStyle='#2563eb';ctx.stroke();for(const p of pts){ctx.fillStyle='#fff';ctx.fillRect(p.x-4/s.zoom,p.y-4/s.zoom,8/s.zoom,8/s.zoom);ctx.strokeRect(p.x-4/s.zoom,p.y-4/s.zoom,8/s.zoom,8/s.zoom);}}
        if(regionSelectionTool(s)&&!s.crop){
            const selected=selectedLayoutLayers(s),r=layoutGroupBounds(s,selected);
            if(r){ctx.save();ctx.strokeStyle='#6366f1';ctx.lineWidth=1/s.zoom;
                for(const item of selected){const box=layoutVisibleBounds(s.doc,item);ctx.fillStyle='rgba(99,102,241,.07)';ctx.fillRect(box.x,box.y,box.width,box.height);}
                if(selected.length>1){ctx.setLineDash([4/s.zoom,3/s.zoom]);ctx.strokeRect(r.x,r.y,r.width,r.height);ctx.setLineDash([]);}
                for(const p of layoutHandles(r)){ctx.fillStyle='#fff';ctx.fillRect(p.x-4/s.zoom,p.y-4/s.zoom,8/s.zoom,8/s.zoom);ctx.strokeRect(p.x-4/s.zoom,p.y-4/s.zoom,8/s.zoom,8/s.zoom);}ctx.restore();}
            if(s.drag?.type==='layout-marquee'){const {start,last}=s.drag;ctx.save();ctx.strokeStyle='#2563eb';ctx.fillStyle='rgba(37,99,235,.12)';ctx.lineWidth=1/s.zoom;ctx.fillRect(start.x,start.y,last.x-start.x,last.y-start.y);ctx.strokeRect(start.x,start.y,last.x-start.x,last.y-start.y);ctx.restore();}
        }

        if(annotationTools(s)&&['move','text'].includes(s.tool))window.ImageAnnotationTools.drawSelection(s,ctx,layer(s));
        s.gradientTool?.draw(ctx);

        if(usesReferenceCropView(s)&&(s.crop||s.doc.referenceCrop)){const c=s.crop||s.doc.referenceCrop;ctx.save();ctx.beginPath();ctx.rect(0,0,s.doc.width,s.doc.height);ctx.clip();ctx.fillStyle='rgba(0,0,0,.6)';ctx.beginPath();ctx.rect(0,0,s.doc.width,s.doc.height);ctx.rect(c.x,c.y,c.width,c.height);ctx.fill('evenodd');ctx.restore();if(!s.crop){ctx.save();ctx.strokeStyle='#fff';ctx.setLineDash([5/s.zoom,5/s.zoom]);ctx.strokeRect(c.x,c.y,c.width,c.height);ctx.restore();}}
        s.controls?.draw(ctx);ctx.setTransform(1,0,0,1,0,0);s.workspace?.renderMarkers();
    }
    function thumbnail(s,l,target){
        if(target==='image'&&l.annotation?.type==='number'&&l.annotation.markerNumber){const badge=make(40,40),ctx=badge.getContext('2d'),entry=M.markerEntries(s.doc).find(item=>item.layer.id===l.id);ctx.beginPath();ctx.arc(20,20,17,0,Math.PI*2);ctx.fillStyle='#090909';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.stroke();ctx.fillStyle='#fff';ctx.font='700 18px Arial,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(entry?.number||l.annotation.markerNumber),20,21);return badge;}
        s.thumbnails||=new Map();const key=`${l.id}:${target}`,ref=target==='image'?l.source:l.mask,img=s.assets.get(ref),cached=s.thumbnails.get(key);
        if(cached&&cached.ref===ref&&cached.img===img&&cached.width===l.width&&cached.height===l.height)return cached.canvas;
        const canvas=make(40,40),scale=Math.min(40/l.width,40/l.height);canvas.getContext('2d').drawImage(img,(40-l.width*scale)/2,(40-l.height*scale)/2,l.width*scale,l.height*scale);s.thumbnails.set(key,{ref,img,width:l.width,height:l.height,canvas});return canvas;
    }
    function refresh(s){
        if(s.closed)return;s.workspace?.syncReferenceLayout();if(s.options.referenceMode)s.dialog.dataset.referenceTool=s.tool;
        s.dialog.querySelector('[data-action=confirm]').disabled=s.busy;s.dialog.querySelector('[data-action=close]').disabled=s.busy;
        const current=layer(s),list=value(s,'layers');if(!s.keepLayerRows){list.replaceChildren();
        for(const l of [...s.doc.layers].reverse()){
            const row=document.createElement('div');row.className='ile-layer'+(l.id===s.doc.activeId?' is-active':'');row.setAttribute('role','listitem');row.dataset.id=l.id;
            const eye=document.createElement('button');eye.className='ile-eye';eye.innerHTML=l.visible?icon('eye'):'';eye.title=l.visible?'隐藏图层':'显示图层';eye.setAttribute('aria-label',`${l.name} ${eye.title}`);eye.onclick=()=>change(s,()=>{l.visible=!l.visible;});row.append(eye);
            for(const target of ['image','mask']){
                if(target==='mask'&&!l.mask)continue;const b=document.createElement('button');b.className='ile-thumb';b.title=target==='image'?'选择图层图片':'选择图层蒙版';b.setAttribute('aria-label',`${l.name} ${b.title}`);b.setAttribute('aria-pressed',String(l===current&&s.target===target));
                b.append(thumbnail(s,l,target));b.dataset.layerTarget=target;b.onclick=()=>select(s,l.id,target);if(target==='image')b.ondblclick=()=>s.workspace?.editText(l);row.append(b);
                if(target==='image'&&l.mask){const link=document.createElement('button');link.className='ile-link';link.innerHTML=l.linked?icon('link'):'';link.title=l.linked?'解除图片与蒙版链接':'链接图片与蒙版';link.setAttribute('aria-label',`${l.name} ${link.title}`);link.onclick=()=>{if(l.locked)return status(s,'请先解锁图层');change(s,()=>{l.linked=!l.linked;});};row.append(link);}
            }
            const name=document.createElement('button');name.className='ile-layer-name';name.textContent=l.name;name.onclick=()=>select(s,l.id,'image');name.ondblclick=()=>{if(!s.workspace?.editText(l))rename(s,l);};row.append(name);
            {const lock=document.createElement('button');lock.className='ile-lock';lock.innerHTML=icon('lock');lock.title=l.locked?'解锁图层':'锁定图层';lock.setAttribute('aria-label',`${l.name} ${lock.title}`);lock.setAttribute('aria-pressed',String(l.locked));lock.onclick=()=>change(s,()=>{l.locked=!l.locked;});row.append(lock);}
            row.draggable=!l.locked;row.addEventListener('dragstart',e=>{s.reorderId=l.id;e.dataTransfer.setData('text/plain',l.id);});row.addEventListener('dragover',e=>e.preventDefault());row.addEventListener('drop',e=>{e.preventDefault();if(!s.reorderId)return;change(s,()=>{const from=s.doc.layers.findIndex(x=>x.id===s.reorderId),to=s.doc.layers.indexOf(l);if(from>=0&&from!==to){const [moving]=s.doc.layers.splice(from,1);s.doc.layers.splice(to,0,moving);}s.reorderId=null;});});list.append(row);
        }
        }else{for(const row of list.children){row.classList.toggle('is-active',row.dataset.id===current?.id);for(const b of row.querySelectorAll('[data-layer-target]'))b.setAttribute('aria-pressed',String(row.dataset.id===current?.id&&b.dataset.layerTarget===s.target));}}
        if(current){value(s,'opacity').value=Math.round(current.opacity*100);value(s,'blend').value=current.blend;value(s,'feather').value=current.feather;value(s,'target').textContent=`${current.name} · ${s.target==='mask'?'蒙版':'图片'}${current.locked?'（已锁定）':''}`;}
        s.dialog.querySelectorAll('[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===(s.smartEraseActive && s.tool==='brush'?'eraser':s.tool))));
        value(s,'bucket-options').hidden=s.tool!=='bucket';
        value(s,'sample-options').hidden=s.tool!=='eyedropper';value(s,'sample-layers').disabled=s.target==='mask';value(s,'sample-layers').querySelector('[value=all]').textContent=s.target==='mask'?'当前蒙版':'所有可见图层';value(s,'sample-layers').querySelector('[value=current]').textContent=s.target==='mask'?'当前蒙版':'当前图层';
        value(s,'mask-actions').hidden=s.target!=='mask';for(const b of value(s,'mask-actions').querySelectorAll('button'))b.disabled=s.busy||Boolean(s.drag)||Boolean(current?.locked)||!current;
        const foreground=s.maskForeground||'#ffffff';value(s,'fill-foreground-swatch').style.backgroundColor=foreground;value(s,'fill-background-swatch').style.backgroundColor=foreground==='#ffffff'?'#000000':'#ffffff';
        value(s,'mask-options').hidden=s.target!=='mask'||!['move','brush','eraser','gradient'].includes(s.tool);value(s,'brush-options').hidden=!['brush','eraser'].includes(s.tool);value(s,'selection-options').hidden=!s.selection;value(s,'gradient-options').hidden=s.tool!=='gradient';
        const history=s.options.onReferenceHistoryState?.();s.dialog.querySelector('[data-action=undo]').disabled=s.busy||!(history?.undo??s.undo.length);s.dialog.querySelector('[data-action=redo]').disabled=s.busy||!(history?.redo??s.redo.length);
        const brush=['brush','eraser'].includes(s.tool),mask=s.target==='mask';value(s,'paint-colors').hidden=!brush&&!['bucket','eyedropper'].includes(s.tool);value(s,'paint-colors').classList.toggle('is-inactive',s.tool==='eraser'&&!mask);value(s,'paint-colors').inert=s.tool==='eraser'&&!mask;value(s,'image-color').hidden=mask;value(s,'mask-colors').hidden=!mask;value(s,'brush-feather-options').hidden=!brush||mask;
        value(s,'brush-style').hidden=s.tool!=='brush'||mask;for(const b of s.dialog.querySelectorAll('[data-brush-style-value]')){b.setAttribute('aria-pressed',String(b.dataset.brushStyleValue===(s.brushStyle||'plain')));b.disabled=s.busy||Boolean(s.drag);}
        value(s,'paint-targets').hidden=!brush||annotationTools(s);for(const b of s.dialog.querySelectorAll('[data-paint-target]')){b.setAttribute('aria-pressed',String(b.dataset.paintTarget===s.target));b.disabled=s.busy||Boolean(s.drag)||!current||(b.dataset.paintTarget==='mask'&&!current.mask);}
        for(const color of ['black','white'])s.dialog.querySelector(`[data-action=mask-${color}]`).setAttribute('aria-pressed',String((s.maskForeground||'#ffffff')===(color==='black'?'#000000':'#ffffff')));
        value(s,'auto').closest('label').hidden=s.tool!=='move';value(s,'paint-purpose').textContent=mask?(s.tool==='eraser'?`蒙版 · ${(s.maskForeground||'#ffffff')==='#ffffff'?'黑色隐藏':'白色显示'}`:'蒙版 · 黑藏白显'):(s.tool==='eraser'?'图片 · 擦除到透明':'图片 · 独立画笔图层');
        s.workspace?.refresh();s.gradientTool?.refresh();s.controls?.refresh();s.fusion?.refresh();if(annotationTools(s))window.ImageAnnotationTools.refresh(s);updateCursor(s);render(s);if(s.options.referenceMode)s.options.onReferenceRefresh?.(s);
    }
    function rename(s,l){
        select(s,l.id,'image');const row=Array.from(value(s,'layers').children).find(r=>r.dataset.id===l.id),name=row.querySelector('.ile-layer-name'),input=document.createElement('input');input.className='ile-layer-rename';input.maxLength=80;input.value=l.name;input.setAttribute('aria-label','图层名称');row.draggable=false;name.replaceWith(input);let done=false;
        input.onblur=()=>{if(done)return;done=true;change(s,()=>{l.name=input.value.trim()||l.name;});refresh(s);};input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur();}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();done=true;refresh(s);s.canvas.focus();}};input.focus();input.select();
    }
    function select(s,key,target){if(s.busy)return;s.workspace?.finishStyleEdit();finishTransform(s);s.doc.activeId=key;if(regionEditor(s))s.layoutSelection=isRegionFrame(s,layer(s))?[key]:[];s.target=target;s.workspace?.toolChanged();s.keepLayerRows=true;refresh(s);s.keepLayerRows=false;s.canvas.focus({preventScroll:true});if(s.options.referenceMode)s.options.onReferenceSelection?.(key);}
    function setTool(s,tool){if(s.options.cropOnly&&tool!=='crop')return;if(s.options.toolProfile==='fusion'&&!['move','pan'].includes(tool))return;if(annotationTools(s)&&!window.ImageAnnotationTools.toolAllowed(s.options,tool))return;s.smartDrawing?.commit();s.workspace?.finishStyleEdit();finishTransform(s);const previous=s.tool;if(previous==='crop'&&tool!=='crop'&&!s.controls.endCrop(true))return;s.brushSizePreview=false;clearTimeout(s.brushSizePreviewTimer);s.smartEraseActive=tool==='eraser'&&s.eraserMode==='remove';s.tool=s.smartEraseActive?'brush':tool;if(s.smartEraseActive)s.target='image';if(annotationTools(s)&&tool==='move'){const popup=s.dialog.querySelector('.ile-marker-editor');if(popup&&!popup.hidden){popup.querySelector('[data-marker-confirm]').click();s.workspace.closeMarkerEditor();}}if(isSmartEraser(s))s.alt=false;s.controls?.toolChanged(previous);if(tool==='gradient'||tool==='bucket')s.target='mask';s.workspace?.toolChanged();refresh(s);s.canvas.focus({preventScroll:true});}
    function cropInsets(s){
        if(s.options.cropOnly)return {left:0,right:0,top:0,bottom:0};
        const r=s.stage.getBoundingClientRect(),toolbar=s.dialog.querySelector('.image-smart-edit-tools')?.getBoundingClientRect();
        return {left:18,right:18,top:Math.max(18,Math.min(r.height*.4,(toolbar?.bottom??r.top)-r.top+16)),bottom:26};
    }
    function syncCanvasSource(s){
        if(!s.canvasSourceGeometry)return;
        const base=s.doc.layers.filter(l=>l.kind!=='annotation');
        const unchanged=!s.crop&&!s.doc.canvasBackground&&base.length===1&&s.doc.width===s.canvasSourceGeometry.width&&s.doc.height===s.canvasSourceGeometry.height&&JSON.stringify(base[0].transform)==='[1,0,0,1,0,0]';
        if(s.options.sourceOnCanvas===unchanged)return;
        s.options.sourceOnCanvas=unchanged;
        s.dialog.classList.toggle('ile-canvas-source-overlay',unchanged);
        s.options.onCanvasSourceChange?.(unchanged);
    }
    function stageSize(s){
        // CSS entrance transforms must not change the editor's drawing coordinates.
        return {width:s.stage.clientWidth,height:s.stage.clientHeight};
    }
    function stopViewportMotion(s){
        if(s.fitFrame)cancelAnimationFrame(s.fitFrame);
        s.fitFrame=0;
        s.zoomTarget=null;
        if(s.layoutAnimations){
            for(const motion of s.layoutAnimations)motion.cancel();
            s.layoutAnimations=null;
        }
    }
    function fit(s,actual=false,animate=false){
        stopViewportMotion(s);
        const startZoom=s.zoom,startPan=s.pan;
        syncCanvasSource(s);
        const r=stageSize(s);
        if(s.options.sourceOnCanvas){
            s.zoom=Math.min(r.width/s.doc.width,r.height/s.doc.height);
            s.pan={x:(r.width-s.doc.width*s.zoom)/2,y:(r.height-s.doc.height*s.zoom)/2};
        }else if(s.fusion){
            const view=window.ImageCanvasSurface.fit({x:0,y:0,width:s.doc.width,height:s.doc.height},r);
            s.zoom=actual?1:view.zoom;s.pan=actual?{x:(r.width-s.doc.width)/2,y:(r.height-s.doc.height)/2}:view.pan;
        }else if(s.options.getFitInsets){
            const insets=s.options.getFitInsets(s);
            const rect=s.crop||{x:0,y:0,width:s.doc.width,height:s.doc.height};
            const view=window.CropInteraction.fit(rect,s.doc,r,{insets,minZoom:0});
            s.referenceFitZoom=view.zoom;
            s.referenceAutoFit=!actual;
            s.zoom=actual?1:view.zoom;
            s.pan=actual?{x:(r.width+insets.left-insets.right-rect.width)/2-rect.x,
                y:(r.height+insets.top-insets.bottom-rect.height)/2-rect.y}:view.pan;
        }else if(s.options.cropOnly){
            const zoom=Math.min(Math.max(1,r.width-24)/s.doc.width,Math.max(1,r.height-24)/s.doc.height);
            s.referenceFitZoom=zoom;s.referenceAutoFit=!actual;s.zoom=actual?1:zoom;
            s.pan={x:(r.width-s.doc.width*s.zoom)/2,y:(r.height-s.doc.height*s.zoom)/2};
        }else if(s.crop){
            const view=window.CropInteraction.fit(s.crop,s.doc,r,{embedded:true,minZoom:0,insets:cropInsets(s)});
            s.referenceAutoFit=!actual;s.referenceFitZoom=view.zoom;
            s.zoom=actual?1:view.zoom;s.pan=actual?{x:r.width/2-(s.crop.x+s.crop.width/2),y:r.height/2-(s.crop.y+s.crop.height/2)}:view.pan;
        }else if(s.options.referenceMode){
            s.referenceAutoFit=!actual;
            const c=s.crop||s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height};
            const insets=s.options.beforeReferenceMount?cropInsets(s):undefined;
            const view=window.CropInteraction.fit(c,s.doc,r,{insets,embedded:true});
            s.referenceFitZoom=view.zoom;
            s.zoom=actual?1:view.zoom;
            s.pan=actual?{x:(r.width-c.width)/2-c.x,y:(r.height-c.height)/2-c.y}:view.pan;
        }else{
            const c=s.crop,x=c?Math.min(0,c.x):0,y=c?Math.min(0,c.y):0,w=c?Math.max(s.doc.width,c.x+c.width)-x:s.doc.width,h=c?Math.max(s.doc.height,c.y+c.height)-y:s.doc.height;
            s.zoom=actual?1:Math.max(.001,Math.min((r.width-48)/w,(r.height-48)/h));s.pan={x:(r.width-w*s.zoom)/2-x*s.zoom,y:(r.height-h*s.zoom)/2-y*s.zoom};
        }
        presentViewport(s,startZoom,startPan,animate && (s.options.getFitInsets || s.options.animateReferenceViewport));
    }
    function presentViewport(s,startZoom,startPan,animate){
        if(animate && (s.zoom!==startZoom||s.pan.x!==startPan.x||s.pan.y!==startPan.y) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
            const zoom=s.zoom,pan=s.pan,started=performance.now();
            s.zoomTarget=zoom;
            const tick=now=>{
                if(s.closed)return;
                const t=Math.max(0,Math.min(1,(now-started)/220)),remaining=(1-t)**3;
                s.zoom=zoom+(startZoom-zoom)*remaining;
                s.pan={x:pan.x+(startPan.x-pan.x)*remaining,y:pan.y+(startPan.y-pan.y)*remaining};
                s.fitFrame=t<1?requestAnimationFrame(tick):0;
                if(!s.fitFrame)s.zoomTarget=null;
                s.controls?.rebaseCropGesture();
                render(s);
                s.options.onReferenceViewportChange?.(s);
            };
            tick(started);
            return;
        }
        render(s);
        s.options.onReferenceViewportChange?.(s);
    }
    function zoomReferenceViewport(s,factor,{clientX,clientY}={}){
        if(!s||s.closed||s.busy||(s.options.cropOnly&&s.drag))return false;
        const requested=s.zoomTarget??s.zoom,startPan=s.pan;
        const previous=s.zoom,min=s.crop?Math.min(.01,s.referenceFitZoom||.01):Math.max(.01,s.referenceFitZoom||.01),next=Math.max(min,Math.min(32,requested*factor));
        if(Math.abs(next-requested)<.0001)return false;
        stopViewportMotion(s);
        const r=s.canvas.getBoundingClientRect();
        const insets=(!Number.isFinite(clientX)||!Number.isFinite(clientY))&&s.options.getFitInsets?.(s);
        const x=Number.isFinite(clientX)?clientX-r.left:(r.width+(insets?.left||0)-(insets?.right||0))/2;
        const y=Number.isFinite(clientY)?clientY-r.top:(r.height+(insets?.top||0)-(insets?.bottom||0))/2;
        const worldX=(x-s.pan.x)/previous,worldY=(y-s.pan.y)/previous;
        if(!s.options.getFitInsets&&!s.crop&&Math.abs(next-min)<.0001){fit(s,false,true);return true;}
        s.referenceAutoFit=false;
        s.zoom=next;s.pan={x:x-worldX*next,y:y-worldY*next};
        s.controls?.rebaseCropGesture();
        presentViewport(s,previous,startPan,s.options.animateReferenceViewport);
        return true;
    }
    function fitReferenceViewport(s,animate=false){if(!s||s.closed||s.busy)return false;fit(s,false,animate);return true;}
    function setReferenceSpacePan(s,pressed){if(!s||s.closed||!s.options.referenceMode||s.busy)return false;s.space=pressed;if(!pressed){const pending=s.referencePendingSpace;s.referencePendingSpace=null;if(pending?.input.isConnected&&pending.input.value!==pending.value)pending.input.dispatchEvent(new Event('input',{bubbles:true}));}updateCursor(s);return true;}
    function world(s,e){const r=s.canvas.getBoundingClientRect();if(s.fusion)return window.ImageCanvasSurface.point(e,r,s);return {x:(e.clientX-r.left-s.pan.x)/s.zoom,y:(e.clientY-r.top-s.pan.y)/s.zoom};}
    function hit(s,p){
        for(const l of [...s.doc.layers].reverse()){
            if(!l.visible||!l.opacity||s.options.referenceMode&&l.kind!=='annotation')continue;if(isLayoutLayer(l)){const r=layoutBounds(s.doc,l),b=layoutCanvasBounds(s.doc);if(p.x>=Math.max(r.x,b.x)&&p.y>=Math.max(r.y,b.y)&&p.x<=Math.min(r.x+r.width,b.x+b.width)&&p.y<=Math.min(r.y+r.height,b.y+b.height))return l;continue;}if(s.options.referenceMode&&s.doc.referenceCrop&&l.annotation?.markerNumber){const located=s.doc.referenceMarkerLayout?.markers.find(mark=>mark.id===l.id);if(!located)continue;if(Math.hypot(p.x-located.x,p.y-located.y)<=located.size/2)return l;}if(s.options.referenceMode&&l.annotation?.type==='number'){const a=l.annotation,center=M.point(l.transform,a.anchor.x,a.anchor.y);if(Math.hypot(p.x-center.x,p.y-center.y)<=M.markerBadgeSize(s.doc,a)*Math.hypot(l.transform[0],l.transform[1])/2)return l;}const q=M.point(M.inverse(l.transform),p.x,p.y);
            if(annotationTools(s)&&(['move','text','eraser'].includes(s.tool)||s.tool==='markRect'&&isRegionFrame(s,l))){
                if(l.locked||l.kind!=='annotation')continue;
                const a=l.annotation,scale=Math.hypot(l.transform[0],l.transform[1]),tolerance=5/(s.zoom*scale);
                if(a?.type==='number'&&Math.hypot(q.x-a.anchor.x,q.y-a.anchor.y)<=M.markerBadgeSize(s.doc,a)/2)return l;
                if(a?.type==='text'&&q.x>=0&&q.y>=0&&q.x<l.width&&q.y<l.height)return l;
                if(a?.type==='rect'){const g=a.geometry||{x:0,y:0,width:l.width,height:l.height};if(q.x>=g.x&&q.y>=g.y&&q.x<=g.x+g.width&&q.y<=g.y+g.height)return l;}
                if(a?.type==='arrow'){const dx=a.end.x-a.start.x,dy=a.end.y-a.start.y,length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,((q.x-a.start.x)*dx+(q.y-a.start.y)*dy)/length)):0;if(Math.hypot(q.x-a.start.x-t*dx,q.y-a.start.y-t*dy)<=a.size/2+tolerance)return l;}
            }
            if(q.x<0||q.y<0||q.x>=l.width||q.y>=l.height)continue;
            const c=s.hit||(s.hit=make(1,1)),ctx=c.getContext('2d',{willReadFrequently:true});ctx.clearRect(0,0,1,1);const img=s.assets.get(l.source);ctx.drawImage(img,q.x*img.width/l.width,q.y*img.height/l.height,1,1,0,0,1,1);if(ctx.getImageData(0,0,1,1).data[3]<8)continue;
            if(l.mask){const mp=M.point(M.inverse(l.maskTransform),p.x,p.y);if(mp.x<0||mp.y<0||mp.x>=l.width||mp.y>=l.height)continue;if(s.assets.get(l.mask).getContext('2d').getImageData(Math.floor(mp.x),Math.floor(mp.y),1,1).data[0]<8)continue;}
            return l;
        }return null;
    }
    function applyDelta(s,l,delta,base){
        if(s.target==='mask'){l.maskTransform=M.multiply(delta,base.maskTransform);if(l.linked)l.transform=M.multiply(delta,base.transform);}
        else{l.transform=M.multiply(delta,base.transform);if(l.linked)l.maskTransform=M.multiply(delta,base.maskTransform);}
    }
    function syncTransformNumbers(s){const l=layer(s),m=s.target==='mask'?l.maskTransform:l.transform,c=M.point(m,l.width/2,l.height/2);value(s,'x').value=+c.x.toFixed(2);value(s,'y').value=+c.y.toFixed(2);value(s,'scale').value=+(Math.hypot(m[0],m[1])*100).toFixed(2);value(s,'angle').value=+(Math.atan2(m[1],m[0])*180/Math.PI).toFixed(2);}
    function beginTransform(s){s.workspace?.finishStyleEdit();if(s.crop&&!s.controls.endCrop(true))return;const l=layer(s);if(!l||l.locked)return status(s,'请先解锁当前图层');if(s.transforming)return;s.transforming={before:snapshot(s),base:clone(l)};s.tool='move';s.transformLinked??=true;syncTransformNumbers(s);s.dialog.querySelector('.ile-transform').hidden=false;refresh(s);s.canvas.focus();}
    function finishTransform(s,cancel=false){s.controls?.finishOpacity();if(!s.transforming)return;const before=s.transforming.before;s.transforming=null;if(cancel)s.doc=before;else record(s,before);s.dialog.querySelector('.ile-transform').hidden=true;refresh(s);}
    function transformNumbers(s){if(!s.transforming)return;const l=layer(s),base=s.transforming.base,m=s.target==='mask'?base.maskTransform:base.transform,center=M.point(m,l.width/2,l.height/2),scale=Number(value(s,'scale').value)/100,angle=Number(value(s,'angle').value)*Math.PI/180,x=Number(value(s,'x').value),y=Number(value(s,'y').value);if(![scale,angle,x,y].every(Number.isFinite)||scale<.01||scale>100)return;const delta=M.multiply([1,0,0,1,x-center.x,y-center.y],M.around(center.x,center.y,scale/Math.hypot(m[0],m[1]),angle-Math.atan2(m[1],m[0])));applyDelta(s,l,delta,base);render(s);}
    function duplicate(s){
        const l=layer(s);if(!l)return;if(s.doc.layers.length>=32)return status(s,'最多支持 32 个图层',true);
        change(s,()=>{const next={...clone(l),id:id(),name:`${l.name} 副本`,locked:false};
            if(next.annotation?.markerNumber)next.annotation.markerNumber=Math.max(0,...s.doc.layers.map(item=>Number(item.annotation?.markerNumber)||0))+1;
            if(s.selection){const sel=s.selection,w=s.doc.width,h=s.doc.height,c=make(w,h),ctx=c.getContext('2d');drawLayer(s,l,ctx,M.identity(),false);window.ImageLayerControls.constrain(s,c);
                const pad=Math.ceil((sel.feather||0)*3),left=sel.inverse?0:Math.max(0,Math.floor(sel.x*w)-pad),top=sel.inverse?0:Math.max(0,Math.floor(sel.y*h)-pad),width=sel.inverse?w:Math.min(w-left,Math.ceil((sel.x+sel.width)*w)+pad-left),height=sel.inverse?h:Math.min(h-top,Math.ceil((sel.y+sel.height)*h)+pad-top);
                if(width<1||height<1)throw Error('选区没有可复制的内容');const crop=make(width,height);crop.getContext('2d').drawImage(c,left,top,width,height,0,0,width,height);
                const pixels=crop.getContext('2d').getImageData(0,0,width,height).data;if(!pixels.some((v,i)=>i%4===3&&v>0))throw Error('选区内当前图层没有可复制的内容');
                Object.assign(next,{gradient:null,gradientBase:null,annotation:null,width,height,source:resource(s,crop),mask:null,feather:0,transform:[1,0,0,1,left,top],maskTransform:[1,0,0,1,left,top]});maskCanvas(s,next);
            }
            s.doc.layers.splice(s.doc.layers.indexOf(l)+1,0,next);s.doc.activeId=next.id;s.selection=null;s.target='image';s.tool='move';});
    }
    function editMask(s,operation){const l=layer(s);if(!l||l.locked)return status(s,'请先解锁当前图层');change(s,()=>{const c=editableMask(s,l),ctx=c.getContext('2d'),soft=window.ImageLayerControls.selectionEdit(s,c,l.maskTransform);ctx.save();if(s.selection&&!s.selection.feather){ctx.setTransform(...M.inverse(l.maskTransform));window.LocalEditMaskTools.clip(ctx,s.selection,s.doc.width,s.doc.height);ctx.setTransform(1,0,0,1,0,0);}if(operation==='invert')ctx.globalCompositeOperation='difference';ctx.fillStyle=operation==='white'||operation==='invert'?'#fff':'#000';ctx.fillRect(0,0,c.width,c.height);ctx.restore();if(soft)l.mask=resource(s,soft.apply(c));s.target='mask';});}
    async function bucketFill(s,p){
        const l=layer(s);if(s.busy||s.drag||s.target!=='mask'||!l||!l.mask)return;if(l.locked)return status(s,'请先解锁当前图层');
        const local=M.point(M.inverse(l.maskTransform),p.x,p.y),x=Math.floor(local.x),y=Math.floor(local.y);if(x<0||y<0||x>=l.width||y>=l.height)return;
        finishTransform(s);const mask=s.assets.get(l.mask),pixels=mask.getContext('2d').getImageData(0,0,l.width,l.height);let selection;
        if(s.selection){const c=make(l.width,l.height),ctx=c.getContext('2d',{willReadFrequently:true});ctx.setTransform(...M.inverse(l.maskTransform));ctx.drawImage(window.ImageLayerControls.coverage(s),0,0);selection=ctx.getImageData(0,0,l.width,l.height).data;c.width=c.height=1;}
        const iterator=window.LocalEditMaskTools.bucketMask(pixels.data,l.width,l.height,{x,y,selection,value:(s.maskForeground||'#ffffff')==='#ffffff',opacity:Number(value(s,'bucket-opacity').value)/100,tolerance:Number(value(s,'bucket-tolerance').value),antialias:value(s,'bucket-antialias').checked,contiguous:value(s,'bucket-contiguous').checked});
        const job={cancelled:false};s.bucketJob=job;s.busy=true;refresh(s);
        try{
            let result,deadline=performance.now()+8;
            do{result=iterator.next();if(!result.done&&performance.now()>=deadline){await new Promise(resolve=>setTimeout(resolve,0));if(s.closed||job.cancelled)return;deadline=performance.now()+8;}}while(!result.done);
            if(s.closed||job.cancelled||!result.value)return;s.busy=false;
            change(s,()=>{const c=editableMask(s,l,true);c.getContext('2d').putImageData(pixels,0,0);maskDirty(s,l,result.value);});
        }catch(error){if(!s.closed)status(s,error.message,true);}finally{if(s.bucketJob===job)s.bucketJob=null;s.busy=false;if(!s.closed)refresh(s);}
    }
    function sampleColor(s,p,background=false){
        if(p.x<0||p.y<0||p.x>=s.doc.width||p.y>=s.doc.height)return;
        const size=Number(value(s,'sample-size').value)||1,left=Math.max(0,Math.floor(p.x)-Math.floor(size/2)),top=Math.max(0,Math.floor(p.y)-Math.floor(size/2)),w=Math.min(s.doc.width,Math.floor(p.x)+Math.floor(size/2)+1)-left,h=Math.min(s.doc.height,Math.floor(p.y)+Math.floor(size/2)+1)-top,c=s.sampleCanvas||(s.sampleCanvas=make(w,h));
        if(c.width!==w||c.height!==h){c.width=w;c.height=h;}const ctx=c.getContext('2d',{willReadFrequently:true});ctx.clearRect(0,0,w,h);const current=layer(s),view=[1,0,0,1,-left,-top];
        if(s.target==='mask'){
            if(!current?.mask)return;ctx.save();ctx.setTransform(...M.multiply(view,current.maskTransform));ctx.drawImage(s.assets.get(current.mask),0,0);ctx.restore();
        }else{
            const all=value(s,'sample-layers').value!=='current',layers=all?s.doc.layers:[current];if(all&&s.doc.canvasBackground){ctx.fillStyle=s.doc.canvasBackground;ctx.fillRect(0,0,w,h);}
            s.sampleScratch||={};for(const l of layers)if(l?.visible&&l.opacity)drawLayer(s,l,ctx,view,true,true,s.sampleScratch);
        }
        const pixels=ctx.getImageData(0,0,w,h).data,total=[0,0,0];let weight=0;for(let i=0;i<pixels.length;i+=4){const a=pixels[i+3];weight+=a;for(let n=0;n<3;n++)total[n]+=pixels[i+n]*a;}if(!weight)return;
        const rgb=total.map(v=>Math.round(v/weight));
        if(s.target==='mask'){const white=rgb[0]>=128;s.maskForeground=(background?!white:white)?'#ffffff':'#000000';for(const color of ['black','white'])s.dialog.querySelector(`[data-action=mask-${color}]`).setAttribute('aria-pressed',String((s.maskForeground==='#000000')===(color==='black')));value(s,'fill-foreground-swatch').style.backgroundColor=s.maskForeground;value(s,'fill-background-swatch').style.backgroundColor=s.maskForeground==='#ffffff'?'#000000':'#ffffff';}
        else{const color='#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');value(s,background?'background-color':'paint-color').value=color;if(!background&&value(s,'mark-color'))value(s,'mark-color').value=color;}
        brushLabels(s);brushCursor(s);
    }
    function fillTarget(s,operation){
        const foreground=s.target==='mask'?(s.maskForeground||'#ffffff'):value(s,'paint-color').value,background=s.target==='mask'?(foreground==='#ffffff'?'#000000':'#ffffff'):value(s,'background-color').value;
        const color=operation==='foreground'?foreground:operation==='background'?background:'#000000';
        if(s.target==='mask')return editMask(s,color==='#ffffff'?'white':'black');
        const l=layer(s);if(!l||l.locked)return status(s,'请先解锁当前图层');
        change(s,()=>{const c=make(l.width,l.height),ctx=c.getContext('2d');ctx.drawImage(s.assets.get(l.source),0,0,l.width,l.height);const soft=window.ImageLayerControls.selectionEdit(s,c,l.transform);ctx.save();if(s.selection&&!s.selection.feather){ctx.setTransform(...M.inverse(l.transform));window.LocalEditMaskTools.clip(ctx,s.selection,s.doc.width,s.doc.height);ctx.setTransform(1,0,0,1,0,0);}if(operation==='transparent')ctx.clearRect(0,0,c.width,c.height);else{ctx.fillStyle=color;ctx.fillRect(0,0,c.width,c.height);}ctx.restore();l.source=resource(s,soft?soft.apply(c):c);l.annotation=null;});
    }
    async function save(s){
        s.workspace?.finishStyleEdit();if(s.busy)return false;if(s.crop&&!s.controls.endCrop(true))return false;if(!s.edit.id){try{return await s.workspace.saveProject();}catch(error){status(s,error.message,true);return false;}}finishTransform(s);s.busy=true;status(s,'正在保存图层与蒙版…');s.dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=true);
        try{s.workspace?.syncGeneration();const doc=clone(s.doc),refs=new Map(),persisted=JSON.parse(s.edit.geometry_json).layerDocument;
            const allowed=new Set([s.edit.base_url,s.edit.generated_url,s.edit.mask_url,s.edit.auto_mask_url,...(persisted?.layers||[]).flatMap(l=>[l.source,l.mask,l.gradientBase])]);
            for(const l of doc.layers)for(const key of ['source','mask','gradientBase'])if(l[key]&&!allowed.has(l[key])){const ref=l[key];if(!refs.has(ref)){const source=s.assets.get(ref),c=source instanceof HTMLCanvasElement?source:make(l.width,l.height);if(c!==source)c.getContext('2d').drawImage(source,0,0,l.width,l.height);refs.set(ref,c.toDataURL('image/png'));}l[key]=refs.get(ref);}M.validate(doc);
            const body=JSON.stringify({revision:s.edit.revision,layerDocument:doc});if(new Blob([body]).size>60*1024*1024)throw Error('本次图层数据超过保存上限，请减少图层后重试；当前编辑仍保留');
            const response=await fetch(`/api/local-edits/${encodeURIComponent(s.edit.id)}/mask`,{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},body}),result=await response.json();if(!response.ok||!result.success)throw Error(result.error||'保存失败');
            s.edit.revision=result.revision;s.edit.result_url=result.resultImage;s.edit.geometry_json=JSON.stringify({...JSON.parse(s.edit.geometry_json),layerDocument:result.layerDocument});
            // Keep in-session resource IDs and undo history; authorize persisted URLs on the next reopen.
            for(let i=0;i<s.doc.layers.length;i++)for(const key of ['source','mask','gradientBase']){const ref=result.layerDocument.layers[i][key];if(ref)s.assets.set(ref,s.assets.get(s.doc.layers[i][key]));}
            s.dirty=false;s.saved=true;status(s,'图层已保存，可再次打开继续编辑');window.dispatchEvent(new CustomEvent('local-edit-saved',{detail:{imageId:s.edit.image_id,projectId:s.edit.project_id,url:result.resultImage}}));Promise.resolve(window.refreshLocalEditResult?.({imageId:s.edit.image_id,projectId:s.edit.project_id,url:result.resultImage})).catch(()=>{});return true;
        }catch(error){status(s,error.message,true);return false;}finally{s.busy=false;s.dialog.querySelectorAll('button,input,select').forEach(el=>el.disabled=false);refresh(s);}
    }
    async function confirm(s){
        if(s.inputResult?.viewing){
            s.busy=true;refresh(s);
            try{
                const [dataUrl,meta]=await s.inputResult.read();
                const result=await s.options.onApply(dataUrl,meta);
                if(result===false||result?.success===false)throw Error(result?.error||'编辑结果未能返回原位置，请重试');
                s.dirty=false;s.saved=true;
            }finally{s.busy=false;refresh(s);}
            return close(s,{reason:'saved'});
        }
        if(!s.edit.id&&s.options.onApply){
            s.smartTextSession?.finish(true);if(s.smartTextSession)return false;s.smartDrawing?.commit();s.workspace?.finishStyleEdit();if(s.crop&&!s.options.cropOnly&&!s.controls.endCrop(true))return false;finishTransform(s);
            const prompt=s.options.inputSlot||s.options.toolProfile==='manual-edit'?'':s.workspace.promptText();if(prompt.length>4000)throw Error('标记说明与补充要求合计不能超过 4000 字');
            s.workspace.syncGeneration();const coordinatesOnly=s.options.cropOnly&&s.options.cropCoordinatesOnly;
            const c=coordinatesOnly?s.doc:s.workspace.composite();
            const preserveDocument=s.options.toolProfile!=='manual-edit'||s.options.cropOnly&&!coordinatesOnly;
            const doc=preserveDocument?s.workspace.serialize():null;
            const meta=doc?{cropState:{layerDocument:doc,imageWidth:doc.width,imageHeight:doc.height},cropSourceDataUrl:s.edit.base_url,prompt,unchanged:false}:{width:c.width,height:c.height,unchanged:!s.dirty&&!s.controls.hasCropChange?.()};
            if (s.options.cropOnly) {
                const rect=s.controls.cropOutput();
                if (rect) meta.referenceCrop={x:rect.x/s.doc.width,y:rect.y/s.doc.height,width:rect.width/s.doc.width,height:rect.height/s.doc.height,background:rect.background};
                meta.aiRepair=s.cropRepairToggle?.checked === true;
                const blurStrength=s.cropBlur?.getStrength();
                if (blurStrength!==undefined) {
                    meta.blurStrength=blurStrength;
                    if(meta.cropState)meta.cropState.blurStrength=blurStrength;
                }
                if (s.options.regionUpscale) {
                    if (!rect) return false;
                    const {x,y,width,height}=rect;
                    meta.pixelRegion={x,y,width,height,sourceWidth:s.doc.width,sourceHeight:s.doc.height};
                }
            }
            if(new Blob([JSON.stringify(meta)]).size>60*1024*1024)throw Error('图层草稿超过 60 MiB，请减少图层后重试');
            s.busy=true;refresh(s);
            try{
                const raster=!coordinatesOnly&&meta.blurStrength!==undefined&&!meta.aiRepair
                    ? window.PhotoBlurPreview.applyToCanvas(c,meta.blurStrength) : c;
                const result=await s.options.onApply(coordinatesOnly?null:raster.toDataURL(s.options.outputMimeType || 'image/png'),meta);
                if(result===false||result?.success===false)throw Error(result?.error||'编辑结果未能返回原位置，请重试');
                s.dirty=false;s.saved=true;if(s.options.toolProfile==='manual-edit'){s.crop=null;s.cropDraft=null;s.cropDraftBackground=null;s.cropSession=null;}
            }
            finally{s.busy=false;if(!s.closed)refresh(s);}
        }else{if(!await save(s))return false;s.saved=true;}
        await close(s,{reason:'saved'});return true;
    }
    async function close(s){const {reason='programmatic'}=arguments[1]||{};if(s.options.referenceMode||s.busy||s.closed)return false;if(s.options.onBeforeClose&&await s.options.onBeforeClose(s,{reason})===false)return false;s.workspace?.finishStyleEdit();const dirty=!s.options.cropOnly&&(s.dirty||s.crop||s.controls?.hasCropChange?.()||s.options.hasPendingDraft&&!s.saved);
        if(!await window.DiscardChangesPolicy.request({reason,dirty,parent:s.dialog,title:'放弃本次修改？',message:'尚未保存的图层、蒙版和标记草稿将被放弃。',fallbackMessage:'放弃尚未保存的图层修改？'}))return false;
        if (s.closed) return false;
        s.closed=true;
        s.cropBlur?.close();
        if (s.options.cropOnly && s.dialog.open) {
            s.dialog.inert=true;
            s.dialog.classList.add('ile-crop-closing');
            const fade=s.dialog.getAnimations().find(animation=>animation.animationName==='ile-crop-fade-out');
            if (fade) await fade.finished.catch(()=>{});
        }
        disposeReference(s.markerReferenceEditor);
        s.smartTextSession?.finish(false);s.smartToolbarDestroy?.();s.smartViewDestroy?.();s.workspace?.recognition?.clear();s.unbindCanvasPointer?.();s.fusion?.destroy();clearTimeout(s.brushSizePreviewTimer);s.alphaWorker?.dispose();s.alphaWorker=null;s.alphaJob=null;s.controls?.destroy();s.resize.disconnect();window.removeEventListener('beforeunload',s.beforeUnload);window.removeEventListener('blur',s.onBlur);if(s.drag)pointerEnd(s,{pointerId:s.pointerId},true);s.lock?.dispose();for(const c of s.gpuMasks||[])window.LocalEditBrush.disposeAlpha(c);s.gpuMasks?.clear();for(const c of [s.canvas,s.patch,s.maskPatch,s.sampleCanvas,s.sampleScratch?.patch,s.sampleScratch?.maskPatch,s.selectionCoverage?.canvas,s.alphaWorkspace?.patch])if(c)c.width=c.height=1;s.patch=s.maskPatch=s.selectionCoverage=null;s.dialog.close?.();s.dialog.remove();s.assets.clear();s.alpha.clear();s.alphaDirty?.clear();s.thumbnails?.clear();s.alphaWorkspace=null;if(active===s)active=null;await s.options.onClose?.(s.saved,s.edit);
        return true;
    }
    function bind(s){
        s.stage.addEventListener('pointerdown',event=>{
            if(!s.options.referenceMode||!s.referencePendingSpace||event.button!==0||event.target.closest('.ile-marker-editor')||s.busy||s.drag)return;
            const pending=s.referencePendingSpace;s.referencePendingSpace=null;
            if(pending.input.isConnected&&pending.input.value!==pending.value){pending.input.value=pending.value;pending.input.setSelectionRange(pending.start,pending.end);pending.input.dispatchEvent(new Event('input',{bubbles:true}));}
            setReferenceSpacePan(s,true);event.preventDefault();event.stopImmediatePropagation();pointerDown(s,event);
        },true);

        s.dialog.addEventListener('keydown',e=>{if(e.key==='Alt'&&!e.target.closest('input,textarea,select,[contenteditable=true]')){s.alt=!isSmartEraser(s);updateCursor(s);}});
        s.dialog.addEventListener('keyup',e=>{if(e.key==='Alt'){s.alt=false;updateCursor(s);}});
        s.dialog.addEventListener('keydown',e=>{if(e.key==='Escape'&&s.bucketJob){e.preventDefault();e.stopImmediatePropagation();s.bucketJob.cancelled=true;}},true);
        const updateBrushFeather=()=>{const input=value(s,'brush-feather'),n=input.valueAsNumber;if(!Number.isFinite(n))return;const radius=brushSizePixels(s)/2;value(s,'hardness').value=100*(1-Math.max(0,Math.min(radius,n))/radius);rememberBrush(s);brushLabels(s);brushCursor(s);};
        s.dialog.addEventListener('input',e=>{if(s.busy)return;if(e.target.matches('[data-bucket-opacity]')){value(s,'bucket-opacity-output').textContent=e.target.value+'%';e.target.style.setProperty('--ile-range-progress',e.target.value+'%');}else if(e.target.matches('[data-brush-feather]'))updateBrushFeather();else if(e.target.matches('[data-size],[data-hardness],[data-brush-opacity],[data-brush-smoothing],[data-paint-color],[data-background-color]')){brushLabels(s);rememberBrush(s);if(e.target.matches('[data-size]')||annotationTools(s)&&e.target.matches('[data-brush-opacity]'))showBrushSizePreview(s);brushCursor(s);}});
        s.dialog.addEventListener('input',e=>{if(s.busy||!annotationTools(s)||s.tool!=='markRect')return;if(e.target.matches('[data-shape-width]'))showBrushSizePreview(s);else if(e.target.matches('[data-shape-stroke]')&&s.brushSizePreview)brushCursor(s);});
        s.dialog.addEventListener('input',e=>{if(s.busy||!annotationTools(s)||!['arrow','text'].includes(s.tool))return;if(e.target.matches('[data-mark-size]'))showBrushSizePreview(s);else if(s.tool==='text'&&e.target.matches('[data-mark-color]')&&s.brushSizePreview)brushCursor(s);});
        for(const previewInput of [value(s,'size'),...(annotationTools(s)?[value(s,'brush-opacity'),value(s,'shape-width'),value(s,'mark-size')]:[])]){previewInput.addEventListener('pointerdown',()=>{s.brushSizePointerDown=true;showBrushSizePreview(s);});previewInput.addEventListener('pointerup',()=>{s.brushSizePointerDown=false;hideBrushSizePreview(s);});previewInput.addEventListener('pointercancel',()=>{s.brushSizePointerDown=false;hideBrushSizePreview(s);});previewInput.addEventListener('change',()=>{if(!s.brushSizePointerDown)hideBrushSizePreview(s);});previewInput.addEventListener('blur',()=>{s.brushSizePointerDown=false;hideBrushSizePreview(s,0);});}
        // Reference controls are mounted later, so share the preview through delegated events.
        const badgeSizeControl=target=>target.matches('[data-marker-badge-size]');
        s.dialog.addEventListener('input',e=>{if(!s.busy&&badgeSizeControl(e.target))showBrushSizePreview(s);});
        s.dialog.addEventListener('pointerdown',e=>{if(!s.busy&&badgeSizeControl(e.target)){s.brushSizePointerDown=true;showBrushSizePreview(s);}});
        for(const event of ['pointerup','pointercancel'])s.dialog.addEventListener(event,e=>{if(badgeSizeControl(e.target)){s.brushSizePointerDown=false;hideBrushSizePreview(s);}});
        s.dialog.addEventListener('change',e=>{if(badgeSizeControl(e.target)&&!s.brushSizePointerDown)hideBrushSizePreview(s);});
        s.dialog.addEventListener('blur',e=>{if(badgeSizeControl(e.target)){s.brushSizePointerDown=false;hideBrushSizePreview(s,0);}},true);
        value(s,'brush-feather').addEventListener('change',()=>{if(s.busy)return;updateBrushFeather();brushLabels(s,true);});
        value(s,'brush-feather').addEventListener('blur',()=>brushLabels(s,true));
        s.dialog.addEventListener('cancel',e=>{e.preventDefault();if(s.crop)s.controls.endCrop(false);else if(s.transforming)finishTransform(s,true);else void close(s,{reason:'escape'});});
        s.dialog.addEventListener('click',async e=>{if(!s.options.container&&e.target===s.dialog)return close(s,{reason:'backdrop'});const brushStyle=e.target.closest('[data-brush-style-value]')?.dataset.brushStyleValue;if(brushStyle){if(!s.busy&&!s.drag){s.brushStyle=brushStyle;rememberBrush(s);refresh(s);}return;}const paintTarget=e.target.closest('[data-paint-target]')?.dataset.paintTarget;if(paintTarget){if(s.options.referenceMode)return;const current=layer(s);if(!s.busy&&!s.drag&&current&&['brush','eraser'].includes(s.tool)&&(paintTarget==='image'||current.mask))select(s,current.id,paintTarget);return;}const tool=e.target.closest('[data-tool]')?.dataset.tool;if(tool&&!s.busy)return setTool(s,annotationTools(s)&&tool===s.tool&&!s.smartEraseActive?'move':tool);const a=e.target.closest('[data-action]')?.dataset.action;if(!a||s.busy)return;if(s.options.toolProfile==='fusion'&&!['close','confirm','undo','redo','fit','actual','copy','delete','up','down','transform','transform-link','commit-transform','cancel-transform'].includes(a))return;if(s.options.referenceMode&&!['undo','redo','fit','actual','delete','clear-marks','help'].includes(a))return;try{
            if(a==='close')return await close(s,{reason:'explicit'});if(a==='confirm')return s.options.onSave?await s.options.onSave():await confirm(s);
            if(a==='clear-marks'){change(s,()=>{s.doc.layers=s.doc.layers.filter(l=>l.kind!=='annotation');s.doc.activeId=s.doc.layers[0].id;});}else if(a==='swap-colors')swapColors(s);else if(a==='mask-black'||a==='mask-white'){s.maskForeground=a==='mask-black'?'#000000':'#ffffff';refresh(s);}else if(a==='copy')duplicate(s);else if(a==='transform-link'){s.transformLinked=!s.transformLinked;e.target.closest('button').setAttribute('aria-pressed',String(s.transformLinked));}else if(a==='transform')beginTransform(s);else if(a==='commit-transform')finishTransform(s);else if(a==='cancel-transform')finishTransform(s,true);
            else if(a==='fill-foreground'||a==='fill-background'){if(!s.drag)fillTarget(s,a==='fill-foreground'?'foreground':'background');}else if(a==='invert-mask'){if(s.target==='mask'&&!s.drag)editMask(s,'invert');}
            else if(a==='fit'||a==='actual')fit(s,a==='actual',a==='fit'||s.options.animateReferenceViewport);else if(a==='deselect'){change(s,()=>{if(s.selection)s.previousSelection=clone(s.selection);s.selection=null;});}else if(a==='inverse'&&s.selection){change(s,()=>{s.selection.inverse=!s.selection.inverse;});}
            else if(a==='undo'||a==='redo'){s.smartDrawing?.commit();s.workspace?.finishStyleEdit();if(s.crop)s.controls.endCrop(false);finishTransform(s,true);const oldSize=[s.doc.width,s.doc.height];const from=a==='undo'?s.undo:s.redo,to=a==='undo'?s.redo:s.undo;if(from.length){to.push(snapshot(s));s.doc=from.pop();if(regionEditor(s)&&!s.doc.referenceLayout){s.layoutSelection=undefined;s.workspace.closeMarkerEditor();}if(s.options.referenceMode&&s.tool==='crop'){s.crop={...(s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height})};s.controls.syncCrop?.();}s.dirty=true;s.options.onReferenceChange?.();if(oldSize[0]!==s.doc.width||oldSize[1]!==s.doc.height)fit(s);refresh(s);}}

            else if(['delete','up','down'].includes(a))change(s,()=>{const l=layer(s),i=s.doc.layers.indexOf(l);if(l.locked)throw Error('请先解锁当前图层');if(s.options.toolProfile==='fusion'&&(i===0||a==='down'&&i===1))return;if(a==='delete'){if(s.doc.layers.length===1)throw Error('至少保留一个图层');s.doc.layers.splice(i,1);s.doc.activeId=s.doc.layers[Math.min(i,s.doc.layers.length-1)].id;}else{const j=i+(a==='up'?1:-1);if(j>=0&&j<s.doc.layers.length)[s.doc.layers[i],s.doc.layers[j]]=[s.doc.layers[j],s.doc.layers[i]];}});
            else if(a==='help'&&s.options.referenceMode)(s.smartShortcutHelp||{open:s.workspace.showShortcutHelp}).open();
            else if(a==='help'&&s.options.toolProfile==='smart-edit')s.smartShortcutHelp?.open();
            else if(a==='help')status(s,s.options.toolProfile==='smart-edit'?'V 选择／移动 · B 画笔 · N 序号 · U 矩形 · A 箭头 · T 文字 · E 橡皮擦 · 空格拖动画布 · Ctrl/⌘+Z 撤销 · Ctrl/⌘+Shift+Z 重做':s.crop?'X 横竖切换 · Shift 保持比例 · Alt 从中心调整 · Shift 拖动重画裁切框 · Enter / 双击完成 · Esc 取消':'C 裁切 · U / Shift+U 形状 · I 吸管 · Alt/Option 临时取色 · B 画笔 · E 橡皮擦 · G / Shift+G 渐变与油漆桶 · A 箭头 · T 文字 · N 编号 · V 移动 · M / Shift+M 选区 · Ctrl/⌘+J 复制 · Ctrl/⌘+T 变换 · Ctrl/⌘+I 蒙版反相 · Ctrl/⌘+Shift+I 反选 · Ctrl/⌘+D 取消选区 · Ctrl/⌘+Shift+D 重新选择 · Alt/Option+Backspace/Delete 前景色 · Ctrl/⌘+Backspace/Delete 背景色（有选区填选区，否则填当前图片或蒙版） · X 交换前后景色 · D 默认颜色 · 空格平移 · 方向键微调，Shift 为 10 px');
        }catch(error){status(s,error.message,true);}});
        s.dialog.addEventListener('change',e=>{if(s.busy)return;const target=e.target;
            if(target.matches('[data-bucket-tolerance]')){target.value=Math.max(0,Math.min(255,Math.round(Number(target.value)||0)));return;}
            if(target.matches('[data-bucket-opacity],[data-bucket-antialias],[data-bucket-contiguous]'))return;
            if(target.matches('[data-size],[data-hardness],[data-brush-opacity],[data-brush-smoothing],[data-paint-color],[data-background-color],[data-brush-feather]')){brushLabels(s);brushCursor(s);return;}
            if(target.matches('[data-x],[data-y],[data-scale],[data-angle]'))return transformNumbers(s);
            if(target.matches('[data-blend],[data-feather]')){try{change(s,()=>{const l=layer(s);{if(l.locked)throw Error('请先解锁当前图层');if(target.matches('[data-blend]'))l.blend=target.value;if(target.matches('[data-feather]'))l.feather=Math.max(0,Math.min(500,Number(target.value)||0));}});}catch(error){status(s,error.message,true);refresh(s);}}
            else render(s);
        });
        s.dialog.addEventListener('keydown',e=>{
            if(annotationTools(s)||e.defaultPrevented||e.isComposing||s.busy||s.drag||!(e.ctrlKey||e.metaKey)||e.shiftKey||(e.key.toLowerCase()!=='t'&&e.code!=='KeyT')||e.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable=true]'))return;
            e.preventDefault();e.stopPropagation();if(e.repeat)return;try{beginTransform(s);}catch(error){status(s,error.message,true);}
        },true);
        s.dialog.addEventListener('keydown',e=>{if(e.key==='Escape'&&s.drag){e.preventDefault();e.stopPropagation();pointerEnd(s,{pointerId:s.pointerId},true);if(s.transforming)finishTransform(s,true);return;}if(e.defaultPrevented||e.target.closest('.sys-select,.ile-tool-flyout')||s.drag||e.isComposing||e.target.closest('input,textarea,select,[contenteditable=true]')||s.busy)return;const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;let action;
            if(s.options.cropOnly){
                if(e.target.closest('button')&&(k==='enter'||k===' '))return;
                const navigation=mod?['s','0','1','+','=','-','_'].includes(k):['enter','escape',' ','x','arrowleft','arrowright','arrowup','arrowdown'].includes(k);
                if(!navigation)return;
            }
            if(s.options.toolProfile==='fusion'&&((mod&&!['z','s','j','t','0','1'].includes(k))||e.altKey||(!mod&&!['v','h','delete','backspace','escape','enter',' ','arrowleft','arrowright','arrowup','arrowdown'].includes(k)))){e.preventDefault();return;}
            if(s.inputResult?.viewing){
                if(mod&&k==='s'){e.preventDefault();s.dialog.querySelector('[data-action=confirm]').click();}
                if(k==='escape'){e.preventDefault();e.stopPropagation();s.inputResult.back();}
                return;
            }
            if(s.options.toolProfile==='smart-edit'&&!s.options.hostedToolbar&&((k==='x'&&!s.crop)||(k==='d'&&s.tool!=='brush')||(mod&&!['z','0','1'].includes(k)&&!(s.options.inputSlot&&k==='s')&&!(regionSelectionTool(s)&&k==='a'||isRegionFrame(s,layer(s))&&k==='j'))||((mod||e.altKey)&&['backspace','delete'].includes(k)))){e.preventDefault();return;}
            if(s.crop&&!mod&&!e.altKey&&k==='x'){e.preventDefault();s.controls.swapCrop();return;}
            if(s.crop&&k.startsWith('arrow')){e.preventDefault();const n=e.shiftKey?10:1;s.controls.nudgeCrop(k==='arrowleft'?-n:k==='arrowright'?n:0,k==='arrowup'?-n:k==='arrowdown'?n:0);return;}
            if(s.crop&&(k==='enter'||k==='escape')){e.preventDefault();e.stopPropagation();s.controls.endCrop(k==='enter');return;}
            if((s.options.referenceMode||s.crop)&&mod&&['+','=','-','_'].includes(k)){e.preventDefault();e.stopPropagation();zoomReferenceViewport(s,['+','='].includes(k)?1.2:1/1.2);return;}
            if(regionSelectionTool(s)){
                if(mod&&k==='a'){e.preventDefault();selectLayoutElements(s,s.doc.layers.filter(l=>isRegionFrame(s,l)).map(l=>l.id));return;}
                if(s.options.referenceMode&&mod&&k==='y'){e.preventDefault();s.dialog.querySelector('[data-action=redo]')?.click();return;}
                if(k==='escape'&&selectedLayoutLayers(s).length){e.preventDefault();e.stopPropagation();selectLayoutElements(s,[]);return;}
                if(!mod&&!e.altKey&&(k==='delete'||k==='backspace')&&selectedLayoutLayers(s).length){e.preventDefault();removeLayoutSelection(s);return;}
                if(!mod&&!e.altKey&&k.startsWith('arrow')&&selectedLayoutLayers(s).length){e.preventDefault();const step=e.shiftKey?10:1;moveLayoutSelection(s,k==='arrowleft'?-step:k==='arrowright'?step:0,k==='arrowup'?-step:k==='arrowdown'?step:0);return;}
            }
            if(regionEditor(s)&&mod&&k==='j'&&isRegionFrame(s,layer(s))){e.preventDefault();try{duplicateLayoutElement(s,s.doc.activeId);}catch(error){status(s,error.message,true);}return;}
            if(s.options.referenceMode&&(k==='x'||(k==='d'&&s.tool!=='brush')||(mod&&!['z','0','1'].includes(k))||((mod||e.altKey)&&['backspace','delete'].includes(k)))){e.preventDefault();return;}
            if((k==='delete'||k==='backspace')&&(mod||e.altKey)){e.preventDefault();fillTarget(s,mod?'background':'foreground');return;}if(mod&&k==='i'&&!e.altKey){e.preventDefault();e.stopPropagation();if(e.shiftKey){if(s.selection)change(s,()=>{s.selection.inverse=!s.selection.inverse;});}else if(s.target==='mask')editMask(s,'invert');return;}
            if(mod&&k==='d'&&e.shiftKey){e.preventDefault();if(s.previousSelection)change(s,()=>{s.selection=clone(s.previousSelection);});return;}
            if(mod&&k==='j')action='copy';else if(mod&&k==='s')action='confirm';else if(mod&&k==='d')action='deselect';else if(mod&&k==='z')action=e.shiftKey?'redo':'undo';else if(mod&&k==='0')action='fit';else if(mod&&k==='1')action='actual';else if(mod&&k==='a'){e.preventDefault();change(s,()=>{s.selection={shape:'rect',x:0,y:0,width:1,height:1};});return;}
            else if(k==='enter'&&s.transforming)action='commit-transform';else if(k==='escape'){e.preventDefault();e.stopPropagation();if(s.transforming)finishTransform(s,true);else if(s.selection){change(s,()=>{s.selection=null;});}else if(s.options.onEscape)s.options.onEscape('escape');else if(!s.options.container)void close(s,{reason:'escape'});return;}
            if(action){e.preventDefault();s.dialog.querySelector(`[data-action=${action}]`)?.click();return;}
            if(mod)return;
            if(e.altKey)return;
            const keys=annotationTools(s)?{[k]:window.ImageAnnotationTools.shortcutTool(s.options,e)}:{i:'eyedropper',v:'move',m:e.shiftKey?(s.tool==='ellipse'?'rect':'ellipse'):s.controls?.selectionTool?.()||'rect',b:'brush',e:'eraser',g:e.shiftKey?((s.controls?.fillTool?.()||'gradient')==='gradient'?'bucket':'gradient'):s.controls?.fillTool?.()||'gradient',h:'pan',p:'brush',a:'arrow',t:'text',n:'number',c:'crop',u:e.shiftKey?(s.tool==='markEllipse'?'markRect':'markEllipse'):s.controls?.shapeTool?.()||'markRect'};
            if(keys[k]){e.preventDefault();setTool(s,keys[k]);return;}if(k==='x'){e.preventDefault();swapColors(s);return;}if(k==='d'){e.preventDefault();s.maskForeground='#ffffff';value(s,'paint-color').value='#000000';value(s,'background-color').value='#ffffff';refresh(s);return;}
            if(k===' '){e.preventDefault();s.space=true;refresh(s);return;}

            if(annotationTools(s)&&(k==='['||k===']')){e.preventDefault();const input=smartParameter(s,'size');if(!input)return;setSmartParameter(input,Number(input.value)+(k===']'?1:-1)*(Number(input.step)||.1));return;}
            if(k==='['||k===']'){e.preventDefault();const input=value(s,s.workspace?.isMark(s.tool)?'mark-size':'size');input.value=Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value)+(k===']'?5:-5)));rememberBrush(s);if(s.workspace?.isMark(s.tool))render(s);else{brushLabels(s);brushCursor(s);}return;}
            if(/^\d$/.test(k)){
                e.preventDefault();if(annotationTools(s)&&!smartParameter(s,'opacity'))return;const now=performance.now();s.digits=now-(s.digitTime||0)<700?(s.digits||'')+k:k;s.digits=s.digits.slice(-2);s.digitTime=now;const n=s.digits==='0'?100:s.digits.length===1?Number(k)*10:Number(s.digits);
                if(annotationTools(s)){setSmartParameter(smartParameter(s,'opacity'),n);return;}
                if(s.options.referenceMode&&['brush','markRect','markEllipse'].includes(s.tool)){s.workspace.setReferenceOpacity(n);s.workspace.finishStyleEdit();if(s.tool==='brush')rememberBrush(s);}else if(s.tool==='bucket'){value(s,'bucket-opacity').value=n;value(s,'bucket-opacity').dispatchEvent(new Event('input',{bubbles:true}));}else if(['brush','eraser'].includes(s.tool)){value(s,'brush-opacity').value=n;rememberBrush(s);brushLabels(s);brushCursor(s);}else if(s.workspace?.isMark(s.tool))value(s,'mark-opacity').value=n;else{const l=layer(s);if(!l.locked)change(s,()=>{l.opacity=n/100;});}return;
            }
            if(k==='delete'||k==='backspace'){e.preventDefault();if(s.selection)fillTarget(s,'transparent');else s.dialog.querySelector('[data-action=delete]').click();return;}
            if(k.startsWith('arrow')){e.preventDefault();const l=layer(s);if(l.locked)return;const n=e.shiftKey?10:1,delta=[1,0,0,1,k==='arrowleft'?-n:k==='arrowright'?n:0,k==='arrowup'?-n:k==='arrowdown'?n:0];if(s.transforming){applyDelta(s,l,delta,clone(l));render(s);}else change(s,()=>applyDelta(s,l,delta,clone(l)));}
        });
        s.dialog.addEventListener('keyup',e=>{if(e.key===' '&&!s.referencePendingSpace){s.space=false;refresh(s);}});
        for(const event of ['keydown','keyup'])s.dialog.addEventListener(event,e=>s.controls?.cropModifiers(e));
        s.canvas.addEventListener('dblclick',e=>{if(s.busy||e.button!==0)return;if(s.fusion&&!s.drag){finishTransform(s);fit(s);return;}if(s.options.referenceMode&&s.tool==='pan'&&!s.crop){e.preventDefault();fit(s,false,true);return;}if(s.transforming)finishTransform(s);else if(s.crop){s.controls.endCrop(true);}else{const l=s.workspace?.textHit(world(s,e));if(l)s.workspace.editText(l,{clientX:e.clientX,clientY:e.clientY,shiftKey:false});
            else if(s.options.referenceMode&&['move','layoutRect'].includes(s.tool)&&!hit(s,world(s,e))){e.preventDefault();fit(s,false,true);}
            else if(s.options.getFitInsets){const point=world(s,e);if(point.x>=0&&point.y>=0&&point.x<s.doc.width&&point.y<s.doc.height)fit(s,false,true);}}});
        s.canvas.addEventListener('contextmenu',e=>e.preventDefault());
        s.canvas.addEventListener('wheel',e=>{if(!usesReferenceCropView(s))stopViewportMotion(s);e.preventDefault();if(s.busy)return;if(s.options.sourceOnCanvas){e.stopPropagation();s.options.navigateCanvas?.({type:'zoom',clientX:e.clientX,clientY:e.clientY,factor:e.deltaY>0?.92:1.08});return;}if(s.fusion){if(s.drag)return;const next=window.ImageCanvasSurface.zoomAt(s,world(s,e),window.ImageCanvasSurface.wheelFactor(e,s.canvas.clientHeight,.001));s.zoom=next.zoom;s.pan=next.pan;render(s);s.options.onReferenceViewportChange?.(s);return;}if(usesReferenceCropView(s)){zoomReferenceViewport(s,Math.exp(-e.deltaY*.001),e);return;}s.referenceAutoFit=false;const p=world(s,e),r=s.canvas.getBoundingClientRect();s.zoom=Math.max(.01,Math.min(32,s.zoom*Math.exp(-e.deltaY*.001)));s.pan={x:e.clientX-r.left-p.x*s.zoom,y:e.clientY-r.top-p.y*s.zoom};s.controls?.rebaseCropGesture();render(s);s.options.onReferenceViewportChange?.(s);},{passive:false});
        if(s.fusion)s.unbindCanvasPointer=window.ImageCanvasSurface.bindPointer(s.canvas,{start:e=>{try{pointerDown(s,e);return Boolean(s.drag);}catch(error){status(s,error.message,true);return false;}},move:e=>pointerMove(s,e),end:(e,cancel)=>pointerEnd(s,e,cancel)});else{s.canvas.addEventListener('pointerdown',e=>{try{pointerDown(s,e);}catch(error){status(s,error.message,true);}});s.canvas.addEventListener('pointermove',e=>pointerMove(s,e));s.canvas.addEventListener('pointerup',e=>pointerEnd(s,e));s.canvas.addEventListener('pointercancel',e=>pointerEnd(s,e,true));s.canvas.addEventListener('lostpointercapture',e=>{if(s.drag)pointerEnd(s,e,true);});}s.canvas.addEventListener('pointerenter',e=>{if(s.drag?.type==='adjust')return;s.hover=world(s,e);updateCursor(s);});s.canvas.addEventListener('pointerleave',()=>{if(s.drag?.type==='adjust')return;s.hover=null;brushCursor(s);});
    }
    function pointerDown(s,e){
        if(s.layoutAnimations)stopViewportMotion(s);
        if(s.fitFrame){stopViewportMotion(s);s.referenceAutoFit=false;}
        if(s.busy||s.drag)return;s.fusion?.clearGuides();s.workspace?.finishStyleEdit();s.pointerId=e.pointerId;s.canvas.focus();const p=world(s,e);s.hover=p;
        if(e.button===2&&s.tool!=='layoutRect'&&(['brush','eraser'].includes(s.tool)||s.workspace?.isMark(s.tool))){
            if(annotationTools(s)&&!smartParameter(s,'size')){e.preventDefault();return;}
            e.preventDefault();const mark=s.workspace?.isMark(s.tool),start={size:Number(value(s,s.options.referenceMode&&['markRect','markEllipse'].includes(s.tool)?'shape-width':mark?'mark-size':'size').value),hardness:Number(value(s,'hardness').value)};s.drag={type:'adjust',mark,x:e.clientX,y:e.clientY,opacity:s.options.referenceMode&&['brush','markRect','markEllipse'].includes(s.tool)?s.workspace.getReferenceOpacity():Number(value(s,mark?'mark-opacity':'brush-opacity').value),adjustOpacity:e.shiftKey,...start};s.canvas.setPointerCapture(e.pointerId);
            if(annotationTools(s)){s.drag.size=Number(smartParameter(s,'size').value);s.drag.opacity=Number(smartParameter(s,'opacity')?.value??100);}
            brushCursor(s);s.lock=window.BrushPointerLock?.begin(s.canvas,{onMove:(dx,dy)=>adjustBrush(s,dx,dy),onEnd:()=>{rememberBrush(s);s.drag=null;s.lock=null;s.workspace?.finishStyleEdit();brushCursor(s);}});return;
        }
        if(e.button!==0&&e.button!==1)return;e.preventDefault();s.canvas.setPointerCapture(e.pointerId);
        if(s.space||s.tool==='pan'||e.button===1){if(!s.options.getFitInsets)s.referenceAutoFit=false;s.drag={type:'pan',x:e.clientX,y:e.clientY,pan:{...s.pan}};updateCursor(s);return;}
        if(s.tool==='eyedropper'||e.altKey&&!isSmartEraser(s)&&['brush','eraser','bucket'].includes(s.tool)){s.drag={type:'sample',background:s.tool==='eyedropper'&&e.altKey};sampleColor(s,p,s.drag.background);return;}
        if(annotationTools(s))s.target='image';
        if(s.tool==='bucket'){s.target='mask';void bucketFill(s,p).catch(error=>status(s,error.message,true));return;}
        if(s.controls?.pointerDown(p,e)||s.gradientTool?.pointerDown(p))return;
        if(beginLayoutGesture(s,p,e))return;
        if(annotationTools(s)&&s.tool==='number'){
            const found=s.workspace?.referenceMarkerHit(p);
            if(found){
                select(s,found.id,'image');
                if(found.locked)return;
                s.drag={type:'move',start:p,before:snapshot(s),base:clone(found),handle:-1,rotate:false,corners:corners(s,found)};
                return;
            }
        }
        if(annotationTools(s)&&s.tool==='text'){
            const found=s.workspace.textHit(p);
            if(found){select(s,found.id,'image');if(!found.locked)s.drag={type:'move',start:p,before:snapshot(s),base:clone(found),handle:-1,rotate:false,corners:corners(s,found)};return;}
        }
        if(s.workspace?.isMark(s.tool)){try{s.workspace.pointerDown(p);}catch(error){status(s,error.message,true);}return;}
        if(s.tool==='rect'||s.tool==='ellipse'){s.drag={type:'selection',start:p,before:snapshot(s)};s.selection=null;return;}
        if(s.tool==='move'){
            if(annotationTools(s)){
                const found=s.workspace?.referenceMarkerHit(p)||hit(s,p);
                if(!found){
                    const base=s.doc.layers.find(l=>l.locked);if(base)select(s,base.id,'image');
                    if(s.options.referenceMode){
                        s.drag={type:'pan',x:e.clientX,y:e.clientY,pan:{...s.pan}};
                    }
                    return;
                }
                select(s,found.id,'image');
                if(found.locked)return;
                s.drag={type:'move',start:p,before:snapshot(s),base:clone(found),handle:-1,rotate:false,corners:corners(s,found)};
                return;
            }
            if(!s.transforming&&transformControlsVisible(s)){const control=transformHit(s,p);if(control.handle>=0||control.rotate)beginTransform(s);}
            if(value(s,'auto').checked&&!s.transforming){const found=s.workspace?.referenceMarkerHit(p)||hit(s,p);if(found)select(s,found.id,found.id===s.doc.activeId?s.target:'image');else return;}
            const l=layer(s);if(l.locked)return;
            const grab=s.transforming?transformHit(s,p):{handle:-1,rotate:false};
            s.drag={type:'move',start:p,before:snapshot(s),base:clone(l),handle:grab.handle,rotate:grab.rotate,corners:corners(s,l)};return;
        }
        let l=layer(s);
        if(annotationTools(s)&&s.tool==='eraser'){
            const badge=s.workspace?.referenceMarkerHit(p),found=badge||hit(s,p);
            if(!found?.annotation||found.locked)return;
            if(badge||found.annotation.type!=='brush'){
                change(s,()=>{s.doc.layers=s.doc.layers.filter(item=>item.id!==found.id);s.doc.activeId=s.doc.layers.at(-1).id;s.workspace.syncGeneration();});
                s.workspace.closeMarkerEditor();return;
            }
            s.doc.activeId=found.id;s.target='image';l=found;
        }
        if(['brush','eraser','gradient'].includes(s.tool)){
            const before=snapshot(s),isMask=s.target==='mask'||s.tool==='gradient',newPaintLayer=!isMask&&s.tool==='brush'&&(l.annotation?.type!=='brush'||(l.annotation.editAction==='remove')!==Boolean(s.smartEraseActive)||l.annotation.color!==value(s,'paint-color').value);
            if(!newPaintLayer&&l.locked)return status(s,'请先解锁当前图层');if(s.tool==='brush')s.smartDrawing?.begin();else s.smartDrawing?.commit();if(newPaintLayer){l=s.workspace.createBrushLayer(p);if(s.smartEraseActive)l.annotation.editAction='remove';}
            let surface;if(isMask){surface=editableMask(s,l,s.tool!=='gradient');s.target='mask';}else if(newPaintLayer)surface=s.assets.get(l.source);else{surface=make(l.width,l.height);surface.getContext('2d').drawImage(s.assets.get(l.source),0,0,l.width,l.height);l.source=resource(s,surface);if(l.annotation?.type!=='brush')l.annotation=null;}
            const foreground=s.maskForeground||'#ffffff',maskColor=s.tool==='eraser'?(foreground==='#000000'?'#ffffff':'#000000'):foreground;
            s.drag={type:s.tool==='gradient'?'gradient':'brush',before,mask:surface,isMask,paintTool:isMask?(maskColor==='#000000'?'hide':'restore'):(s.tool==='eraser'?'erase-alpha':'color'),color:value(s,'paint-color').value,start:p,last:p,cache:null};s.drag.soft=window.ImageLayerControls.selectionEdit(s,surface,isMask?l.maskTransform:l.transform,{cpu:isMask});if(s.drag.soft){const output=s.drag.soft.output;if(isMask){const key=`${l.mask}:${l.feather}`,preview=s.alpha.get(key);l.mask=resource(s,output);if(preview){const pending=s.alphaDirty?.get(key),next=`${l.mask}:${l.feather}`;s.alpha.delete(key);s.alphaDirty?.delete(key);s.alpha.set(next,preview);if(pending)s.alphaDirty.set(next,pending);}}else l.source=resource(s,output);}if(s.drag.type==='brush'){s.drag.stream=window.LocalEditBrush.createStrokeStream(p,Number(value(s,'brush-smoothing').value)/100,2/s.zoom);if(s.tool==='brush'&&!isMask&&s.brushStyle&&s.brushStyle!=='plain'){s.drag.tail=[p];s.drag.length=0;s.drag.arrowStyle=s.brushStyle;}paint(s,[p]);}refresh(s);
        }
    }

    function adjustBrush(s,dx,dy){
        const d=s.drag;if(d?.type!=='adjust')return;
        if(annotationTools(s)){
            if(!d.axis&&Math.max(Math.abs(dx),Math.abs(dy))>=4)d.axis=!smartParameter(s,'opacity')?'size':d.adjustOpacity?'opacity':Math.abs(dx)>=Math.abs(dy)?'size':'opacity';
            if(d.axis)setSmartParameter(smartParameter(s,d.axis),d.axis==='size'?d.size+dx*(s.tool==='number'?.1:.01):d.opacity+dy*.5,false);
            return;
        }
        if(!d.axis&&Math.max(Math.abs(dx),Math.abs(dy))>=4)d.axis=isSmartEraser(s)?'size':d.adjustOpacity?'opacity':Math.abs(dx)>=Math.abs(dy)?'size':d.mark||s.options.referenceMode||s.options.toolProfile==='smart-edit'?'opacity':'hardness';
        if(d.axis==='size'){const input=value(s,s.options.referenceMode&&['markRect','markEllipse'].includes(s.tool)?'shape-width':d.mark?'mark-size':'size'),step=Number(input.step)||1,delta=!d.mark&&s.options.referenceMode?dx*.05:dx,next=Math.max(Number(input.min),Math.min(Number(input.max),d.size+delta));input.value=String(Number((Math.round(next/step)*step).toFixed(3)));if(s.options.referenceMode&&d.mark)input.dispatchEvent(new Event('input',{bubbles:true}));}
        else if(d.axis==='hardness')value(s,'hardness').value=Math.round(Math.max(0,Math.min(100,d.hardness+dy*.5)));
        else if(d.axis==='opacity'){const n=Math.round(Math.max(0,Math.min(100,d.opacity+dy*.5)));if(s.options.referenceMode&&['brush','markRect','markEllipse'].includes(s.tool))s.workspace.setReferenceOpacity(n);else value(s,d.mark?'mark-opacity':'brush-opacity').value=n;}if(d.mark)render(s);else{brushLabels(s);brushCursor(s);}
    }
    function paint(s,points){
        const d=s.drag,l=layer(s),inv=M.inverse(d.isMask?l.maskTransform:l.transform),matrix=d.isMask?l.maskTransform:l.transform,
            scale=Math.hypot(matrix[0],matrix[1]),r=brushSizePixels(s)/2/scale,hardness=Number(value(s,'hardness').value)/100,min=Math.min(l.width,l.height);
        if(!points.length)return;
        const local=[d.last,...points].map(p=>M.point(inv,p.x,p.y)),ctx=d.mask.getContext('2d');ctx.save();
        if(s.selection&&!s.selection.feather){ctx.setTransform(...inv);window.LocalEditMaskTools.clip(ctx,s.selection,s.doc.width,s.doc.height);ctx.setTransform(1,0,0,1,0,0);}
        const op={tool:d.paintTool,cpu:d.isMask,batchMask:!s.selection||Boolean(s.selection.feather),...(!d.isMask&&d.paintTool!=='erase-alpha'?{color:d.color}:{}),radius:r*hardness/min,feather:r*(1-hardness)/min,opacity:isSmartEraser(s)||(annotationTools(s)&&s.tool==='brush')?1:Number(value(s,'brush-opacity').value)/100};
        d.cache=window.LocalEditBrush.paintCanvas(ctx,{...op,points:local.map(p=>[p.x/l.width,p.y/l.height]),continuation:Boolean(d.cache)},l.width,l.height,d.cache);ctx.restore();
        const bounds={left:Math.min(...local.map(p=>p.x))-r-2,top:Math.min(...local.map(p=>p.y))-r-2,right:Math.max(...local.map(p=>p.x))+r+2,bottom:Math.max(...local.map(p=>p.y))+r+2};
        d.soft?.apply(d.mask,bounds);s.thumbnails?.delete(`${l.id}:${d.isMask?'mask':'image'}`);d.last=points.at(-1);if(d.isMask)maskDirty(s,l,bounds);
        if(d.tail){
            for(const p of points){const previous=d.tail.at(-1);d.length+=Math.hypot(p.x-previous.x,p.y-previous.y);d.tail.push(p);}
            // Keep only the terminal arc needed to orient the head, not a second stroke document.
            let length=0,index=d.tail.length-1;while(index>0&&length<brushSizePixels(s)*4){length+=Math.hypot(d.tail[index].x-d.tail[index-1].x,d.tail[index].y-d.tail[index-1].y);index--;}d.tail.splice(0,index);
            d.heads=window.LocalEditBrush.arrowBrushHeads(d.tail,brushSizePixels(s),d.length,d.arrowStyle);d.head=d.heads[0];
            if(d.head?.length){
                const head=d.heads.flat().map(p=>M.point(inv,p.x,p.y)),pad=r+2;
                const x=Math.max(0,Math.floor(Math.min(...head.map(p=>p.x))-pad)),y=Math.max(0,Math.floor(Math.min(...head.map(p=>p.y))-pad)),
                    w=Math.max(1,Math.min(l.width,Math.ceil(Math.max(...head.map(p=>p.x))+pad))-x),h=Math.max(1,Math.min(l.height,Math.ceil(Math.max(...head.map(p=>p.y))+pad))-y);
                const preview=d.headPreview||(d.headPreview=make(w,h));preview.width=w;preview.height=h;d.headX=x;d.headY=y;
                const pc=preview.getContext('2d');pc.save();
                if(s.selection&&!s.selection.feather){pc.setTransform(...M.multiply([1,0,0,1,-x,-y],inv));window.LocalEditMaskTools.clip(pc,s.selection,s.doc.width,s.doc.height);pc.setTransform(1,0,0,1,0,0);}
                let cache;for(const path of d.heads)cache=window.LocalEditBrush.paintCanvas(pc,{...op,cpu:true,radius:r*hardness/Math.min(w,h),feather:r*(1-hardness)/Math.min(w,h),points:path.map(p=>M.point(inv,p.x,p.y)).map(p=>[(p.x-x)/w,(p.y-y)/h]),continuation:false},w,h,cache);window.LocalEditBrush.release(cache);pc.restore();
            }
        }
        render(s);
    }
    function paintPointer(s,e,complete=false){
        const d=s.drag,samples=e.getCoalescedEvents?.()||[];
        const points=[];for(const sample of samples)points.push(...window.LocalEditBrush.strokePoints(d.stream,world(s,sample)));
        points.push(...window.LocalEditBrush.strokePoints(d.stream,world(s,e),complete));paint(s,points);
        if(complete&&d.heads?.length){const heads=d.heads;d.tail=null;for(const head of heads){d.last=head[0];paint(s,head);}}
    }
    function pointerMove(s,e){const p=world(s,e),d=s.drag;if(d?.type!=='adjust')s.hover=p;updateCursor(s);if(!d)return;
        if(d.type==='sample'){sampleColor(s,p,d.background);return;}
        if(s.controls?.pointerMove(p,e)||s.gradientTool?.pointerMove(p,e))return;
        if(d.type==='annotation'){s.workspace.pointerMove(p,e);return;}
        if(d.type==='adjust'){if(!s.lock?.locked)adjustBrush(s,e.clientX-d.x,e.clientY-d.y);return;}
        if(d.type==='pan'&&s.options.sourceOnCanvas){s.options.navigateCanvas?.({type:'pan',dx:e.clientX-d.x,dy:e.clientY-d.y});d.x=e.clientX;d.y=e.clientY;return;}
        if(d.type==='pan'){
            if((s.options.getFitInsets||s.options.referenceMode)&&s.referenceAutoFit){
                if(e.clientX===d.x&&e.clientY===d.y)return;
                d.pan={...s.pan};
                s.referenceAutoFit=false;
                s.options.onReferenceViewportChange?.(s);
            }
            s.pan={x:d.pan.x+e.clientX-d.x,y:d.pan.y+e.clientY-d.y};render(s);return;}
        if(d.type==='layout-marquee'){d.last=p;render(s);return;}
        if(d.type==='layout'){
            if(p.x===d.start.x&&p.y===d.start.y){for(const base of d.bases)Object.assign(s.doc.layers.find(l=>l.id===base.id),clone(base.layer));render(s);return;}
            let r;if(d.handle>=0)r=layoutResize(s.doc,d.resizeBase,d.handle,d.start,p);else{const b=layoutCanvasBounds(s.doc);let dx=p.x-d.start.x,dy=p.y-d.start.y;if(e.shiftKey){if(Math.abs(dx)>=Math.abs(dy))dy=0;else dx=0;}r={...d.bounds,x:Math.max(b.x,Math.min(b.x+b.width-d.bounds.width,d.bounds.x+dx)),y:Math.max(b.y,Math.min(b.y+b.height-d.bounds.height,d.bounds.y+dy))};}
            if(d.handle>=0&&d.handle%2===0&&e.shiftKey){
                const b=layoutCanvasBounds(s.doc),left=[0,6].includes(d.handle),top=[0,2].includes(d.handle),anchorX=left?d.bounds.x+d.bounds.width:d.bounds.x,anchorY=top?d.bounds.y+d.bounds.height:d.bounds.y;
                const sx=r.width/d.bounds.width,sy=r.height/d.bounds.height,max=Math.min((left?anchorX-b.x:b.x+b.width-anchorX)/d.bounds.width,(top?anchorY-b.y:b.y+b.height-anchorY)/d.bounds.height),min=Math.max(...d.bases.flatMap(base=>[1/base.bounds.width,1/base.bounds.height]));
                const scale=Math.max(min,Math.min(max,Math.abs(sx-1)>=Math.abs(sy-1)?sx:sy));r={x:left?anchorX-d.bounds.width*scale:anchorX,y:top?anchorY-d.bounds.height*scale:anchorY,width:d.bounds.width*scale,height:d.bounds.height*scale};
            }
            const sx=r.width/d.bounds.width,sy=r.height/d.bounds.height;
            if(d.bases.some(base=>base.bounds.width*sx<1||base.bounds.height*sy<1))return;
            for(const base of d.bases){const l=s.doc.layers.find(l=>l.id===base.id),g=base.bounds;transformRegion(s,l,base.layer,g,{x:r.x+(g.x-d.bounds.x)*sx,y:r.y+(g.y-d.bounds.y)*sy,width:g.width*sx,height:g.height*sy},true);}render(s);return;
        }
        if(d.type==='selection'){let dx=p.x-d.start.x,dy=p.y-d.start.y;if(e.shiftKey){const n=Math.max(Math.abs(dx),Math.abs(dy));dx=Math.sign(dx||1)*n;dy=Math.sign(dy||1)*n;}const x=e.altKey?d.start.x-Math.abs(dx):Math.min(d.start.x,d.start.x+dx),y=e.altKey?d.start.y-Math.abs(dy):Math.min(d.start.y,d.start.y+dy),right=e.altKey?d.start.x+Math.abs(dx):Math.max(d.start.x,d.start.x+dx),bottom=e.altKey?d.start.y+Math.abs(dy):Math.max(d.start.y,d.start.y+dy);s.selection={shape:s.tool,feather:s.selectionFeather||0,x:Math.min(s.doc.width,Math.max(0,x))/s.doc.width,y:Math.min(s.doc.height,Math.max(0,y))/s.doc.height,width:Math.max(0,Math.min(s.doc.width,right)-Math.max(0,x))/s.doc.width,height:Math.max(0,Math.min(s.doc.height,bottom)-Math.max(0,y))/s.doc.height};render(s);return;}
        if(d.type==='move'){let delta=[1,0,0,1,p.x-d.start.x,p.y-d.start.y];if(d.rotate){const c={x:(d.corners[0].x+d.corners[2].x)/2,y:(d.corners[0].y+d.corners[2].y)/2};let a=Math.atan2(p.y-c.y,p.x-c.x)-Math.atan2(d.start.y-c.y,d.start.x-c.x);if(e.shiftKey)a=Math.round(a/(Math.PI/12))*Math.PI/12;delta=M.around(c.x,c.y,1,a);}else if(d.handle>=0){const m=s.target==='mask'?d.base.maskTransform:d.base.transform;delta=M.scaleDelta(m,d.base.width,d.base.height,d.handle,d.start,p,{alt:e.altKey,shift:e.shiftKey,linked:s.transformLinked!==false,ctrl:e.ctrlKey||e.metaKey});}else if(e.shiftKey){if(Math.abs(delta[4])>=Math.abs(delta[5]))delta[5]=0;else delta[4]=0;}if(s.fusion)delta=s.fusion.snapMove(delta,d,e);try{const candidate=M.multiply(delta,s.target==='mask'?d.base.maskTransform:d.base.transform);M.matrix(candidate);}catch{return;}applyDelta(s,layer(s),delta,d.base);if(s.transforming)syncTransformNumbers(s);render(s);return;}
        if(d.type==='brush')paintPointer(s,e);else if(d.type==='gradient')d.last=p;
    }
    function pointerEnd(s,e,cancel=false){if(cancel)s.smartDrawing?.commit();const d=s.drag;if(!d)return;if(!cancel&&Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)){const p=world(s,e);if(d.type==='brush')paintPointer(s,e,true);else if(d.type==='gradient')d.last=p;}
        if(d.type==='sample'){s.drag=null;if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);updateCursor(s);return;}
        if(d.type==='gradient-control'){if(!cancel&&Number.isFinite(e.clientX))s.gradientTool.pointerMove(world(s,e),e);s.gradientTool.pointerEnd(cancel);if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);return;}
        if(d.type==='move'&&!cancel&&Number.isFinite(e.clientX))pointerMove(s,e);
        if(d.type==='layout-marquee'){
            if(!cancel&&Number.isFinite(e.clientX))d.last=world(s,e);s.drag=null;
            if(!cancel){const r={x:Math.min(d.start.x,d.last.x),y:Math.min(d.start.y,d.last.y),right:Math.max(d.start.x,d.last.x),bottom:Math.max(d.start.y,d.last.y)};
                const ids=r.right-r.x<2/s.zoom&&r.bottom-r.y<2/s.zoom?[]:s.doc.layers.filter(l=>{const g=isRegionFrame(s,l)&&layoutVisibleBounds(s.doc,l);return g&&g.x<r.right&&g.x+g.width>r.x&&g.y<r.bottom&&g.y+g.height>r.y;}).map(l=>l.id);
                selectLayoutElements(s,d.toggle?[...d.initial.filter(id=>!ids.includes(id)),...ids.filter(id=>!d.initial.includes(id))]:d.add?[...d.initial,...ids]:ids);
            }if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);render(s);return;
        }
        if(d.type==='layout'){
            if(!cancel&&Number.isFinite(e.clientX))pointerMove(s,e);
            s.drag=null;
            const changed=JSON.stringify(d.before)!==JSON.stringify(s.doc);
            if(cancel){s.doc=d.before;trimResources(s);}
            else if(changed){
                try{
                    for(const base of d.bases){
                        const l=s.doc.layers.find(l=>l.id===base.id);
                        const a=base.layer.annotation,g=a.geometry,m=base.layer.transform||M.identity();
                        // Rebuild native upright rectangles after resizing to keep their badge and outline
                        // at the original size. Transformed and masked assets retain their pixel source.
                        const resized=l.transform[0]!==m[0]||l.transform[3]!==m[3];
                        const nativeShape=g&&a.anchor&&a.autoAppearance===1&&!base.layer.mask&&base.layer.linked
                            &&m[0]===1&&m[1]===0&&m[2]===0&&m[3]===1&&a.anchor.x===g.x&&a.anchor.y===g.y;
                        if(isLayoutLayer(l)||resized&&nativeShape)setLayoutGeometry(s,l,layoutBounds(s.doc,l));
                    }
                    M.validate(s.doc);record(s,d.before,false);
                }catch(error){s.doc=d.before;trimResources(s);status(s,error.message,true);}
            }
            if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);
            refresh(s);
            if(!cancel&&!changed){
                if(!s.doc.referenceLayout&&d.handle<0&&selectedLayoutLayers(s).length>1)selectLayoutElements(s,[d.clickedId]);
                if(selectedLayoutLayers(s).length===1)s.workspace.openMarkerEditor(s.doc.activeId);
            }
            return;
        }
        if(d.type==='crop'){if(!cancel&&Number.isFinite(e.clientX))s.controls.pointerMove(world(s,e),e);s.controls.pointerEnd(cancel);if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);return;}
        if(d.type==='annotation'){try{if(!cancel&&Number.isFinite(e.clientX))s.workspace.pointerMove(world(s,e),e);s.workspace.pointerEnd(cancel);}catch(error){status(s,error.message,true);s.workspace.pointerEnd(true);}if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);refresh(s);return;}
        if(d.type==='adjust'){const lock=s.lock;s.lock=null;s.drag=null;lock?.dispose();s.workspace?.finishStyleEdit(cancel);rememberBrush(s);if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);brushCursor(s);return;}
        if(cancel&&d.before){s.doc=d.before;trimResources(s);}
        else if(d.type==='gradient'){
            const l=layer(s),ctx=d.mask.getContext('2d'),inv=M.inverse(l.maskTransform),a=M.point(inv,d.start.x,d.start.y),b=M.point(inv,d.last.x,d.last.y);ctx.save();if(s.selection&&!s.selection.feather){ctx.setTransform(...inv);window.LocalEditMaskTools.clip(ctx,s.selection,s.doc.width,s.doc.height);ctx.setTransform(1,0,0,1,0,0);}
            const gradient=value(s,'gradient').value==='radial'?ctx.createRadialGradient(a.x,a.y,0,a.x,a.y,Math.max(.01,Math.hypot(b.x-a.x,b.y-a.y))):ctx.createLinearGradient(a.x,a.y,b.x,b.y);gradient.addColorStop(0,value(s,'reverse').checked?'#fff':'#000');gradient.addColorStop(1,value(s,'reverse').checked?'#000':'#fff');ctx.fillStyle=gradient;ctx.fillRect(0,0,l.width,l.height);ctx.restore();d.soft?.apply(d.mask);s.alpha.delete(`${l.mask}:${l.feather}`);
        }
        s.drag=null;s.fusion?.clearGuides();if(s.options.toolProfile==='fusion'&&s.transforming){finishTransform(s,cancel);d.before=null;}window.LocalEditBrush.release(d.cache);if(d.headPreview)d.headPreview.width=d.headPreview.height=1;if(!cancel&&d.before&&!s.transforming)record(s,d.before,false);if(s.selection&&(!s.selection.width||!s.selection.height))s.selection=null;if(s.canvas.hasPointerCapture(e.pointerId))s.canvas.releasePointerCapture(e.pointerId);refresh(s);
        const current = layer(s);
        const canOpenMarker = current?.annotation?.markerNumber || (current?.annotation?.type==='arrow' && s.workspace?.recognition);
        if (annotationTools(s) && !cancel && d.type==='move' && canOpenMarker && JSON.stringify(d.before)===JSON.stringify(s.doc)) s.workspace.openMarkerEditor(current.id);
        if(annotationTools(s)&&!s.smartEraseActive&&!cancel&&d.type==='brush'&&!d.isMask&&d.paintTool==='color'&&layer(s)?.annotation?.markerNumber&&!layer(s).annotation.instruction?.trim())s.workspace?.openMarkerEditor(layer(s).id);
    }
    function configureCropSelection(s){
        const {dialog,options}=s;
        const header=dialog.querySelector('header'),footer=dialog.querySelector('footer');
        const closeButton=dialog.querySelector('[data-action=close]');
        const confirm=dialog.querySelector('[data-action=confirm]');
        const views=dialog.querySelector('.image-smart-edit-view-actions');
        const title=options.regionUpscale?'局部超分':'裁剪图片';
        dialog.classList.add('ile-reference-crop');
        dialog.classList.toggle('ile-region-upscale',Boolean(options.regionUpscale));
        dialog.setAttribute('aria-label',title);
        header.querySelector('strong').textContent=title;
        if(options.regionUpscale){
            const multiplier=document.createElement('span');
            multiplier.className='ile-region-multiplier';multiplier.textContent='4× 超分';
            header.querySelector('strong').after(multiplier);
        }
        for(const control of dialog.querySelectorAll('[data-action=help],[data-crop-action],[data-crop-transparent],.ile-generation'))control.hidden=true;
        value(s,'crop-background').closest('label').hidden=true;
        s.controls.addResetCropButton();
        closeButton.setAttribute('aria-label',`关闭${title}`);
        header.append(views,dialog.querySelector('[data-crop-options]'),closeButton);
        dialog.querySelector('.image-smart-edit-tools').hidden=true;
        const dimensions=document.createElement('div');
        dimensions.className='ile-crop-dimensions';
        dimensions.innerHTML='<span>选区 <output data-crop-input></output></span>'+
            (options.regionUpscale?'<span>超分后 <output data-crop-upscaled></output></span>':'');
        s.cropDimensions={input:dimensions.querySelector('[data-crop-input]'),output:dimensions.querySelector('[data-crop-upscaled]')};
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';
        cancel.onclick=()=>closeButton.click();
        confirm.className='creation-action creation-action--primary';
        footer.append(dimensions,dialog.querySelector('[data-status]'),cancel,confirm);
        if (options.aiRepair) {
            const toggle=document.createElement('label');
            toggle.className='ile-crop-repair repair-toggle';
            s.cropRepairToggle=document.createElement('input');
            s.cropRepairToggle.type='checkbox';
            s.cropRepairToggle.checked=options.initialAiRepair === true;
            s.cropRepairToggle.setAttribute('role','switch');
            toggle.append('AI 修复',s.cropRepairToggle);
            footer.insertBefore(toggle,cancel);
            if (options.cropBlur) window.PhotoBlurPreview.addSelectionHelp(toggle,dialog,'repair');
        }
        if (options.cropBlur) {
            s.cropBlur=window.PhotoBlurPreview.bindSelection({before:cancel,dialog,
                readRegion:()=>!s.busy&&s.crop&&window.CropInteraction.rasterRect(s.crop),
                readCanvas:()=>s.workspace.composite(),initialStrength:options.cropBlurStrength});
        }
    }
    async function open(options){
        const brushPreference=rememberedBrush(options);if(brushPreference)options={...options,brushPercent:options.brushPercent??brushPreference.sizePercent,brushOpacityPercent:options.brushOpacityPercent??brushPreference.opacity,brushColor:options.brushColor||brushPreference.color,brushStyle:options.brushStyle||brushPreference.style};
        const ownsActiveEditor=!options.referenceMode&&!options.container&&!options.parentEditor;
        if(ownsActiveEditor&&active){await close(active);if(active)return;}const dialog=ui(Boolean(options.container)),edit=options.edit||{base_url:options.url,geometry_json:JSON.stringify({singleImage:true})};
        const deferDisplay=M.usesAnnotationTools(options)&&!options.container;
        const s={dialog,edit,options,stage:dialog.querySelector('.ile-stage'),canvas:dialog.querySelector('canvas'),assets:new Map(),alpha:new Map(),undo:[],redo:[],tool:'move',target:'image',maskForeground:'#ffffff',brushStyle:brushStyles.has(options.brushStyle)?options.brushStyle:'plain',pan:{x:0,y:0},zoom:1,dirty:false,busy:true,closed:false};if(ownsActiveEditor&&!deferDisplay)active=s;const sizeInput=value(s,'size');if(options.referenceMode){sizeInput.min='.2';sizeInput.max='100';sizeInput.step='.1';sizeInput.value=options.brushPercent??5;sizeInput.setAttribute('aria-label','画笔大小百分比');}else sizeInput.value=options.brushSize??200;value(s,'brush-smoothing').value=M.usesAnnotationTools(options)?50:0;value(s,'hardness').value=M.usesAnnotationTools(options)?100:(options.brushHardness??67);if(options.brushColor)value(s,'paint-color').value=options.brushColor;if(Number.isFinite(options.brushOpacityPercent))value(s,'brush-opacity').value=String(options.brushOpacityPercent);Object.defineProperty(s,'selection',{get(){return s.doc?.selection||null;},set(v){s.doc.selection=v;}});if(options.container){if(options.referenceMode)dialog.classList.add('ile-reference');if(!options.beforeReferenceMount)options.container.append(dialog);dialog.setAttribute('open','');s.tool='move';}else if(!deferDisplay)dialog.showModal();status(s,'正在读取图层…');
        try{const base=options.sourceImage||await load(edit.base_url);if(options.sourceOnCanvas)s.canvasSourceGeometry={width:base.naturalWidth,height:base.naturalHeight};s.doc=options.draft?M.validate(clone(options.draft.doc)):options.document?M.validate(options.document):M.initial(edit,base.naturalWidth,base.naturalHeight);if(options.draft){s.assets=new Map(options.draft.assets);s.undo=options.draft.undo.slice();s.redo=options.draft.redo.slice();s.dirty=options.draft.dirty;s.target=options.draft.target;}if(s.doc.width*s.doc.height>36000000)throw Error('原图超过 3600 万像素，请先缩小');s.assets.set(edit.base_url,base);
            for(const l of s.doc.layers){if(!s.assets.has(l.source))s.assets.set(l.source,await load(l.source));for(const key of ['mask','gradientBase'])if(l[key]&&!s.assets.has(l[key])){const img=await load(l[key]),c=make(l.width,l.height);c.getContext('2d').drawImage(img,0,0,c.width,c.height);s.assets.set(l[key],c);}}
            if(M.usesAnnotationTools(options)){for(const l of s.doc.layers)if(l.kind!=='annotation')l.locked=true;}
            if(M.usesAnnotationTools(options)&&s.doc.layers.some(l=>l.annotation?.textEngine==='fabric'))await window.ImageSmartText.load();
            if(deferDisplay&&options.shouldOpen?.()===false){disposeReference(s);return;}
            for(const l of s.doc.layers)maskCanvas(s,l);
            if(options.initialMask&&!JSON.parse(edit.geometry_json).layerDocument){const l=layer(s);l.mask=resource(s,copy(options.initialMask));l.opacity=options.initialOpacity??l.opacity;l.feather=options.initialFeather??l.feather;}
            // All asynchronous assets are ready. Show, configure and paint in one task
            // so the first visible frame has the final Smart Edit layout and image.
            if(options.beforeReferenceMount){
                if(!options.beforeReferenceMount())return null;
                options.container.append(dialog);
            }
            if(deferDisplay){if(ownsActiveEditor)active=s;dialog.showModal();}
            if(window.ImageLayerWorkspace)s.workspace=window.ImageLayerWorkspace.attach(s,{value,layer,change,refresh,render,status,resource,maskCanvas,drawLayer,finishTransform,fit,icon,record,trimResources,hit,select,updateLayoutElement,duplicateLayoutElement,removeLayoutElement,finishSubmitted:async()=>{if(s.options.inputSlot)return;s.dirty=false;s.saved=true;if(!s.options.container)await close(s,{reason:'saved'});}});
            s.controls=window.ImageLayerControls.attach(s,{value,change,refresh,render,status,fit,cropInsets,icon,snapshot,record,finishTransform});
            s.gradientTool=window.ImageLayerGradient.attach(s,{layer,value,resource,snapshot,record,change,refresh,render,status,trimResources});
            if(M.usesAnnotationTools(options))window.ImageAnnotationTools.configure(s);
            if(options.toolProfile==='fusion')s.fusion=window.ImageFusionEditor.configure(s,{change,refresh,render,fit,resource,layer,finishTransform});
            if(['smart-edit','manual-edit','annotation-edit'].includes(options.toolProfile)){
                const manual=options.toolProfile!=='smart-edit' || options.hostedToolbar;
                s.showTransformControls=false;dialog.classList.add(manual?'ile-manual-edit':'ile-smart-edit');dialog.setAttribute('aria-label',manual?'编辑图片':'智能编辑');
                dialog.querySelector('header strong').textContent=manual?'编辑图片':'智能编辑';
                dialog.querySelector('[data-action=close]').setAttribute('aria-label',manual?'关闭图片编辑':'关闭智能编辑');
                dialog.querySelector('aside').hidden=true;dialog.querySelector('.ile-file-menu').hidden=true;
                dialog.querySelector('[data-action=confirm]').hidden=!manual;
                if(manual)dialog.querySelector('[data-action=confirm]').textContent=options.applyLabel||'保存为新图片';
                const toolbar=dialog.querySelector('.ile-toolbar');
                for(const button of toolbar.querySelectorAll('[data-tool]'))button.hidden=!window.ImageAnnotationTools.toolDefinitions(options).some(([name])=>name===button.dataset.tool);
                for(const [tool] of window.ImageAnnotationTools.toolDefinitions(options))toolbar.append(dialog.querySelector(`[data-tool=${tool}]`));
                dialog.querySelector('[data-action=transform]').hidden=true;
                s.tool='brush';s.workspace.toolChanged();
                if(manual){
                    window.ImageSmartEdit.configureReference(s,{snapshot,refresh,trimResources,pointerEnd,setTool});
                    dialog.setAttribute('aria-label','编辑图片');
                    dialog.querySelector('[data-caption]').textContent='';dialog.prepend(dialog.querySelector('header'));
                    if(options.cropOnly)configureCropSelection(s);
                    else if(options.toolProfile==='manual-edit'||!options.onGenerate){
                        const footer=dialog.querySelector('footer'),confirm=dialog.querySelector('[data-action=confirm]'),help=dialog.querySelector('[data-action=help]'),closeButton=dialog.querySelector('[data-action=close]'),saveStatus=dialog.querySelector('[data-status]'),tools=dialog.querySelector('.image-smart-edit-tools');
                        const utilities=document.createElement('div');utilities.className='manual-edit-tool-utilities';utilities.append(help);tools.insertBefore(utilities,tools.querySelector('.image-smart-edit-history'));
                        dialog.querySelector('.ile-generation')?.setAttribute('hidden','');footer.classList.add('image-upscale-footer','manual-edit-footer');footer.hidden=true;
                        if(options.canvasInline){
                            dialog.classList.add('ile-canvas-inline','ile-canvas-manual');
                            const scroll=document.createElement('div'),actions=document.createElement('div');scroll.className='canvas-inline-manual-tool-scroll';actions.className='canvas-inline-manual-actions';
                            while(tools.firstChild)scroll.append(tools.firstChild);
                            closeButton.textContent='取消';closeButton.setAttribute('aria-label','取消图片编辑');actions.append(saveStatus,closeButton,confirm);tools.append(scroll,actions);
                        }else{
                            const actions=document.createElement('div');actions.className='manual-edit-header-actions';actions.append(saveStatus,confirm,closeButton);
                            dialog.querySelector('header').append(actions);
                        }
                    }
                }
                else window.ImageSmartEdit?.configure(s,{snapshot,refresh,trimResources,pointerEnd,setTool});
            }
            bind(s);s.onBlur=()=>{setReferenceSpacePan(s,false);s.alt=false;s.space=false;s.hover=null;if(s.drag)pointerEnd(s,{pointerId:s.pointerId},true);refresh(s);};window.addEventListener('blur',s.onBlur);s.resize=new ResizeObserver(()=>!s.options.preserveViewportOnResize&&(['smart-edit','manual-edit','annotation-edit','fusion'].includes(s.options.toolProfile)||s.options.referenceMode&&s.referenceAutoFit)&&(!s.drag||s.options.sourceOnCanvas)?fit(s):render(s));s.resize.observe(s.stage);s.beforeUnload=e=>{if(s.dirty||s.crop||s.controls?.hasCropChange?.()){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',s.beforeUnload);s.busy=false;fit(s);if(options.draft){s.tool=options.draft.tool==='layoutRect'&&window.ImageAnnotationTools?.isOriginalRegionEditor?.(options)?'markRect':options.draft.tool;s.zoom=options.draft.zoom;s.pan={...options.draft.pan};}if(options.cropOnly)setTool(s,'crop');else refresh(s);status(s,'');s.canvas.focus();return s;
        }catch(error){s.fusion?.destroy();dialog.close?.();dialog.remove();if(active===s)active=null;throw error;}
    }

    async function renderReference(document,{clean=false,allowMasks=false,referenceItems=[]}={}){
        const doc=M.validate(document),s={doc,assets:new Map(),alpha:new Map()};
        if(doc.referenceLayout)s.layoutImageLabels=window.PromptImageReferenceDocument.buildReferenceLabelMap(referenceItems);
        const bounds=doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height};
        const c=make(bounds.width,bounds.height),ctx=c.getContext('2d');
        if(doc.canvasBackground){ctx.fillStyle=doc.canvasBackground;ctx.fillRect(0,0,c.width,c.height);}
        ctx.translate(-bounds.x,-bounds.y);
        if(doc.referenceCrop)fillReferenceExtension(ctx,bounds,doc.width,doc.height);
        try{for(const l of doc.layers){if(!l.visible||clean&&l.kind==='annotation')continue;if(l.mask&&!allowMasks)throw Error('参考标记不能包含蒙版');s.assets.set(l.source,await load(l.source));if(l.mask){const image=await load(l.mask),mask=make(l.width,l.height);mask.getContext('2d').drawImage(image,0,0,l.width,l.height);s.assets.set(l.mask,mask);}if(!(l.annotation?.type==='number'&&l.annotation.markerNumber))drawLayer(s,l,ctx,[1,0,0,1,-bounds.x,-bounds.y],true,false,s,'outline');}
            if(!clean){drawLayoutLabels(s,ctx,[1,0,0,1,-bounds.x,-bounds.y]);window.ImageLayerWorkspace.syncReferenceLayout({doc,assets:s.assets,options:{referenceMode:true}});window.ImageLayerWorkspace.drawBadges(ctx,doc,true);}return c.toDataURL('image/png');
        }finally{c.width=c.height=1;for(const c of [s.patch,s.maskPatch])if(c)c.width=c.height=1;for(const mask of s.gpuMasks||[])window.LocalEditBrush.disposeAlpha(mask);s.assets.clear();s.alpha.clear();}
    }
    async function prepareReferenceHistory(document){
        const doc=M.validate(document),assets=new Map();
        for(const layer of doc.layers)for(const key of ['source','mask','gradientBase'])if(layer[key]){
            const source=layer[key];
            if(!assets.has(source)){
                const img=await load(source),c=make(layer.width,layer.height);
                try{c.getContext('2d').drawImage(img,0,0,layer.width,layer.height);assets.set(source,c.toDataURL('image/png'));}
                finally{c.width=c.height=1;}
            }
            layer[key]=assets.get(source);
        }
        return doc;
    }
    function captureReference(s){
        if(s.busy||s.drag||s.crop&&!s.options.referenceMode)throw Error('请先完成当前标记或裁切操作');
        s.workspace.finishStyleEdit();finishTransform(s);s.workspace.syncReferenceLayout();
        return {document:s.workspace.serialize(),history:{doc:snapshot(s),assets:new Map(s.assets),undo:s.undo.map(clone),redo:s.redo.map(clone),view:{zoom:s.zoom,pan:{...s.pan},autoFit:s.referenceAutoFit}}};
    }
    function restoreReferenceHistory(s,h){if(!h)return;s.doc=clone(h.doc);s.layoutSelection=undefined;s.assets=new Map(h.assets);s.undo=h.undo.map(clone);s.redo=h.redo.map(clone);if(h.view&&!h.view.autoFit){s.zoom=h.view.zoom;s.pan={...h.view.pan};s.referenceAutoFit=false;}else fit(s);refresh(s);}
    function restoreReferenceDocument(s,doc,assets,back){
        const previous=snapshot(s);
        const oldBounds=layoutTransitionBounds(s,doc.width,doc.height);
        if(back){const target=JSON.stringify(doc),index=s.undo.findLastIndex(value=>JSON.stringify(value)===target);if(index>=0)s.undo.splice(index);else s.undo=[];s.redo.push(previous);}
        else{s.undo.push(previous);s.redo.pop();}
        s.workspace.closeMarkerEditor();s.doc=clone(doc);s.layoutSelection=undefined;for(const [key,value] of assets)s.assets.set(key,value);s.dirty=true;
        if(s.crop)s.controls.restoreCrop();else if(previous.width!==doc.width||previous.height!==doc.height||JSON.stringify(previous.referenceCrop)!==JSON.stringify(doc.referenceCrop))fit(s);
        refresh(s);
        animateLayoutResize(s,oldBounds);
    }
    function captureDraft(s) {
        if (!s || s.closed || s.busy) return null;
        if (s.drag) pointerEnd(s, { pointerId: s.pointerId }, true);
        s.workspace?.finishStyleEdit(); finishTransform(s); s.workspace?.syncGeneration();
        return { doc: clone(s.doc), assets: new Map(s.assets), undo: s.undo.slice(), redo: s.redo.slice(),
            dirty: s.dirty, tool: s.tool, target: s.target, zoom: s.zoom, pan: { ...s.pan } };
    }
    function disposeReference(s){
        if(!s||s.closed)return;disposeReference(s.markerReferenceEditor);stopViewportMotion(s);s.smartToolbarDestroy?.();s.smartViewDestroy?.();s.smartTextSession?.finish(false);if(s.drag)pointerEnd(s,{pointerId:s.pointerId},true);
        s.workspace?.recognition?.clear();s.unbindCanvasPointer?.();s.closed=true;s.fusion?.destroy();if(active===s)active=null;clearTimeout(s.referenceLocateTimer);clearTimeout(s.brushSizePreviewTimer);s.controls?.destroy();s.resize?.disconnect();s.alphaWorker?.dispose();s.lock?.dispose();
        window.removeEventListener('beforeunload',s.beforeUnload);window.removeEventListener('blur',s.onBlur);
        for(const c of [s.canvas,s.patch,s.maskPatch,s.sampleCanvas,s.sampleScratch?.patch,s.sampleScratch?.maskPatch])if(c)c.width=c.height=1;
        for(const c of s.gpuMasks||[])window.LocalEditBrush.disposeAlpha(c);s.gpuMasks?.clear();s.dialog.remove();s.assets.clear();s.alpha.clear();s.thumbnails?.clear();
    }
    function layoutTransitionBounds(s,width,height){
        if(!s.options.animateReferenceViewport||!s.doc.referenceLayout||(width===s.doc.width&&height===s.doc.height)||
            window.matchMedia('(prefers-reduced-motion: reduce)').matches)return null;
        // Include the in-flight transform if the user reverses a resize before it settles.
        const transform=s.layoutAnimations?getComputedStyle(s.canvas).transform:'none';
        const matrix=new DOMMatrixReadOnly(transform==='none'?undefined:transform);
        return {x:matrix.e+matrix.a*s.pan.x,y:matrix.f+matrix.d*s.pan.y,
            width:matrix.a*s.doc.width*s.zoom,height:matrix.d*s.doc.height*s.zoom};
    }
    function animateLayoutResize(s,oldBounds){
        if(!oldBounds)return;
        render(s,true);
        const sx=oldBounds.width/(s.doc.width*s.zoom),sy=oldBounds.height/(s.doc.height*s.zoom);
        const x=oldBounds.x-s.pan.x*sx,y=oldBounds.y-s.pan.y*sy;
        const frames=[
            {transformOrigin:'0 0',transform:`translate(${x}px,${y}px) scale(${sx},${sy})`},
            {transformOrigin:'0 0',transform:'translate(0px,0px) scale(1,1)'}
        ];
        const motions=Array.from(s.stage.querySelectorAll(':scope > canvas, :scope > .ile-marker-overlay'),
            el=>el.animate(frames,{duration:220,easing:'cubic-bezier(.22,1,.36,1)'}));
        s.layoutAnimations=motions;
        Promise.allSettled(motions.map(motion=>motion.finished)).then(()=>{if(s.layoutAnimations===motions)s.layoutAnimations=null;});
    }
    function resizeReferenceLayout(s,width,height,aspectRatio){
        if(s.busy||s.drag)throw Error('请先完成当前编辑操作');
        const oldBounds=layoutTransitionBounds(s,width,height);
        change(s,()=>{s.doc=M.resizeLayout(s.doc,width,height,aspectRatio);s.selection=null;s.crop=null;});
        fit(s);refresh(s);
        animateLayoutResize(s,oldBounds);
    }
    function referenceCrop(s,rect){change(s,()=>{if(rect)s.doc.referenceCrop=window.ReferencePreparation.cropRect(rect,s.doc.width,s.doc.height);else delete s.doc.referenceCrop;});}
    function setInstructionDocument(s,annotation,nodes){
        annotation.instructionDocument=clone(nodes);
        annotation.instruction=window.PromptImageReferenceDocument.compile(nodes,s.options.getReferenceItems?.()||[]).text;
    }
    function referenceInstruction(s,layerId,nodes){
        const l=s.doc.layers.find(l=>l.id===layerId);if(!l?.annotation)return;
        if(JSON.stringify(l.annotation.instructionDocument||[])===JSON.stringify(nodes))return;
        // Text edits do not invalidate image pixels, rebuild layer thumbnails or serialize raster resources.
        const before=typeof structuredClone==='function'?structuredClone(s.doc):clone(s.doc);
        setInstructionDocument(s,l.annotation,nodes);
        s.undo.push(before);s.redo=[];s.dirty=true;s.options.onReferenceRecord?.(s,before,layerId);
    }

    function openReferenceCrop(options) {
        return open({...options,toolProfile:'manual-edit',cropOnly:true,animateReferenceViewport:true});
    }
    function configureReferenceToolbar(s,previousToolbarWidth){window.ImageSmartEdit.configureReference(s,{snapshot,refresh,trimResources,pointerEnd,setTool},previousToolbarWidth);}
    window.ImageLayerEditor={close,configureReferenceToolbar,selectedLayoutLayers,selectLayoutElements,removeLayoutSelection,updateLayoutSelection,refreshReferenceView:render,resizeReferenceLayout,setReferenceSpacePan,open,openReferenceCrop,renderReference,renderDocument:(doc,options)=>renderReference(doc,{...options,allowMasks:true}),prepareReferenceHistory,captureReference,restoreReferenceHistory,restoreReferenceDocument,captureDraft,disposeReference,referenceInstruction,referenceCrop,zoomReferenceViewport,fitReferenceViewport,isOpen:()=>Boolean(active),__test:{beginLayoutGesture,selectedLayoutLayers,selectLayoutElements,layoutGroupBounds,moveLayoutSelection,removeLayoutSelection,updateLayoutSelection,sampleColor,updateAlphaRegion,drawLayer,duplicate,hit,transformControlsVisible,referenceBrushPixels,paint,pointerDown,pointerMove,pointerEnd,beginTransform,finishTransform,save,editMask,fillTarget,bucketFill,layoutBounds,layoutVisibleBounds,layoutResize,layoutHandles,updateLayoutElement,duplicateLayoutElement,removeLayoutElement}};
})();
