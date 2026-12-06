(() => {
  const time=n=>n==null?'待估算':n<60?'约 '+Math.ceil(n)+' 秒':'约 '+Math.ceil(n/60)+' 分钟';
  async function update(){
    const el=document.querySelector('[data-h3-queue]');
    try{
      const r=await fetch('/api/shared-queue',{cache:'no-store'});
      const q=await r.json(), active=q.rows.find(x=>x.running);
      el.textContent=q.paused?'队列暂停':q.rows.length?'等待 '+(q.rows.length-Number(!!active))+' 项 · 新任务等待'+time(q.wait):'队列空闲';
      el.title=q.rows.map(x=>x.source+' · '+(x.running?'剩余'+time(x.seconds):x.conditional?'等待调度':'等待'+time(x.wait))).join('\n');
    }catch{el.textContent='队列暂不可用';el.title='';}
    setTimeout(update,3000);
  }
  update();
})();
