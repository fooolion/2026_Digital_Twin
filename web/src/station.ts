import { mountNav } from './nav';
import { freshness, isEnvelope, isState } from './station-state';
import type { StationState, Envelope } from './station-state';
import './theme.css';
import './station.css';

mountNav('live');
const el = (id: string) => document.getElementById(id)!;
const text = (id: string, value: string) => { el(id).textContent = value; };
const hide = (id: string, hidden: boolean) => { el(id).hidden = hidden; };
const fmt = (v: number | null | undefined, digits = 2) => v == null ? '未记录' : v.toFixed(digits);
const bool = (v: boolean | null) => v === null ? '未记录' : v ? '是' : '否';
const time = (s: number | null) => s === null ? '尚未收到' : new Date(s * 1000).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false }) + '.' + String(Math.round(s * 1000) % 1000).padStart(3,'0');
const duration = (s: number) => `${Math.floor(s/60).toString().padStart(2,'0')}:${Math.floor(s%60).toString().padStart(2,'0')}`;
type Run = { id:string; title:string; kind:'events'|'samples'; description:string; limitations:string; sources:{file:string;sha256:string}[]; frames:StationState[] };
let runs:Run[] = [], run:Run, index = -1, cursor = 0, playing = false, streamMode = false;
let current:StationState | null = null;
let envelope:Envelope | null = null, envelopeAt = 0, lastServerNow = 0, failed = false, generation = 0;
let pollTimer:number | undefined, request:AbortController | null = null;
let updatePose:(state:StationState | null) => void = () => {};
const select = el('recording') as HTMLSelectElement;
const scrubber = el('scrubber') as HTMLInputElement;

function drawState(s:StationState) {
  current = s;
  text('activity',s.activity);
  text('data-time',time(s.timestamp_unix));
  text('mode-label',({automatic:'自动 · 日志明确',manual:'PICO / 人工 · 日志明确',unknown:'自动 / 人工未记录'})[s.mode.value]);
  text('mode-evidence',s.mode.evidence);
  text('feedback',s.feedback_ready === null ? '未记录' : s.feedback_ready ? '该记录反馈就绪' : '该记录反馈未就绪');
  text('armed',`${bool(s.local_armed)} / ${bool(s.backend_armed)}`);
  text('gripper',s.gripper_position_rad === null ? '未记录' : `${fmt(s.gripper_position_rad,3)} rad`);
  text('holding',bool(s.holding)); text('alarm',s.alarm ?? '未记录');
  text('safety',s.safety_status === '' ? '空字符串（原值）' : s.safety_status ?? '未记录');
  text('evidence-ref',s.evidence_ref ?? `会话 ${s.session_id} · 序号 ${s.seq}`);
  text('raw-record',JSON.stringify(s,null,2));
  el('joint-values').replaceChildren(...Array.from({length:6},(_,i) => {
    const box=document.createElement('div'); box.className='joint-cell';
    const label=document.createElement('small');label.textContent=`J${i+1}`;
    const angle=document.createElement('strong');angle.textContent=s.joints_rad ? `${fmt(s.joints_rad[i]*180/Math.PI,1)}°` : '未记录';
    const torque=document.createElement('span');torque.textContent=s.torque_nm ? `${fmt(s.torque_nm[i],3)} N·m` : '未记录';
    box.append(label,angle,torque);return box;
  }));
  updatePose(s);
}

