(() => {
  const tela = document.currentScript.src.includes('/ui/h3-queue.js');
  const url = tela ? '/api/shared-queue' : '/api/studio/local-video/queue';
  const duration = n => n == null ? '待估算' : n < 60 ? '约 '+Math.ceil(n)+' 秒' : '约 '+Math.ceil(n/60)+' 分钟';
  const box = document.createElement('details');
  box.style.cssText = 'position:fixed;bottom:18px;left:18px;z-index:1100;background:#20232c;color:white;padding:9px 14px;border-radius:10px;font:13px/1.7 system-ui;max-height:45vh;overflow:auto;box-shadow:0 3px 14px #0003';
  const title = document.createElement('summary');
  title.style.cursor = 'pointer';
  const list = document.createElement('div');
  list.style.whiteSpace = 'pre-line';
  box.append(title,list);
  box.hidden = true;
  document.body.append(box);
  let delay = 5000;
  async function refresh() {
    if (document.hidden) return;
    const slots = document.querySelectorAll('[data-h3-queue]');
    try {
      const response = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw Error();
      const {rows,paused,wait} = await response.json();
      const active = rows.find(r=>r.running);
      const count = rows.length - Number(!!active);
      const message = ['H3',paused?'暂停取新任务':'',active?active.source+' 生成中，剩余'+duration(active.seconds):'',
        count?count+' 项排队':'',paused?'':rows.length?'新任务等待'+duration(wait):'队列空闲'].filter(Boolean).join(' · ');
      const lines = rows.map((r,i)=> (i+1)+'. '+r.source+' · '+(r.running?'生成中，剩余'+duration(r.seconds):
        r.conditional?'等待调度条件':'排队，开始前等待'+duration(r.wait))).join('\n');
      title.textContent = message;
      list.textContent = lines;
      box.hidden = !rows.length && !paused;
      for (const slot of slots) {
        slot.textContent = tela ? (paused?'H3 已暂停':rows.length?'共享队列 '+rows.length+' 项':'H3 空闲') : message;
        slot.title = lines;
      }
      delay = rows.length ? 4000 : 12000;
    } catch {
      box.hidden = true;
      slots.forEach(el=>{el.textContent='H3 队列暂不可用';el.title='';});
      delay = 30000;
    }
  }
  async function poll(){ await refresh(); setTimeout(poll,delay); }
  poll();
})();
