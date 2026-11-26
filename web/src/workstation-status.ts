export type WorkstationModule = { id: string; phase: string; ready: boolean; reason: string };
export type WorkstationStatus = { schemaVersion: 1; controller: { fresh: boolean }; modules: WorkstationModule[] };
export type WorkstationView = { kind: 'waiting' | 'available' | 'unavailable' | 'legacy'; status: WorkstationStatus | null };

const labels: Record<string, string> = { host: '宿主', controller: 'Unity 控制', mujoco: '求解', vision: '视觉', hardware: '机械臂', website: '网站', pico: 'PICO', adb: '头显连接' };
export function workstationEndpoint(origin: string): string { return new URL('/api/workstation', origin).href; }
export function parseWorkstation(value: unknown): WorkstationStatus | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<WorkstationStatus>;
  if (v.schemaVersion !== 1 || typeof v.controller?.fresh !== 'boolean' || !Array.isArray(v.modules) || v.modules.length > 16) return null;
  if (!v.modules.every(m => m && Object.hasOwn(labels, m.id) && typeof m.phase === 'string' && m.phase.length <= 20 && typeof m.ready === 'boolean' && typeof m.reason === 'string' && m.reason.length <= 200)) return null;
  return { schemaVersion: 1, controller: { fresh: v.controller.fresh }, modules: v.modules.map(m => ({ id: m.id, phase: m.phase, ready: m.ready, reason: m.reason })) };
}

export function subscribeWorkstation(onView: (view: WorkstationView) => void, endpoint = workstationEndpoint(location.origin)): () => void {
  let stopped = false, timer: number | undefined, request: AbortController | undefined;
  const stop = () => { stopped = true; clearTimeout(timer); request?.abort(); window.removeEventListener('pagehide', stop); };
  async function poll() {
    const controller = new AbortController(); request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 1800);
    try {
      const response = await fetch(endpoint, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
      if (stopped) return;
      if (response.status === 404) { onView({ kind: 'legacy', status: null }); stop(); return; }
      if (!response.ok) throw Error('unavailable');
      const status = parseWorkstation(await response.json());
      if (!status) throw Error('invalid status');
      if (!stopped) onView({ kind: 'available', status });
    } catch { if (!stopped) onView({ kind: 'unavailable', status: null }); }
    finally { clearTimeout(timeout); if (!stopped) timer = window.setTimeout(() => void poll(), 2000); }
  }
  window.addEventListener('pagehide', stop, { once: true });
  onView({ kind: 'waiting', status: null }); void poll(); return stop;
}

export function mountWorkstationStatus(container: HTMLElement | null, before: Node | null = null): () => void {
  if (!container) return () => {};
  const panel = document.createElement('section'); panel.className = 'workstation-status';
  const summary = document.createElement('p'); summary.className = 'workstation-summary'; summary.setAttribute('role', 'status');
  const details = document.createElement('details');
  const title = document.createElement('summary'); title.textContent = '查看当前工作站模块';
  const list = document.createElement('ul');
  details.append(title, list); panel.append(summary, details); container.insertBefore(panel, before);
  return subscribeWorkstation(view => {
    panel.hidden = view.kind === 'legacy';
    details.hidden = view.kind !== 'available';
    if (view.kind === 'waiting') { summary.textContent = '正在读取工作站模块状态…'; return; }
    if (view.kind === 'unavailable') { summary.textContent = '工作站状态连接已中断，请检查本地工作站服务。'; panel.dataset.ready = 'false'; return; }
    if (!view.status) return;
    const controller = view.status.modules.find(m => m.id === 'controller');
    const hardware = view.status.modules.find(m => m.id === 'hardware');
    summary.textContent = [controller?.reason ?? '等待控制模块状态', hardware?.reason ?? '等待设备状态'].join(' · ');
    panel.dataset.ready = String(view.status.controller.fresh && hardware?.ready === true);
    list.replaceChildren(...view.status.modules.map(module => {
      const row = document.createElement('li'); row.dataset.ready = String(module.ready);
      const name = document.createElement('b'); name.textContent = labels[module.id];
      const reason = document.createElement('span'); reason.textContent = module.reason;
      row.append(name, reason); return row;
    }));
  });
}
