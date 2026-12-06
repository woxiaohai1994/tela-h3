(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MarkerTargetCoordinates=api;})(typeof window==='undefined'?globalThis:window,function(){
    'use strict';
    function validate(value){
        if(!value||!['x','y'].every(key=>Number.isFinite(value[key])&&value[key]>=0&&value[key]<=100))return null;
        return {x:value.x,y:value.y};
    }
    function fromLayer(doc,layer){
        const a=layer?.annotation;
        if(a?.type!=='number')return null;
        const bounds=doc?.referenceCrop||{x:0,y:0,width:doc?.width,height:doc?.height},anchor=a.anchor,m=layer.transform||[1,0,0,1,0,0];
        if(!anchor||!Array.isArray(m)||m.length!==6||![anchor.x,anchor.y,bounds.x,bounds.y,bounds.width,bounds.height,...m].every(Number.isFinite)||bounds.width<=0||bounds.height<=0)return null;
        // Use the actual target anchor, not the badge displaced to fit the crop.
        // Viewport zoom, pan and badge size never enter image coordinates.
        return validate({x:(m[0]*anchor.x+m[2]*anchor.y+m[4]-bounds.x)/bounds.width*100,
            y:(m[1]*anchor.x+m[3]*anchor.y+m[5]-bounds.y)/bounds.height*100});
    }
    // Pointer-to-image conversion can leave tiny floating point errors at .05.
    const percentage=value=>(Math.round((value+1e-9)*10)/10).toFixed(1);
    function format(value){const target=validate(value);return target?`（目标坐标 x: ${percentage(target.x)}%, y: ${percentage(target.y)}%）`:'';}
    function validateRegion(value){
        if(!validate(value)||!['width','height'].every(key=>Number.isFinite(value[key])&&value[key]>0&&value[key]<=100)||value.x+value.width>100.000001||value.y+value.height>100.000001)return null;
        return {x:value.x,y:value.y,width:value.width,height:value.height};
    }
    function regionFromLayer(doc,layer){
        const a=layer?.annotation,g=a?.geometry,m=layer?.transform||[1,0,0,1,0,0],b=doc?.referenceCrop||{x:0,y:0,width:doc?.width,height:doc?.height};
        if(a?.type!=='rect'||!g||!['x','y','width','height'].every(k=>Number.isFinite(g[k])&&Number.isFinite(b[k]))||b.width<=0||b.height<=0||m.length!==6||!m.every(Number.isFinite))return null;
        const points=[[g.x,g.y],[g.x+g.width,g.y],[g.x+g.width,g.y+g.height],[g.x,g.y+g.height]].map(([x,y])=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]}));
        const left=Math.max(b.x,Math.min(...points.map(p=>p.x))),top=Math.max(b.y,Math.min(...points.map(p=>p.y))),right=Math.min(b.x+b.width,Math.max(...points.map(p=>p.x))),bottom=Math.min(b.y+b.height,Math.max(...points.map(p=>p.y)));
        return validateRegion({x:(left-b.x)/b.width*100,y:(top-b.y)/b.height*100,width:(right-left)/b.width*100,height:(bottom-top)/b.height*100});
    }
    function formatRegion(value){const r=validateRegion(value);return r?`（目标区域 x: ${percentage(r.x)}%, y: ${percentage(r.y)}%, 宽: ${percentage(r.width)}%, 高: ${percentage(r.height)}%）`:'';}
    return {validate,fromLayer,format,validateRegion,regionFromLayer,formatRegion};
});
