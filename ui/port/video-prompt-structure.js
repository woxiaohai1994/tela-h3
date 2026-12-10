(function(root,factory) {
    const api=factory();
    if(typeof module==='object'&&module.exports) module.exports=api;
    else root.VideoPromptStructure=api;
})(typeof globalThis==='undefined'?this:globalThis,function(){
'use strict';

const sections = [
    ['subject_definitions','主体定义','主体定义'],
    ['summary','概述','剧情概述'],
    ['reference_retention','参考保留','参考保留'],
    ['integrated_multimodal_description','画面与声音','画面与动作'],
    ['overall_soundscape','整体声音','整体声音'],
    ['non_diegetic_music','背景音乐','背景音乐']
];
const titles = new Map(sections.flatMap(([key,name,label])=>[[key,key],[name,key],[label,key]]));
titles.set('detailed_description','integrated_multimodal_description');
titles.set('详细描述','integrated_multimodal_description');
titles.set('保留说明','reference_retention');
const chineseTitles=[...titles.keys()].filter(key=>!/^[a-z_]+$/.test(key)).join('|');
const modelTitles=[...titles.keys()].filter(key=>/^[a-z_]+$/.test(key)).join('|');
const sectionPattern = new RegExp('^[ \t]*(?:【('+chineseTitles+')】|('+modelTitles+')[ \t]*:)[ \t]*','gmu');
const previewSectionAliases={retention_analysis:'reference_retention',diegetic_sound:'overall_soundscape'};
const previewSectionPattern = new RegExp(sectionPattern.source.replace(modelTitles,
    modelTitles+'|'+Object.keys(previewSectionAliases).join('|')),'gmu');
const inlineSectionPattern = new RegExp('【('+chineseTitles+')】[ \t]*','gu');
const quotes=/‘[^’]*’|<d>[\s\S]*?<\/d>|【(?:对白|画外音)开始】[\s\S]*?【(?:对白|画外音)结束】|“[^”]*”|「[^」]*」|『[^』]*』|"(?:\\.|[^"\\])*"/gu;
const structural=/【(?:对白开始|对白结束|画外音开始|画外音结束|镜头 \d+|转场|主体 \d+|主体定义|概述|剧情概述|参考保留|保留说明|详细描述|画面与声音|画面与动作|整体声音|背景音乐)】/u;
const h3Signature=/\[Shot \d+\]|<\/?d>|<scenetrans>|<(?:Picture|Video|Audio|Subject) \d+>/i;
const explicitMedia=/<(Picture|Video|Audio)\s+([1-9]\d*)>|@(图像|图片|图|视频|音频)\s*([1-9]\d*)(?![\d])/giu;
const pendingPrefix='video-prompt-pending:';
const mediaKinds={picture:'image',video:'video',audio:'audio',图像:'image',图片:'image',图:'image',视频:'video',音频:'audio'};
const mediaNames={image:'图',video:'视频',audio:'音频'};
const taskTypes={
    'keyframe completion':'关键帧补全','reference generation':'参考生成','video editing':'视频编辑',
    'video continuation':'视频续接','audio reuse':'音频复用','audio reference':'音频参考'
};
const retentionLabels={fully_copy:'完整沿用',partially_copy:'部分沿用',fully_preserved:'完整保留',
    partially_preserved:'部分保留',attribute_transfer:'特征迁移',weak_reference:'弱参考',reference:'参考'};
const retentionOptions=kind=>(kind==='audio'?['fully_copy','partially_copy','reference','weak_reference']:
    ['fully_preserved','partially_preserved','attribute_transfer','weak_reference']).map(key=>[key,retentionLabels[key]]);
const taskTypePattern=Object.keys(taskTypes).join('|');
const taskPrefix='\\[(?:'+taskTypePattern+')(?:[ \\t]*\\+[ \\t]*(?:'+taskTypePattern+'))*\\]';
const retentionPattern='\\b(?:'+Object.keys(retentionLabels).join('|')+')\\b';
const genericBody='integrated_multimodal_description';
const shotStart=/【镜头\s+(\d+)】|\[Shot\s+(\d+)\]/giu;
const timeNumber='-?(?:\\d+:)?\\d+(?:\\.\\d+)?';
const timeCue=new RegExp('^[ \\t]*[:：]?[ \\t]*(?:At[ \\t]+)?('+timeNumber+')(?:[ \\t]*(?:秒|s)?[ \\t]*[~～–—至到-][ \\t]*('+timeNumber+'))?[ \\t]*(?:(秒|s(?![a-z]))|(?=[ \\t\\r\\n，,。；;]|$))','iu');

