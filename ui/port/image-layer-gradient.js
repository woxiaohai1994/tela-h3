(function(){
    'use strict';
    const M=window.ImageLayerDocument,clone=x=>JSON.parse(JSON.stringify(x));
    const make=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
    function attach(s,api){
        const {layer,value,resource,snapshot,record,change,refresh,render,status,trimResources}=api,q=k=>value(s,k);
        function current(){const l=layer(s);return s.tool==='gradient'&&s.target==='mask'&&l?.gradient&&l.gradientBase?l:null;}
        function points(l){const g=l.gradient,m=l.maskTransform,a=M.point(m,g.start.x,g.start.y),b=M.point(m,g.end.x,g.end.y);return [a,b,{x:a.x+(b.x-a.x)*g.midpoint,y:a.y+(b.y-a.y)*g.midpoint}];}
        function hit(p){const l=current();if(!l)return null;const [a,b,mid]=points(l);for(const [key,v] of [['start',a],['end',b],['midpoint',mid]])if(Math.hypot(v.x-p.x,v.y-p.y)<=9/s.zoom)return key;const dx=b.x-a.x,dy=b.y-a.y,t=((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1);return t>0&&t<1&&Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)<6/s.zoom?'move':null;}
        function prepare(l){
            const raw=make(l.width,l.height);raw.getContext('2d').drawImage(s.assets.get(l.gradientBase),0,0);
            const g=l.gradient,selectionState={doc:{width:g.width,height:g.height},selection:g.selection},soft=window.ImageLayerControls.selectionEdit(selectionState,raw,g.selectionMatrix),output=soft?soft.output:raw;
            l.mask=resource(s,output);return {raw,soft,selectionState};
        }
        function paint(l,d){
            const c=d.raw,ctx=c.getContext('2d'),g=l.gradient;ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(s.assets.get(l.gradientBase),0,0);ctx.save();
            if(g.selection&&!g.selection.feather){ctx.setTransform(...M.inverse(g.selectionMatrix));window.LocalEditMaskTools.clip(ctx,g.selection,g.width,g.height);ctx.setTransform(1,0,0,1,0,0);}
            const a=g.start,b=g.end,gradient=g.radial?ctx.createRadialGradient(a.x,a.y,0,a.x,a.y,Math.max(.01,Math.hypot(b.x-a.x,b.y-a.y))):ctx.createLinearGradient(a.x,a.y,b.x===a.x&&b.y===a.y?b.x+.01:b.x,b.y);
            gradient.addColorStop(0,g.reverse?'#fff':'#000');gradient.addColorStop(g.midpoint,'#808080');gradient.addColorStop(1,g.reverse?'#000':'#fff');ctx.fillStyle=gradient;ctx.fillRect(0,0,c.width,c.height);ctx.restore();d.soft?.apply(c);s.alpha.delete(`${l.mask}:${l.feather}`);render(s);
        }
        function options(){const l=current();if(!l||s.drag||s.busy)return;if(l.locked){refresh(s);return;}const radial=q('gradient').value==='radial',reverse=q('reverse').checked;if(radial===l.gradient.radial&&reverse===l.gradient.reverse)return;change(s,()=>{l.gradient.radial=radial;l.gradient.reverse=reverse;paint(l,prepare(l));});}
        s.dialog.addEventListener('change',e=>{if(e.target.matches('[data-reverse],[data-gradient]'))options();});
        return {options,
            refresh(){const l=current();if(l){q('gradient').value=l.gradient.radial?'radial':'linear';q('reverse').checked=l.gradient.reverse;}},
            cursor:p=>s.drag?.type==='gradient-control'||hit(p)?'move':null,
            pointerDown(p){if(s.tool!=='gradient')return false;const l=layer(s);if(l.locked){status(s,'请先解锁当前图层');return true;}const before=snapshot(s),handle=hit(p),local=M.point(M.inverse(l.maskTransform),p.x,p.y);
                if(!handle){l.gradientBase=l.mask;l.gradient={start:local,end:{...local},midpoint:.5,radial:q('gradient').value==='radial',reverse:q('reverse').checked,selection:clone(s.selection),width:s.doc.width,height:s.doc.height,selectionMatrix:[...l.maskTransform]};}
                s.target='mask';const base=clone(l.gradient);s.drag={type:'gradient-control',created:!handle,handle:handle||'end',start:local,before,base,...prepare(l)};paint(l,s.drag);refresh(s);return true;
            },
            pointerMove(p,e){const d=s.drag;if(d?.type!=='gradient-control')return false;const l=layer(s),g=l.gradient,local=M.point(M.inverse(l.maskTransform),p.x,p.y);
                if(d.handle==='move'){const dx=local.x-d.start.x,dy=local.y-d.start.y;g.start={x:d.base.start.x+dx,y:d.base.start.y+dy};g.end={x:d.base.end.x+dx,y:d.base.end.y+dy};}
                else if(d.handle==='midpoint'){const a=g.start,b=g.end,dx=b.x-a.x,dy=b.y-a.y;g.midpoint=Math.max(.01,Math.min(.99,((local.x-a.x)*dx+(local.y-a.y)*dy)/(dx*dx+dy*dy||1)));}
                else{const a=g[d.handle==='start'?'end':'start'];if(e.shiftKey){const length=Math.hypot(local.x-a.x,local.y-a.y),angle=Math.round(Math.atan2(local.y-a.y,local.x-a.x)/(Math.PI/4))*Math.PI/4;local.x=a.x+Math.cos(angle)*length;local.y=a.y+Math.sin(angle)*length;}g[d.handle]=local;}
                paint(l,d);return true;
            },
            pointerEnd(cancel){const d=s.drag;if(d?.type!=='gradient-control')return false;s.drag=null;const g=layer(s).gradient,unchanged=!d.created&&JSON.stringify(g)===JSON.stringify(d.base),empty=d.created&&Math.hypot(g.end.x-g.start.x,g.end.y-g.start.y)<.001;if(cancel||unchanged||empty){s.doc=d.before;trimResources(s);}else record(s,d.before);refresh(s);return true;},
            draw(ctx){const l=current();if(!l)return;const [a,b,mid]=points(l),z=s.zoom;ctx.save();ctx.setLineDash([]);ctx.lineWidth=3/z;ctx.strokeStyle='#fff';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.lineWidth=1/z;ctx.strokeStyle='#333';ctx.stroke();for(const [i,p] of [a,b].entries()){ctx.fillStyle=(i===0)!==l.gradient.reverse?'#000':'#fff';ctx.fillRect(p.x-5/z,p.y-5/z,10/z,10/z);ctx.strokeStyle='#777';ctx.strokeRect(p.x-5/z,p.y-5/z,10/z,10/z);}ctx.beginPath();ctx.moveTo(mid.x,mid.y-5/z);ctx.lineTo(mid.x+5/z,mid.y);ctx.lineTo(mid.x,mid.y+5/z);ctx.lineTo(mid.x-5/z,mid.y);ctx.closePath();ctx.fillStyle='#fff';ctx.fill();ctx.stroke();ctx.restore();}
        };
    }
    window.ImageLayerGradient={attach};
})();
