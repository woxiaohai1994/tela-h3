(function(){
    'use strict';
    const M=window.ImageLayerDocument, make=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
    // Selection coverage is shared by painting, fills and layer extraction. Keep
    // it in document pixels so moving a layer never moves the user's selection.
    function coverage(s){
        if(!s.selection)return null;
        const key=JSON.stringify([s.doc.width,s.doc.height,s.selection]);
        if(s.selectionCoverage?.key===key)return s.selectionCoverage.canvas;
        const c=make(s.doc.width,s.doc.height),ctx=c.getContext('2d');
        window.LocalEditMaskTools.selectionPath(ctx,s.selection,c.width,c.height);ctx.fillStyle='#fff';ctx.fill('evenodd');
        if(s.selection.feather){const p=ctx.getImageData(0,0,c.width,c.height),a=new Uint8Array(c.width*c.height);for(let i=0;i<a.length;i++)a[i]=p.data[i*4+3];const soft=window.LocalEditMaskTools.feather(a,c.width,c.height,s.selection.feather);for(let i=0;i<a.length;i++){p.data[i*4]=p.data[i*4+1]=p.data[i*4+2]=255;p.data[i*4+3]=soft[i];}ctx.putImageData(p,0,0);}
        s.selectionCoverage={key,canvas:c};return c;
    }
    function constrain(s,c,matrix=M.identity()){
        if(!s.selection)return c;
        const mask=make(c.width,c.height),mc=mask.getContext('2d');mc.setTransform(...M.inverse(matrix));mc.drawImage(coverage(s),0,0);
        const ctx=c.getContext('2d');ctx.save();ctx.globalCompositeOperation='destination-in';ctx.drawImage(mask,0,0);ctx.restore();return c;
    }
    function selectionEdit(s,base,matrix,options={}){
        if(!s.selection?.feather)return null;
        const contextOptions=options.cpu?{willReadFrequently:true}:undefined;
        const original=make(base.width,base.height);original.getContext('2d',contextOptions).drawImage(base,0,0);
        const output=make(base.width,base.height);output.getContext('2d',contextOptions).drawImage(base,0,0);
        const patch=make(1,1),mask=make(1,1),inv=M.inverse(matrix);patch.getContext('2d',contextOptions);mask.getContext('2d');
        return {output,apply(edited,bounds={left:0,top:0,right:base.width,bottom:base.height}){
            const left=Math.max(0,Math.floor(bounds.left)),top=Math.max(0,Math.floor(bounds.top)),right=Math.min(base.width,Math.ceil(bounds.right)),bottom=Math.min(base.height,Math.ceil(bounds.bottom)),w=right-left,h=bottom-top;if(w<=0||h<=0)return output;
            // Rasterize only the selection support needed by this layer-space patch.
            const points=[[left,top],[right,top],[right,bottom],[left,bottom]].map(([x,y])=>M.point(matrix,x,y)),padding=window.LocalEditMaskTools.featherPadding(s.selection.feather)+2;
            const x=Math.max(0,Math.floor(Math.min(...points.map(p=>p.x))-padding)),y=Math.max(0,Math.floor(Math.min(...points.map(p=>p.y))-padding)),rr=Math.min(s.doc.width,Math.ceil(Math.max(...points.map(p=>p.x))+padding)),bb=Math.min(s.doc.height,Math.ceil(Math.max(...points.map(p=>p.y))+padding));
            mask.width=patch.width=w;mask.height=patch.height=h;const mc=mask.getContext('2d');
            if(rr>x&&bb>y){
                const sel=s.selection,sx=sel.x*s.doc.width,sy=sel.y*s.doc.height,sw=sel.width*s.doc.width,sh=sel.height*s.doc.height;
                let inside=x>=sx&&y>=sy&&rr<=sx+sw&&bb<=sy+sh,outside=rr<=sx||bb<=sy||x>=sx+sw||y>=sy+sh;
                if(sel.shape==='ellipse'&&sw>0&&sh>0){const cx=sx+sw/2,cy=sy+sh/2,dist=(px,py)=>((px-cx)/(sw/2))**2+((py-cy)/(sh/2))**2;inside=[[x,y],[rr,y],[rr,bb],[x,bb]].every(([px,py])=>dist(px,py)<1);outside=dist(Math.max(x,Math.min(rr,cx)),Math.max(y,Math.min(bb,cy)))>1;}
                const uniform=inside||outside?(inside!==Boolean(sel.inverse)?255:0):null,region=make(rr-x,bb-y),rc=region.getContext('2d',uniform!==null?contextOptions:undefined);let upload=region;
                // The entire filter support lies in a constant region: feathering
                // cannot change it. Avoid raster readback and six redundant passes.
                if(uniform!==null){if(uniform){rc.fillStyle='#fff';rc.fillRect(0,0,region.width,region.height);}}
                else{rc.translate(-x,-y);window.LocalEditMaskTools.selectionPath(rc,sel,s.doc.width,s.doc.height);rc.fillStyle='#fff';rc.fill('evenodd');rc.setTransform(1,0,0,1,0,0);const pixels=rc.getImageData(0,0,region.width,region.height),values=new Uint8Array(region.width*region.height);for(let i=0;i<values.length;i++)values[i]=pixels.data[i*4+3];const blurred=window.LocalEditMaskTools.feather(values,region.width,region.height,sel.feather);for(let i=0;i<values.length;i++){pixels.data[i*4]=pixels.data[i*4+1]=pixels.data[i*4+2]=255;pixels.data[i*4+3]=blurred[i];}upload=options.cpu?make(region.width,region.height):region;upload.getContext('2d',contextOptions).putImageData(pixels,0,0);}
                mc.setTransform(inv[0],inv[1],inv[2],inv[3],inv[4]-left,inv[5]-top);mc.drawImage(upload,x,y);mc.setTransform(1,0,0,1,0,0);
            }
            const ctx=output.getContext('2d'),pc=patch.getContext('2d');ctx.save();ctx.beginPath();ctx.rect(left,top,w,h);ctx.clip();ctx.globalCompositeOperation='copy';ctx.drawImage(original,left,top,w,h,left,top,w,h);ctx.globalCompositeOperation='destination-out';ctx.drawImage(mask,left,top);
            pc.drawImage(edited,left,top,w,h,0,0,w,h);pc.globalCompositeOperation='destination-in';pc.drawImage(mask,0,0);pc.globalCompositeOperation='source-over';ctx.globalCompositeOperation='lighter';ctx.drawImage(patch,left,top);ctx.restore();return output;
        }};
    }

    let rememberedTransformControls=false;
    function attach(s,api){
        const {value,change,refresh,render,status,fit,cropInsets,icon,snapshot,record,finishTransform}=api,q=k=>value(s,k),selects=new Map();
        const options=s.dialog.querySelector('.ile-options');
        const opacity=q('opacity'),opacityToggle=q('opacity-toggle'),opacityPanel=document.createElement('div');
        opacityPanel.className='ile-opacity-popover';opacityPanel.dataset.opacityPopover='';opacityPanel.id=`ile-opacity-${M.uid()}`;opacityPanel.hidden=true;opacityPanel.setAttribute('role','group');opacityPanel.setAttribute('aria-label','图层不透明度调整');opacityPanel.innerHTML='<input data-opacity-slider type="range" min="0" max="100" step="1" value="100" aria-label="图层不透明度滑块">';s.dialog.append(opacityPanel);opacityToggle.setAttribute('aria-controls',opacityPanel.id);
        const opacitySlider=q('opacity-slider');let opacityEdit=null;
        const opacityLayer=()=>s.doc.layers.find(l=>l.id===s.doc.activeId);
        function syncOpacity(){const n=Math.round((opacityLayer()?.opacity??1)*100);opacity.value=n;opacitySlider.value=n;opacitySlider.style.setProperty('--ile-range-progress',n+'%');opacitySlider.setAttribute('aria-valuetext',n+'%');const disabled=s.busy||Boolean(opacityLayer()?.locked);opacity.disabled=opacityToggle.disabled=opacitySlider.disabled=disabled;}
        function finishOpacity(cancel=false){if(!opacityEdit)return;const edit=opacityEdit;opacityEdit=null;if(cancel){s.doc=edit.before;s.dirty=edit.dirty;refresh(s);}else{if(JSON.stringify(s.doc)===JSON.stringify(edit.before))s.dirty=edit.dirty;record(s,edit.before);}syncOpacity();}
        function previewOpacity(input){const l=opacityLayer();if(!l||s.busy||l.locked||input.value==='')return;const n=Number(input.value);if(!Number.isFinite(n))return;const next=Math.round(Math.max(0,Math.min(100,n)))/100;if(next===l.opacity)return;
            if(!opacityEdit){finishTransform(s);s.workspace?.finishStyleEdit();opacityEdit={before:snapshot(s),dirty:s.dirty};}l.opacity=next;s.dirty=true;syncOpacity();render(s);
        }
        function closeOpacity(focus=false){finishOpacity();opacityPanel.hidden=true;opacityToggle.setAttribute('aria-expanded','false');if(focus)opacityToggle.focus();}
        function positionOpacity(){if(opacityPanel.hidden)return;const a=opacityToggle.closest('.ile-opacity-field').getBoundingClientRect(),d=s.dialog.getBoundingClientRect(),w=opacityPanel.offsetWidth,h=opacityPanel.offsetHeight;opacityPanel.style.left=Math.max(d.left+8,Math.min(a.right-w,d.right-w-8))+'px';opacityPanel.style.top=(a.bottom+h+6<d.bottom?a.bottom+6:a.top-h-6)+'px';}
        opacityToggle.onclick=()=>{if(s.busy||opacityLayer()?.locked)return;if(!opacityPanel.hidden){closeOpacity();return;}syncOpacity();opacityPanel.hidden=false;opacityToggle.setAttribute('aria-expanded','true');positionOpacity();opacitySlider.focus();};
        for(const input of [opacity,opacitySlider]){input.addEventListener('input',()=>previewOpacity(input));input.addEventListener('change',()=>{previewOpacity(input);finishOpacity();syncOpacity();});input.addEventListener('blur',()=>finishOpacity());}
        opacitySlider.addEventListener('pointercancel',()=>finishOpacity(true));
        s.dialog.addEventListener('pointerdown',e=>{if(!opacityPanel.hidden&&!opacityPanel.contains(e.target)&&!opacityToggle.closest('.ile-opacity-field').contains(e.target))closeOpacity();},true);
        s.dialog.addEventListener('keydown',e=>{if(opacityPanel.hidden)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeOpacity(true);}},true);
        s.dialog.addEventListener('focusin',e=>{if(!opacityPanel.hidden&&!opacityPanel.contains(e.target)&&!opacityToggle.closest('.ile-opacity-field').contains(e.target))closeOpacity();});
        window.addEventListener('resize',positionOpacity);

        const auto=q('auto').closest('label');auto.hidden=true;auto.dataset.autoLegacy='';
        const modes=document.createElement('span');modes.dataset.autoModes='';modes.className='ile-segments';modes.setAttribute('aria-label','自动选择图层');
        modes.innerHTML=`<button data-auto-mode="on" title="点击画布上的内容，自动选择该图层">${icon('move')}自动选择</button><button data-auto-mode="off" title="只移动当前选中的图层">${icon('lock')}当前图层</button>`;auto.after(modes);
        s.showTransformControls=rememberedTransformControls;
        const transformToggle=document.createElement('label');transformToggle.dataset.transformControlsOption='';transformToggle.innerHTML='<input data-show-transform-controls type="checkbox" aria-label="显示变换控件">显示变换控件';modes.after(transformToggle);
        q('show-transform-controls').checked=s.showTransformControls;
        q('show-transform-controls').addEventListener('change',()=>{if(s.busy)return;s.showTransformControls=rememberedTransformControls=q('show-transform-controls').checked;refresh(s);s.canvas.focus();});
        const grad=q('gradient');grad.hidden=true;const visual=document.createElement('span');visual.className='ile-segments';visual.innerHTML='<button data-gradient-mode="linear" title="线性渐变"><span class="ile-gradient-sample linear"></span>线性</button><button data-gradient-mode="radial" title="径向渐变"><span class="ile-gradient-sample radial"></span>径向</button>';grad.after(visual);
        const feather=document.createElement('label');feather.dataset.selectionFeatherOption='';feather.innerHTML='选区羽化 <input data-selection-feather type="number" min="0" max="500" value="0" aria-label="选区羽化"> px';q('selection-options').before(feather);
        const cropButton=document.createElement('button');cropButton.dataset.tool='crop';cropButton.title=s.options.referenceMode?'裁切画布 (C)；靠近原图边缘或中心线自动吸附，Ctrl/⌘ 暂停吸附':'裁切画布 (C)';cropButton.setAttribute('aria-label','裁切画布 (C)');cropButton.innerHTML=icon('crop');s.dialog.querySelector('[data-tool=pan]').after(cropButton);
        const cropOrientationIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="10" width="12" height="9" rx="1.5"></rect><path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h9A1.5 1.5 0 0 1 21 4.5v12a1.5 1.5 0 0 1-1.5 1.5H18"></path></svg>';
        const cropOptions=document.createElement('span');cropOptions.dataset.cropOptions='';cropOptions.hidden=true;cropOptions.innerHTML=`<span hidden><label>X <input data-crop-x type="number" aria-label="裁切 X"></label><label>Y <input data-crop-y type="number" aria-label="裁切 Y"></label><label>宽 <input data-crop-width type="number" min="1" aria-label="裁切宽度"></label><label>高 <input data-crop-height type="number" min="1" aria-label="裁切高度"></label></span><select data-crop-ratio aria-label="裁切比例"><option value="free">自由比例</option><option value="1:1">1:1</option><option value="4:3">4:3</option><option value="3:4">3:4</option><option value="16:9">16:9</option><option value="9:16">9:16</option><option value="3:2">3:2</option><option value="2:3">2:3</option><option value="custom">自定比例</option></select><span data-crop-custom hidden><input data-crop-ratio-w type="number" min="0.01" max="10000" step="any" value="1" aria-label="比例横向"> : <input data-crop-ratio-h type="number" min="0.01" max="10000" step="any" value="1" aria-label="比例纵向"></span><button data-crop-swap title="横竖切换 (X)" aria-label="横竖切换 (X)">${cropOrientationIcon}</button><label>背景 <input data-crop-background type="color" value="#ffffff" aria-label="裁切背景颜色"></label><button data-crop-transparent title="透明背景" aria-label="透明背景" class="ile-no-fill" aria-pressed="true"></button><button data-crop-action="apply" class="ile-primary">完成</button><button data-crop-action="cancel">取消</button>`;options.append(cropOptions);
        const toolbar=s.dialog.querySelector('.ile-toolbar'),groups=[];
        for(const keys of (M.usesAnnotationTools(s.options)?[]:[['rect','ellipse'],['markRect','markEllipse'],['gradient','bucket']])){
            const buttons=keys.map(k=>s.dialog.querySelector(`[data-tool=${k}]`)),wrap=document.createElement('div'),menu=document.createElement('div');wrap.className='ile-tool-group';buttons[0].before(wrap);wrap.append(...buttons);buttons[1].hidden=true;menu.className='ile-tool-flyout';menu.setAttribute('role','menu');menu.hidden=true;s.dialog.append(menu);const group={keys,wrap,menu,buttons,current:keys[0]};groups.push(group);
            for(const b of buttons){b.dataset.groupTool='';const text=document.createElement('span');text.textContent=b.getAttribute('aria-label');text.className='ile-tool-label';b.append(text);b.setAttribute('aria-haspopup','menu');const choice=b.cloneNode(true);choice.hidden=false;delete choice.dataset.tool;choice.dataset.groupChoice=b.dataset.tool;choice.removeAttribute('aria-haspopup');choice.setAttribute('role','menuitemradio');menu.append(choice);}
            function show(){for(const g of groups)g.menu.hidden=true;const r=wrap.getBoundingClientRect();for(const b of menu.querySelectorAll('button'))b.setAttribute('aria-checked',String(b.dataset.groupChoice===group.current));menu.hidden=false;menu.style.left=(r.right+4)+'px';menu.style.top=Math.min(r.top,window.innerHeight-menu.offsetHeight-8)+'px';}
            let timer,held=false;wrap.addEventListener('contextmenu',e=>{e.preventDefault();show();});wrap.addEventListener('pointerdown',e=>{if(e.button!==0)return;held=false;timer=setTimeout(()=>{held=true;show();},350);});for(const event of ['pointerup','pointerleave','pointercancel'])wrap.addEventListener(event,()=>clearTimeout(timer));wrap.addEventListener('click',e=>{if(held){e.preventDefault();e.stopPropagation();held=false;}},true);
            wrap.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();show();menu.querySelector('button').focus();}});
        }
        for(const g of groups){g.menu.addEventListener('click',e=>{const key=e.target.closest('[data-group-choice]')?.dataset.groupChoice;if(key)s.dialog.querySelector(`[data-tool=${key}]`).click();});g.menu.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();e.stopPropagation();const choices=Array.from(g.menu.querySelectorAll('button')),i=choices.indexOf(document.activeElement);choices[(i+(e.key==='ArrowDown'?1:choices.length-1))%choices.length].focus();}});}
        function syncGroups(){for(const g of groups){if(g.keys.includes(s.tool))g.current=s.tool;for(const b of g.buttons)b.hidden=b.dataset.tool!==g.current;g.menu.hidden=true;}}
        for(const key of ['move','layoutRect','rect','crop','eyedropper','brush','eraser','gradient','arrow','text','markRect','number','pan']){const b=s.dialog.querySelector(`[data-tool=${key}]`);if(!b)continue;toolbar.append(b.closest('.ile-tool-group')||b);}toolbar.append(s.dialog.querySelector('[data-action=transform]'));
        s.dialog.addEventListener('pointerdown',e=>{for(const g of groups)if(!g.wrap.contains(e.target)&&!g.menu.contains(e.target))g.menu.hidden=true;});
        s.dialog.addEventListener('keydown',e=>{if(e.key==='Escape'&&groups.some(g=>!g.menu.hidden)){for(const g of groups)g.menu.hidden=true;e.preventDefault();e.stopImmediatePropagation();s.canvas.focus();}},true);
        function syncSelects(){
            if(!window.CustomSelect)return;
            for(const input of s.dialog.querySelectorAll('select:not([data-gradient])')){
                if(s.options.toolProfile==='smart-edit'&&input.matches('[data-model],[data-resolution],[data-ratio]'))continue;
                const signature=JSON.stringify(Array.from(input.options,o=>[o.value,o.text,o.disabled]));let entry=selects.get(input);
                if(entry?.signature!==signature){entry?.control.destroy();const control=window.CustomSelect.create({value:input.value,options:Array.from(input.options,o=>({...(input.matches('[data-model]')?window.ImageModelOptions.modelOption((s.options.models||[]).find(m=>m.key===o.value)||{key:o.value,name:o.text}):{}),value:o.value,label:o.text,disabled:o.disabled})),visual:input.matches('[data-ratio],[data-crop-ratio]')?'aspect-ratio':'',onSelect:v=>{input.value=v;input.dispatchEvent(new Event('change',{bubbles:true}));syncSelects();}});input.hidden=true;input.after(control.el);control.el.dataset.selectFor=Object.keys(input.dataset)[0];control.el.querySelector('button').setAttribute('aria-label',input.getAttribute('aria-label')||'选择');entry={control,signature};selects.set(input,entry);}
                if(entry.control.getValue()!==input.value)entry.control.setValue(input.value);
                entry.control.el.querySelector('button').disabled=s.busy||input.disabled||!input.options.length;
            }
        }
        const persistentCrop=s.options.toolProfile==='manual-edit'||s.options.hostedToolbar;
        const hasOwn=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
        const cropOnly=s.options.cropOnly;
        const cropConfirm=cropOnly?s.dialog.querySelector('[data-action=confirm]'):null;
        function cropBounds(){return cropOnly?{x:0,y:0,right:s.doc.width,bottom:s.doc.height}:null;}
        function fitCropWithinSource(){if(cropOnly)s.crop=window.CropInteraction.fitWithinSource(s.crop,s.doc);}
        function syncCrop(){
            if(cropOnly){
                const pixels=s.crop&&window.CropInteraction.rasterRect(s.crop);
                const selected=pixels&&pixels.width>0&&pixels.height>0;
                cropConfirm.disabled=s.busy||s.drag?.type==='crop'||!selected;
                if(s.cropDimensions){
                    const format=(width,height)=>`${width} × ${height} px`;
                    s.cropDimensions.input.textContent=selected?format(pixels.width,pixels.height):'拖动框选';
                    if(s.cropDimensions.output)s.cropDimensions.output.textContent=selected?format(pixels.width*4,pixels.height*4):'—';
                }
                s.cropBlur?.sync();
            }
            q('crop-custom').hidden=q('crop-ratio').value!=='custom';
            if(!s.crop)return;
            q('crop-transparent').setAttribute('aria-pressed',String(!s.cropBackground));
            for(const k of ['x','y','width','height'])q('crop-'+k).value=Math.round(s.crop[k]);
        }
        function cropOutput(){
            if(!persistentCrop)return null;const rect=s.crop||s.cropDraft;if(!rect)return null;
            const output=window.CropInteraction.validateRect(rect,{maxArea:36000000,maxCoordinate:1000000});
            const background=s.crop?s.cropBackground:hasOwn(s,'cropDraftBackground')?s.cropDraftBackground:s.doc.canvasBackground||null;
            return {...output,background};
        }
        function hasCropChange(){let output;try{output=cropOutput();}catch{return true;}return Boolean(output&&(output.x!==0||output.y!==0||output.width!==s.doc.width||output.height!==s.doc.height||(output.background||null)!==(s.doc.canvasBackground||null)));}
        function outputDocument(document){
            const doc=JSON.parse(JSON.stringify(document)),output=cropOutput();if(!output)return doc;
            doc.width=output.width;doc.height=output.height;doc.canvasBackground=output.background;doc.selection=null;
            for(const l of doc.layers){l.transform=M.multiply([1,0,0,1,-output.x,-output.y],l.transform);l.maskTransform=M.multiply([1,0,0,1,-output.x,-output.y],l.maskTransform);}
            return doc;
        }
        function startCrop(){
            const stored=persistentCrop&&s.cropDraft;
            s.cropBackground=stored?(hasOwn(s,'cropDraftBackground')?s.cropDraftBackground:s.doc.canvasBackground||null):s.options.referenceMode?'#ff0000':s.doc.canvasBackground||null;
            q('crop-background').value=s.cropBackground||'#ffffff';
            s.cropSession=persistentCrop?{draft:stored?{...s.cropDraft}:null,hasBackground:hasOwn(s,'cropDraftBackground'),background:s.cropDraftBackground}:null;
            if(cropOnly){s.crop=null;syncCrop();fit(s);return;}
            const sel=s.selection;s.crop=stored?{...s.cropDraft}:s.options.referenceMode&&s.doc.referenceCrop?{...s.doc.referenceCrop}:sel&&!sel.inverse&&sel.shape==='rect'?{x:sel.x*s.doc.width,y:sel.y*s.doc.height,width:sel.width*s.doc.width,height:sel.height*s.doc.height}:{x:0,y:0,width:s.doc.width,height:s.doc.height};
            const r=ratio();if(r&&!stored)setCropRatio(r);syncCrop();fit(s);
        }
        function setCropRatio(r){
            s.crop=window.CropInteraction.resizeToRatio(s.crop,r,{strategy:'area',maxArea:36000000});
            fitCropWithinSource();
        }
        function addResetCropButton(){
            const reset=document.createElement('button');reset.type='button';reset.dataset.referenceResetCrop='';reset.setAttribute('aria-label',cropOnly?'重新框选':'恢复原图范围');reset.title=reset.getAttribute('aria-label');reset.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10a9 9 0 1 1 2.6 8.4"></path><path d="M3 4v6h6"></path></svg>';reset.onclick=()=>{s.options.onReferenceCrop?.(null);restoreCrop();status(s,cropOnly?'':'已恢复原图范围');};cropOptions.append(reset);
        }
        function restoreCrop(){
            if(s.tool!=='crop')return;
            if(cropOnly){s.crop=null;s.cropSnap=null;syncCrop();render(s);return;}
            s.crop={...(s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height})};
            const r=ratio();if(r&&Math.abs(s.crop.width/s.crop.height-r)>.005)q('crop-ratio').value='free';
            syncCrop();syncSelects();fit(s);
        }
        function updateCropView(){
            if(cropOnly)render(s);
            else fit(s);
        }
        function centerCrop(view=s,base=null,autoFit=true){
            if(s.options.cropOnly)return;
            const next=autoFit?window.CropInteraction.centeredPreview(s.crop,s.stage.getBoundingClientRect(),view,cropInsets(s)):{zoom:view.zoom,pan:{x:view.pan.x+(base.x+base.width/2-s.crop.x-s.crop.width/2)*view.zoom,y:view.pan.y+(base.y+base.height/2-s.crop.y-s.crop.height/2)*view.zoom}};
            s.zoom=next.zoom;s.pan=next.pan;s.referenceAutoFit=autoFit;
            s.options.onReferenceViewportChange?.(s);
        }
        function nudgeCrop(dx,dy){
            const base={...s.crop},view={zoom:s.zoom,pan:{...s.pan}},autoFit=s.referenceAutoFit!==false;
            s.crop=window.CropInteraction.drag({base:s.crop,start:{x:0,y:0},current:cropOnly?{x:dx,y:dy}:{x:-dx,y:-dy},handle:'move',source:s.doc,bounds:cropBounds(),snap:false,minOverlap:1}).rect;
            syncCrop();saveReferenceCrop();
            if(s.options.cropOnly)updateCropView();
            else{centerCrop(view,base,autoFit);render(s);}
        }
        function saveReferenceCrop(){
            if(!s.options.referenceMode||!s.crop)return true;
            try{const c=window.ReferencePreparation.cropRect(s.crop,s.doc.width,s.doc.height);if(JSON.stringify(c)!==JSON.stringify(s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height}))s.options.onReferenceCrop?.(c);s.crop={...c};syncCrop();render(s);return true;}
            catch(error){status(s,error.message,true);s.crop={...(s.doc.referenceCrop||{x:0,y:0,width:s.doc.width,height:s.doc.height})};syncCrop();render(s);return false;}
        }
        function endCrop(apply){
            if(s.options.cropOnly){
                s.dialog.querySelector(apply?'[data-action=confirm]':'[data-action=close]').click();
                return true;
            }
            if(s.options.referenceMode){if(apply&&!saveReferenceCrop())return false;s.crop=null;s.tool='move';refresh(s);return true;}
            if(persistentCrop){
                if(apply&&s.crop){try{cropOutput();}catch(error){status(s,error.message,true);return false;}s.cropDraft={...s.crop};s.cropDraftBackground=s.cropBackground;s.dirty=s.dirty||hasCropChange();}
                else if(!apply){const session=s.cropSession;if(session?.draft)s.cropDraft={...session.draft};else delete s.cropDraft;if(session?.hasBackground)s.cropDraftBackground=session.background;else delete s.cropDraftBackground;}
                s.crop=null;s.cropSession=null;s.tool='move';s.options.onReferenceChange?.();refresh(s);return true;
            }
            if(apply&&s.crop){let c;try{c=window.CropInteraction.validateRect(s.crop,{maxArea:36000000,maxCoordinate:1000000});}catch(error){status(s,error.message,true);return false;}
                change(s,()=>{s.doc.width=c.width;s.doc.height=c.height;s.doc.canvasBackground=s.cropBackground;for(const l of s.doc.layers){l.transform=M.multiply([1,0,0,1,-c.x,-c.y],l.transform);l.maskTransform=M.multiply([1,0,0,1,-c.x,-c.y],l.maskTransform);}s.selection=null;});
            }
            s.crop=null;s.tool='move';if(apply)fit(s);refresh(s);return true;
        }
        function ratio(){return window.CropInteraction.parseRatio(q('crop-ratio').value,[q('crop-ratio-w').value,q('crop-ratio-h').value],{maxPart:10000});}
        function swapCrop(){if(!s.crop)return;const c=s.crop,cx=c.x+c.width/2,cy=c.y+c.height/2;[c.width,c.height]=[c.height,c.width];c.x=cx-c.width/2;c.y=cy-c.height/2;fitCropWithinSource();const input=q('crop-ratio');if(input.value==='custom'){const a=q('crop-ratio-w'),b=q('crop-ratio-h');[a.value,b.value]=[b.value,a.value];}else if(input.value!=='free')input.value=input.value.split(':').reverse().join(':');syncCrop();syncSelects();saveReferenceCrop();updateCropView();}
        q('crop-swap').onclick=()=>{if(s.busy)return;swapCrop();s.canvas.focus();};
        q('crop-background').addEventListener('input',()=>{if(s.busy||!s.crop)return;s.cropBackground=q('crop-background').value;syncCrop();render(s);});
        q('crop-background').addEventListener('change',()=>{if(s.busy||!s.crop)return;s.cropBackground=q('crop-background').value;syncCrop();render(s);});
        q('crop-transparent').onclick=()=>{if(s.busy||!s.crop)return;s.cropBackground=s.cropBackground?null:q('crop-background').value;syncCrop();render(s);};
        s.dialog.addEventListener('click',e=>{
            if(s.busy)return;
            const b=e.target.closest('[data-auto-mode],[data-gradient-mode],[data-crop-action]');if(!b)return;
            if(b.dataset.autoMode)q('auto').checked=b.dataset.autoMode==='on';
            if(b.dataset.gradientMode){grad.value=b.dataset.gradientMode;s.gradientTool?.options();}
            if(b.dataset.cropAction)endCrop(b.dataset.cropAction==='apply');
            refresh(s);s.canvas.focus();
        });
        s.dialog.addEventListener('change',e=>{
            if(s.busy)return;
            const t=e.target;
            if(t.matches('[data-selection-feather]')){const n=Math.max(0,Math.min(500,Number(t.value)||0));s.selectionFeather=n;if(s.selection)change(s,()=>{s.selection.feather=n;});t.value=n;}
            if(t.closest('[data-crop-options]')&&t!==q('crop-background')){
                if(s.crop){
                    const r=ratio();
                    if(t.matches('[data-crop-ratio],[data-crop-ratio-w],[data-crop-ratio-h]')){
                        if(r)setCropRatio(r);
                    }else{
                        for(const k of ['x','y','width','height'])s.crop[k]=Number(q('crop-'+k).value);
                        if(r){if(t===q('crop-height'))s.crop.width=s.crop.height*r;else s.crop.height=s.crop.width/r;}
                        fitCropWithinSource();
                    }
                    syncCrop();saveReferenceCrop();
                    if(s.crop.width>0&&s.crop.height>0)updateCropView();else render(s);
                }else if(cropOnly)syncCrop();
            }
            syncSelects();
        });
        cropOptions.addEventListener('keydown',e=>{if(e.defaultPrevented||e.target.closest('.sys-select')||s.options.cropOnly&&e.key==='Enter'&&e.target.closest('button'))return;if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();if(e.key==='Enter'&&e.target.matches('input'))e.target.dispatchEvent(new Event('change',{bubbles:true}));if(!s.options.referenceMode)endCrop(e.key==='Enter');s.canvas.focus();}});
        function cropPoints(){const c=s.crop;return [[0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5]].map(([x,y])=>({x:c.x+x*c.width,y:c.y+y*c.height}));}
        function cropHit(p){
            const c=s.crop,points=cropPoints(),radius=12/s.zoom;
            const corner=[0,2,4,6].map(i=>({i,d:Math.hypot(points[i].x-p.x,points[i].y-p.y)})).sort((a,b)=>a.d-b.d)[0];
            if(corner.d<=radius)return corner.i;
            const x=p.x>=c.x-radius&&p.x<=c.x+c.width+radius,y=p.y>=c.y-radius&&p.y<=c.y+c.height+radius;
            const edges=[{i:1,d:x?Math.abs(p.y-c.y):Infinity},{i:3,d:y?Math.abs(p.x-c.x-c.width):Infinity},{i:5,d:x?Math.abs(p.y-c.y-c.height):Infinity},{i:7,d:y?Math.abs(p.x-c.x):Infinity}].sort((a,b)=>a.d-b.d);
            return edges[0].d<=8/s.zoom?edges[0].i:-1;
        }
        return {finishOpacity,endCrop,saveReferenceCrop,startCrop,restoreCrop,addResetCropButton,swapCrop,nudgeCrop,syncCrop,syncSelects,cropOutput,hasCropChange,outputDocument,selectionTool:()=>groups[0]?.current||'rect',shapeTool:()=>groups[1]?.current||'markRect',fillTool:()=>groups[2]?.current||'gradient',
            cursor(p){if(s.tool!=='crop'||!s.crop)return null;const i=s.drag?.type==='crop'?s.drag.handle:cropHit(p);if(i>=0)return ['nwse-resize','ns-resize','nesw-resize','ew-resize','nwse-resize','ns-resize','nesw-resize','ew-resize'][i];const c=s.crop;return p.x>=c.x&&p.y>=c.y&&p.x<=c.x+c.width&&p.y<=c.y+c.height?'move':'crosshair';},
            toolChanged(previous){syncGroups();s.cropSnap=null;if(s.tool==='crop'&&previous!=='crop')startCrop();else if(s.tool!=='crop')s.crop=null;},
            refresh(){syncOpacity();if(s.busy||opacityLayer()?.locked){opacityPanel.hidden=true;opacityToggle.setAttribute('aria-expanded','false');}positionOpacity();transformToggle.hidden=s.tool!=='move'||Boolean(s.transforming);q('show-transform-controls').checked=Boolean(s.showTransformControls);q('auto-modes').hidden=s.tool!=='move'||Boolean(s.transforming);q('auto').closest('label').hidden=true;for(const b of modes.querySelectorAll('button'))b.setAttribute('aria-pressed',String(q('auto').checked===(b.dataset.autoMode==='on')));for(const b of visual.querySelectorAll('button'))b.setAttribute('aria-pressed',String(grad.value===b.dataset.gradientMode));feather.hidden=!s.selection&&!['rect','ellipse'].includes(s.tool);q('selection-feather').value=s.selection?.feather??s.selectionFeather??0;cropOptions.hidden=s.tool!=='crop';if(s.tool==='crop'){q('mask-options').hidden=true;q('selection-options').hidden=true;feather.hidden=true;}syncCrop();syncSelects();if(s.transforming)for(const child of options.children)if(!child.classList.contains('ile-transform'))child.hidden=true;options.classList.toggle('is-empty',!Array.from(options.children).some(el=>!el.hidden&&getComputedStyle(el).display!=='none'));},
            pointerDown(p,e={}){
                if(s.tool!=='crop'||(!s.crop&&!cropOnly))return false;
                const handle=s.crop?cropHit(p):-1;
                if(cropOnly&&handle<0&&(p.x<0||p.y<0||p.x>=s.doc.width||p.y>=s.doc.height))return true;
                const c=s.crop||{x:0,y:0,width:s.doc.width,height:s.doc.height};
                const inside=Boolean(s.crop)&&p.x>=c.x&&p.y>=c.y&&p.y<=c.y+c.height&&p.x<=c.x+c.width;
                const initial=window.CropInteraction.beginGesture(c,p,s);
                s.cropSnap=null;s.drag={type:'crop',...initial,origin:{crop:s.crop?initial.base:null,view:initial.view,autoFit:s.referenceAutoFit},handle,inside:inside&&!(e.shiftKey&&handle<0),autoFit:s.referenceAutoFit,moved:false};return true;
            },
            pointerMove(p,e={}){
                const d=s.drag;if(d?.type!=='crop')return false;
                // Never derive a live gesture from a view that can be resized by
                // the host. Its initial transform owns all pointer conversions.
                const canvas=s.canvas.getBoundingClientRect(),screen=Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)?{x:e.clientX-canvas.left,y:e.clientY-canvas.top}:{x:d.view.pan.x+p.x*d.view.zoom,y:d.view.pan.y+p.y*d.view.zoom};
                d.screen=screen;
                p=window.CropInteraction.gesturePoint(d,screen);
                if(!d.moved&&Math.hypot(p.x-d.start.x,p.y-d.start.y)*d.view.zoom<3)return true;
                d.moved=true;
                const handle=d.handle<0?(d.inside?'move':'draw'):window.CropInteraction.handles[d.handle];
                p=window.CropInteraction.gesturePoint(d,screen,{handle,symmetric:Boolean(e.altKey),centered:!s.options.cropOnly});
                const {rect,guides}=window.CropInteraction.drag({base:d.base,start:d.start,current:p,handle,
                    source:s.doc,bounds:cropBounds(),ratio:ratio()||(e.shiftKey?(handle==='draw'?1:d.base.width/d.base.height):null),
                    symmetric:Boolean(e.altKey),snap:!(e.ctrlKey||e.metaKey),snapThreshold:8/d.view.zoom,
                    minSize:{width:Math.min(d.base.width,12/d.view.zoom),height:Math.min(d.base.height,12/d.view.zoom)},maxArea:36000000,minOverlap:1});
                s.crop=rect;s.cropSnap=guides.x!==null||guides.y!==null?guides:null;
                syncCrop();centerCrop(d.view,d.base,d.autoFit!==false);render(s);return true;
            },
            rebaseCropGesture(){
                const d=s.drag;if(d?.type!=='crop'||!d.screen||!s.crop)return;
                d.base={...s.crop};d.view={zoom:s.zoom,pan:{...s.pan}};
                d.start={x:(d.screen.x-s.pan.x)/s.zoom,y:(d.screen.y-s.pan.y)/s.zoom};d.autoFit=s.referenceAutoFit;
            },
            cropModifiers(e){
                const d=s.drag;if(d?.type!=='crop'||!d.screen||!['Shift','Alt','Control','Meta'].includes(e.key))return;
                const canvas=s.canvas.getBoundingClientRect();
                e.preventDefault();this.pointerMove(null,{clientX:canvas.left+d.screen.x,clientY:canvas.top+d.screen.y,shiftKey:e.shiftKey,altKey:e.altKey,ctrlKey:e.ctrlKey,metaKey:e.metaKey});
            },
            pointerEnd(cancel){
                const d=s.drag;if(d?.type!=='crop')return false;
                s.drag=null;s.cropSnap=null;
                if(cancel||!d.moved){
                    s.crop=d.origin.crop;
                    if(cancel){s.zoom=d.origin.view.zoom;s.pan=d.origin.view.pan;s.referenceAutoFit=d.origin.autoFit;}
                    syncCrop();render(s);s.options.onReferenceViewportChange?.(s);return true;
                }
                syncCrop();saveReferenceCrop();if(s.options.cropOnly||d.autoFit!==false)updateCropView();else{centerCrop(d.view,d.base,false);render(s);}return true;
            },
            draw(ctx){
                if(!s.crop)return;
                const c=s.crop,z=s.zoom;ctx.save();
                if(s.cropSnap){
                    ctx.strokeStyle='#60a5fa';ctx.lineWidth=1/z;ctx.setLineDash([4/z,4/z]);
                    if(s.cropSnap.x!==null){ctx.beginPath();ctx.moveTo(s.cropSnap.x,0);ctx.lineTo(s.cropSnap.x,s.doc.height);ctx.stroke();}
                    if(s.cropSnap.y!==null){ctx.beginPath();ctx.moveTo(0,s.cropSnap.y);ctx.lineTo(s.doc.width,s.cropSnap.y);ctx.stroke();}
                }
                ctx.setLineDash([]);ctx.lineWidth=3/z;ctx.strokeStyle='rgba(0,0,0,.55)';ctx.strokeRect(c.x,c.y,c.width,c.height);
                ctx.lineWidth=1/z;ctx.strokeStyle='#fff';ctx.strokeRect(c.x,c.y,c.width,c.height);
                ctx.globalAlpha=.5;
                for(let i=1;i<3;i++){ctx.beginPath();ctx.moveTo(c.x+c.width*i/3,c.y);ctx.lineTo(c.x+c.width*i/3,c.y+c.height);ctx.moveTo(c.x,c.y+c.height*i/3);ctx.lineTo(c.x+c.width,c.y+c.height*i/3);ctx.stroke();}
                ctx.globalAlpha=1;
                const points=cropPoints(),arm=Math.min(16/z,c.width/4,c.height/4);
                // Bracket corners and edge bars remain readable on light and dark pixels.
                for(const [color,width] of [['rgba(0,0,0,.65)',5],['#fff',3]]){
                    ctx.strokeStyle=color;ctx.lineWidth=width/z;ctx.beginPath();
                    points.forEach((p,i)=>{
                        if(i%2===0){const dx=i===0||i===6?arm:-arm,dy=i<4?arm:-arm;ctx.moveTo(p.x+dx,p.y);ctx.lineTo(p.x,p.y);ctx.lineTo(p.x,p.y+dy);}
                        else if(i===1||i===5){ctx.moveTo(p.x-arm/2,p.y);ctx.lineTo(p.x+arm/2,p.y);}
                        else{ctx.moveTo(p.x,p.y-arm/2);ctx.lineTo(p.x,p.y+arm/2);}
                    });ctx.stroke();
                }
                if(!s.options.cropOnly){
                    const text=`${Math.round(c.width)} × ${Math.round(c.height)}`,cx=c.x+c.width/2,cy=c.y+c.height+17/z;
                    ctx.font=`500 ${11/z}px system-ui, sans-serif`;const labelWidth=ctx.measureText(text).width+16/z;
                    ctx.fillStyle='rgba(20,24,32,.8)';ctx.fillRect(cx-labelWidth/2,cy-10/z,labelWidth,20/z);
                    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,cx,cy);
                }
                ctx.restore();
            },
            destroy(){window.removeEventListener('resize',positionOpacity);for(const {control} of selects.values())control.destroy();s.selectionCoverage=null;}
        };
    }
    window.ImageLayerControls={attach,coverage,constrain,selectionEdit};
})();