// The example references editable slots, never assets from a particular project.
const example=`【主体定义】
【主体 1】 @图1 旅客留着及肩的棕色卷发，穿米色针织衫和蓝色牛仔裤。
【主体 2】 @图2 白色便携设备侧面有数显屏、圆形电源键和方形控制键。
【主体 3】 @图3 灰色硬壳行李箱带四个万向轮和银色伸缩拉杆。

【概述】
酒店房间里，旅客蹲下把设备放进打开的行李箱，合上箱盖，拉起拉杆，最后拖着箱子走出房间。合箱前留出一拍，让设备和按键看得清楚。

【参考保留】
【主体 1】 保留旅客的发型、衣着和神态。
【主体 2】 保留设备的尺寸比例和按键布局。
【主体 3】 保留硬壳纹理和四个万向轮。
@视频1 参考蹲下、拉出拉杆与离场的动作节奏。场景保持在本片的酒店房间。

【画面与声音】
【镜头 1】 2.5秒
中景正对旅客。她蹲下，把设备平放进打开的行李箱，自然窗光从左侧照进房间。
【转场】
【镜头 2】 3.3秒
切手部特写。她顺着箱沿拉上拉链，再把银色拉杆拉到卡扣锁紧。
【对白开始】都装好了。【对白结束】
【镜头 3】 2.2秒
回到中景。她起身向右走，镜头横移跟拍。箱轮从地毯滚到木地板，门口的光勾出她的轮廓。

【整体声音】
@音频1 参考箱轮声的质感。保留空调底噪和衣料轻响，拉链声、卡扣声和箱轮声分别与动作对齐。对白靠前，音效让出对白的位置。

【背景音乐】
无背景音乐，让拉链、卡扣和轮声带动节奏。`;

function sampleDocument(){
    return bindMediaReferences([{type:'text',text:example}],[]);
}

function readTimeCue(value){
    const match=timeCue.exec(value);
    if(!match||(!match[2]&&!match[3]&&!match[1].includes(':')))return null;
    const millis=part=>{
        const [minute,second]=part.includes(':')?part.split(':'):['0',part];
        const [whole, fraction='']=second.split('.');
        if(part.startsWith('-')||fraction.length>3||(part.includes(':')&&Number(whole)>=60))return NaN;
        const result=(Number(minute)*60+Number(whole))*1000+Number(fraction.padEnd(3,'0'));
        return Number.isSafeInteger(result)?result:NaN;
    };
    return {raw:match[0],first:millis(match[1]),last:match[2]?millis(match[2]):null,
        startOnly:!match[2]&&match[1].includes(':')};
}

function shotMatches(value){
    const literals=[...value.matchAll(quotes)];
    return [...value.matchAll(shotStart)].filter(match=>{
        if(literals.some(literal=>match.index>literal.index&&match.index<literal.index+literal[0].length))return false;
        const prefix=value.slice(value.lastIndexOf('\n',match.index-1)+1,match.index).trimEnd();
        return !prefix||/[。！？；.!?;】>]$/u.test(prefix)||readTimeCue(value.slice(match.index+match[0].length));
    });
}

function shotTimes(nodes){
    const shots=[];
    for(const part of split(nodes)){
        if(part.key&&part.key!==genericBody)continue;
        for(const node of part.nodes){
            if(node.type!=='text')continue;
            for(const match of shotMatches(node.text)){
                shots.push({name:'镜头 '+(match[1]||match[2]),cue:readTimeCue(node.text.slice(match.index+match[0].length))});
            }
        }
    }
    let end=0,previous=null,complete=Boolean(shots.length);
    for(const shot of shots){
        const cue=shot.cue;
        if(!cue){complete=false;continue;}
        if(!Number.isFinite(cue.first)||Number.isNaN(cue.last))
            return {issue:shot.name+' 的时码无效，最多可输入三位小数。'};
        if(cue.startOnly){complete=false;continue;}
        shot.start=cue.last===null?end:cue.first;
        shot.end=cue.last??shot.start+cue.first;
        if(shot.end<=shot.start)return {issue:shot.name+' 的结束时间必须晚于开始时间。'};
        if(shot.start<end)return {issue:shot.name+' 与 '+previous+' 的时间重叠或顺序颠倒。'};
        end=shot.end;
        previous=shot.name;
    }
    return {shots,total:complete?end/1000:null};
}

function matchDuration(timing,rule){
    if(timing.issue)return {issue:timing.issue};
    if(timing.total===null||!rule||rule.automatic)return {};
    const {min,max,step}=rule;
    const duration=Number((min+Math.max(0,Math.ceil((timing.total-min)/step-1e-8))*step).toFixed(6));
    return duration<=max+1e-8?{duration}:{issue:'镜头排到 '+timing.total+' 秒，当前模型最长 '+max+' 秒。请缩短镜头或切换模型。'};
}

function precisionIssue(timing,format){
    if(timing.issue||!/^seedance2\.[05]$/.test(format))return timing.issue;
    const tooShort=timing.shots.find(shot=>Math.round(shot.start/10)===Math.round(shot.end/10));
    return tooShort?tooShort.name+' 小于当前提示词的 0.01 秒精度。':undefined;
}

