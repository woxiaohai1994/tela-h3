// Adapted from woxiaohai1994, ui/app.js and ui/index.html at e2fd58b.
// Original attribution and license: docs/licenses/Minimax-H3本地拼接许可.txt.
// Selection uses source frame timestamps. Output duration belongs to the model.
// Canvas owns source access, rich references, annotations and job submission.
window.mountCanvasEditTimeline = function({root,index,source,draft,prompt,onChange,onPlayback,onDrag,onDuration,close}) {
  root.innerHTML=`        <header class="extendHeader">
          <h2 id="continuationTitle"><i data-lucide="film"></i>视频编辑</h2>
          <div class="extendModes" role="group" aria-label="编辑方式"><button type="button" data-direction="replace">修改片段</button>
            <button type="button" data-direction="before">向前延长</button>
            <button type="button" data-direction="middle">中间插入</button>

            <button type="button" data-direction="after">向后延长</button>
          </div>
          <button type="button" id="continuationClose" aria-label="关闭"><i data-lucide="x"></i></button>
        </header>
        <div class="extendBody">
          <div id="framePair">
            <figure><canvas class="previewWash" width="64" height="36" aria-hidden="true"></canvas><video muted playsinline preload="auto"></video><figcaption><span></span></figcaption></figure>
            <figure><canvas class="previewWash" width="64" height="36" aria-hidden="true"></canvas><video muted playsinline preload="auto"></video><figcaption><span></span></figcaption></figure>
          </div>
          <div class="frameTools">
            <button type="button" id="frameBack" title="前一帧" aria-label="前一帧"><i data-lucide="skip-back"></i></button>
            <button type="button" id="framePlay" title="播放原片" aria-label="播放原片"><i data-lucide="play"></i></button>
            <button type="button" id="playAll" hidden>播放全部</button>
            <button type="button" id="returnGuides" hidden>返回衔接帧</button>
            <button type="button" id="frameNext" title="后一帧" aria-label="后一帧"><i data-lucide="skip-forward"></i></button>
            <span id="clipTools" hidden>
              <button type="button" id="splitClip" title="在播放头处分割，双击时间轴也可分割"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8 8l13 13M8 16L21 3"/></svg><span>分割</span></button>
              <button type="button" id="undoCut" title="撤销上一次时间轴调整" aria-label="撤销时间轴调整">↶</button>
            </span><span id="framePosition"></span>
            <span class="grow"></span><div id="referenceMode" class="extendModes" aria-label="延长参考"><button data-ref="image">图片参考</button><button data-ref="video">视频参考</button></div>
            <div id="insertMode" class="extendModes" aria-label="插入方式"><button data-kind="insert">新增片段</button><button data-kind="bridge">替换片段</button></div>

          </div>
          <div id="editTrack">
            <div id="editFilm">
              <div id="frameTrack">
                <canvas aria-hidden="true"></canvas>
                <div id="frameSelection" aria-hidden="true"></div>
                <div id="cutHandles" hidden><div id="moveRange" title="拖动平移选区，单击定位"></div><div id="seekHead" class="video-edit-playhead" role="slider" tabindex="0" aria-label="播放头" aria-valuemin="0" title="拖动播放头"></div><div id="clipCuts"></div>
                  <div class="cutHandle" data-side="left"><input type="range" aria-label="编辑起点"><span>左</span></div>
                  <div class="cutHandle" data-side="right"><input type="range" aria-label="编辑终点"><span>右</span></div>
                </div>
              </div>
              <div class="frameScale" aria-hidden="true"></div>
              <div class="extension prefix" aria-hidden="true"></div>
              <div class="extension suffix" aria-hidden="true"></div>
              <button id="lengthGrip" type="button" role="slider" aria-label="拖动调整生成时长" title="拖动调整生成时长，方向键切换档位" hidden></button>
            </div>
          </div>

          <div id="frameError" hidden>无法预览视频</div><div id="editHint" role="status"></div>
        </div>`;
  const $=selector=>root.querySelector(selector), all=selector=>root.querySelectorAll(selector);
  // Use the creation panel's spring and clipped text layer for all three switches.
  const switches=all('.extendModes');
  function syncIndicators(){
    for(const group of switches){
      if(!group.hidden)WorkbenchMotion.indicator(group,group.querySelector('button[aria-pressed=true]'));
    }
  }
  const tabSizes=new ResizeObserver(syncIndicators);
  for(const group of switches){
    for(const button of group.querySelectorAll('button')){
      button.classList.add('mode-tab');
      const label=document.createElement('span');
      label.className='mode-tab-label';label.textContent=button.textContent;
      button.replaceChildren(label);
    }
    tabSizes.observe(group);
  }
  const icon=name=>`<i data-lucide="${name}"></i>`;
  const {clamp,frameAt,editRange,spliceGuides}=CanvasVideoTimeline;
  const frames=index.frames.length;
  const at=i=>i===frames?index.duration:i===0?0:index.frames[i];
  const frameTime=i=>(at(i)+at(i+1))/2e6;
  const pos=i=>100*at(i)/index.duration+'%';
  const seconds=us=>Number((us/1e6).toFixed(3))+' 秒';
  const clock=us=>String(Math.floor(us/6e7)).padStart(2,'0')+':'+String(Math.floor(us/1e6)%60).padStart(2,'0');
  const fresh=()=>({doc:[],extras:[]});
  const middleCut=fraction=>clamp(frameAt(index.frames,index.duration*fraction),1,Math.max(1,frames-1));
  if(draft.timeline?.version!==index.version){
    const center=middleCut(.5),start=Math.min(middleCut(1/3),Math.max(1,frames-2));
    const end=Math.min(frames-1,Math.max(start+1,middleCut(2/3)));
    draft.timeline={version:index.version,frames,direction:'replace',kind:'insert',selected:0,cursor:0,
      cuts:[0,frames],clips:[{doc:prompt.getDocument(),extras:draft.extras}],undo:[],
      options:{before:{...fresh(),reference:'image',boundary:0},after:{...fresh(),reference:'image',boundary:frames},
        insert:{...fresh(),start:center,end:center},
        bridge:{...fresh(),start,end}}};
  }
  const info=draft.timeline;
  info.options.insert.end??=info.options.insert.start;
  const current=()=>info.direction==='replace'?info.clips[info.selected]:info.options[info.direction==='middle'?info.kind:info.direction];
  let activeClip=current(),limits={},duration=0,playback=null,inspectFrame=null,drag=null;
  // A deliberate seek or pause sets the next playback position. Editing a boundary
  // only previews that boundary and leaves playback starting at the range's beginning.
  let positioned=false;
  const editTrack=$("#editTrack"),lengthGrip=$("#lengthGrip");
  const savePrompt=()=>{activeClip.doc=prompt.getDocument()};
  function activateClip(){
    if(current()===activeClip)return;
    savePrompt();activeClip=current();prompt.setDocument(activeClip.doc,{dispatch:false,promote:false});
  }
  const frameVideos=all("#framePair video");
  // Reuse decoded pixels for the soft backdrop.
  function paintWash(video){
    if(video.readyState<2)return;
    const wash=video.parentElement.querySelector('.previewWash');
    const h=Math.max(1,Math.round(64*video.videoHeight/video.videoWidth));
    if(wash.height!==h)wash.height=h;
    wash.getContext('2d').drawImage(video,0,0,64,h);
  }
  // Keep the last complete pair visible while the two decoders seek independently.
  // Only one batch is in flight. Intermediate targets collapse into the latest pair.
  const previews=Array.from(frameVideos,video=>{
    const still=document.createElement('canvas');
    still.className='dragPreview';still.hidden=true;still.setAttribute('aria-hidden','true');
    video.before(still);
    return {video,still,decoded:null,requested:null};
  });
  function refreshPreviews(){
    const visible=previews.filter(p=>!p.video.parentElement.hidden);
    if(playback){
      for(const p of previews){p.still.hidden=true;p.painted=p.decoded=p.requested=null;}
      return;
    }
    if(visible.some(p=>!p.video.readyState||p.video.seeking||p.requested!==null))return;
    const pending=visible.filter(p=>p.decoded!==Number(p.video.dataset.frame));
    for(const p of visible){
      const {video,still,decoded}=p;
      if(video.readyState<2||decoded===null)continue;
      if(p.painted!==decoded){
        paintWash(video);
        video.nextElementSibling.firstChild.textContent=(p===previews[0]?'首帧':'尾帧')+' · '+seconds(at(decoded));
        p.painted=decoded;
      }
      if(!pending.length&&!drag){still.hidden=true;continue;}
      if(!still.hidden&&still.dataset.frame===String(decoded))continue;
      const scale=Math.min(1,960/Math.max(video.videoWidth,video.videoHeight));
      const w=Math.max(1,Math.round(video.videoWidth*scale)),h=Math.max(1,Math.round(video.videoHeight*scale));
      if(still.width!==w||still.height!==h){still.width=w;still.height=h;}
      still.getContext('2d').drawImage(video,0,0,w,h);
      still.dataset.frame=decoded;still.hidden=false;
    }
    for(const p of pending){
      p.requested=Number(p.video.dataset.frame);
      p.video.currentTime=frameTime(p.requested);
    }
  }
  let stripVideo, stripObserver;

  function releasePreviews() {
    stripObserver?.disconnect();
    stripObserver = null;
    for (const video of [...frameVideos, stripVideo].filter(Boolean)) {
      video.onloadedmetadata = video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute("src");
      video.load();
    }
    stripVideo = null;
  }


  function loadPreviews(source) {
    releasePreviews();
    $("#frameError").hidden = true;
    const url = source;
    for (const p of previews) {
      const {video}=p;
      video.onseeked=()=>{
        if(playback||video.seeking)return;
        // A pause can land while the playback seek is still completing.
        if(p.requested!==null){p.decoded=p.requested;p.requested=null;}
        refreshPreviews();
      };
      video.onerror = () => {p.still.hidden=true;$('#frameError').hidden=false;};
      video.onloadedmetadata = video.onloadeddata = refreshPreviews;
      video.src = url;
    }
    // One independent decoder fills the overview without moving either preview.
    const canvas = $("#frameTrack canvas"), ctx = canvas.getContext("2d");
    const video = stripVideo = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    const count = Math.min(info.frames, Math.max(1, Math.round(editTrack.clientWidth / 80)));
    // Keep each sampled frame at the same relative position throughout a width transition.
    const samples = [];
    function paintStrip() {
      const wpx=Math.max(1,canvas.clientWidth*2),hpx=Math.max(1,canvas.clientHeight*2);
      if(canvas.width!==wpx)canvas.width=wpx;
      if(canvas.height!==hpx)canvas.height=hpx;
      const width = canvas.width / count;
      for (let j = 0; j < samples.length; j++) {
        const sample = samples[j];
        const scale = Math.max(width / sample.width, canvas.height / sample.height);
        const w = width / scale, h = canvas.height / scale;
        ctx.drawImage(sample, (sample.width - w) / 2, (sample.height - h) / 2,
          w, h, j * width, 0, width, canvas.height);
      }
    }
    stripObserver = new ResizeObserver(paintStrip);
    stripObserver.observe(canvas);
    let i = 0;
    function seekSample() {
      const index = Math.round(i * (info.frames - 1) / Math.max(1, count - 1));
      video.currentTime = frameTime(index);
    }
    video.onloadedmetadata = seekSample;
    video.onseeked = () => {
      const sample = document.createElement("canvas");
      const scale = 200 / Math.min(video.videoWidth, video.videoHeight);
      sample.width = Math.round(video.videoWidth * scale);
      sample.height = Math.round(video.videoHeight * scale);
      sample.getContext("2d").drawImage(video, 0, 0, sample.width, sample.height);
      samples.push(sample);
      paintStrip();
      if (++i < count) seekSample();
      else {
        video.removeAttribute("src");
        video.load();
      }
    };
    video.src = url;
  }

  const track = $("#frameTrack");
  const handles = $("#cutHandles");
  // Cuts are shared frame boundaries. Only the selected interval is rendered.
  function clipAt(cuts,frame) {
    return Math.max(0,cuts.findIndex(n=>n>frame)-1);
  }
  function hasEdit(clip) {
    return Boolean(clip.extras?.length) || clip.doc.some(n => n.imageItemId || n.text?.trim());
  }

  function selection(){
    const d=info.direction, opt=current(),before=d==='before',edge=before||d==='after';
    const reference=edge?opt.reference:d==='middle'?'image':'video';
    let start,end,valid=true,left=[0,frames],right=[0,frames];
    if(d==='replace'){
      const r=editRange(index,opt.start??info.cuts[info.selected],opt.end??info.cuts[info.selected+1],limits,opt.moving);
      ({start,end,left,right,valid}=r);
      if(valid)Object.assign(opt,{start,end});
    }else if(edge){
      const r=editRange(index,before?0:opt.boundary,before?opt.boundary:frames,limits,before?'right':'left');
      left=reference==='video'?r.left:[1,frames];
      right=reference==='video'?r.right:[0,frames-1];

      const range=before?right:left;
      valid=range[0]<=range[1]&&(reference!=='video'||r.valid);
      if(valid)opt.boundary=clamp(opt.boundary,...range);
      start=before?0:opt.boundary;end=before?opt.boundary:frames;

    }else{
      const gap=info.kind==='insert'?0:1;
      start=opt.start;end=opt.end;
      valid=frames>=2+gap;
      left=[1,end-gap];right=[start+gap,frames-1];
    }
    const guides=reference==='image'&&valid?spliceGuides(d,start,end,frames,info.kind==='insert'):[];
    // The annotation preview can follow a guide. Only seeking and playback move info.cursor.
    const focus=d==='middle'&&opt.moving==='right'?1:0;
    const cursor=d==='replace'?info.cursor:inspectFrame??guides[focus]?.[1]??clamp(before?end-1:start,0,frames-1);
    return {direction:d,edge,before,reference,start,end,valid,left,right,guides,cursor};
  }
  function updateContinuation(){
    const s=selection(),{direction:d,start,end,edge,before,reference,valid,cursor,guides}=s;
    const editing=d==='replace',middle=d==='middle',insert=middle&&info.kind==='insert';
    const removed=at(end)-at(start),trackWidth=track.clientWidth;
    const changed=root.dataset.direction!==d||root.dataset.reference!==reference||root.dataset.insert!==info.kind;
    if(changed){
      root.dataset.direction=d;root.dataset.reference=reference;root.dataset.insert=info.kind;
      for(const b of all('[data-direction]'))b.setAttribute('aria-pressed',String(b.dataset.direction===d));
      for(const b of all('[data-ref]'))b.setAttribute('aria-pressed',String(b.dataset.ref===reference));
      for(const b of all('[data-kind]'))b.setAttribute('aria-pressed',String(b.dataset.kind===info.kind));
      $('#referenceMode').hidden=!edge;$('#insertMode').hidden=!middle;
      syncIndicators();
    }
    $('#clipTools').hidden=!editing;
    $('#splitClip').disabled=!cursor||!!playback;
    $('#splitClip span').textContent=info.cuts.includes(cursor)&&cursor?'合并':'分割';
    $('#undoCut').disabled=!info.undo.length;
    showCursor(info.cursor);syncTransport(s);
    const issue=valid?'':reference==='video'?'原片无法满足参考时长，请切换模型或参考方式':'原片帧数不足';
    $('#editHint').textContent=issue;
    if(!drag){
      const width=Math.min(35,Math.max(12,100*duration/(duration+index.duration/1e6)));
      editTrack.style.setProperty('--output-width',width+'%');
      editTrack.classList.toggle('head',before);
      editTrack.classList.toggle('extending',edge);
      lengthGrip.hidden=!edge;
      for(const block of all('.extension')){
        const label='生成 '+seconds(duration*1e6);
        if(edge&&block.classList.contains('prefix')===before&&block.textContent!==label)block.textContent=label;
      }
      lengthGrip.setAttribute('aria-valuenow',duration);
    }
    const sel=$('#frameSelection');
    sel.classList.toggle('empty',!removed);sel.style.left=pos(start);sel.style.width=100*removed/index.duration+'%';
    track.classList.toggle('clipEdit',!edge);
    track.classList.toggle('joined',insert&&!removed);
    track.classList.toggle('narrowClip',removed/index.duration*trackWidth<38);
    track.style.setProperty('--cut-a',pos(start));track.style.setProperty('--cut-b',pos(end));
    const body=$('#moveRange');
    body.hidden=!valid||!track.classList.contains('clipEdit')||removed===index.duration;
    body.style.left=pos(start);body.style.width=sel.style.width;

    handles.hidden=false;
    if(!drag)$('#clipCuts').innerHTML=editing?info.cuts.slice(1,-1).map(i=>'<i style="left:'+pos(i)+'"></i>').join(''):'';
    for(const grip of handles.querySelectorAll('.cutHandle')){
      const side=grip.dataset.side,l=side==='left',input=grip.querySelector('input');
      grip.hidden=edge&&l===before;
      grip.style.left=pos(l?start:end);
      [input.min,input.max]=s[side];input.value=l?start:end;
      input.disabled=!valid;
      input.setAttribute('aria-label',edge?'调整参考边界':middle?(l?'选择首帧':'选择尾帧'):l?'编辑起点':'编辑终点');
      grip.title=seconds(at(l?start:end))+(reference==='video'&&limits.min?' · 最短 '+limits.min+' 秒':'');
    }
    const moving=edge&&before?'right':middle&&activeClip.moving==='right'?'right':'left';
    const value=moving==='right'?end:start;
    $('#frameBack').disabled=editing||inspectFrame!==null?!cursor:!valid||value<=s[moving][0];
    $('#frameNext').disabled=editing||inspectFrame!==null?cursor===frames-1:!valid||value>=s[moving][1];
    const pair=middle&&inspectFrame===null&&!playback;
    frameVideos.forEach((v,i)=>{
      const frame=pair?guides[i]?.[1]??cursor:cursor;
      v.parentElement.hidden=i===1&&!pair;
      v.parentElement.classList.toggle('focused',i===(pair&&activeClip.moving==='right'?1:0));
      v.nextElementSibling.hidden=!pair;
      if(v.dataset.frame!==String(frame))v.dataset.frame=frame;
    });
    refreshPreviews();
    if(drag)return;
    onChange({direction:d,insert,reference,start:at(start),end:at(end),cursor:at(cursor),duration,issue,
      markStart:at(guides.length?Math.min(start,guides[0][1]):start),markEnd:at(guides.length?Math.max(end,guides.at(-1)[1]+1):end)});
  }
  frameVideos.forEach((v,i)=>v.parentElement.onclick=()=>{
    if(info.direction!=='middle'||playback)return;
    positioned=false;inspectFrame=null;activeClip.moving=i?'right':'left';
    updateContinuation();
  });
  function rememberCuts(){
    savePrompt();
    info.undo.push({cuts:[...info.cuts],clips:info.clips.map(c=>({...c})),selected:info.selected});
    if(info.undo.length>100)info.undo.shift();
  }
  function scrubClip(frame){
    positioned=true;
    info.cursor=clamp(frame,0,frames-1);
    info.selected=clipAt(info.cuts,info.cursor);activateClip();updateContinuation();
  }
  function splitClip(){
    stopFramePlayback();
    const i=info.cuts.indexOf(info.cursor),j=clipAt(info.cuts,info.cursor);
    if(!info.cursor)return;
    rememberCuts();
    if(i>0){
      const l=info.clips[i-1],r=info.clips[i];
      info.clips.splice(i-1,2,{...(hasEdit(r)?r:l),start:info.cuts[i-1],end:info.cuts[i+1]});
      info.cuts.splice(i,1);
    }else{
      const clip=info.clips[j],right=structuredClone(clip);
      clip.start=info.cuts[j];clip.end=right.start=info.cursor;right.end=info.cuts[j+1];
      info.clips.splice(j+1,0,right);info.cuts.splice(j+1,0,info.cursor);
    }
    scrubClip(info.cursor);
  }
  $('#splitClip').onclick=splitClip;
  $('#undoCut').onclick=()=>{
    stopFramePlayback();
    positioned=false;
    if(info.undo.length)Object.assign(info,info.undo.pop());
    activateClip();updateContinuation();
  };
  function move(side,frame){
    const s=selection();
    if(!s.valid)return;
    frame=clamp(frame,...s[side]);
    positioned=false;inspectFrame=null;activeClip.moving=side;
    if(s.edge)activeClip.boundary=frame;
    else activeClip[side==='left'?'start':'end']=frame;
    updateContinuation();
  }
  for(const input of handles.querySelectorAll('input'))input.oninput=()=>{
    stopFramePlayback();if(info.direction==='replace')rememberCuts();
    move(input.parentElement.dataset.side,+input.value);
  };
  function boundary(e){
    const r=track.getBoundingClientRect(),t=clamp((e.clientX-r.left)/r.width,0,1)*index.duration;
    const i=frameAt(index.frames,t);
    return t-at(i)>at(i+1)-t?i+1:i;
  }
  // Measure from the original grab point on every move so rounding never accumulates.
  function slide(frame){
    const {offset,span}=drag;
    const editing=info.direction==='replace',first=editing?0:1,last=editing?frames:frames-1;
    const t=clamp(at(frame)-offset,at(first),at(last)-span);
    const nearest=time=>{
      const i=frameAt(index.frames,time);
      return time-at(i)>at(i+1)-time?i+1:i;
    };
    if(!span&&!editing){
      activeClip.start=activeClip.end=clamp(nearest(t),first,last);
      inspectFrame=null;positioned=false;updateContinuation();
      return;
    }
    let a=clamp(nearest(t),first,last-1),b=clamp(nearest(at(a)+span),a+1,last);
    if(t===at(last)-span){b=last;a=clamp(nearest(at(last)-span),first,last-1);}
    if(editing){
      // Variable frame rates can put the nearest boundary just outside model limits.
      const range=editRange(index,a,b,limits,b===last?'left':'right');
      if(!range.valid)return;
      ({start:a,end:b}=range);
    }
    if(a===activeClip.start&&b===activeClip.end)return;
    if(editing&&!drag.saved){rememberCuts();drag.saved=true;}
    positioned=false;inspectFrame=null;Object.assign(activeClip,{start:a,end:b});
    updateContinuation();
  }
  const scale=$('.frameScale');
  function seekPreview(frame){
    positioned=true;
    frame=clamp(frame,0,frames-1);
    info.cursor=frame;
    if(info.direction!=='replace')inspectFrame=frame;
    updateContinuation();
  }
  function beginDrag(e){
    if(!e.isPrimary||e.button!==0||drag)return;
    const seeking=e.currentTarget===scale||e.target.id==='seekHead';
    const resume=playback?.scope;
    editTrack.classList.add('direct');
    e.preventDefault();stopFramePlayback();onDrag(true);
    const s=selection(),frame=boundary(e);
    let side=e.target.closest('[data-side]')?.dataset.side;
    let body=e.target.id==='moveRange';
    if(!seeking&&!side&&!body&&s.valid&&s.direction==='middle'&&s.start===s.end){
      activeClip.start=activeClip.end=clamp(frame,1,frames-1);
      inspectFrame=null;positioned=false;updateContinuation();
      body=true;s.start=s.end=activeClip.start;
    }
    if(!seeking&&!side&&!body&&s.direction==='middle')side=Math.abs(frame-s.start)<=Math.abs(frame-s.end)?'left':'right';
    if(!seeking&&s.edge)side=s.before?'right':'left';
    drag={...s,id:e.pointerId,side,body,resume:!side&&!body?resume:null,head:seeking,x:e.clientX,frame,offset:at(frame)-at(s.start),span:at(s.end)-at(s.start),
      delta:e.target.closest('[data-side]')?frame-(side==='left'?s.start:s.end):0};
    e.currentTarget.setPointerCapture(e.pointerId);
    if(side&&info.direction==='replace')rememberCuts();
    if(side)move(side,frame-drag.delta);
    else if(!body)seekPreview(frame);
  }
  let dragRAF=0;
  function flushDrag(){
    cancelAnimationFrame(dragRAF);dragRAF=0;
    if(!drag||drag.pending==null)return;
    const frame=drag.pending;drag.pending=null;
    if(drag.last===frame)return;
    drag.last=frame;
    if(drag.body){handles.classList.add('sliding');slide(frame);}
    else if(drag.side)move(drag.side,frame-drag.delta);
    else seekPreview(frame);
  }
  function finishDrag(){
    if(!drag)return;
    flushDrag();
    drag=null;handles.classList.remove('sliding');
    updateContinuation();
    onDrag(false);
    editTrack.classList.remove('direct');
  }
  for(const surface of [handles,scale]){
    surface.onpointerdown=beginDrag;
    surface.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      if(!drag.moved&&Math.abs(e.clientX-drag.x)<3)return;
      drag.moved=true;
      drag.pending=boundary(e);
      if(!dragRAF)dragRAF=requestAnimationFrame(flushDrag);
    };
    surface.onpointerup=e=>{
      if(drag?.id===e.pointerId&&!drag.moved&&!drag.side&&info.direction==='replace'){
        if(drag.body||drag.head||surface===scale)seekPreview(drag.frame);
        else scrubClip(drag.frame);
      }
      if(drag?.id!==e.pointerId)return;
      const resume=drag.resume;
      if(drag.moved)drag.pending=boundary(e);
      finishDrag();
      if(resume)play(resume);
    };
    surface.onlostpointercapture=finishDrag;
  }
  handles.ondblclick=e=>{if(info.direction==='replace'&&!e.target.closest('[data-side]'))splitClip()};
  let lengthDrag;
  lengthGrip.onlostpointercapture=()=>editTrack.classList.remove('direct');
  lengthGrip.onpointerdown=e=>{
    editTrack.classList.add('direct');
    lengthDrag={x:e.clientX,duration,scale:index.duration/1e6/track.clientWidth*(info.direction==='before'?-1:1)};
    lengthGrip.setPointerCapture(e.pointerId);
  };
  lengthGrip.onpointermove=e=>{if(lengthGrip.hasPointerCapture(e.pointerId))onDuration(lengthDrag.duration+(e.clientX-lengthDrag.x)*lengthDrag.scale)};
  lengthGrip.onkeydown=e=>{
    if(e.key.startsWith('Arrow')){
      e.preventDefault();e.stopPropagation();
      onDuration(duration+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1));
    }
  };
  $('.frameScale').innerHTML=Array.from({length:5},(_,i)=>'<span>'+clock(index.duration*i/4)+'</span>').join('');
  function moveFrame(delta){
    stopFramePlayback();
    if(info.direction==='replace'||inspectFrame!==null)return seekPreview(selection().cursor+delta);
    const s=selection(),right=s.before||(!s.edge&&activeClip.moving==='right');
    move(right?'right':'left',(right?s.end:s.start)+delta);
  }
  $('#frameBack').onclick=()=>moveFrame(-1);
  $('#frameNext').onclick=()=>moveFrame(1);
  function showCursor(frame){
    const head=$('#seekHead'),time=at(frame);
    head.style.left=pos(frame);
    const stamp=clock(time)+'.'+String(Math.floor(time/10000)%100).padStart(2,'0');
    head.setAttribute('aria-valuemax',frames-1);
    head.setAttribute('aria-valuenow',frame);
    head.setAttribute('aria-valuetext',stamp);
    $('#framePosition').textContent=stamp+' / '+clock(index.duration);
    $('#framePosition').title='第 '+(frame+1)+' 帧，共 '+frames+' 帧';
  }
  const partial=s=>s.valid&&s.end>s.start&&(s.start>0||s.end<frames);
  function syncTransport(s){
    const button=$('#framePlay'),label=playback?'暂停':partial(s)?'播放片段':'播放全部';
    if(button.title!==label){
      button.innerHTML=icon(playback?'pause':'play')+'<span>'+label+'</span>';
      button.title=label;button.setAttribute('aria-label',label);refreshIcons(button);
    }
    $('#playAll').hidden=!!playback||!partial(s);
    $('#returnGuides').hidden=!!playback||inspectFrame===null||s.direction==='replace';
  }
  function stopFramePlayback(completed=false){
    if(!playback)return;
    const session=playback,video=frameVideos[0];
    playback=null;
    cancelAnimationFrame(session.raf);
    video.pause();video.onended=null;
    const frame=completed?session.end-1:clamp(frameAt(index.frames,video.currentTime*1e6),session.start,session.end-1);
    delete video.dataset.frame;
    onPlayback(false);
    seekPreview(frame);
    positioned=!completed;
  }
  function play(scope){
    if(playback)return;
    const s=selection(),clip=scope==='clip'&&partial(s);
    const start=clip?s.start:0,end=clip?s.end:frames;
    const frame=positioned&&info.cursor>=start&&info.cursor<end?info.cursor:start;
    const video=frameVideos[0],session={scope,start,end,raf:0,last:-1};
    playback=session;
    onPlayback(true);
    seekPreview(frame);
    video.currentTime=at(frame)/1e6;
    video.onended=()=>stopFramePlayback(true);
    const follow=()=>{
      if(playback!==session)return;
      const time=video.currentTime*1e6;
      if(!video.seeking&&time>=at(end))return stopFramePlayback(true);
      const current=clamp(frameAt(index.frames,time),start,end-1);
      if(current!==session.last){
        session.last=current;info.cursor=current;showCursor(current);paintWash(video);
      }
      session.raf=requestAnimationFrame(follow);
    };
    follow();
    video.play().catch(()=>{if(playback===session)stopFramePlayback();});
  }
  $('#framePlay').onclick=()=>playback?stopFramePlayback():play(partial(selection())?'clip':'all');
  $('#playAll').onclick=()=>play('all');
  $('#returnGuides').onclick=()=>{positioned=false;inspectFrame=null;updateContinuation();};
  $('#seekHead').onkeydown=e=>{
    if(e.code==='Space'){e.preventDefault();e.stopPropagation();$('#framePlay').click();return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();stopFramePlayback();
    seekPreview(e.key==='Home'?0:e.key==='End'?frames-1:info.cursor+(e.key==='ArrowLeft'?-1:1));
  };

  $('#continuationClose').onclick=close;
  root.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b)return;
    const {direction,ref,kind}=b.dataset;
    if(!direction&&!ref&&!kind)return;
    stopFramePlayback();positioned=false;inspectFrame=null;
    if(direction)info.direction=direction;
    if(kind)info.kind=kind;
    if(ref && ref!==activeClip.reference){
      const opt=activeClip;
      opt[opt.reference+'Boundary']=opt.boundary;
      opt.reference=ref;
      opt.boundary=opt[ref+'Boundary']??opt.boundary;
    }
    activateClip();updateContinuation();
  });
  function key(e){
    if(e.target.closest('input,textarea,select,[contenteditable],#lengthGrip,#seekHead')||e.isComposing)return false;
    let action;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')action=()=>moveFrame(e.key==='ArrowLeft'?-1:1);
    if(e.code==='Space'&&!e.target.closest('button'))action=()=>$('#framePlay').click();
    if(info.direction==='replace'){
      if((e.ctrlKey||e.metaKey)&&e.code==='KeyZ')action=()=>$('#undoCut').click();
      if(!e.ctrlKey&&!e.metaKey&&e.code==='KeyS')action=splitClip;
    }
    if(!action)return false;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.type==='keydown')action();
    return true;
  }
  refreshIcons(root);updateContinuation();loadPreviews(source);
  return {key,savePrompt,get playhead(){return at(info.cursor)},get activeClip(){return activeClip},stop:stopFramePlayback,
    configure(next,seconds){
      if(limits.min===next.min&&limits.max===next.max&&duration===seconds)return;
      limits=next;duration=seconds;
      updateContinuation();
    },
    seek(time){
      stopFramePlayback();
      const i=frameAt(index.frames,time);
      if(info.direction==='replace')seekPreview(i);
      else if(info.direction==='middle'){
        const {guides}=selection();
        if(guides.some(([,frame])=>frame===i)){
          info.cursor=i;
          inspectFrame=null;activeClip.moving=guides[1][1]===i?'right':'left';
          updateContinuation();
        }else seekPreview(i);
      }else seekPreview(i);
    },
    dispose(){cancelAnimationFrame(dragRAF);tabSizes.disconnect();stopFramePlayback();savePrompt();releasePreviews();root.replaceChildren()}
  };
};
