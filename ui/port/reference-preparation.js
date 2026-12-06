(function(root, factory) {
    const api = factory(typeof module === 'object' && module.exports
        ? require('./prompt-image-reference-document') : root.PromptImageReferenceDocument,
        typeof module === 'object' && module.exports ? require('./crop-interaction') : root.CropInteraction,
        typeof module === 'object' && module.exports ? require('./marker-target-coordinates') : root.MarkerTargetCoordinates,
        () => typeof module === 'object' && module.exports ? require('./image-layer-document') : root.ImageLayerDocument);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ReferencePreparation = api;
})(typeof window === 'undefined' ? globalThis : window, function(References, CropInteraction, Coordinates, layerDocument) {
    'use strict';
    // Each preset names the image's job and writes a complete, editable instruction.
    // Explicit source roles work more reliably than a loose list of visual keywords
    // when several reference images are sent to the same generation request.
    const roleGroups = [
        { id:'common', label:'常用', roles:[
            { label:'编辑底图', value:'以这张图片作为编辑底图，保留未明确要求修改的内容。' },
            { label:'主体参考', value:'参考这张图片中的主体身份与核心外观特征。' },
            { label:'产品参考', value:'参考这张图片中的产品外观、结构与品牌细节。' },
            { label:'构图参考', value:'参考这张图片的构图、主体位置与画面层次。' },
            { label:'风格参考', value:'参考这张图片的整体视觉风格与表现手法。' },
            { label:'背景参考', value:'参考这张图片的背景环境与场景设定。' }
        ]},
        { id:'people', label:'人物', roles:[
            { label:'人物外貌', value:'参考这张图片中人物的身份、脸部与外貌特征。' },
            { label:'姿势动作', value:'参考这张图片中人物的姿势、动作与肢体关系。' },
            { label:'表情神态', value:'参考这张图片中人物的表情、视线与情绪状态。' },
            { label:'服装造型', value:'参考这张图片中人物的服装款式、穿搭与造型。' },
            { label:'发型参考', value:'参考这张图片中人物的发型、发色与头发质感。' },
            { label:'配饰参考', value:'参考这张图片中人物佩戴的配饰及其位置关系。' }
        ]},
        { id:'scene', label:'镜头与画面', roles:[
            { label:'镜头视角', value:'参考这张图片的相机视角、机位与透视关系。' },
            { label:'景别范围', value:'参考这张图片的景别、取景范围与主体占比。' },
            { label:'空间布局', value:'参考这张图片中元素的空间布局与前后层次。' },
            { label:'场景环境', value:'参考这张图片的地点、环境与场景元素。' },
            { label:'光影效果', value:'参考这张图片的光源方向、明暗关系与阴影效果。' },
            { label:'色彩方案', value:'参考这张图片的主色、配色关系与色彩倾向。' },
            { label:'氛围情绪', value:'参考这张图片的整体氛围、情绪与视觉感受。' }
        ]},
        { id:'design', label:'细节与设计', roles:[
            { label:'材质质感', value:'参考这张图片中物体的材质、表面质感与反光特征。' },
            { label:'纹理图案', value:'参考这张图片中的纹理、图案与装饰元素。' },
            { label:'文字排版', value:'参考这张图片的字体风格与排版关系。' },
            { label:'结构造型', value:'参考这张图片中物体的结构、轮廓与造型比例。' },
            { label:'局部细节', value:'仅参考我在标记或提示词中指定的局部细节。' },
            { label:'标志图形', value:'参考这张图片中的标志、图形及其视觉规范。' },
            { label:'道具元素', value:'参考这张图片中的道具、物件与装饰配置。' },
            { label:'文字内容', value:'使用这张图片中的文字原文。' }
        ]}
    ];
    roleGroups.forEach(group=>group.roles.forEach((role,index)=>{role.id=`${group.id}-${index+1}`;}));
    const roles = roleGroups.flatMap(group=>group.roles.map(role=>role.value));
    const clone = value => JSON.parse(JSON.stringify(value));
    const isLayoutElement = layer => layer?.annotation?.purpose === 'layout-target';
    // Derive target bounds from the same geometry and crop used by the exported image.
    // Stored coordinates remain editable source geometry, never a second cached bbox.
    function layoutBounds(doc,layer) {
        const g=layer?.annotation?.geometry,m=layer?.transform||[1,0,0,1,0,0];
        if(!g||!doc?.width||!doc?.height)return null;
        const crop=doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height};
        const points=[[g.x,g.y],[g.x+g.width,g.y],[g.x+g.width,g.y+g.height],[g.x,g.y+g.height]]
            .map(([x,y])=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]}));
        const left=Math.max(crop.x,Math.min(...points.map(p=>p.x))),top=Math.max(crop.y,Math.min(...points.map(p=>p.y)));
        const right=Math.min(crop.x+crop.width,Math.max(...points.map(p=>p.x))),bottom=Math.min(crop.y+crop.height,Math.max(...points.map(p=>p.y)));
        if(right<=left||bottom<=top)return null;
        const percent=(value,dimension)=>Number((value/dimension*100).toFixed(1));
        return {x:percent(left-crop.x,crop.width),y:percent(top-crop.y,crop.height),width:percent(right-left,crop.width),height:percent(bottom-top,crop.height)};
    }
    function layoutInstructionLabel(doc,layer) {
        const a=layer.annotation;
        if(doc?.referenceLayout)return [`R${a.markerNumber}`,a.elementName?.trim()].filter(Boolean).join(' ');
        const b=layoutBounds(doc,layer);
        const name=a.elementName?` · ${a.elementName}`:'';
        const position=b?`（目标区域 x: ${b.x}%, y: ${b.y}%, 宽: ${b.width}%, 高: ${b.height}%）`:'';
        return `框${a.markerNumber}${name}${position}`;
    }
    function auxiliaryFor(documents) {
        const marks=documents.flatMap(doc=>visibleMarks(doc).filter(layer=>!(doc?.referenceLayout&&isLayoutElement(layer))));if(!marks.length)return '';
        const types=new Set(marks.filter(layer=>!isLayoutElement(layer)).map(layer=>layer.annotation.type)),parts=['图号按输入顺序对应。'];
        if(marks.some(isLayoutElement))parts.push('布局框指定元素位置和大小；以画布左上角为原点，坐标表示框左上角及宽高占画布的百分比。框线、编号、名称及框内描述是布局标注，不绘制到成图；需要出现在画面里的文字按对应描述生成。');
        if(types.has('brush'))parts.push('涂抹指笔迹覆盖区域。');
        if(types.has('rect')||types.has('ellipse'))parts.push('框选指框内区域。');
        if(types.has('number'))parts.push('独立编号指所在位置，同号标记按所属图片区分。');
        if(types.has('arrow'))parts.push('箭头尖端表达用户指向，不自动绑定其他标记。');
        if(types.has('text'))parts.push('画布文字是辅助说明，用户明确要求绘入成品时按用户要求呈现。');
        if(documents.some(doc=>visibleMarks(doc).some(layer=>targetCoordinates(doc,layer)||targetRegion(doc,layer))))parts.push('目标坐标以对应输入图片左上角为原点，x 向右、y 向下，百分比按图片宽高计算。');
        if(types.has('brush')||types.has('rect')||types.has('ellipse'))parts.push('标记颜色仅用于定位，不表示目标颜色。');
        if(types.size)parts.push('按各图片用途及全部用户说明处理；无说明的标记不自动代表修改要求。编号、绘制顺序和重叠不表示覆盖、取消或优先级。按各项修改的物理影响处理必要的光影、反射与遮挡联动。输出不保留工具标记；原图已有图文及用户明确要求呈现的文字不按工具标记删除。');
        return parts.join('');
    }
    const allMarks=doc=>(doc?.layers||[]).filter(l=>l.kind==='annotation'&&l.visible!==false&&l.opacity>0&&l.annotation?.opacity>0);
    function visibleMarks(doc) {
        const marks=allMarks(doc);if(!doc?.referenceCrop)return marks;
        const layout=doc.referenceMarkerLayout;
        if(layout&&JSON.stringify(layout.crop)===JSON.stringify(doc.referenceCrop))return marks.filter(l=>l.semantic||(l.annotation.markerNumber?layout.markers.some(m=>m.id===l.id):markerGeometry(doc,l)));
        return marks.filter(l=>l.semantic||markerGeometry(doc,l));
    }
    function markerGeometry(doc,layer){
        const a=layer.annotation,m=layer.transform||[1,0,0,1,0,0],point=(x,y)=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]}),anchor=point(a.anchor?.x||0,a.anchor?.y||0);
        const crop=doc.referenceCrop;if(!crop)return {x:anchor.x,y:anchor.y};
        if(a.type==='number')return anchor.x>=crop.x&&anchor.x<crop.x+crop.width&&anchor.y>=crop.y&&anchor.y<crop.y+crop.height?anchor:null;
        const g=a.geometry||{x:0,y:0,width:layer.width,height:layer.height};
        let polygon=[point(g.x,g.y),point(g.x+g.width,g.y),point(g.x+g.width,g.y+g.height),point(g.x,g.y+g.height)];
        for(const [axis,bound,sign]of [['x',crop.x,1],['x',crop.x+crop.width,-1],['y',crop.y,1],['y',crop.y+crop.height,-1]]){
            const input=polygon;polygon=[];
            for(let i=0;i<input.length;i++){const p=input[i],q=input[(i+1)%input.length],inside=sign*(p[axis]-bound)>=0,next=sign*(q[axis]-bound)>=0;
                if(inside)polygon.push(p);if(inside!==next){const t=(bound-p[axis])/(q[axis]-p[axis]);polygon.push({x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)});}}
        }
        if(polygon.length<3)return null;
        const area=Math.abs(polygon.reduce((n,p,i)=>{const q=polygon[(i+1)%polygon.length];return n+p.x*q.y-q.x*p.y;},0))/2;if(area<.01)return null;
        return {x:Math.max(crop.x,Math.min(crop.x+crop.width,anchor.x)),y:Math.max(crop.y,Math.min(crop.y+crop.height,anchor.y)),polygon};
    }
    function computeMarkerLayout(doc,probe){
        const crop=doc.referenceCrop;if(!crop)return null;
        const markers=[];
        for(const layer of allMarks(doc)){
            const a=layer.annotation;if(!a.markerNumber)continue;
            let geometry=markerGeometry(doc,layer);if(!geometry)continue;
            if(a.type==='brush'&&probe){geometry=probe(layer,crop,geometry);if(!geometry)continue;}
            const transform=layer.transform||[1,0,0,1,0,0];
            const scale=Math.hypot(transform[0],transform[1]),original=(a.badgePercent==null?(a.badgeSize??54):Math.min(doc.width,doc.height)*a.badgePercent/100)*scale;
            const baseSize=Math.max(.1,Math.min(original,Math.min(crop.width,crop.height)*.4)),pad=baseSize*.57;
            // Global size changes scale around the existing crop anchor, without moving it.
            const size=doc.referenceBadgePercent==null?baseSize:Math.max(.1,Math.min(Math.min(doc.width,doc.height)*doc.referenceBadgePercent/100*scale,Math.min(crop.width,crop.height)*.4));
            markers.push({id:layer.id,x:Math.max(crop.x+pad,Math.min(crop.x+crop.width-pad,geometry.x)),y:Math.max(crop.y+pad,Math.min(crop.y+crop.height-pad,geometry.y)),size});
        }
        return {crop:{...crop},markers};
    }
    // Describe the user's visible replacement rectangles in the exported image's coordinates.
    function regionSignature(doc,layer) {
        const a=layer.annotation;
        const local=a.type==='arrow'?a.end:a.type==='number'?a.anchor:null;
        if (local) {
            const point=layerDocument().point(layer.transform || [1,0,0,1,0,0],local.x,local.y);
            return JSON.stringify([a.type,point,doc.referenceCrop || null,doc.width,doc.height]);
        }
        return JSON.stringify([layer.transform,a.geometry,doc.referenceCrop || null,doc.width,doc.height]);
    }
    function recognitionArea(doc, layer) {
        const crop = doc.referenceCrop || {x:0, y:0, width:doc.width, height:doc.height};
        const a = layer.annotation;
        if (a.type === 'rect') {
            const polygon = markerGeometry({...doc,referenceCrop:crop}, layer)?.polygon;
            if (!polygon?.length) return null;
            const xs = polygon.map(p=>p.x), ys = polygon.map(p=>p.y);
            const x = Math.min(...xs), y = Math.min(...ys);
            return {crop, polygon, region:{x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}};
        }
        const local = a.type === 'arrow' ? a.end : a.type === 'number' ? a.anchor : null;
        if (!local) return null;
        const point = layerDocument().point(layer.transform || [1,0,0,1,0,0],local.x,local.y);
        if (point.x < crop.x || point.x >= crop.x+crop.width || point.y < crop.y || point.y >= crop.y+crop.height) return null;
        // Keep neighboring pixels for context, including when the tip is at the crop edge.
        const width = crop.width * .42, height = crop.height * .34;
        const x = Math.max(crop.x, Math.min(point.x-width/2,crop.x+crop.width-width));
        const y = Math.max(crop.y, Math.min(point.y-height/2,crop.y+crop.height-height));
        return {crop,point,region:{x,y,width,height}};
    }
    function regionCandidates(info) {
        const choices=[];
        for (const value of info?.texts || []) {
            const places=(info.textPositions || []).filter(p=>p.text===value);
            if (places.length) for (const {position} of places) choices.push({type:'text',value,position});
            else choices.push({type:'text',value});
        }
        for (const value of info?.candidates || []) choices.push({type:'object',value});
        return choices;
    }
    function regionSelection(doc,layer) {
        const a=layer.annotation;
        if (Array.isArray(a.selectedTargets)) return a.selectedTargets;
        if (a.originalText) return [{type:'text',value:a.originalText,...(a.originalTextPosition?{position:a.originalTextPosition}:{})}];
        if (a.elementName) return [{type:'object',value:a.elementName}];
        const info=a.regionRecognition;
        if (!info || info.manualOnly || !doc || doc.referenceLayout || info.signature!==regionSignature(doc,layer)) return [];
        return regionCandidates(info).slice(0,1);
    }
    const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
    function recognitionTextPreview(text) {
        const line = text.replace(/\s+/gu, ' ').trim();
        if (line.length <= 16) return line;
        const chars = graphemes ? Array.from(graphemes.segment(line), part => part.segment) : Array.from(line);
        return chars.length <= 16 ? line : chars.slice(0,8).join('') + '…' + chars.slice(-6).join('');
    }
    function targetLabel(t) {
        return t.type==='text'?'文字「'+t.value+'」'+(t.position?'（'+t.position+'）':''):'物品「'+t.value+'」';
    }
    function regionSelectionLabel(doc,layer) {
        if (doc?.referenceLayout) return layer.annotation.originalText?'「'+layer.annotation.originalText+'」':layer.annotation.elementName || '';
        return regionSelection(doc,layer).map(t => targetLabel(t.type === 'text' ? {...t, value:recognitionTextPreview(t.value)} : t)).join('、');
    }
    function markerSummaryLabel(doc,layer) {
        return regionSelectionLabel(doc,layer) || (['rect','ellipse','brush'].includes(layer.annotation.type)?'区域':'标签');
    }
    function markerTitle(doc,layer) {
        if (isLayoutElement(layer)) return layerDocument().markerDisplayLabel(layer.annotation);
        const types = new Set(regionSelection(doc,layer).map(target=>target.type));
        const kind = types.size>1?'标记':types.has('text')?'文字':types.has('object')?'物品':undefined;
        return layerDocument().markerDisplayLabel(layer.annotation,kind);
    }
    function applyRegionRecognition(doc,marks,assists,overallPrompt) {
        return marks.map(layer=>{
            const a=layer.annotation;
            if (!a.regionRecognition && !a.selectedTargets) return layer;
            const targets=regionSelection(doc,layer);
            if (!targets.length) return layer;
            const instruction=a.instruction?.trim() || a.instructionDocument?.some(n=>n.type!=='text'||n.text.trim());
            const action=a.editAction==='remove'?'remove':a.referenceImage?'replace':instruction || overallPrompt.trim()?'edit':null;
            const info=a.regionRecognition;
            if (action && info?.receipt && !info.manualOnly && info.signature===regionSignature(doc,layer)) {
                const selected=targets.map(t=>({target:t.value,action:action==='edit' && t.type==='text'?'text':action}));
                assists.push({number:a.markerNumber,receipt:info.receipt,...(selected.length===1?selected[0]:{targets:selected})});
            }
            const first=targets[0],single=targets.length===1;
            return {...layer,annotation:{...a,selectedTargets:targets,elementName:single&&first.type==='object'?first.value:'',
                originalText:single&&first.type==='text'?first.value:undefined,originalTextPosition:single?first.position:undefined}};
        });
    }
    function sharedTargetInstruction(a, useOverall=false) {
        return '选中目标：'+a.selectedTargets.map(targetLabel).join('、')+(useOverall?'。按用户的整体要求处理这些目标。':'。本标记的同一条修改要求适用于以上全部目标。');
    }
    function replacementMarkers(doc,marks){
        if(doc.referenceLayout||!(doc.width>0&&doc.height>0))return [];
        const frames=marks.filter(({semantic,annotation:a})=>!semantic&&a.type==='rect'&&a.markerNumber&&a.anchor&&a.purpose!=='layout-target'&&a.referenceImage&&a.editAction!=='remove');
        if(!frames.length)return [];
        const bounds=doc.referenceCrop||{x:0,y:0,width:doc.width,height:doc.height},short=Math.min(bounds.width,bounds.height);
        if(!(short>0))return [];
        const badges=doc.referenceCrop?computeMarkerLayout(doc).markers:[];
        const normalize=point=>({x:(point.x-bounds.x)/bounds.width,y:(point.y-bounds.y)/bounds.height});
        const unit=value=>Math.max(0,Math.min(1,value));
        const M=layerDocument(),result=[];
        for(const layer of frames){
            const a=layer.annotation,g=a.geometry||layer;
            if(!(g.width>0&&g.height>0))continue;
            const polygon=markerGeometry({referenceCrop:bounds},layer)?.polygon;
            if(!polygon)continue;
            const m=layer.transform||M.identity(),scale=Math.hypot(m[0],m[1]);
            const located=badges.find(marker=>marker.id===layer.id),point=located||M.point(m,a.anchor.x,a.anchor.y);
            const badgeSize=located?.size??(M.markerBadgeSize(doc,a)??54)*scale;
            result.push({number:a.markerNumber,color:a.color,opacity:layer.opacity*a.opacity,
                polygon:polygon.map(point=>{const {x,y}=normalize(point);return {x:unit(x),y:unit(y)};}),
                strokeWidth:(a.strokeWidth??a.size??0)*scale/short,badge:{...normalize(point),size:badgeSize/short}});
        }
        return result;
    }
    function colorName(hex) {
        if(!/^#[0-9a-f]{6}$/i.test(hex||''))return '';
        const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255),max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
        if(max<.18)return '黑色';if(min>.87)return '白色';if(delta<.12)return '灰色';
        let hue=(max===r?(g-b)/delta+(g<b?6:0):max===g?(b-r)/delta+2:(r-g)/delta+4)*60;
        return hue<20||hue>=345?'红色':hue<45?'橙色':hue<70?'黄色':hue<165?'绿色':hue<195?'青色':hue<260?'蓝色':hue<295?'紫色':'粉色';
    }
    function markLabel(a) {
        const number=a.markerNumber<=20?String.fromCodePoint(0x245f+a.markerNumber):String(a.markerNumber);
        if(a.type==='arrow')return `箭头${number}的尖端`;
        if(!['brush','rect','ellipse'].includes(a.type))return `标记${number}`;
        const hex=/^#[0-9a-f]{6}$/i.test(a.color||'')?a.color.toUpperCase():'';
        return `${colorName(hex)} ${hex} ${a.type==='brush'?'涂抹区域':'框选区域'}（编号${number}）`.trim();
    }
    function targetCoordinates(doc,layer){return layer.semantic&&layer.annotation.type==='number'?Coordinates.validate(layer.annotation.targetCoordinates):Coordinates.fromLayer(doc,layer);}
    function targetRegion(doc,layer){if(isLayoutElement(layer))return null;return layer.semantic&&layer.annotation.type==='rect'?Coordinates.validateRegion(layer.annotation.targetRegion):Coordinates.regionFromLayer(doc,layer);}
    function textEditInstruction(originalText) {
        return '选中原文：'+JSON.stringify(originalText)+'。在原处编辑这行字。下列输入若为字词或文案，就用它逐字覆盖原文，保持输入所用语言，不翻译、不改写；若明确要求修改样式或执行其他操作，则按该要求处理。用户输入：';
    }
    const textEditRule = '对已指认原文的区域：用户只填新文案时，逐字替换该处原文；写了操作要求时，按要求编辑。只改样式时保留原字。新文案逐字核对简繁字形、大小写、标点和数字，不增减笔画。每条要求只作用于该标记指认的文字。其他位置即使有相同原文，也保留原来的文字和颜色。沿用本处原有的字形、字色、排版与透视，用户指定的变化只应用于本处。';
    const replacementRule = '区域替换按每个标记绑定的图片分别执行。矩形或椭圆以框中心和框内覆盖范围定位目标，编号对应同一条区域说明。辅助颜色只用于定位。保留标记外相邻的同类物体。整件替换时，沿用原目标在画面中的落点和大致占位，保留新主体的长宽比例和主要可见面，匹配现场的透视、光照、投影与遮挡。用户指定其他大小、朝向或仅修改某个部件、颜色、材质或文字样式时，按用户的具体要求处理。';
    function replacementInstruction(baseNumber, sourceNumber, annotation) {
        const location = ['rect','ellipse'].includes(annotation.type) ? '当前框内' : '此标记定位处';
        const target = annotation.selectedTargets?.length>1 ? location+'的全部选中目标' : annotation.originalText ? `${location}的原文「${annotation.originalText}」`
            : annotation.elementName ? `${location}的「${annotation.elementName}」` : `${location}的目标`;
        return `将图${baseNumber}中${target}替换为图${sourceNumber}中的主体。`;
    }
    const removeSelectedTargets='用户选择“移除”：移除本标记选中的每个物品，擦除每处选中的文字，并按周围纹理补全对应背景。';
    function removeOriginalText(annotation) {
        return '用户选择“移除”：擦除本标记指认的原文'+JSON.stringify(annotation.originalText)+'。沿字迹周围的底色和纹理补齐，保留承载文字的物体、相邻文案和其他位置的相同原文。';
    }
    function markInstructionLabel(doc,layer){if(isLayoutElement(layer))return layoutInstructionLabel(doc,layer);const target=targetCoordinates(doc,layer);const label=target?`序号${layer.annotation.markerNumber}${Coordinates.format(target)}`:markLabel(layer.annotation)+Coordinates.formatRegion(targetRegion(doc,layer));return [label,layer.annotation.elementName?.trim(),layer.annotation.originalText && layer.annotation.originalTextPosition].filter(Boolean).join(' · ');}
    function contextMarks(prep) {
        return [...visibleMarks(prep?.document), ...(prep?.semanticMarks || []).map(mark => ({id:mark.id,semantic:true,kind:'annotation',visible:true,opacity:1,annotation:{...mark,opacity:1}}))];
    }
    function changeReferenceDocuments(items, sourceId, targetId, mode='replace', options={}) {
        const entries=(Array.isArray(items)?items:[]).filter(Boolean),annotations=[],seen=new Set();
        const addDocument=doc=>{for(const layer of doc?.layers||[])if(layer?.annotation&&!seen.has(layer.annotation)){seen.add(layer.annotation);annotations.push(layer.annotation);}};
        entries.forEach(item=>{const prep=item.referencePreparation;addDocument(prep?.document);for(const mark of prep?.semanticMarks||[])if(mark&&!seen.has(mark)){seen.add(mark);annotations.push(mark);}});
        for(const doc of options.documents||[])addDocument(doc);
        for(const item of items){const prep=item.referencePreparation;if(prep?.roleDocument)annotations.push({get instructionDocument(){return prep.roleDocument;},set instructionDocument(value){prep.roleDocument=value;},get instruction(){return prep.role;},set instruction(value){prep.role=value;}});}
        const changes=[];
        for(const annotation of annotations){
            if(!Array.isArray(annotation.instructionDocument))continue;
            const before=clone(annotation.instructionDocument),after=References.rewriteReferences(before,entries,sourceId,targetId,mode);
            if(JSON.stringify(before)===JSON.stringify(after))continue;
            const hadInstruction=Object.prototype.hasOwnProperty.call(annotation,'instruction'),beforeInstruction=annotation.instruction;
            annotation.instructionDocument=after;annotation.instruction=References.compile(after,entries).text;
            changes.push({annotation,before,beforeInstruction,hadInstruction,after:clone(after),afterInstruction:annotation.instruction});
        }
        const canUndo=()=>changes.every(change=>JSON.stringify(change.annotation.instructionDocument||[])===JSON.stringify(change.after)&&change.annotation.instruction===change.afterInstruction);
        return {ok:true,affected:changes.reduce((total,change)=>total+change.after.filter(node=>node.type==='image_reference').length,0),canUndo,undo(){
            if(!canUndo())return false;
            for(const change of changes){change.annotation.instructionDocument=clone(change.before);if(change.hadInstruction)change.annotation.instruction=change.beforeInstruction;else delete change.annotation.instruction;}
            return true;
        }};
    }
    const historyAuxiliary = preparations => {
        const documents=preparations.map(prep=>({...prep?.document,layers:contextMarks(prep)}));
        for(const prep of preparations)if(prep?.semanticAuxiliary){
            for(const [word,type] of [['涂抹','brush'],['框选','rect'],['独立编号','number']])if(prep.semanticAuxiliary.includes(word))documents.push({layers:[{kind:'annotation',opacity:1,annotation:{type,opacity:1}}]});
        }
        return auxiliaryFor(documents);
    };
    function bindHistoricalReferences(nodes,items){
        const out=[];
        for(const node of nodes){
            if(node.type!=='text'){out.push(node);continue;}
            const quoted=/"[^"\n]*"|'[^'\n]*'|“[^”]*”|‘[^’]*’|「[^」]*」|`[^`]*`|(?<![构插截])图([1-9]\d*)(?!\d)/g;
            let cursor=0;
            for(const match of node.text.matchAll(quoted)){
                if(!match[1])continue;
                const item=items[Number(match[1])-1];if(!item)return null;
                out.push({type:'text',text:node.text.slice(cursor,match.index)},{type:'image_reference',imageItemId:item.imageItemId});cursor=match.index+match[0].length;
            }
            out.push({type:'text',text:node.text.slice(cursor)});
        }
        return References.normalizeNodes(out);
    }
    // This is an inverse of our emitted suffix grammar, not a natural-language rewriter.
    // Reject the complete suffix on ambiguity; never consume part of a user paragraph.
    function recoverHistory(nodes, items) {
        const document=References.normalizeNodes(nodes),entries=items.map(item=>({...item,...(item.referencePreparation?{referencePreparation:clone(item.referencePreparation)}:{})}));
        // Structured fields already preserve their editable intent. The legacy
        // suffix grammar must not reinterpret their content as plain history.
        if(References.hasStructuredPrompt(document))return null;
        if(!entries.length||entries.some(item=>!item.imageItemId)||new Set(entries.map(item=>item.imageItemId)).size!==entries.length)return null;
        const refs=[];let text='';
        for(const node of document){if(node.type==='text'){if(node.text.includes('\ufffc'))return null;text+=node.text;}else{text+='\ufffc';refs.push(node);}}
        const headings=[...text.matchAll(/(?:^|\n\n)(【参考图片用途】|【标记说明】|【辅助标记说明】)\n/g)];
        if(!headings.length)return null;
        const order=['【参考图片用途】','【标记说明】','【辅助标记说明】'];let last=-1;
        for(const heading of headings){const index=order.indexOf(heading[1]);if(index<=last)return null;last=index;}
        const start=headings[0].index,prefix=text.slice(0,start);
        if((prefix.match(/```/g)||[]).length%2)return null;
        const sliceNodes=(from,to)=>{
            let position=0,reference=0;const out=[];
            for(const char of text){const node=char==='\ufffc'?refs[reference++]:null;
                if(position>=from&&position<to)out.push(node?clone(node):{type:'text',text:char});position+=char.length;}
            return References.normalizeNodes(out);
        };
        const prepAt=n=>{const item=entries[n-1];if(!item)return null;return item.referencePreparation ||= {role:'',note:'',document:null};};
        const seenRoles=new Set(),seenMarks=new Set();let recovered=0,auxiliary='';
        for(let i=0;i<headings.length;i++){
            const heading=headings[i],from=heading.index+heading[0].length,to=headings[i+1]?.index??text.length,body=text.slice(from,to);
            if(heading[1]===order[0]){
                for(const line of body.split('\n')){
                    const match=/^图([1-9]\d*)：([^\n]+)$/.exec(line);if(!match||match[2].includes('\ufffc')||!match[2].trim())return null;
                    const n=Number(match[1]),prep=prepAt(n);if(!prep||seenRoles.has(n)||prep.role?.trim()||prep.note?.trim())return null;
                    seenRoles.add(n);prep.role=match[2];recovered++;
                }
            }else if(heading[1]===order[1]){
                const lines=[...body.matchAll(/(?:^|\n)图([1-9]\d*)，([^\n：]+)：/g)];
                if(!lines.length||lines[0].index!==0)return null;
                for(let j=0;j<lines.length;j++){
                    const row=lines[j],n=Number(row[1]),prep=prepAt(n);if(!prep)return null;
                    const regionSuffix=/（目标区域 x: (\d{1,3}\.\d)%, y: (\d{1,3}\.\d)%, 宽: (\d{1,3}\.\d)%, 高: (\d{1,3}\.\d)%）$/.exec(row[2]);
                    const regionBounds=regionSuffix?Coordinates.validateRegion({x:Number(regionSuffix[1]),y:Number(regionSuffix[2]),width:Number(regionSuffix[3]),height:Number(regionSuffix[4])}):null;
                    if(regionSuffix&&!regionBounds)return null;
                    const label=regionSuffix?row[2].slice(0,regionSuffix.index):row[2],coordinate=/^序号([1-9]\d*)（目标坐标 x: (\d{1,3}\.\d)%, y: (\d{1,3}\.\d)%）$/.exec(label),point=/^标记([①-⑳]|[1-9]\d*)$/.exec(label),region=/^(黑色|白色|灰色|红色|橙色|黄色|绿色|青色|蓝色|紫色|粉色) (#[0-9A-Fa-f]{6}) (涂抹区域|框选区域)（编号([①-⑳]|[1-9]\d*)）$/.exec(label);
                    const target=coordinate?Coordinates.validate({x:Number(coordinate[2]),y:Number(coordinate[3])}):null;
                    if(coordinate&&!target)return null;
                    if(!coordinate&&!point&&!region)return null;
                    const numeral=coordinate?coordinate[1]:point?point[1]:region[4],markerNumber=/^[①-⑳]$/.test(numeral)?numeral.codePointAt(0)-0x245f:Number(numeral);
                    if(markerNumber>100000||seenMarks.has(n+':'+markerNumber))return null;seenMarks.add(n+':'+markerNumber);
                    const noteStart=from+row.index+row[0].length,noteEnd=from+(lines[j+1]?.index??body.length),instructionDocument=bindHistoricalReferences(sliceNodes(noteStart,noteEnd),entries);
                    if(!instructionDocument)return null;
                    const note=text.slice(noteStart,noteEnd);if(!note.trim()||/【|```|(?:^|\n)图\d+[，：]/.test(note))return null;
                    const type=point||coordinate?'number':region[3]==='涂抹区域'?'brush':'rect',color=region?region[2].toUpperCase():'#090909';
                    if(region&&colorName(color)!==region[1]||regionSuffix&&type!=='rect')return null;
                    const matches=(prep.document?.layers||[]).filter(l=>l.annotation?.markerNumber===markerNumber);
                    if(matches.length){
                        if(matches.length!==1||matches[0].annotation.type!==type||(region&&matches[0].annotation.color?.toUpperCase()!==color)||matches[0].annotation.instruction?.trim()||matches[0].annotation.instructionDocument?.length)return null;
                        Object.assign(matches[0].annotation,{instructionDocument,instruction:References.compile(instructionDocument,entries).text});
                    }else{
                        prep.semanticMarks ||= [];if(prep.semanticMarks.length>=32||prep.semanticMarks.some(mark=>mark.markerNumber===markerNumber))return null;prep.semanticMarks.push({id:'history-'+markerNumber,type,color,markerNumber,instructionDocument,...(target?{targetCoordinates:target}:{}),...(regionBounds?{targetRegion:regionBounds}:{})});
                    }
                    recovered++;
                }
            }else auxiliary=body;
        }
        if(!recovered)return null;
        if(auxiliary){
            const legacy='图1、图2等按输入图片顺序对应；每张图中的圆圈数字是该图的标记编号。涂抹指笔迹覆盖的区域，框选指框内区域，独立编号指编号所在位置。颜色和编号仅用于定位，不表示目标颜色或要生成的文字；按对应说明处理，未写说明的标记不自动代表修改要求。输出去除本工具添加的编号、涂抹和边框；原图自带的文字、图案不属于辅助标记。';
            // The rule may describe additional unlabelled marks in the raster.
            const known=[legacy];for(let bits=1;bits<8;bits++)for(const coordinates of [false,true])known.push(auxiliaryFor([{layers:['number','brush','rect'].filter((_,i)=>bits&(1<<i)).map(type=>({semantic:coordinates,kind:'annotation',opacity:1,annotation:{type,opacity:1,...(coordinates&&type==='number'?{targetCoordinates:{x:0,y:0}}:{}),...(coordinates&&type==='rect'?{targetRegion:{x:0,y:0,width:10,height:10}}:{})}}))}]));
            const previous=known.map(value=>value.replace('独立编号指所在位置，同号标记按所属图片区分。','独立编号指所在位置。').replace('按各图片用途及全部用户说明处理；无说明的标记不自动代表修改要求。编号、绘制顺序和重叠不表示覆盖、取消或优先级。按各项修改的物理影响处理必要的光影、反射与遮挡联动。输出不保留工具标记；原图已有图文及用户明确要求呈现的文字不按工具标记删除。','按对应说明处理；无说明的标记不自动代表修改要求。输出不保留工具标记，原图文字和图案不属于工具标记。'));
            if(!known.includes(auxiliary)&&!previous.includes(auxiliary))return null;
            // Without spatial metadata retain the exact recognized guidance, including
            // types of visible historical marks which had no written instruction.
            entries[0].referencePreparation ||= {role:'',note:'',document:null};
            entries[0].referencePreparation.semanticAuxiliary=auxiliary;
        }
        const result={document:sliceNodes(0,start),entries};
        if(References.createSnapshot(result.document,entries).unresolved.length)return null;
        return result;
    }
    // Viewer usage includes references in layout/marker descriptions, not only the main editor.
    function referenceUsage(nodes, items) {
        const counts = References.referenceCounts(nodes, items);
        for (const item of items) {
            for(const [id,count]of References.referenceCounts(item.referencePreparation?.roleDocument||[],items))counts.set(id,(counts.get(id)||0)+count);
            for (const layer of contextMarks(item.referencePreparation || {})) {
                if (!layer.annotation || (isLayoutElement(layer) && !layoutBounds(item.referencePreparation?.document, layer))) continue;
                const extra = References.referenceCounts(layer.annotation.instructionDocument || [], items);
                for (const [id, count] of extra) counts.set(id, (counts.get(id) || 0) + (isLayoutElement(layer) ? 1 : count));
            }
        }
        return counts;
    }

    // One ordered snapshot drives rendering, references, prompt and request. No URL deduplication.
    function regionImageFields(image) {
        const url=image.dataUrl;
        if (url.startsWith('/uploads/')) return {preview:url,url,mimeType:'image/'+url.split('.').pop().replace(/^jpg$/,'jpeg'),filename:image.name};
        return {preview:url,base64:url.split(',')[1],mimeType:url.slice(5,url.indexOf(';')),filename:image.name||'区域参考图'};
    }
    const legacyLayoutRole='以这张图片中的布局框作为元素位置和大小参考；框线与编号不属于最终画面。';
    function freeze(nodes, items, { limit = Infinity, layoutRules = null, separateImageRoles = false } = {}) {
        if (items.length > limit) throw Error(`当前模型最多支持 ${limit} 张参考图，请调整参考列表`);
        const entries = items.filter(item=>!item.referenceAuxiliaryFor).map(item => clone(item));
        const attached=new Map();
        for(const item of entries.slice())for(const layer of contextMarks(item.referencePreparation||{})){
            const image=layer.annotation.referenceImage;
            if(!image||layer.annotation.editAction==='remove')continue;
            const id=`region-reference:${item.imageItemId}:${layer.id}`;
            const existing=entries.findIndex(entry=>entry.imageItemId===id);
            if(existing>=0){attached.set(`${item.imageItemId}:${layer.id}`,existing+1);continue;}
            attached.set(`${item.imageItemId}:${layer.id}`,entries.length+1);
            entries.push({imageItemId:id,...regionImageFields(image)});
        }
        if(entries.length>limit)throw Error(`当前模型最多支持 ${limit} 张参考图（含区域参考图），请减少图片或切换模型`);
        const ids = entries.map(item => String(item.imageItemId || ''));
        if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw Error('参考图片身份无效，请重新添加');
        const annotationNumbers=new Map();
        for(const item of entries.slice()){
            const doc=item.referencePreparation?.document,marks=visibleMarks(doc);
            if(!doc?.referenceLayout&&marks.length){
                const id='annotation-reference:'+item.imageItemId;
                annotationNumbers.set(item.imageItemId,entries.length+1);
                const markers=replacementMarkers(doc,marks);
                entries.push({imageItemId:id,referenceAuxiliaryFor:item.imageItemId,annotationDocument:clone(doc),...(markers.length?{replacementMarkers:markers}:{})});
            }
        }
        if(entries.length>limit)throw Error(`当前模型最多支持 ${limit} 张参考图（含原图、标记图和区域参考图），请减少图片或切换模型`);
        if(new Set(entries.map(item=>item.imageItemId)).size!==entries.length)throw Error('参考图片身份无效，请重新添加');
        const originalDocument = References.normalizeNodes(nodes);
        const document = clone(originalDocument), rolesText = [], markNodes = [], layoutNodes = [], displayLines=[];
        const hasContentImages = entries.some(item => !item.referencePreparation?.document?.referenceLayout && !item.referenceAuxiliaryFor);
        const hasLayout = entries.some(item => item.referencePreparation?.document?.referenceLayout);
        const layoutGuides = [];
        const userText = [References.compile(originalDocument,entries).text];
        const imageRoles=[];
        const separateRoles = separateImageRoles ? new Map() : null;
        let marked = false, hasTextEdit = false, hasReplacement = false;
        entries.forEach((item, index) => {
            const prep = item.referencePreparation;
            if (!prep) return;
            // The canvas already has a layout-role line and a single marker legend.
            // Suppress only the built-in duplicate, preserving custom user roles.
            const role=prep.document?.referenceLayout&&prep.role===legacyLayoutRole?'':prep.roleDocument?References.compile(prep.roleDocument,entries).text:prep.role?.trim();
            if (role || prep.note?.trim()) {
                const description = [role, prep.note?.trim()].filter(Boolean).join('。');
                if (separateRoles) separateRoles.set(item.imageItemId, description);
                else rolesText.push(`图${index + 1}：${description}`);
            }
            if(prep.roleDocument&&References.compile(prep.roleDocument,entries).unresolved.length)throw Error('图片用途有失效引用，请替换或移除');
            const annotationNumber=annotationNumbers.get(item.imageItemId);
            if(annotationNumber)imageRoles.push(References.annotationPairDescription(index+1, annotationNumber));
            const layout=prep.document?.referenceLayout;
            const assists=[];
            const marks = applyRegionRecognition(prep.document,contextMarks(prep),assists,userText[0]);
            if (assists.length && annotationNumber) entries[annotationNumber-1].regionAssists=assists;
            const layoutGuide = layout && !hasContentImages && layoutRules ? layoutRules.buildLayoutGuide(prep.document,marks,item.imageItemId,index+1) : null;
            if (layoutGuide) layoutGuides.push(layoutGuide);
            if(layout){
                const size=prep.document.referenceCrop || prep.document;
                displayLines.push(`图${index+1} · 布局 ${size.width} × ${size.height}`);
                const hasFrameSource = marks.some(layer => isLayoutElement(layer) && (
                    attached.has(`${item.imageItemId}:${layer.id}`) ||
                    (Array.isArray(layer.annotation.instructionDocument) &&
                        layer.annotation.instructionDocument.some(node => node?.type === 'image_reference'))
                ));
                if (layoutRules) layoutNodes.push(...layoutRules.introduction(index,layoutGuide,hasContentImages,hasFrameSource,prep.document,marks));
                for(const [key,label]of [['aesthetics','风格'],['lighting','光线'],['background','背景']]){
                    if(layout[key]?.trim()){
                        displayLines.push(`${label}：${layout[key]}`);
                        layoutNodes.push({type:'text',text:`\n图${index+1}布局${label}：${layout[key]}`});
                    }
                }
            }
            if(!layout&&marks.some(isLayoutElement)){
                layoutNodes.push({type:'text',text:`\n图${index+1}中的框标明该图片上的目标区域；各区域的内容与修改要求按下方描述。若要求编辑原图，保留原有机位、构图和未涉及的物体，只调整指定目标及其相关的遮挡、反光或投影。`});
            }
            for (const layer of marks) {
                marked = true;
                const a = layer.annotation;
                if (!a.markerNumber&&['arrow','text'].includes(a.type)){
                    const geometryLayer={...layer,annotation:{...a,instructionDocument:[],referenceImage:null}};
                    const details=freezeSmartEdit({document:{...prep.document,layers:[geometryLayer]}}).plan.annotations[0];
                    const position=point=>point?`x: ${point.x}%, y: ${point.y}%`:'位置见标记图';
                    const label=a.type==='arrow'?`箭头（起点 ${position(details.startPercent)}；尖端 ${position(details.endPercent)}）`:`画布文字（位置 ${position(details.positionPercent)}）`;
                    const text=a.type==='text'?`辅助文字原文：${JSON.stringify(a.text||'')}。`:'';
                    const instructions=References.normalizeNodes(a.instructionDocument||[{type:'text',text:a.instruction||''}]);
                    markNodes.push({type:'text',text:`\n图${index+1}，${label}${annotationNumber?`（标记见图${annotationNumber}）`:''}：${text}`},...instructions);
                    displayLines.push(`图${index+1} · ${label}：${text}${References.compile(instructions,entries).text}`);
                    continue;
                }
                if (!a.markerNumber) continue;
                const nodes = clone(Array.isArray(a.instructionDocument) ? a.instructionDocument : [{ type: 'text', text: a.instruction || '' }]);
                const userDetail=References.compile(nodes,entries).text.trim();
                // User content is projected from the same final reference map below.
                const label=typeof window!=='undefined'?window.ImageLayerDocument?.markerDisplayLabel(a):null;
                const readable=label||`${['rect','ellipse','brush'].includes(a.type)?'区域':'标签'}${a.markerNumber}`;
                const reference=attached.get(`${item.imageItemId}:${layer.id}`);
                if(reference && !layout)hasReplacement=true;
                if(!(layout&&isLayoutElement(layer)))displayLines.push(`图${index+1} · ${readable}：${[a.editAction==='remove'?'移除物品':'',reference?(layout?`参考图${reference}`:`替换为图${reference}`):'',a.originalText?'原文「'+a.originalText+'」':(a.selectedTargets||[]).map(targetLabel).join('、'),References.compile(nodes,entries).text].filter(Boolean).join(' · ')}`);
                const multiple=a.selectedTargets?.length>1;
                if (a.selectedTargets?.length && !userDetail && !reference && !a.editAction && userText[0].trim()) {
                    nodes.unshift({type:'text',text:sharedTargetInstruction(a,true)});
                } else if (multiple && (userDetail || reference || a.editAction==='remove')) {
                    nodes.unshift({type:'text',text:sharedTargetInstruction(a)});
                    if (userDetail && !reference && !a.editAction && a.selectedTargets.every(t=>t.type==='text')) hasTextEdit=true;
                }
                if(a.originalText && userDetail && a.editAction!=='remove'){
                    hasTextEdit=true;
                    if(!reference)nodes.unshift({type:'text',text:textEditInstruction(a.originalText)});
                }
                if(a.editAction==='remove'){
                    const target=a.type==='arrow'?'移除箭头尖端指向的目标。':a.type==='number'?'序号只定位其目标坐标处的物体，不是移除序号附近的所有内容。':a.type==='brush'?'笔迹用于指认其覆盖的目标，按可辨认的目标轮廓处理，不把笔迹颜色当作物体颜色。':'框线限定目标所在区域，删除其中被说明指认的目标，不清空整个矩形，也不误删邻接或前景遮挡物。';
                    nodes.unshift({type:'text',text:a.selectedTargets?.length>1?removeSelectedTargets:a.originalText?removeOriginalText(a):'用户选择“移除”：移除此标记定位的物品，在目标原位置及必要接缝自然补全背景，处理仅由该物体造成的投影、反射与残影。此说明仅适用于当前移除任务，不限制其他标记或整体要求。'+target});
                }
                else if(reference)nodes.unshift({type:'text',text:layout
                    ? `使用图${reference}作为此标记的参考，用途由用户说明决定；应用所选内容时匹配目标场景的尺度、透视、光照与遮挡关系。此参考说明仅对应当前条目，不限制其他用户要求。`
                    : replacementInstruction(index+1,reference,a)});
                if(isLayoutElement(layer)){
                    if(!layoutBounds(prep.document,layer))continue;
                    let frameLabel=layoutInstructionLabel(prep.document,layer);
                    const description=References.normalizeNodes(nodes);
                    const sources=description.filter(node=>node.type==='image_reference');
                    const sourceIds=new Set(sources.map(node=>node.imageItemId));
                    const regionId=layout?`R${a.markerNumber}`:`框${a.markerNumber}`;
                    if (layout) {
                        const detail=userDetail;
                        const title=[regionId,a.elementName?.trim()].filter(Boolean).join(' ');
                        displayLines.push([title,reference?'图'+reference:'',detail,a.contentText].filter(Boolean).join(' · '));
                    }
                    if(sourceIds.size>1)throw Error(`图${index+1}的${regionId}只能引用一张图片，请重新选择参考图`);
                    if(sourceIds.has(item.imageItemId))throw Error(`图${index+1}的${regionId}不能引用自身，请选择其他参考图`);
                    const hasDescription=description.some(n=>n.type!=='text'||n.text.trim());
                    const empty=!a.elementName?.trim()&&!a.contentText?.trim()&&!hasDescription;
                    const region=layoutGuide?.regions.find(region => region.layerId===layer.id);
                    if(region) frameLabel=[region.position,a.elementName?.trim()].filter(Boolean).join(' · ');
                    const separator=layout&&(reference||hasDescription||empty)?'——':'';
                    layoutNodes.push({type:'text',text:layout?`\n${frameLabel}${separator}`:`\n图${index+1}，${frameLabel}。`});
                    if(hasDescription){
                        if(!layout)layoutNodes.push({type:'text',text:'要求：'});
                        layoutNodes.push(...description);
                    }
                    if(empty&&!a.originalText)layoutNodes.push({type:'text',text:'空框，不添加内容。'});
                    if(a.elementType==='text'&&a.contentText)layoutNodes.push({type:'text',text:`\n实际文字（保持原文）：${JSON.stringify(a.contentText)}`});
                    continue;
                }
                if (!nodes.length || nodes.every(n => n.type === 'text' && !n.text.trim())) continue;
                markNodes.push({ type: 'text', text: `\n图${index + 1}，${markInstructionLabel(prep.document,layer)}${annotationNumber?`（标记见图${annotationNumber}）`:''}：` }, ...References.normalizeNodes(nodes));
            }
        });
        if(imageRoles.length)document.push({type:'text',text:'\n\n【原图与标记图对应关系】\n'+imageRoles.join('\n')});
        if (rolesText.length) document.push({ type: 'text', text: '\n\n【参考图片用途】\n' + rolesText.join('\n') });
        if (layoutNodes.length) document.push({type:'text',text:'\n\n【结构化布局】'},...layoutNodes);
        if (markNodes.length) document.push({ type: 'text', text: '\n\n【标记说明】' }, ...markNodes);
        const explanation=historyAuxiliary(entries.map(item=>item.referencePreparation));
        if (explanation) document.push({ type: 'text', text: '\n\n【辅助标记说明】\n' + explanation });
        if (hasTextEdit) document.push({type:'text',text:'\n'+textEditRule});
        if (hasReplacement) document.push({type:'text',text:'\n'+replacementRule});
        if (hasLayout && layoutRules) document.push({type:'text',text:layoutRules.deliveryNote(layoutGuides)});
        const snapshot = References.createSnapshot(document, entries);
        if (snapshot.unresolved.length) throw Error('提示词或标记说明中有已移除的图片引用，请替换或删除失效引用');
        const roleSummary=rolesText.length ? '【参考图片用途】\n'+rolesText.join('\n') : '';
        const displayPrompt=hasLayout || marked ? [...userText,...rolesText,...displayLines].filter(Boolean).join('\n') : [...userText,roleSummary].filter(Boolean).join('\n\n');
        const publicLayout=hasLayout && !layoutRules;
        const result=publicLayout ? References.createSnapshot(originalDocument,entries) : snapshot;
        return { ...result, compiledPrompt:publicLayout ? displayPrompt : result.compiledPrompt, layoutGuides,
            hasAnnotations:entries.some(item=>contextMarks(item.referencePreparation||{}).some(layer=>!isLayoutElement(layer))),
            userPrompt:hasLayout ? userText[0] : [...userText,rolesText.length?'【参考图片用途】\n'+rolesText.join('\n'):'',...displayLines].filter(Boolean).join('\n'), displayPrompt, originalDocument, entries, ...(separateRoles ? {separateRoles} : {}),
            enhanced:Boolean(References.hasStructuredPrompt(originalDocument)||rolesText.length||layoutNodes.length||marked||entries.some(i=>i.referencePreparation?.document?.referenceCrop)) };
    }
    // Smart Edit has one editable original and an optional spatial annotation image.
    // Keep this contract separate from the generic multi-reference composition flow.
    // Product implementation of the official guidance to name image roles, edits,
    // constraints and deliverables, not an officially required two-image format:
    // https://ai.google.dev/gemini-api/docs/image-generation
    // https://developers.openai.com/api/docs/guides/image-prompting
    // Records describe the user's visible operations; they never resolve conflicting
    // instructions, infer object masks, or turn drawing order into task priority.
    function smartEditInputState(document) {
        const marks = visibleMarks(document);
        const attached = marks.filter(({annotation}) => annotation.referenceImage && annotation.editAction !== 'remove');
        const hasMarkerInstructions = marks.some(({annotation}) => annotation.editAction === 'remove'
            || annotation.instruction?.trim() || annotation.instructionDocument?.some(node => node.type !== 'text' || node.text?.trim())
            || (annotation.type === 'text' && annotation.text?.trim())) || attached.length > 0;
        return { hasMarkerInstructions, auxiliaryCount: marks.length ? 1 + attached.length : 0 };
    }
    function freezeSmartEdit({ document: sourceDocument, userPrompt = '', limit = Infinity } = {}) {
        const source = clone(sourceDocument || { layers: [] });
        const globalText = String(userPrompt || '');
        const assists=[];
        const marks=applyRegionRecognition(source,visibleMarks(source),assists,globalText);
        const hasAnnotations=marks.length>0;
        const protocol = { version: 2, inputMode: hasAnnotations ? 'original_and_annotation' : 'original_only' };
        const markers=replacementMarkers(source,marks);
        if(markers.length)protocol.replacementMarkers=markers;
        if(assists.length)protocol.regionAssists=assists;
        const entries = [{ imageItemId: 'edited-original', smartEditRole: 'original' }];
        if (hasAnnotations) entries.push({ imageItemId: 'edited-image', smartEditRole: 'annotation' });
        const references = new Map(), regionReferences = [];
        for (const layer of marks) {
            const image = layer.annotation.referenceImage;
            if (!image || layer.annotation.editAction === 'remove') continue;
            const imageItemId = `region-reference:edited-image:${layer.id}`;
            const entry = { imageItemId, smartEditRole: 'region_reference', ...regionImageFields(image) };
            entries.push(entry); regionReferences.push(image.dataUrl);
            references.set(layer.id, { imageItemId, imageNumber: entries.length });
        }
        if (entries.length > limit) throw Error(`当前模型最多支持 ${limit} 张参考图（含原图、标记图和区域参考图），请减少图片或切换模型`);
        const ids = entries.map(entry => entry.imageItemId);
        if (new Set(ids).size !== ids.length) throw Error('参考图片身份无效，请重新添加');
        const nodes = [{ type: 'text', text: '【图片角色】\n以图1为底稿完成以下编辑，返回一张完整、干净的成品。\n图1是唯一需要编辑的原始图片，也是最终画面的视觉基础。' + (hasAnnotations
            ? '\n图2是与图1画面、构图和坐标完全对应的编辑标记图，只用于空间定位，不作为成品内容；标记遮挡的原始细节从图1读取。'
            : '') }];
        if (globalText.trim()) nodes.push({ type: 'text', text: '\n\n【用户整体要求】\n' + globalText });
        const plan = { version: 2, images: entries.map((entry, index) => ({ imageItemId: entry.imageItemId, imageNumber: index + 1, role: entry.smartEditRole })),
            userPrompt: globalText, annotations: [] };
        const userTexts = globalText.trim() ? [globalText] : [];
        let hasTextEdit = false;
        const hasInstructions = Boolean(globalText.trim()) || smartEditInputState(source).hasMarkerInstructions;
        const percentPoint = (layer, point) => {
            const m = layer.transform || [1, 0, 0, 1, 0, 0], bounds = source.referenceCrop || { x: 0, y: 0, width: source.width, height: source.height };
            if (!point || ![point.x, point.y, bounds.x, bounds.y, bounds.width, bounds.height, ...m].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return null;
            const rounded = value => Number(value.toFixed(1));
            return { x: rounded((m[0] * point.x + m[2] * point.y + m[4] - bounds.x) / bounds.width * 100),
                y: rounded((m[1] * point.x + m[3] * point.y + m[5] - bounds.y) / bounds.height * 100) };
        };
        const pointText = point => point ? `x: ${point.x.toFixed(1)}%, y: ${point.y.toFixed(1)}%` : '位置见图2';
        if (hasAnnotations) nodes.push({ type: 'text', text: '\n\n【标记与对应要求】' });
        for (const layer of marks) {
            const a = layer.annotation, reference = references.get(layer.id);
            const instructionNodes = References.normalizeNodes(Array.isArray(a.instructionDocument) ? a.instructionDocument : [{ type: 'text', text: a.instruction || '' }]);
            const compiled = References.compile(instructionNodes, entries);
            if (compiled.unresolved.length) throw Error('提示词或标记说明中有已移除的图片引用，请替换或删除失效引用');
            const instruction = compiled.text;
            const record = { id: layer.id, type: a.type, ...(a.markerNumber ? { markerNumber: a.markerNumber } : {}),
                color: a.color, instruction: String(a.instruction || ''), instructionDocument: clone(instructionNodes), compiledInstruction: instruction, ...(a.elementName ? {elementName:a.elementName} : {}),
                transform: clone(layer.transform || [1, 0, 0, 1, 0, 0]),
                ...(a.anchor ? { anchor: clone(a.anchor) } : {}), ...(a.geometry ? { geometry: clone(a.geometry) } : {}),
                ...(a.editAction === 'remove' ? { editAction: 'remove' } : {}),
                ...(reference ? { referenceImageItemId: reference.imageItemId, referenceImageNumber: reference.imageNumber } : {}) };
            let label;
            if (a.type === 'arrow') {
                record.start = clone(a.start || {}); record.end = clone(a.end || {});
                record.startPercent = percentPoint(layer, a.start); record.endPercent = percentPoint(layer, a.end);
                label = `箭头${a.markerNumber || ''}（起点 ${pointText(record.startPercent)}；箭头尖端 ${pointText(record.endPercent)}）`;
                if (a.elementName) label += ' · ' + a.elementName;
            } else if (a.type === 'text') {
                record.canvasText = String(a.text || ''); record.positionPercent = percentPoint(layer, { x: 0, y: 0 });
                label = `画布文字（左上角 ${pointText(record.positionPercent)}）`;
            } else if (a.markerNumber) label = markInstructionLabel(source, layer);
            else label = `${a.type === 'brush' ? '涂抹区域' : '框选区域'}（位置见图2）`;
            if (a.selectedTargets?.length) record.selectedTargets=clone(a.selectedTargets);
            if (a.originalText) {
                record.originalText=a.originalText;
                if(a.originalTextPosition)record.originalTextPosition=a.originalTextPosition;
            }
            plan.annotations.push(record);
            nodes.push({ type: 'text', text: `\n图2，${label}：` });
            if (a.selectedTargets?.length && !instruction.trim() && !reference && !a.editAction && globalText.trim()) {
                nodes.push({type:'text',text:sharedTargetInstruction(a,true)});
            } else if (a.selectedTargets?.length>1 && (instruction.trim() || reference || a.editAction==='remove')) {
                nodes.push({type:'text',text:sharedTargetInstruction(a)});
                userTexts.push(a.selectedTargets.map(targetLabel).join('、'));
                if (instruction.trim() && !reference && !a.editAction && a.selectedTargets.every(t=>t.type==='text')) hasTextEdit=true;
            }
            if (a.selectedTargets?.length === 1 && a.selectedTargets[0].type === 'object' && (instruction.trim() || reference || a.editAction)) {
                userTexts.push(targetLabel(a.selectedTargets[0]));
            }
            if (a.originalText && instruction.trim() && a.editAction !== 'remove') {
                hasTextEdit = true;
                if (!reference) nodes.push({type:'text',text:textEditInstruction(a.originalText)});
                userTexts.push('原文「' + a.originalText + '」');
            }
            if (a.type === 'text') {
                nodes.push({ type: 'text', text: `辅助文字原文：${JSON.stringify(record.canvasText)}。` });
                if (record.canvasText.trim()) { userTexts.push(record.canvasText); }
            }
            if (a.editAction === 'remove') {
                const target = a.type === 'arrow' ? '移除箭头尖端指向的目标。' : a.type === 'number' ? '序号定位目标坐标处的物体，不指其附近所有内容。' : a.type === 'brush'
                    ? '笔迹指认其覆盖的目标，按可辨认的物体轮廓处理。' : '框内按说明识别目标，不默认清空整框，也不误删邻接或前景遮挡物。';
                nodes.push({ type: 'text', text: a.selectedTargets?.length>1 ? removeSelectedTargets : a.originalText ? removeOriginalText(a) : '用户选择“移除”：移除此标记定位的物体。' + target
                    + '在目标原位置及必要接缝自然补全背景，延续周围纹理、结构线条与透视，匹配光照、色温、清晰度与景深；消除仅由该物体造成的投影、反射和残影。目标不明确时按最小明确目标处理。本条仅描述此移除任务，不限制其他标记或整体要求。' });
            }
            if (reference) {
                nodes.push({ type: 'text', text: replacementInstruction(1, reference.imageNumber, a) });
            }
            if (instruction.trim()) {
                if (a.originalText && !reference && a.editAction !== 'remove') nodes.push(...instructionNodes);
                else nodes.push({ type: 'text', text: '用户说明：' }, ...instructionNodes);
                userTexts.push(instruction);
            } else if (a.type !== 'text' && a.editAction !== 'remove' && !reference) nodes.push({ type: 'text', text: '仅定位，结合用户其他说明理解。' });
        }
        const types = new Set(marks.map(layer => layer.annotation.type)), legend = [];
        if (hasTextEdit) legend.push(textEditRule);
        if (references.size) legend.push(replacementRule);
        if (types.has('number')) legend.push('序号定位所在位置的物体。');
        if (types.has('rect') || types.has('ellipse')) legend.push('框线定位框内区域。');
        if (types.has('brush')) legend.push('涂抹指认笔迹覆盖的目标。');
        if (types.has('arrow')) legend.push('箭头尖端表达用户指向，结合画面与文字理解，不预设绑定其他标记。');
        if (types.has('text')) legend.push('画布文字是辅助说明，除非用户明确要求将其绘入成品。');
        if (types.has('brush') || types.has('rect') || types.has('ellipse')) legend.push('标记颜色仅定位，不代表目标颜色。');
        if (marks.some(layer => targetCoordinates(source, layer) || targetRegion(source, layer) || ['arrow', 'text'].includes(layer.annotation.type))) legend.push('坐标以图片左上角为原点，x向右、y向下，百分比按图片宽高计算。');
        if (hasAnnotations) legend.push('各标记与整体要求共同提交；绘制顺序、编号和重叠不表示覆盖、取消或优先执行其他要求。没有说明或动作的标记不自动产生修改任务。');
        nodes.push({ type: 'text', text: '\n\n【编辑约定】\n' + (legend.length ? legend.join('\n') + '\n' : '')
            + '结合用户全部要求编辑图1，按各项修改的物理影响处理必要的光影、反射与遮挡联动；除用户要求及必要联动外，保留原图内容、构图和细节。仅清除本工具添加的辅助标记；原图自带文字与图案不属于工具标记，用户明确要求出现在成品中的文字应按要求呈现。' });
        const snapshot = References.createSnapshot(nodes, entries);
        return { ...snapshot, entries, regionReferences, hasAnnotations, hasInstructions, protocol, plan, userPrompt: userTexts.join('\n') };
    }
    function cropRect(rect, width, height, parent = null) {
        return CropInteraction.validateRect(rect,{maxArea:36000000,maxCoordinate:1000000,offset:{x:parent?.x||0,y:parent?.y||0}});
    }
    function canReuseReferenceInput(item) {
        const saved = item.referenceInputSnapshot;
        return Boolean(saved && saved.url === (item.sourceUrl || item.url || item.preview)
            && saved.document === JSON.stringify(item.referencePreparation?.document));
    }
    async function prepare(snapshot, render, { isCurrent = () => true } = {}) {
        const images=[];
        for(const [index,item]of snapshot.entries.entries()){
            if(!isCurrent())throw Error('准备已取消，请重新提交');
            try{
                const doc=item.annotationDocument||item.referencePreparation?.document;
                const marked=visibleMarks(doc).length>0;
                const paired=marked&&!doc?.referenceLayout&&!item.referenceAuxiliaryFor;
                if(!item.referenceAuxiliaryFor&&!paired&&!doc?.referenceCrop&&!doc?.referenceLayout){images.push(item);continue;}
                // A restored layout PNG can carry old badges or a previous submission's image numbers.
                const regional=doc?.referenceLayout&&visibleMarks(doc).some(isLayoutElement);
                if(!doc?.referenceLayout&&!paired&&!item.referenceAuxiliaryFor&&canReuseReferenceInput(item)){images.push(item);continue;}
                const dataUrl=await render(doc,{clean:paired,...(regional?{referenceItems:snapshot.entries}: {})});
                if(!/^data:image\/png;base64,/.test(dataUrl||''))throw Error('参考图片合成未产生有效图片');
                const {annotationDocument,...rest}=item;
                images.push({...rest,preview:dataUrl,base64:dataUrl.split(',')[1],mimeType:'image/png',filename:`reference-${index+1}.png`,url:'',sourceUrl:'',path:'',assetId:'',imageId:'',image_id:'',sourceImageId:'',hasImageTransform:true,
                    ...(paired||doc?.referenceLayout ? {referencePreparation:{...item.referencePreparation,inputMode:paired?'original_and_annotation':'layout_editor_v1'}} : {})});
            }catch(error){throw Error(`图${index+1}处理失败：${error.message}`);}
        }
        if(!isCurrent())throw Error('准备已取消，请重新提交');
        return {...snapshot,images};
    }
    return { recognitionTextPreview, recognitionArea, regionSignature, regionCandidates, regionSelection, regionSelectionLabel, markerSummaryLabel, markerTitle, referenceUsage, legacyLayoutRole, isLayoutElement, layoutBounds, layoutInstructionLabel, recoverHistory, contextMarks, changeReferenceDocuments, historyAuxiliary, roleGroups, roles, colorName, markLabel, markInstructionLabel, auxiliaryFor, visibleMarks, markerGeometry, computeMarkerLayout, freeze, smartEditInputState, freezeSmartEdit, prepare, canReuseReferenceInput, cropRect };
});
