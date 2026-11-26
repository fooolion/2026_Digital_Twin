import { subscribeWorkstation } from './workstation-status';
import { safetyText } from './safety-text';
import { mountNav } from './nav';
import { subscribeFeed, modeText, displayTime } from './viewer-feed';
import { mountMedia } from './viewer-media';
import './theme.css';
import './station.css';
mountNav('teleop');
const put = (id:string, value:string) => { document.getElementById(id)!.textContent = value; };
const flag = (value: boolean | null | undefined) => value == null ? '未记录' : value ? '是' : '否';
subscribeFeed(({envelope,status,error}) => {
  const s = envelope?.state;
  const fresh = status === 'fresh';
  put('observer-status',status==='stale'?'数据已中断':status==='waiting'?'等待 Unity 数据':s?.stream==='test'?'联调测试 · 非现场数据':'实时只读展示');
  document.getElementById('observer-banner')!.className = `source-banner ${status==='stale'?'interrupted':fresh&&s?.stream==='live'?'live':''}`;
  put('observer-detail', error || (fresh?'控制由本地工作站处理。':'保留最后记录，不代表机械臂当前状态。'));
  put('observer-mode',modeText(s?.mode.value));
  put('observer-activity',s?.activity ?? '尚未收到状态');
  put('observer-evidence',s?.mode.evidence ?? '等待 Unity 模式来源');
  put('observer-armed',`${flag(s?.local_armed)} / ${flag(s?.backend_armed)}`);
  put('observer-feedback',flag(s?.feedback_ready));
  put('observer-safety',safetyText(s?.safety_status));
  put('observer-time',`采集：${displayTime(s?.timestamp_unix)} · 硬件反馈：${displayTime(s?.feedback_timestamp_unix)} · 最后接收：${displayTime(envelope?.received_at_unix)}`);
  put('observer-session',s?`会话 ${s.session_id} · 序号 ${s.seq}`:'尚无会话');
});
mountMedia(document.getElementById('media-panel')!);

// 404（legacy）= 当前站点没有工作站状态接口：不算“连接中断”；接口链接仅在接口在场时显示
subscribeWorkstation(v=>{const p=v.status?.modules.find(m=>m.id==='pico');put('pico-connection',v.kind==='available'?(p?.reason||'未提供头显状态'):v.kind==='legacy'?'本站未提供工作站状态接口':v.kind==='waiting'?'等待工作站状态':'工作站状态连接中断');const link=document.getElementById('pico-api-wrap');if(link)link.hidden=v.kind!=='available';});
