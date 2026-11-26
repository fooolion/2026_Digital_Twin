import { displayTime, MISSING_API_RETRY_MS } from './viewer-feed';
type Frame = { id:string; label:string; received_at_unix:number|null; seq:number; fresh:boolean; note:string; error:string };
export function mountMedia(host:HTMLElement) {
  host.innerHTML = `<h2 class="hud-title">本地画面预览</h2><p class="fine-note">双相机低帧率预览与 PICO 屏幕抓拍独立更新，不与历史回放同步。画面延迟不用于控制判断。</p><div class="media-grid"></div>`;
  const grid = host.querySelector('.media-grid')!;
  const cards = new Map<string,{img:HTMLImageElement;status:HTMLElement;time:HTMLElement;seq:number;url?:string}>();
  for(const [id,label] of [['stereo','双相机预览'],['pico','PICO 屏幕抓拍']]) {
    const card = document.createElement('section');card.className='media-card';
    card.innerHTML=`<h3>${label}</h3><div class="media-frame"><img alt="${label}" hidden><strong role="status">等待本地画面服务</strong></div><p class="media-time">尚未收到</p>`;
    grid.append(card);cards.set(id,{img:card.querySelector('img')!,status:card.querySelector('strong')!,time:card.querySelector('p')!,seq:-1});
  }
  const base = location.origin; // App and public gateway expose the same read-only media API.
  // Each source has its own request, expiry and error. A slow PICO cannot blank cameras.
  for(const [id,c] of cards){
    let stopped=false,missing=false,timer:number|undefined,abort:AbortController|undefined,expires=0,reason='等待本地画面服务',stamp:number|null=null,note='';
    function render(){
      const usable=!!c.url && performance.now()<expires;
      c.img.hidden=!c.url;c.img.style.opacity=usable?'1':'.4';c.status.hidden=usable&&!reason;
      c.status.textContent=usable?'更新暂缓 · 保留最后一帧':(c.url?'已过期 · 最后一帧，非实时。':'')+(reason||'画面已中断');
      c.status.classList.toggle('media-warning',usable);
      c.time.textContent=`最后取得：${displayTime(stamp)} · ${note}`;
    }
    const watchdog=window.setInterval(render,200);
    async function poll(){
      const controller=new AbortController();abort=controller;
      const timeout=window.setTimeout(()=>controller.abort(),4000);
      let candidate:string|undefined;
      try{
        const started=performance.now();
        const image=await fetch(`${base}/api/frame/${id}`,{signal:controller.signal,cache:'no-store',credentials:'omit'});
        if(!image.ok){
          const response=await fetch(base+'/api/media',{signal:controller.signal,cache:'no-store',credentials:'omit'});
          // 画面与媒体信息都 404 = 当前站点没有画面接口（纯静态部署）：30 秒后再试，不再逐帧打 404。
          // 只有画面 404 而媒体信息在场（网关已起、帧未就绪）仍按原节奏重试，以及时显示首帧。
          if(response.status===404){missing=true;reason='当前站点未提供画面预览接口';return;}
          const value=await response.json() as {frames:Frame[]};
          const f=value.frames.find(frame=>frame.id===id);
          reason=f?.error||`画面接口 HTTP ${image.status}`;note=f?.note||'';return;
        }
        missing=false;reason='';note=id==='stereo'?'双相机低帧率预览':'PICO 屏幕抓拍，独立于控制连接';
        {
          const seq=Number(image.headers.get('X-Frame-Seq'));
          const age=Number(image.headers.get('X-Frame-Age'));
          const ttl=Number(image.headers.get('X-Frame-Timeout'));
          const captured=Number(image.headers.get('X-Frame-Time'));
          if(![seq,age,ttl,captured].every(Number.isFinite)||seq<1||age<0||ttl<=0||ttl>8||captured<=0)throw Error();
          const deadline=started+(ttl-age)*1000;
          candidate=URL.createObjectURL(await image.blob());
          const prepared=new Image();prepared.src=candidate;await prepared.decode();
          if(stopped||performance.now()>=deadline)return;
          // Decode fully before swapping. Re-fetching the same sequence never extends expiry.
          if(seq!==c.seq){expires=deadline;stamp=captured;}
          const old=c.url;c.img.src=candidate;c.url=candidate;candidate=undefined;c.seq=seq;
          if(old)URL.revokeObjectURL(old);
        }
      }catch{if(!stopped)reason='画面已中断 / 服务未启动';}
      finally{if(candidate)URL.revokeObjectURL(candidate);clearTimeout(timeout);if(!stopped){render();timer=window.setTimeout(()=>void poll(),missing?MISSING_API_RETRY_MS:500);}}
    }
    window.addEventListener('pagehide',()=>{stopped=true;abort?.abort();clearTimeout(timer);clearInterval(watchdog);if(c.url)URL.revokeObjectURL(c.url);},{once:true});
    void poll();
  }
}
