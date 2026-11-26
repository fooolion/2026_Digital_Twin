import { freshness, isEnvelope } from './station-state.ts';
import type { Envelope } from './station-state.ts';

export type FeedView = { envelope: Envelope | null; status: 'waiting' | 'fresh' | 'stale'; error: string };
export const modeText = (value?: string) => value === 'automatic' ? '自动模式' : value === 'manual' ? 'PICO / 人工模式' : '模式未记录';
export const displayTime = (stamp?: number | null) => stamp == null ? '尚未收到' : new Date(stamp * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
export function endpointFor(origin: string): string { return new URL('/api/state', origin).href; }
// 当前站点没有展示接口（纯静态部署如 GitHub Pages：/api/* 恒 404）时的重试间隔。
// 网关在场时的失败仍按原节奏重试；只有明确的 404 才放慢，避免逐秒打 404。
export const MISSING_API_RETRY_MS = 30_000;

// A repeated HTTP response cannot renew the source clock or revive a retired session.
export class FeedTracker {
  envelope: Envelope | null = null;
  private at = 0;
  private retired = new Set<string>();
  accept(value: unknown, monotonic: number): void {
    if (!isEnvelope(value)) throw Error('展示接口字段不完整');
    const prev = this.envelope, old = prev?.state, next = value.state;
    if (prev && value.server_time_unix < prev.server_time_unix) throw Error('服务器时间倒退');
    if (next && this.retired.has(next.session_id)) throw Error('已结束的会话');
    if (old && next) {
      if (old.session_id === next.session_id) {
        if (next.seq < old.seq || next.timestamp_unix < old.timestamp_unix) throw Error('乱序数据');
        if (next.seq === old.seq && (JSON.stringify(next) !== JSON.stringify(old) || value.received_at_unix !== prev?.received_at_unix)) throw Error('重复序号内容变化');
        if (next.seq > old.seq && next.timestamp_unix <= old.timestamp_unix) throw Error('采集时间未更新');
      } else {
        if (next.stream === 'live' && next.timestamp_unix <= old.timestamp_unix) throw Error('旧会话快照');
        this.retired.add(old.session_id);
      }
    }
    if (!prev || value.server_time_unix > prev.server_time_unix) { this.envelope = value; this.at = monotonic; }
  }
  status(monotonic: number) { return freshness(this.envelope, Math.max(0, monotonic - this.at) / 1000); }
}

export function subscribeFeed(onView: (view: FeedView) => void, endpoint = endpointFor(location.origin)): () => void {
  const tracker = new FeedTracker();
  let stopped = false, error = '', missing = false, timer: number | undefined, request: AbortController | undefined;
  // 从未收到过数据时的请求失败是“尚未收到”（waiting）而非“中断”：没有可冻结的最后记录。
  const emit = () => onView({ envelope: tracker.envelope, status: error ? (tracker.envelope ? 'stale' : 'waiting') : tracker.status(performance.now()), error });
  const tick = window.setInterval(emit, 200);
  async function poll() {
    const controller = new AbortController(); request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 1800);
    try {
      const url = new URL(endpoint, location.href);
      if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)))) throw Error('仅支持 HTTPS 或本机只读接口');
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
      missing = response.status === 404;
      if (!response.ok) throw Error(missing ? '当前站点未提供实时展示接口' : `展示服务 HTTP ${response.status}`);
      const value: unknown = await response.json();
      if (stopped) return;
      tracker.accept(value, performance.now()); error = '';
    } catch (e) { if (!stopped) error = e instanceof Error ? e.message : '展示服务不可达'; }
    finally { clearTimeout(timeout); if (!stopped) { emit(); timer = window.setTimeout(() => void poll(), missing ? MISSING_API_RETRY_MS : 1000); } }
  }
  const stop = () => { stopped = true; clearInterval(tick); clearTimeout(timer); request?.abort(); window.removeEventListener('pagehide', stop); };
  window.addEventListener('pagehide', stop, { once: true });
  emit(); void poll(); return stop;
}