function formatShotCues(nodes,format,timing){
    if(!timing.shots.length)return nodes;
    const precise=value=>String(Math.floor(value/60000)).padStart(2,'0')+':'+(value%60000/1000).toFixed(3).padStart(6,'0');
    const seconds=value=>(value/1000).toFixed(2);
    let shotIndex=0;
    return nodes.map(node=>{
        if(node.type!=='text')return node;
        let value='', offset=0;
        for(const match of shotMatches(node.text)){
            const shot=timing.shots[shotIndex++];
            if(!shot?.cue)continue;
            const end=match.index+match[0].length;
            const formatted=format==='h3'?' At '+precise(shot.start)+', for '+((shot.end-shot.start)/1000).toFixed(3)+' seconds.'
                :' '+seconds(shot.start)+'–'+seconds(shot.end)+'秒';
            value+=node.text.slice(offset,end)+formatted;
            offset=end+shot.cue.raw.length;
        }
        return offset?text(value+node.text.slice(offset)):node;
    });
}

const translationSyntax=new RegExp([
    '【(?:'+chineseTitles+')】',
    '^(?:'+modelTitles+'|retention_analysis|reference_usage|diegetic_sound)[ \\t]*:',
    '【(?:主体\\s*\\d+|镜头\\s*\\d+|对白(?:开始|结束)|画外音(?:开始|结束)|转场|完整沿用|部分沿用|完整保留|部分保留|特征迁移|弱参考)】',
    '\\[Shot\\s+\\d+\\]|\\bShot\\s+\\d+(?=[^()\\r\\n]*\\))',taskPrefix,
    '<(?:Subject\\s+\\d+|/?d|scenetrans|cutoff)>',
    explicitMedia.source,
    '\\b(?:fully_copy|partially_copy|fully_preserved|partially_preserved|attribute_transfer|weak_reference|N/A)\\b',
    timeNumber+'[ \\t]*(?:秒|s)?[ \\t]*[~～–—至到-][ \\t]*'+timeNumber+'[ \\t]*(?:秒|s)?',
    '\\b\\d{1,2}:\\d{2}(?:[.:]\\d{2,3})?\\b|\\b\\d+(?:\\.\\d+)?[ \\t]*秒',
    '\\[[^\\]\\r\\n]*\\]\\(https?://[^\\s)]+\\)|https?://[^\\s<>，。；]+',
    '\\r\\n|[\\r\\n]'
].join('|'),'gimu');

function translationPlan(nodes){
    const segments=[];
    const parts=nodes.flatMap(node=>{
        if(node.type!=='text')return [node];
        const pieces=[];
        const prose=value=>{
            for(const chunk of value.match(/.{1,550}(?:[。！？.!?\s]|$)|.{1,550}/gu)||[]){
                const body=chunk.trim();
                if(!/\p{L}/u.test(body)){pieces.push(text(chunk));continue;}
                const start=chunk.indexOf(body);
                pieces.push({segment:segments.push(body)-1,before:chunk.slice(0,start),after:chunk.slice(start+body.length)});
            }
        };
        let from=0;
        for(const match of node.text.matchAll(translationSyntax)){
            prose(node.text.slice(from,match.index));
            pieces.push(text(match[0]));
            from=match.index+match[0].length;
        }
        prose(node.text.slice(from));
        return pieces;
    });
    return {segments,apply(translated){
        if(!Array.isArray(translated)||translated.length!==segments.length||translated.some(value=>typeof value!=='string'||!value.trim()))
            throw Error('翻译结果无法与原稿逐段对应，请重试。');
        return parts.map(part=>part.segment===undefined?part:text(part.before+translated[part.segment].trim()+part.after));
    }};
}

function pendingReference(id){
    const match=/^video-prompt-pending:(image|video|audio):([1-9]\d*)$/.exec(String(id||''));
    return match?{kind:match[1],label:mediaNames[match[1]]+match[2]}:null;
}

// Resolve model ordinals once when opening or pasting a draft. Unbound slots
// stay independent of later uploads until the author chooses a replacement.
function bindMediaReferences(nodes,slots){
    const ordered={image:[],video:[],audio:[]};
    for(const slot of slots)ordered[slot.kind||'image']?.push(slot);
    const pattern=new RegExp(quotes.source+'|'+explicitMedia.source,'giu');
    return nodes.flatMap(node=>{
        if(node.type!=='text')return [node];
        const parts=[];
        let offset=0;
        for(const match of node.text.matchAll(pattern)){
            const name=match[1]||match[3];
            if(!name)continue;
            const kind=mediaKinds[name.toLowerCase()];
            const number=match[2]||match[4];
            const slot=ordered[kind][Number(number)-1];
            if(match.index>offset)parts.push(text(node.text.slice(offset,match.index)));
            parts.push({type:'image_reference',mediaKind:kind,imageItemId:slot?.imageItemId||pendingPrefix+kind+':'+number});
            offset=match.index+match[0].length;
        }
        if(offset===0)return [node];
        if(offset<node.text.length)parts.push(text(node.text.slice(offset)));
        return parts;
    });
}

