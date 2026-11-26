export interface StationState {
  schema_version: 1;
  station_id: string;
  session_id: string;
  seq: number;
  stream: 'history' | 'live' | 'test';
  source: 'hardware' | 'simulation';
  timestamp_unix: number;
  feedback_timestamp_unix: number | null;
  mode: { value: 'automatic' | 'manual' | 'unknown'; evidence: string };
  activity: string;
  joints_rad: number[] | null;
  torque_nm: number[] | null;
  gripper_position_rad: number | null;
  holding: boolean | null;
  feedback_ready: boolean | null;
  local_armed: boolean | null;
  backend_armed: boolean | null;
  safety_status: string | null;
  alarm: string | null;
  event: string | null;
  offset_s?: number;
  evidence_ref?: string;
  tcp_unity_m?: { x: number; y: number; z: number };
}
export interface Envelope {
  state: StationState | null;
  received_at_unix: number | null;
  server_time_unix: number;
  timeout_s: number;
}
export function isState(x: unknown): x is StationState {
  if (!x || typeof x !== 'object') return false;
  const s = x as StationState;
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  return s.schema_version === 1 && ['station_id','session_id','activity'].every(k => typeof (s as unknown as Record<string,unknown>)[k] === 'string') &&
    Number.isSafeInteger(s.seq) && s.seq >= 0 && ['history','live','test'].includes(s.stream) &&
    ['hardware','simulation'].includes(s.source) && finite(s.timestamp_unix) &&
    (s.feedback_timestamp_unix === null || finite(s.feedback_timestamp_unix)) &&
    !!s.mode && ['automatic','manual','unknown'].includes(s.mode.value) && typeof s.mode.evidence === 'string' &&
    [s.joints_rad,s.torque_nm].every(a => a === null || Array.isArray(a) && a.length === 6 && a.every(finite)) &&
    [s.holding,s.feedback_ready,s.local_armed,s.backend_armed].every(v => v === null || typeof v === 'boolean') &&
    [s.safety_status,s.alarm,s.event].every(v => v === null || typeof v === 'string') &&
    (s.gripper_position_rad === null || finite(s.gripper_position_rad));
}
export function isEnvelope(x: unknown): x is Envelope {
  if (!x || typeof x !== 'object') return false;
  const e = x as Envelope;
  return (e.state === null || isState(e.state)) && Number.isFinite(e.server_time_unix) &&
    (e.received_at_unix === null || Number.isFinite(e.received_at_unix)) &&
    e.timeout_s > 0 && e.timeout_s <= 10;
}
// Advance the server clock locally: fetching the same cached snapshot cannot refresh it.
export function freshness(e: Envelope | null, elapsedSinceFetchS: number): 'waiting' | 'fresh' | 'stale' {
  if (!e?.state || e.received_at_unix === null) return 'waiting';
  const now = e.server_time_unix + Math.max(0, elapsedSinceFetchS);
  const threshold = Math.min(e.timeout_s, 5);
  if (now - e.received_at_unix > threshold || e.received_at_unix > now + 2) return 'stale';
  if (e.state.stream === 'history') return 'stale';
  if (e.state.stream === 'live') {
    if (now - e.state.timestamp_unix > threshold || e.state.timestamp_unix > now + 2) return 'stale';
    if (e.state.source === 'hardware' && (e.state.feedback_timestamp_unix === null ||
      e.state.feedback_ready !== true || now - e.state.feedback_timestamp_unix > threshold ||
      e.state.feedback_timestamp_unix > now + 2)) return 'stale';
  }
  return 'fresh';
}