function showHistory() {
  if(!run) return;
  let next=0;
  while(next+1<run.frames.length && run.frames[next+1].offset_s!<=cursor) next++;
  if(next!==index) {
    index=next;drawState(run.frames[index]);
    text('frame-counter',`${index+1} / ${run.frames.length}`);
    el('timeline').querySelectorAll<HTMLButtonElement>('button').forEach(b=> {
      const selected=Number(b.dataset.index)===index;
      b.classList.toggle('current',selected); b.setAttribute('aria-current',String(selected));
    });
  }
  const end=run.frames.at(-1)!.offset_s!;
  text('playback-time',`${duration(cursor)} / ${duration(end)}`);
  scrubber.value=String(cursor);
  text('age-note',run.kind==='events' ? `事件快照 · 距这条记录 ${Math.max(0,cursor-run.frames[index].offset_s!).toFixed(1)} 秒；期间没有连续采样` : '连续运动记录 · 显示最近实测样本，不插值');
  (el('previous') as HTMLButtonElement).disabled=index===0;
  (el('next') as HTMLButtonElement).disabled=index===run.frames.length-1;
}
function pause(){ playing=false;text('play','播放回放'); }
function jump(i:number){pause();cursor=run.frames[Math.min(run.frames.length-1,Math.max(0,i))].offset_s!;showHistory();}
function chooseRun(){
  pause();run=runs[Number(select.value)];index=-1;cursor=0;scrubber.max=String(run.frames.at(-1)!.offset_s);
  text('record-description',run.description);text('limitations',run.limitations);
  text('source-file',run.sources.map(x=>x.file).join('\n'));
  text('source-hashes',run.sources.map(x=>`${x.file}\nSHA-256 ${x.sha256}`).join('\n'));
  text('snapshot-note',run.kind==='events' ? '按原始时间间隔播放。可用“下一记录”快速浏览；不会补画事件之间的运动。' : '独立测试：单次定位 → 到达并保持。与母线分步记录不拼接。');
  const anchors=run.kind==='events' ? run.frames.map((_,i)=>i) : [0,Math.floor(run.frames.length/3),Math.floor(run.frames.length*2/3),run.frames.length-1];
  el('timeline').replaceChildren(...anchors.map(i=>{
    const b=document.createElement('button');b.dataset.index=String(i);
    const t=document.createElement('small');t.textContent=`${duration(run.frames[i].offset_s!)} · ${run.kind==='events'?'事件':'样本'} ${i+1}`;
    const label=document.createElement('span');label.textContent=run.frames[i].activity;
    b.append(t,label);b.onclick=()=>jump(i);return b;
  }));
  showHistory();
}
select.onchange=chooseRun;
el('play').onclick=()=>{if(playing){pause();return;}if(cursor>=run.frames.at(-1)!.offset_s!)cursor=0;playing=true;text('play','暂停回放');};
el('previous').onclick=()=>jump(index-1);el('next').onclick=()=>jump(index+1);
scrubber.oninput=()=>{pause();cursor=Number(scrubber.value);showHistory();};
function stopPolling(){generation++;request?.abort();clearTimeout(pollTimer);}
function resetData(){
  current=null;updatePose(null);text('activity','等待展示数据');text('data-time','尚未收到');text('frame-counter','—');
  for(const id of ['feedback','armed','gripper','holding','alarm','safety','mode-label'])text(id,'未记录');
  text('mode-evidence','收到带来源标记的数据后显示。');text('source-file','未连接');text('evidence-ref','');
  text('source-hashes','');text('raw-record','尚未收到数据');el('joint-values').replaceChildren();
}
function switchView(live:boolean){
  stopPolling();pause();streamMode=live;envelope=null;failed=false;lastServerNow=0;
  el('history-tab').setAttribute('aria-pressed',String(!live));el('stream-tab').setAttribute('aria-pressed',String(live));
  for(const id of ['history-tools','playback-controls','timeline-section'])hide(id,live);
  hide('stream-tools',!live);hide('stale-overlay',false);
  if(live){resetData();text('snapshot-note','只读订阅 · 5 秒没有新采集数据即标记中断；恢复新鲜数据后自动恢复显示。');text('limitations','联调测试保留原日志数据时间。只有 stream=live 且来源及接收时间均新鲜时，才显示实时。');showConnection();}
  else {el('source-banner').className='source-banner';text('source-label','历史回放');text('source-detail','来自本地实机测试日志；与当前机械臂在线状态无关。');text('last-update','历史文件，无实时连接');hide('stale-overlay',true);chooseRun();}
}
el('history-tab').onclick=()=>switchView(false);el('stream-tab').onclick=()=>switchView(true);
function showConnection(){
  if(!streamMode)return;
  const status=failed?'stale':freshness(envelope,(performance.now()-envelopeAt)/1000);
  const s=envelope?.state;
  const label=s?.stream==='test'?'联调测试 · 历史数据重放':s?.stream==='live'?(s.source==='hardware'?'实时展示 · 硬件数据':'实时展示 · 仿真数据'):'等待数据';
  text('source-label',status==='stale'?'数据已中断':status==='waiting'?'尚未收到数据':label);
  text('source-detail',status==='stale'?`${s?.stream==='test'?'联调测试。':''}最后记录已冻结；不代表机械臂当前状态。`:status==='waiting'?'等待只读数据接口，不沿用历史回放的状态。':s?.stream==='test'?'只验证展示链路；原始数据时间保持不变，不代表现场正在运行。':'数据来源时间与接收时间均在有效期内。');
  el('source-banner').className=`source-banner ${status==='stale'?'interrupted':status==='fresh'&&s?.stream==='live'?'live':''}`;
  hide('stale-overlay',status==='fresh');
  el('stale-overlay').querySelector('strong')!.textContent=status==='waiting'?'等待展示数据':'数据已中断';
  el('stale-overlay').querySelector('span')!.textContent=status==='waiting'?'尚无可显示的新鲜数据':'画面已冻结，仅保留最后一次记录';
  text('last-update',envelope?.received_at_unix ? time(envelope.received_at_unix) : '尚未收到');
  text('age-note',s ? `最后采集时间 ${time(s.timestamp_unix)} · ${status==='fresh'?'新数据正在到达':'数据不可视为实时'}` : '当前没有实时数据');
}
async function connect(){
  stopPolling();const token=generation;failed=false;envelope=null;lastServerNow=0;resetData();showConnection();
  let url:URL;
  try{url=new URL((el('endpoint') as HTMLInputElement).value);if(url.protocol!=='https:' && !(url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error('必须使用 HTTPS，或本机 loopback HTTP');if(url.username||url.password)throw Error('浏览器地址不能包含凭据');}
  catch(e){text('source-detail',String(e));return;}
  async function poll(){
    request=new AbortController();const timeout=setTimeout(()=>request?.abort(),1800);
    try {
      const res=await fetch(url,{cache:'no-store',signal:request.signal,credentials:'omit'});
      if(!res.ok)throw Error(`HTTP ${res.status}`);
      const data:unknown=await res.json();if(token!==generation)return;
      if(!isEnvelope(data))throw Error('接口字段不完整');
      // Neither a repeated response nor a reverse server clock resets the watchdog.
      if(data.server_time_unix<lastServerNow)throw Error('服务器时间倒退');
      const old=envelope?.state, next=data.state;
      if(old&&next&&old.session_id===next.session_id&&next.seq<old.seq)throw Error('乱序数据');
      if(!envelope || data.server_time_unix>lastServerNow){
        const sourceChanged=!!next && (!old||next.session_id!==old.session_id||next.seq>old.seq);
        if(old&&next&&!sourceChanged && data.received_at_unix!==envelope?.received_at_unix)throw Error('重复序号不得刷新更新时间');
        envelope=data;envelopeAt=performance.now();lastServerNow=data.server_time_unix;
        if(next&&sourceChanged&&freshness(data,0)==='fresh'){drawState(next);text('source-file',`${next.source} · 会话 ${next.session_id}`);text('frame-counter',`seq ${next.seq}`);}
      }
      failed=false;
    } catch {if(token===generation)failed=true;}
    finally{clearTimeout(timeout);if(token===generation){showConnection();pollTimer=window.setTimeout(()=>void poll(),1000);}}
  }
  void poll();
}
el('connect').onclick=()=>void connect();
let tick=performance.now();
setInterval(()=>{
  const now=performance.now(), delta=(now-tick)/1000;tick=now;
  if(streamMode){showConnection();return;}
  if(playing&&run){cursor=Math.min(run.frames.at(-1)!.offset_s!,cursor+delta*Number((el('speed') as HTMLSelectElement).value));showHistory();if(cursor>=run.frames.at(-1)!.offset_s!)pause();}
},100);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();else showConnection();});
window.addEventListener('pagehide',stopPolling);
async function boot(){
  try{
    const res=await fetch(`${import.meta.env.BASE_URL}replay/recordings.json`);if(!res.ok)throw Error('回放文件加载失败');
    const data=await res.json();runs=data.runs;
    if(!runs.length||runs.some(r=>!r.frames.length||r.frames.some(f=>!isState(f))))throw Error('回放数据校验失败');
    select.replaceChildren(...runs.map((r,i)=>new Option(r.title,String(i))));chooseRun();
  }catch(e){text('activity','回放未加载');text('source-detail',String(e));(el('play') as HTMLButtonElement).disabled=true;}
}
void boot();