// Read-only decoration. The raw spans stay in the draft and are compiled by the selected model.
function presentationMarkers(value,section,{references=false}={}){
    const alignment=/^(?:How the reference pictures align with the target video|For the target video, at 0\.00 seconds|【(?:参考画面对应|首帧)】)/mi.test(value);
    const modes='(?<mode>'+taskPrefix+')';
    const subject='(?<subject><Subject\\s+\\d+>|【主体\\s*\\d+】|(?<![\\w【])主体\\s*\\d+(?![\\d】]))';
    const shot='(?<shot>\\[Shot\\s+\\d+\\]|【镜头\\s*\\d+】|镜头[ \\t]+\\d+|\\bShot\\s+\\d+(?=[^()\\r\\n]*\\)))';
    const retention=section==='reference_retention'||section==='overall_soundscape'?'(?<retention>'+retentionPattern+'(?=[ \\t]*[-:：]))':'';
    const syntax='(?<syntax><cutoff>|<scenetrans>|<\\/?d>|【(?:截断|转场|对白(?:开始|结束)|画外音(?:开始|结束)|首帧|尾帧|参考画面对应)】)';
    const extra=references?[subject,shot,syntax,'(?<media>'+explicitMedia.source+')',
        '(?<localizedRetention>【(?:'+Object.values(retentionLabels).join('|')+')】)',
        '(?<frames>首帧|尾帧)(?=[ \\t]*[:：])',alignment?'(?<picture>\\bPicture\\s+[1-9]\\d*\\b)':'']:[];
    const spans=[];
    for(const match of value.matchAll(new RegExp([quotes.source,modes,retention,...extra,
        references?'':'(?<decoration><cutoff>|【截断】|\\bShot\\s+\\d+(?=[^()\\r\\n]*\\)))'].filter(Boolean).join('|'),'gimu'))){
        const {mode,subject,shot,retention,syntax,media,frames,picture,decoration,localizedRetention}=match.groups;
        const raw=match[0],start=match.index;
        if(!mode&&!subject&&!shot&&!retention&&!syntax&&!media&&!frames&&!picture&&!decoration&&!localizedRetention){
            if(references&&/^<d>/i.test(raw)){
                spans.push({start,raw:raw.slice(0,3),label:'对白开始',kind:'structure'},
                    {start:start+raw.length-4,raw:raw.slice(-4),label:'对白结束',kind:'structure'});
            }
            continue;
        }
        if(mode&&section&&section!=='summary')continue;
        const number=Number(raw.match(/\d+/)?.[0]);
        if(media||picture||frames){
            const refKind=picture||frames?'image':mediaKinds[raw.match(/[a-z]+|[\u4e00-\u9fff]+/i)[0].toLowerCase()];
            spans.push({start,raw,kind:'media',refKind,number,role:frames&&(frames==='首帧'?'first_frame':'last_frame')});
            continue;
        }
        if(subject){spans.push({start,raw,label:'主体 '+number,kind:'subject',number});continue;}
        if(shot||decoration&&number){spans.push({start,raw,label:'镜头 '+number,kind:'shot',number});continue;}
        const syntaxLabels={'<cutoff>':'截断','<scenetrans>':'转场','<d>':'对白开始','</d>':'对白结束'};
        const label=mode?mode.slice(1,-1).toLowerCase().split(/\s*\+\s*/).map(type=>taskTypes[type]).join(' + ')
            :retention?retentionLabels[retention.toLowerCase()]:syntaxLabels[raw.toLowerCase()]||raw.slice(1,-1);
        spans.push({start,raw,label,kind:'structure'});
    }
    return spans;
}

function subjectDefinitions(nodes){
    const definitions=new Map();
    for(const part of split(nodes).filter(part=>part.key==='subject_definitions')){
        let value='';
        const refs=[];
        for(const node of part.nodes){
            if(node.type==='text')value+=node.text.replaceAll('\uFFFC',' ');
            else if(node.type==='image_reference'){refs.push({offset:value.length,id:node.imageItemId});value+='\uFFFC';}
        }
        // A standalone source definition also ends the previous subject block.
        const headings=[...value.matchAll(/^[ \t]*(?:<Subject\s+([1-9]\d*)>|【主体\s*([1-9]\d*)】|主体\s*([1-9]\d*)[ \t]*[:：]|\uFFFC[ \t]*[:：])/gimu)];
        headings.forEach((heading,index)=>{
            const number=Number(heading[1]||heading[2]||heading[3]);
            if(!number)return;
            const start=heading.index+heading[0].length,end=headings[index+1]?.index??value.length;
            const description=value.slice(start,end).replace(/^[ \t]*[:：]\s*/u,'').replaceAll('\uFFFC','').trim();
            const ids=[...new Set(refs.filter(ref=>ref.offset>=start&&ref.offset<end).map(ref=>ref.id))];
            // Duplicate numbered definitions are ambiguous, even if both mention valid files.
            definitions.set(number,definitions.has(number)?null:{description,ids});
        });
    }
    return definitions;
}
const retentionKeys=new Map(Object.entries(retentionLabels).flatMap(([key,label])=>[[key,key],[label,key]]));
const retentionHeaderPattern=new RegExp('^[ \\t\\u200b]*(?:[（(]([^\\r\\n]*?)[)）][ \\t\\u200b]*)?[:：][ \\t\\u200b]*'
    +'(?:(?:【('+[...retentionKeys.keys()].join('|')+')】|('+[...retentionKeys.keys()].join('|')+'))'
    +'[ \\t]*(?:(?:[-–—:：][ \\t]*)|(?=\\r?\\n|$)))?','iu');
