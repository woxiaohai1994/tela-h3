(function (global) {
    'use strict';
    // Read the old format with its own renderer. Product editors all use the
    // shared layer workspace; this offscreen frame is only a format importer.
    async function importDocument(url, cropState) {
        if (cropState?.layerDocument) {
            return global.ImageLayerDocument.validate(cropState.layerDocument);
        }
        const frame = document.createElement('iframe');
        frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:800px;visibility:hidden;pointer-events:none';
        frame.src = '/crop-editor-standalone.html?mode=embedded&v=legacy-import-20261109';
        let stop;
        try {
            const ready = new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('旧编辑草稿读取超时，请重试')), 30000);
                const receive = event => {
                    if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
                    if (event.data?.type === 'cropEditorImageLoaded') resolve();
                    if (event.data?.type === 'cropEditorImageError') reject(Error(event.data.error));
                };
                global.addEventListener('message', receive);
                frame.onload = () => frame.contentWindow.cropEditorInstance.loadImageFromDataUrl(url, cropState);
                frame.onerror = () => reject(Error('旧编辑草稿读取失败，请重试'));
                stop = () => { clearTimeout(timer); global.removeEventListener('message', receive); };
            });
            document.body.append(frame); await ready;
            const editor = frame.contentWindow.cropEditorInstance, M = global.ImageLayerDocument;
            if(cropState&&(Number(cropState.imageWidth)!==editor.imgW||Number(cropState.imageHeight)!==editor.imgH))throw Error('旧草稿与原图尺寸不匹配，请从原图重新打开；原草稿未修改');
            const rect = global.CropInteraction.validateRect(global.CropInteraction.fromOffsets(editor, editor.imgW, editor.imgH),{maxArea:36000000,maxCoordinate:1000000});
            const doc = M.initial({base_url:url,geometry_json:'{"singleImage":true}'}, editor.imgW, editor.imgH);
            doc.width = rect.width; doc.height = rect.height;
            const base = doc.layers[0]; base.transform = [1,0,0,1,-rect.x,-rect.y]; base.maskTransform = [...base.transform];
            // Canvas text resolves fonts from its owning document. Keep raster
            // surfaces in the legacy frame so a host font cannot change old text.
            const surface = (width, height) => Object.assign(frame.contentDocument.createElement('canvas'), {width,height});
            const add = (canvas, name, annotation, x, y, kind = 'annotation') => {
                const layer = {...base, id:M.uid(), name, kind, annotation, locked:false,
                    width:canvas.width, height:canvas.height, source:canvas.toDataURL('image/png'),
                    transform:[1,0,0,1,x,y], maskTransform:[1,0,0,1,x,y]};
                doc.layers.push(layer); doc.activeId = layer.id; canvas.width = canvas.height = 1;
            };
            if (editor.fillColor !== 'transparent' && editor.getCropExpansionRects({x:0,y:0,w:doc.width,h:doc.height},{x:-rect.x,y:-rect.y,w:editor.imgW,h:editor.imgH}).length) {
                const canvas = surface(doc.width,doc.height), context = canvas.getContext('2d'); context.fillStyle = editor.fillColor;
                for (const r of editor.getCropExpansionRects({x:0,y:0,w:doc.width,h:doc.height},{x:-rect.x,y:-rect.y,w:editor.imgW,h:editor.imgH})) context.fillRect(...r);
                add(canvas,'扩展背景',null,0,0,'image'); doc.layers.unshift(doc.layers.pop());
            }
            if (editor.allPaths.some(path => path?.length)) {
                const canvas = surface(doc.width,doc.height), context = canvas.getContext('2d');
                for (const path of editor.allPaths) editor.drawPaintPath(context,path,1,-rect.x,-rect.y);
                add(canvas,'画笔标记',{type:'brush',color:'#ef4444',size:1,opacity:1,text:''},0,0);
            }
            const objectSurface=editor.objects.length?surface(doc.width,doc.height):null;
            for (const object of editor.objects) {
                const bounds = editor.getAnnotationObjectWorldBounds(object);
                if (!bounds) throw Error('旧草稿包含无法转换的标记，未修改原草稿');
                const x = Math.floor(bounds.x), y = Math.floor(bounds.y), width = Math.max(1,Math.ceil(bounds.x+bounds.w)-x), height = Math.max(1,Math.ceil(bounds.y+bounds.h)-y);
                const canvas = surface(width,height), context = canvas.getContext('2d'),px=x-rect.x,py=y-rect.y;
                if(px>=0&&py>=0&&px+width<=doc.width&&py+height<=doc.height){
                    // Keep the old renderer's device-space origin for antialiased
                    // vector edges, then extract the object's editable surface.
                    const full=objectSurface.getContext('2d');full.clearRect(0,0,doc.width,doc.height);
                    editor.drawAnnotationObject(full,object,{offsetX:-rect.x,offsetY:-rect.y});
                    context.drawImage(objectSurface,-px,-py);
                }else editor.drawAnnotationObject(context,object,{offsetX:-x,offsetY:-y});
                const type = object.type === 'mark' ? (object.shape === 'ellipse' ? 'ellipse' : 'rect') : object.type;
                const annotation = {type,color:object.color||'#ef4444',size:Math.max(1,Math.min(1000,Number(object.size||object.width)||28)),opacity:object.opacity??1,text:String(object.text||object.number||object.numberLabel||'')};
                if (type === 'arrow') Object.assign(annotation,{start:{x:object.x1-x,y:object.y1-y},end:{x:object.x2-x,y:object.y2-y}});
                if (['rect','ellipse'].includes(type)) Object.assign(annotation,{color:object.strokeColor||object.outlineColor||annotation.color,strokeWidth:Number(object.strokeWidth||object.outlineWidth)||0,fillColor:object.color||null,fillOpacity:object.opacity??1,geometry:{x:Math.min(object.x,object.x+object.w)-x,y:Math.min(object.y,object.y+object.h)-y,width:Math.abs(object.w),height:Math.abs(object.h)}});
                if (type === 'number') Object.assign(annotation,{anchor:{x:object.x-x,y:object.y-y},badgeSize:annotation.size});
                add(canvas,({text:'文字',number:'编号',arrow:'箭头',rect:'矩形',ellipse:'椭圆'})[type],annotation,x-rect.x,y-rect.y);
            }
            if(objectSurface)objectSurface.width=objectSurface.height=1;
            return M.validate(doc);
        } finally { stop?.(); frame.remove(); }
    }
    function snapshot(s, serialize = false) {
        const doc = serialize ? s.workspace.serialize() : s.controls.outputDocument?.(s.doc) || s.doc;
        const base = doc.layers.find(layer => layer.id === 'original') || doc.layers.find(layer => layer.kind !== 'annotation');
        const left = base.transform[4], top = base.transform[5];
        return {layerDocument:doc,imageWidth:base.width,imageHeight:base.height,left,top,
            right:doc.width-base.width-left,bottom:doc.height-base.height-top,
            selectedRatio:s.dialog.querySelector('[data-crop-ratio]').value,fillColor:doc.canvasBackground||'transparent'};
    }
    function exportComposite(s, {includeClean = false, previewMaxSide = 0, preferOriginal = false, smartEdit} = {}) {
        if (s.busy) throw Error('请等待当前图片操作完成');
        s.smartTextSession?.finish(true); s.smartDrawing?.commit();
        const full = s.workspace.composite(), cropState = snapshot(s, true);
        let preview = full;
        if (previewMaxSide && Math.max(full.width,full.height) > previewMaxSide) {
            const scale = previewMaxSide/Math.max(full.width,full.height);
            preview = Object.assign(document.createElement('canvas'),{width:Math.round(full.width*scale),height:Math.round(full.height*scale)});
            preview.getContext('2d').drawImage(full,0,0,preview.width,preview.height);
        }
        const marked = smartEdit && global.ReferencePreparation.visibleMarks(cropState.layerDocument).length > 0;
        const result = {dataUrl:marked ? global.ImageLayerWorkspace.smartEditAnnotationImage(full, smartEdit.imageSize) : preview.toDataURL('image/png'),cropState,unchanged:preferOriginal&&!s.dirty};
        if (includeClean || marked) {
            const clean = s.workspace.composite(false);
            result.cleanDataUrl = clean.toDataURL('image/png');
            clean.width = clean.height = 1;
        }
        if (includeClean) {const box=s.canvas.getBoundingClientRect();result.viewFrame={x:box.left+s.pan.x,y:box.top+s.pan.y,width:s.doc.width*s.zoom,height:s.doc.height*s.zoom};}
        if (preview !== full) preview.width = preview.height = 1;
        full.width = full.height = 1; return result;
    }
    async function mount(container, url, options = {}) {
        const doc = options.cropState ? await importDocument(url, options.cropState) : undefined;
        if (options.shouldOpen?.() === false) return null;
        let session;
        const changed = () => {if(session&&!session.closed)options.onChange?.({cropState:snapshot(session),canUndo:!!session.undo.length,canRedo:!!session.redo.length});};
        session = await global.ImageLayerEditor.open({url,document:doc,container,toolProfile:'smart-edit',hostedToolbar:true,markerPromptHost:options.markerPromptHost,onStatus:options.onStatus,onEscape:options.onEscape,onSave:options.onSave,
            previewRadius:options.previewRadius, getFitInsets:options.getFitInsets,onReferenceChange:changed,onReferenceViewportChange:options.onViewportChange,
            preserveViewportOnResize:options.preserveViewportOnResize===true,onClose:options.onClose});
        session.dialog.classList.add('ile-hosted-edit');
        session.dialog.querySelector('footer').hidden=true;
        session.dialog.querySelector('[data-action=close]').hidden=true;
        if (options.tool) command(session,{type:'setTool',tool:options.tool});
        if (options.getFitInsets) global.ImageLayerEditor.fitReferenceViewport(session);
        changed(); return session;
    }
    function command(s, message) {
        if (!s || s.closed || s.busy) return false;
        const click = action => s.dialog.querySelector(`[data-action=${action}]`)?.click();
        const toolMap = {select:'move',extend:'crop',mark:'markRect',ellipse:'markEllipse',zoom:'pan'};
        const type = message.type;
        if (type === 'setTool') {const tool=toolMap[message.tool]||message.tool;if(s.tool!==tool)s.dialog.querySelector(`[data-tool=${tool}]`)?.click();}
        else if (['undoEdit','redoEdit','resetViewport','clearMarks','clearPaint','deleteSelected'].includes(type)) click(({undoEdit:'undo',redoEdit:'redo',resetViewport:'fit',clearMarks:'clear-marks',clearPaint:'clear-marks',deleteSelected:'delete'})[type]);
        else if (type === 'focusSurface') s.canvas.focus({preventScroll:true});
        else if (type === 'finishCrop') {s.controls.endCrop(true);global.ImageLayerEditor.refreshReferenceView(s);}
        else if (type === 'setCropRatio') {if(s.tool!=='crop')command(s,{type:'setTool',tool:'extend'});const input=s.dialog.querySelector('[data-crop-ratio]');input.value=message.ratio||'free';input.dispatchEvent(new Event('change',{bubbles:true}));}
        else if (type === 'wheelZoom' || type === 'navigateWheel') global.ImageLayerEditor.zoomReferenceViewport(s,Math.exp(-(Number(message.deltaY)||0)*.001),{clientX:message.clientX??message.x,clientY:message.clientY??message.y});
        else if (type === 'setZoom') global.ImageLayerEditor.zoomReferenceViewport(s,message.zoom/s.zoom);
        else return false;
        return true;
    }
    global.ImageEditorLegacy = {importDocument,snapshot,exportComposite,mount,command};
})(window);