// Reuse the original site's URDF and meshes. Only recorded joint angles drive the pose.
void(async()=>{
  try{
    const THREE=await import('three');const {OrbitControls}=await import('three/examples/jsm/controls/OrbitControls.js');const {default:URDFLoader}=await import('urdf-loader');
    const host=el('pose-stage'),renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));host.prepend(renderer.domElement);
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(42,1,0.01,20);camera.up.set(0,0,1);camera.position.set(.85,-1.05,.65);
    const orbit=new OrbitControls(camera,renderer.domElement);orbit.target.set(.13,0,.25);orbit.enableDamping=false;orbit.minDistance=.4;orbit.maxDistance=2.5;
    scene.add(new THREE.AmbientLight(0xc8ddff,1.7));const light=new THREE.DirectionalLight(0xffffff,2.4);light.position.set(1,-2,3);scene.add(light);
    const grid=new THREE.GridHelper(1.6,20,0x346483,0x18354b);grid.rotation.x=Math.PI/2;scene.add(grid);
    const manager=new THREE.LoadingManager();manager.onError=()=>text('model-status','模型资源加载失败；请以日志数值为准');
    const loader=new URDFLoader(manager);
    const robot=await new Promise<Awaited<ReturnType<typeof loader.parse>>>((resolve,reject)=>loader.load(`${import.meta.env.BASE_URL}models/ReBot_Arm_DM_preview.urdf`,resolve,undefined,reject));
    scene.add(robot);robot.visible=false;
    const render=()=>renderer.render(scene,camera);
    updatePose=(s)=>{robot.visible=!!s?.joints_rad;if(s?.joints_rad)for(let i=0;i<6;i++){const j=robot.joints[`joint${i+1}`];if(j){j.ignoreLimits=true;j.setJointValue(s.joints_rad[i]);}}render();};
    manager.onLoad=()=>{hide('model-status',true);updatePose(current);};
    function resize(){renderer.setSize(host.clientWidth,host.clientHeight,false);camera.aspect=host.clientWidth/host.clientHeight;camera.updateProjectionMatrix();render();}
    new ResizeObserver(resize).observe(host);orbit.addEventListener('change',render);resize();updatePose(current);
  }catch(e){text('model-status','姿态视图不可用；回放与记录数值仍可查看');console.error(e);}
})();