const retentionShot=/(?:\[Shot[ \t]+(\d+)\]|【镜头[ \t]*(\d+)】|\bShot[ \t]+(\d+)|镜头[ \t]*(\d+))/giu;
const retentionShots=value=>[...new Set([...value.matchAll(retentionShot)].map(m=>Number(m[1]||m[2]||m[3]||m[4])))].sort((a,b)=>a-b);
function parseRetentionHeader(value){
    const match=retentionHeaderPattern.exec(value);
    if(!match)return null;
    const scope=match[1]||'';
    const shots=retentionShots(scope);
    const qualifier=scope.replace(/^\s*(?:appears in|used in)\s+/iu,'').replace(retentionShot,'').replace(/^[\s,、，;；]+|[\s,、，;；]+$/g,'');
    return {scope,qualifier,shots,mode:retentionKeys.get((match[2]||match[3]||'').toLowerCase())||'',length:match[0].length};
}
function retentionHeader({mode,shots,scope='',qualifier=''},previous){
    const sameScope=previous&&previous.shots.join()===shots.join();
    const selected=sameScope?previous.scope.replace(retentionShot,(_,a,b,c,d)=>'[Shot '+(a||b||c||d)+']')
        :scope||[qualifier,shots.map(number=>'[Shot '+number+']').join(', ')].filter(Boolean).join('; ');
    return (selected?' ('+selected+')':'')+': '+(mode?mode+' - ':'');
}

// Text offsets count a media node as one character, so callers can replace a
// rule while keeping the original media nodes and all neighboring prose.
function retentionRules(nodes,{includeProse=false}={}){
    const refs=new Map();
    let source='';
    for(const node of nodes){
        if(node.type==='image_reference'){refs.set(source.length,node.imageItemId);source+='\uFFFC';}
        else if(node.type==='text')source+=node.text;
    }
    const headings=previewHeaders(source),definitions=subjectDefinitions(nodes),rows=[],prose=[];
    let insertion=source.length;
    for(const [index,heading] of headings.entries()){
        if(heading.key!=='reference_retention')continue;
        const bodyEnd=headings[index+1]?.start??source.length;
        const body=source.slice(heading.end,bodyEnd);
        insertion=heading.end+body.trimEnd().length;
        const pending=[...body.matchAll(quotes)];
        const insideQuote=offset=>pending.some(quote=>quote.index<=offset&&offset<quote.index+quote[0].length);
        const owners=[...body.matchAll(/^[ \t]*(\uFFFC|【主体[ \t]*(\d+)】|<Subject[ \t]+(\d+)>|主体[ \t]*(\d+)(?=[ \t]*[:：]))/gimu)]
            .filter(match=>!insideQuote(match.index));
        for(const [rowIndex,owner] of owners.entries()){
            const lineStart=heading.end+owner.index;
            const start=lineStart+owner[0].indexOf(owner[1]), ownerEnd=lineStart+owner[0].length;
            const limit=owners[rowIndex+1]?heading.end+owners[rowIndex+1].index:bodyEnd;
            const header=parseRetentionHeader(source.slice(ownerEnd,limit));
            if(!header)continue;
            const subject=Number(owner[2]||owner[3]||owner[4])||null;
            const mediaId=refs.get(start);
            if(!subject&&!mediaId)continue;
            const descriptionStart=ownerEnd+header.length;
            const end=descriptionStart+source.slice(descriptionStart,limit).trimEnd().length;
            rows.push({...header,lineStart,start,ownerEnd,descriptionStart,end,subject,mediaId,
                ids:subject?definitions.get(subject)?.ids||[]:[mediaId]});
        }
        if(!includeProse)continue;
        for(const line of body.matchAll(/^[ \t]*([^\r\n]+)$/gmu)){
            const start=heading.end+line.index+line[0].indexOf(line[1]);
            if(insideQuote(start-heading.end)||rows.some(row=>row.lineStart<=start&&start<row.end))continue;
            const value=line[1].replace(quotes,token=>' '.repeat(token.length));
            const sourceIds=[...new Set([...value.matchAll(/\uFFFC/g)].map(match=>refs.get(start+match.index)).filter(Boolean))];
            const subjects=[...new Set([...value.matchAll(/【主体[ \t]*(\d+)】|<Subject[ \t]+(\d+)>/giu)]
                .map(match=>Number(match[1]||match[2])))];
            const subject=subjects.length===1?subjects[0]:null;
            const subjectIds=subject&&definitions.get(subject)?.ids;
            if(subject){
                if(subjectIds?.length&&sourceIds.every(id=>subjectIds.length===1&&id===subjectIds[0]))
                    prose.push({start,subject,shots:retentionShots(value)});
            }else if(!subjects.length&&sourceIds.length===1){
                const refOffset=value.indexOf('\uFFFC');
                prose.push({start,refOffset:start+refOffset,shots:retentionShots(value)});
            }
        }
    }
    return {rows,prose,insertion,hasSection:headings.some(heading=>heading.key==='reference_retention')};
}
function supported(format){return format==='h3'||/^seedance2\.[05]$/.test(format);}
function isStructured(nodes){
    const text=nodes.filter(node=>node.type==='text').map(node=>node.text).join(' ');
    const prose=text.replace(quotes, literal=>literal.startsWith('<d>')||/^【(?:对白|画外音)开始】/.test(literal)?literal:'');
    return structural.test(prose)||h3Signature.test(prose)||[...prose.matchAll(explicitMedia)].some(token=>token[3])||[...prose.matchAll(sectionPattern)].length>1;
}
function headers(value,pattern){
    const hidden=[...value.matchAll(quotes)];
    return [...value.matchAll(pattern)].filter(match=>!hidden.some(quote=>quote.index<=match.index&&match.index<quote.index+quote[0].length));
}
function previewHeaders(value){
    return headers(value,previewSectionPattern).map(match=>({
        start:match.index,end:match.index+match[0].length,key:titles.get(match[1]||match[2])||previewSectionAliases[match[2]]
    }));
}
function split(nodes,{preview=false}={}){
    const parts=[];
    let part={key:null,nodes:[]};
    // Some sources paste the entire Chinese template as a single line. Require
    // the complete header sequence before treating inline names as sections.
    const inline=nodes[0]?.text?.trimStart().startsWith('【主体定义】')
        ? new Map(nodes.filter(node=>node.type==='text').map(node=>[node,headers(node.text,inlineSectionPattern)])) : null;
    const inlineKeys=inline?[...inline.values()].flat().map(match=>titles.get(match[1])):[];
    const packed=inlineKeys.length===sections.length&&sections.every(([key],index)=>key===inlineKeys[index]);
    for(const node of nodes){
        if(node.type!=='text'){part.nodes.push(node);continue;}
        let offset=0;
        for(const match of packed?inline.get(node):headers(node.text,preview?previewSectionPattern:sectionPattern)){
            const name=match[1]||match[2];
            part.nodes.push({type:'text',text:node.text.slice(offset,match.index)});
            parts.push(part);
            part={key:titles.get(name)||(preview&&previewSectionAliases[name]),nodes:[]};
            offset=match.index+match[0].length;
            if(node.text[offset]==='\n')offset++;
        }
        part.nodes.push({type:'text',text:node.text.slice(offset)});
    }
    parts.push(part);
    return parts.filter(part=>part.key||part.nodes.some(meaningful));
}

