// All editor positions are integer microseconds on the source presentation timeline.
(function(root){
    'use strict';
    const minClipDuration=4000000;
    const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
    function frameAt(frames,time){
        let lo=0, hi=frames.length;
        while(lo<hi){
            const mid = Math.floor((lo+hi)/2);
            if(frames[mid]<=time) lo=mid+1;
            else hi=mid;
        }
        return Math.max(0,lo-1);
    }
    function range(handle,start,end,delta,duration,min=minClipDuration){
        if(handle==='left') return [clamp(start+delta,0,end-min),end];
        if(handle==='right') return [start,clamp(end+delta,start+min,duration)];
        const shift = clamp(delta,-start,duration-end);
        return [start+shift,end+shift];
    }
    function sceneChoices(index,boundaries,mode){
        const {frames,duration}=index, clips=mode==='clip';
        if(clips && duration<minClipDuration) return [];
        const starts=[0];
        for(const time of [...boundaries].sort((a,b)=>a-b)){
            const i=frameAt(frames,time);
            // A chapter can fall between pictures. Start the new shot on a real PTS.
            const cut=frames[i]>=time?frames[i]:frames[i+1];
            if(cut==null || cut<=frames[0] || cut<=starts.at(-1) || cut>=duration) continue;
            if(clips && (cut-starts.at(-1)<minClipDuration || duration-cut<minClipDuration)) continue;
            starts.push(cut);
        }
        return starts.map((start,i)=>{
            const end=starts[i+1] ?? duration;
            const time=frames[frameAt(frames,(start+end)/2)];
            return clips ? {start,end,time} : {time};
        });
    }
    function stamp(time){
        const seconds=Math.floor(time/1e6), minutes=Math.floor(seconds/60);
        const mm=minutes>=60 ? Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0') : String(minutes).padStart(2,'0');
        return mm+':'+String(seconds%60).padStart(2,'0');
    }

    // A second, muted reader seeks only for visible navigation tiles. Keep its work
    // separate from the presentation player, including when the user scrolls backwards.
    function filmstrip(scroll,track,tiles,url,index){
        const reader=document.createElement('video');
        reader.preload='metadata'; reader.muted=true; reader.playsInline=true;
        reader.crossOrigin='anonymous';
        let zoom=1, zoomFrame=0, disposed=false, active=false, wanted=new Map(), cache=new Map(), scheduled=0, ready=false;
        const draw=document.createElement('canvas');
        const previewScale=Math.min(160/index.width,180/index.height);
        draw.width=Math.max(1,Math.round(index.width*previewScale));
        draw.height=Math.max(1,Math.round(index.height*previewScale));
        let grid=document.createElement('div');
        tiles.append(grid);
        function pump(){
            if(disposed || !ready || active) return;
            const entry=[...wanted].find(([time])=>!cache.has(time));
            if(!entry) return;
            const [time] = entry;
            active=true;
            const finish=()=>{
                if(disposed) return;
                let src='';
                try {
                    draw.getContext('2d',{alpha:false}).drawImage(reader,0,0,draw.width,draw.height);
                    src=draw.toDataURL('image/jpeg',.72);
                } catch(_) { /* The timeline remains seekable if a thumbnail cannot be read. */ }
                cache.set(time,src);
                if(cache.size>220) cache.delete(cache.keys().next().value);
                for(const tile of wanted.get(time) || []) if(src) tile.src=src;
                active=false; pump();
            };
            if(Math.abs(reader.currentTime-time/1e6)<.000001 && reader.readyState>=2) finish();
            else { reader.onseeked=()=>{reader.onseeked=null;finish();};reader.currentTime=time/1e6; }
        }
        function populate(width,offset,previous){
            const visible=scroll.clientWidth, cell=tiles.clientHeight*index.width/index.height;
            if(!visible || !width || !cell) return;
            const count=Math.ceil(width/cell);
            const first=clamp(Math.floor((offset-visible/2)/cell),0,count-1);
            const last=clamp(Math.ceil((offset+visible*1.5)/cell)-1,first,count-1);
            wanted=new Map();
            const retained=new Map([...grid.children].map(img=>[img.dataset.key,img]));
            const fallback=previous ? Array.from(previous.querySelectorAll('img[src]'),img=>({
                time:Number(img.dataset.time),src:img.getAttribute('src')
            })).sort((a,b)=>a.time-b.time) : [];
            let nearest=0;
            for(let i=first;i<=last;i++){
                const start=i*cell/width*index.duration, end=Math.min((i+1)*cell/width,1)*index.duration;
                let sample=(start+end)/2, shortest=Infinity;
                const chapters=index.shotBoundaries || [];
                // Prefer a short known shot inside this cell; never change a tile while dragging.
                for(let j=0;j<chapters.length;j++){
                    const a=chapters[j], b=chapters[j+1] ?? index.duration;
                    if(a>=start && a<end && b-a<shortest){sample=(a+Math.min(end,b))/2;shortest=b-a;}
                }
                const frame=frameAt(index.frames,sample);
                const time=Math.floor((index.frames[frame]+(index.frames[frame+1] ?? index.duration))/2);
                const key=width+'/'+i;
                let img=retained.get(key);
                if(!img){
                    img=document.createElement('img');
                    img.alt='';img.setAttribute('aria-hidden','true');img.draggable=false;
                    img.dataset.key=key;img.dataset.time=time;
                    img.style.left=(100*i*cell/width)+'%';
                    img.style.width=(100*cell/width)+'%';
                    grid.append(img);
                }
                retained.delete(key);
                while(nearest+1<fallback.length && 2*time>=fallback[nearest].time+fallback[nearest+1].time) nearest++;
                const preview=cache.get(time) || fallback[nearest]?.src;
                if(preview && img.getAttribute('src')!==preview) img.src=preview;
                if(!wanted.has(time)) wanted.set(time,[]);
                wanted.get(time).push(img);
            }
            for(const el of retained.values()) el.remove();
            pump();
        }
        function layout(){
            scheduled=0;
            if(disposed || zoomFrame) return;
            const width=scroll.clientWidth*zoom;
            track.style.width=width+'px';
            populate(width,scroll.scrollLeft);
        }
        const resize=new ResizeObserver(()=>{if(!scheduled) scheduled=requestAnimationFrame(layout);});
        resize.observe(scroll);scroll.addEventListener('scroll',layout);
        reader.onloadeddata=()=>{ready=true;pump();};
        reader.src=url;
        layout();
        return {
            zoomBy(factor,position,onSettled){
                const interrupted=Boolean(zoomFrame);
                cancelAnimationFrame(zoomFrame);zoomFrame=0;
                const visible=scroll.clientWidth, initial=track.clientWidth;
                const head=position/index.duration*initial-scroll.scrollLeft;
                const anchorX=head>=0 && head<=visible ? head : visible/2;
                let lastScroll=scroll.scrollLeft;
                let ratio=(lastScroll+anchorX)/Math.max(1,initial);
                zoom=clamp(zoom*factor,1,32);
                const target=visible*zoom;
                function applyWidth(width){
                    // A sideways scroll during the animation changes the time under the pointer.
                    if(scroll.scrollLeft!==lastScroll) ratio=(scroll.scrollLeft+anchorX)/track.clientWidth;
                    track.style.width=width+'px';
                    scroll.scrollLeft=ratio*width-anchorX;
                    lastScroll=scroll.scrollLeft;
                }
                // A reversed zoom begins from the currently blended picture.
                // Drop only covered layers; removing a visible one here would flash.
                let previous=grid, largest=0, uncovered=1;
                for(const layer of [...tiles.children].reverse()){
                    const opacity=layer.style.opacity===''?1:Number(layer.style.opacity);
                    const contribution=uncovered*opacity;
                    if(contribution>largest){largest=contribution;previous=layer;}
                    if(contribution<.01) layer.remove();
                    uncovered*=1-opacity;
                }
                if((!interrupted && Math.abs(target-initial)<1) || matchMedia('(prefers-reduced-motion: reduce)').matches){
                    grid=previous;grid.style.opacity='';tiles.replaceChildren(grid);
                    applyWidth(target);layout();onSettled?.(zoom);
                    return zoom;
                }
                grid=document.createElement('div');
                grid.style.opacity='0';tiles.append(grid);
                const targetScroll=clamp(ratio*target-anchorX,0,target-visible);
                populate(target,targetScroll,previous);
                const began=performance.now();
                function tick(now){
                    const progress=clamp((now-began)/220,0,1);
                    const eased=1-(1-progress)**3;
                    applyWidth(initial+(target-initial)*eased);
                    // The destination tiles reach their native aspect within the same
                    // motion as the track. The last frame only retires the covered grid.
                    grid.style.opacity=String(progress*progress*(3-2*progress));
                    if(progress<1){zoomFrame=requestAnimationFrame(tick);return;}
                    zoomFrame=0;
                    for(const layer of [...tiles.children]) if(layer!==grid) layer.remove();
                    grid.style.opacity='';
                    layout();onSettled?.(zoom);
                }
                zoomFrame=requestAnimationFrame(tick);
                return zoom;
            },
            close(){
                disposed=true;resize.disconnect();cancelAnimationFrame(scheduled);cancelAnimationFrame(zoomFrame);scroll.removeEventListener('scroll',layout);
                reader.onloadeddata=reader.onseeked=null;reader.removeAttribute('src');reader.load();cache.clear();
            }
        };
    }
    // Adapted from paintEdit in the original editor. Preview and submission
    // must select the same pictures on the normalized 24 fps timeline.
    function editGuides({direction,start,end,frames,hard=false,automatic=true}){
        if(!hard&&!automatic)return [];
        const edge=direction==='before'||direction==='after';
        const whole=start===0&&end===frames;
        const guides=[];
        if((!hard&&!edge)||start>0||whole)guides.push(['首帧',Math.max(0,start-1),'first_frame']);
        if((!hard&&!edge)||end<frames||whole)guides.push(['尾帧',Math.min(frames-1,end),'last_frame']);
        if(!hard&&edge){
            if(direction==='before'){
                if(end)guides.unshift(['原片参考',0,'context_frame']);
                else guides.push(['运动参考',Math.min(1,frames-1),'context_frame']);
            }else if(start<frames)guides.push(['原片参考',frames-1,'context_frame']);
            else guides.unshift(['运动参考',Math.max(0,frames-2),'context_frame']);
        }
        return guides;
    }
    const editStops=Array.from({length:36},(_,i)=>5+i*17);
    // Half-open source intervals. Frame positions are presentation timestamps,
    // including the exclusive end sentinel, never the model's output frame rate.
    function editRange(index, start, end, limits={}, moving='right'){
        const times=index.frames, n=times.length;
        const at=i=>i===n?index.duration:i===0?0:times[i];
        const min=Math.max(1,Math.round((limits.min||0)*1e6));
        const max=limits.max>0?Math.round(limits.max*1e6):Infinity;
        const lower=t=>t<=0?0:t>index.duration?n+1:t===index.duration?n:frameAt(times,t-1)+1;
        const upper=t=>t<0?-1:t>=index.duration?n:frameAt(times,t);
        start=clamp(start,0,n-1);end=clamp(end,start+1,n);
        if(moving==='left')end=Math.min(n,Math.max(end,lower(min)));
        else start=Math.max(0,Math.min(start,upper(index.duration-min)));
        const left=b=>[Math.max(0,lower(at(b)-max)),Math.max(0,upper(at(b)-min))];
        const right=a=>[Math.min(n,lower(at(a)+min)),Math.min(n,upper(at(a)+max))];
        if(moving==='left')start=clamp(start,...left(end));
        else end=clamp(end,...right(start));
        const length=at(end)-at(start);
        return {start,end,left:left(end),right:right(start),valid:length>=min&&length<=max};
    }
    function spliceGuides(direction,start,end,count,insert=false){
        if(direction==='before')return [['尾帧',Math.max(0,end-1),'last_frame']];
        if(direction==='after')return [['首帧',Math.min(count-1,start),'first_frame']];
        return [['首帧',insert||start===end?start-1:start,'first_frame'],['尾帧',Math.min(count-1,end),'last_frame']];
    }
    const api={editRange,spliceGuides,clamp,frameAt,range,stamp,filmstrip,minClipDuration,sceneChoices,editGuides,editStops};
    if(typeof module==='object' && module.exports) module.exports=api;
    root.CanvasVideoTimeline=api;
})(globalThis);
