/** Audience build: operator/control bridges are never opened by this website. */
export interface CompanionHealth { ok: boolean; uptime_s: number; bridge_clients: number; dist: boolean }
export const COMPANION_BASE = 'http://127.0.0.1:8800';
export async function probeCompanion(): Promise<CompanionHealth | null> { return null; }
export function connectBridge(
  onState: (payload: unknown, src: string, ts: number) => void,
  onDown?: (reason: string) => void,
  onUp?: () => void,
): WebSocket | null {
  void onState; void onDown; void onUp;
  return null;
}
export function watchCompanion(onChange: (h: CompanionHealth | null) => void, intervalMs = 10_000): () => void {
  void intervalMs;
  onChange(null);
  return () => {};
}