function displayRetention(key){
    return '【'+retentionLabels[key]+'】';
}
function lowerH3(text){
    return text.replace(/^(\s*(?:non_diegetic_music|diegetic_sound|overall_soundscape)\s*:\s*)N\/A(?=\s|$)/gmi,'$1')
      .replace(/^\s*(?:subject_definitions|summary|reference_retention|retention_analysis|overall_soundscape|detailed_description|integrated_multimodal_description|non_diegetic_music|diegetic_sound|reference_usage)\s*:\s*/gmi,'\n')
      .replace(/<Subject\s+(\d+)>/gi,'主体$1').replace(/\[Shot (\d+)\]/gi,'镜头 $1')
      .replace(/<scenetrans>/gi,'转场').replace(/<cutoff>|<\/?d>/gi,'')
      .replace(/says in an off-screen voiceover[ \t]*/gi,'画外音：')
      .replace(/The speaker’s lips remain completely closed if visible on screen\./g,'若说话者出现在画面中，其嘴唇全程闭合。')
      .replace(/^How the reference pictures align with the target video/gi,'参考画面对应关系')
      .replace(/^For the target video, at 0.00 seconds into the target video, /i,'首帧 ')
      .replace(/\b(fully_preserved|partially_preserved|fully_copy|partially_copy|attribute_transfer|weak_reference)(?=\s*-)/g,
        key=>displayRetention(key))
      .replace(/^\s*(fully_copy|partially_copy|fully_preserved|partially_preserved|attribute_transfer|weak_reference):/gmi,
        (_,key)=>displayRetention(key)).trim();
}

function prepare(nodes, slots, format, timing=shotTimes(nodes)){
    if(!supported(format)||!isStructured(nodes))return null;
    // H3 output already compiled by the Director stays byte-for-byte intact.
    if(format==='h3'&&timing.total==null&&!nodes.some(node=>node.type==='text'&&structural.test(node.text)))return null;
    const counts={image:0,video:0,audio:0},byLabel=new Map();
    for(const slot of slots){
        const kind=slot.kind||'image';
        const label=({image:'picture',video:'video',audio:'audio'})[kind];
        if(label)byLabel.set(label+' '+(++counts[kind]),slot);
    }
    const result=[];
    let shotOffset=0;
    for(const part of split(nodes)){
        let body=part.nodes;
        if((!part.key||part.key===genericBody)&&timing.total!=null){
            body=formatShotCues(body,format,{...timing,shots:timing.shots.slice(shotOffset)});
            shotOffset+=part.nodes.filter(node=>node.type==='text').reduce((count,node)=>count+shotMatches(node.text).length,0);
        }
        const editable=body.flatMap(node=>{
            if(node.type!=='text')return [node];
            const tokens=/‘[^’]*’|“[^”]*”|「[^」]*」|『[^』]*』|"(?:\\.|[^"\\])*"|<d>([\s\S]*?)<\/d>|<(Picture|Video|Audio)\s+(\d+)>|\[Shot (\d+)\]|(<scenetrans>)/giu;
            let from=0;
            const out=[];
            for(const match of node.text.matchAll(tokens)){
                out.push(text(node.text.slice(from,match.index)));
                if(match[1]!==undefined)out.push(text('【对白开始】'+match[1]+'【对白结束】'));
                else if(match[2]){
                    const label=match[2].toLowerCase()+' '+Number(match[3]);
                    const slot=byLabel.get(label);
                    out.push({type:'image_reference',imageItemId:slot?.imageItemId||match[0],mediaKind:slot?.kind});
                }
                else if(match[4])out.push(text('【镜头 '+match[4]+'】'));
                else if(match[5])out.push(text('【转场】'));
                else out.push(text(match[0]));
                from=match.index+match[0].length;
            }
            out.push(text(node.text.slice(from)));
            return out;
        });
        // Normalization keeps speaker markers and ordinary words together while
        // leaving references as independently bound document nodes.
        const merged=[];
        for(const node of editable){
            if(node.type==='text'&&merged.at(-1)?.type==='text')merged.at(-1).text+=node.text;
            else merged.push({...node});
        }
        const isH3=format==='h3';
        if(!isH3)for(const node of merged){
            if(node.type!=='text')continue;
            for(const marker of presentationMarkers(node.text,part.key).reverse()){
                const key=marker.raw.toLowerCase();
                const translated=marker.kind==='shot'?marker.label
                    :key.startsWith('[')?'（'+marker.label+'）'
                    :Object.hasOwn(retentionLabels,key)?displayRetention(key):null;
                if(translated)node.text=node.text.slice(0,marker.start)+translated+node.text.slice(marker.start+marker.raw.length);
            }
        }
        const clean=createOutputSection(merged,isH3,!part.key||part.key===genericBody);
        if(!clean.length)continue;
        if(result.length)result.push(text('\n\n'));
        if(part.key)result.push(text(part.key+':\n'));
        if(clean[0]?.type==='text')clean[0].text=clean[0].text.trimStart();
        if(clean.at(-1)?.type==='text')clean.at(-1).text=clean.at(-1).text.trimEnd();
        result.push(...clean);
    }
    return result;
}
function render(textValue,format){
    let prefix='\uE000';
    while(textValue.includes(prefix))prefix+='\uE000';
    const kept=[];
    const protectedText=textValue.replace(quotes, value=>prefix+(kept.push(value)-1)+'\uE001')
        .replace(/【主体 (\d+)】/g,'<Subject $1>').replace(/【镜头 (\d+)】/g,'[Shot $1]').replace(/【转场】/g,'<scenetrans>');
    const output=format==='h3'?protectedText:lowerH3(protectedText);
    return output.replace(new RegExp(prefix+'(\\d+)\uE001','g'),(_,i)=>{
        const value=kept[i];
        const spoken=/^(?:【对白开始】|<d>)([\s\S]*?)(?:【对白结束】|<\/d>)$/.exec(value);
        return spoken?(format==='h3'?'<d>'+spoken[1]+'</d>':spoken[1]):value;
    }).trim();
}

// Clean the preview input without mutating the user's draft.
// The shared H3 assembler and provider adapter still own the final syntax.
const markers = /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"(?:\\.|[^"\\])*"|【(对白开始|对白结束|画外音开始|画外音结束|镜头 \d+|转场)】/gu;
const text = value=>({type:'text',text:value});
const meaningful = (node)=>node && (node.type==='image_reference'||(node.type==='text'&&node.text.trim()));
const speechWords = node=>node.type==='text'&&node.text.trim();
const isShot = node=>node?.tag?.startsWith('镜头 ');
function tokens(nodes, withShots) {
  return nodes.flatMap(node=>{
    if(node.type!=='text') return [node];
    const parts=[];
    const shotOffsets=new Set(withShots?shotMatches(node.text).map(match=>match.index):[]);
    let offset=0;
    for(const match of node.text.matchAll(markers)) {
      if(match.index>offset) parts.push(text(node.text.slice(offset,match.index)));
      const tag=match[1];
      parts.push(tag&&(!tag.startsWith('镜头 ')||shotOffsets.has(match.index))?{tag}:text(match[0]));
      offset=match.index+match[0].length;
    }
    if(offset<node.text.length) parts.push(text(node.text.slice(offset)));
    return parts;
  });
}
function createOutputSection(nodes, isH3, withShots) {
  const parts = tokens(nodes,withShots);
  const content = [];
  for(let i=0;i<parts.length;i++){
    const node=parts[i];
    if(!/^(对白|画外音)(开始|结束)$/.test(node.tag||'')) {content.push(node);continue;}
    if(!node.tag.endsWith('开始')) continue;
    const kind=node.tag.slice(0,-2);
    let j=i+1;
    while(j<parts.length&&!parts[j].tag) j++;
    // Keep typed text if a user deletes one end of a pair by selecting across it.
    if(parts[j]?.tag!==kind+'结束') continue;
    const words=parts.slice(i+1,j);
    i=j;
    if(!words.some(speechWords)) {
      content.push(...words.filter(word=>word.type==='image_reference'));
      continue;
    }
    // Reference audio and images stay outside the spoken text.
    content.push(...words.filter(word=>word.type==='image_reference'));
    if(kind==='画外音') content.push(text(isH3?'says in an off-screen voiceover ':'画外音：'));
    content.push(text('【对白开始】'),...words.filter(word=>word.type==='text'),text('【对白结束】'));
    if(kind==='画外音') content.push(text(isH3
      ? ' The speaker’s lips remain completely closed if visible on screen.'
      : ' 若说话者出现在画面中，其嘴唇全程闭合。'));
  }
  const hasContentAfter = (i)=>content.slice(i+1).some(meaningful);
  let segmentHasText=false;
  const output=[];
  for(let i=0;i<content.length;i++){
    const node=content[i];
    if(isShot(node)) {
      const nextShot=content.findIndex((part,index)=>index>i&&isShot(part));
      const body=content.slice(i+1,nextShot<0?undefined:nextShot);
      if(body.some(meaningful)) output.push(text('【'+node.tag+'】'));
    } else if(node.tag==='转场') {
      if(segmentHasText&&hasContentAfter(i)) {
        output.push(text('【转场】'));
        segmentHasText=false;
      }
    } else {
      output.push(node);
      segmentHasText ||= Boolean(meaningful(node));
    }
  }
  return output.some(meaningful)?output:[];
}

// H3 I2VA/L2VA alignment follows MiniMax-AI/MiniMax-H3's base prompt guide.
// Only native keyframes use this format. Reference mode keeps its own asset labels.
function h3EdgePrompt(prompt,before,seconds){
    const shots=[...prompt.matchAll(/(?:\[Shot\s+|【镜头\s*)(\d+)/gi)];
    const shot=before?shots.at(-1)?.[1]||1:1;
    const time=seconds.toFixed(2);
    const alignment=before
        ? 'Use <Picture 1> as the final frame of [Shot '+shot+'] at '+time+' seconds. Begin earlier and move forward into this exact composition.'
        : 'Use <Picture 1> as the opening frame of [Shot 1] at 0.00 seconds. Continue the motion from that image.';
    let body=prompt.trim();
    // On retry replace the previous timing instead of keeping two contradictory anchors.
    body=body.replace(/^Use <Picture 1> as the (?:final|opening) frame of \[Shot \d+\] at [\d.]+ seconds\.[^\n]*\n+/,'');
    // Keep existing shot and sound instructions, including dialogue in its original language.
    const header='integrated_multimodal_description:';
    const offset=body.indexOf(header);
    if(offset>=0){
        const prefix=body.slice(0,offset).trim();
        const rest=body.slice(offset+header.length).trim();
        return [alignment+'\n',header,prefix,rest].filter(Boolean).join('\n');
    }
    body=body.replace(/【镜头\s*(\d+)】/g,'[Shot $1]').replaceAll('【对白】','<d>').replaceAll('【对白结束】','</d>');
    const sound={'环境声':'N/A','配乐':'N/A'};
    let field='画面',scene='';
    for(const line of body.split('\n')){
        const match=line.match(/^【(画面|主体|概述|保留要求|环境声|配乐)】\s*(.*)$/);
        if(match)field=match[1];
        const value=match?match[2]:line;
        if(Object.hasOwn(sound,field))sound[field]=(sound[field]==='N/A'?'':sound[field]+'\n')+value;
        else scene+=value+'\n';
    }
    return alignment+'\n\n'+header+'\n'+(shots.length?'':'[Shot 1] ')+scene.trim()+
        '\n\noverall_soundscape: '+(sound.环境声.trim()||'N/A')+'\n\nnon_diegetic_music: '+(sound.配乐.trim()||'N/A');
}

function h3LocalFrameCount(duration){
    // Tela accepts intermediate 17k+5 lengths at 24 fps.
    return 5+17*Math.ceil((Math.round(duration*24)-4)/17);
}

return {sections,genericBody,split,supported,isStructured,prepare,render,lowerH3,bindMediaReferences,pendingReference,
    taskTypes,retentionLabels,retentionOptions,parseRetentionHeader,retentionHeader,retentionRules,presentationMarkers,subjectDefinitions,previewHeaders,h3EdgePrompt,h3LocalFrameCount,sampleDocument,translationPlan,
    readTimeCue,shotMatches,shotTimes,matchDuration,precisionIssue};
});
