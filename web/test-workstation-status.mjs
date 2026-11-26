import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkstation, subscribeWorkstation, workstationEndpoint } from './src/workstation-status.ts';

test('workstation status stays on the current audience origin', () => {
  assert.equal(workstationEndpoint('http://127.0.0.1:18780'), 'http://127.0.0.1:18780/api/workstation');
});
test('malformed or private fields cannot enter the status view', () => {
  assert.equal(parseWorkstation({ modules: [] }), null);
  assert.equal(parseWorkstation({ schemaVersion: 1, controller: { fresh: 'true' }, modules: [] }), null);
  const parsed = parseWorkstation({ schemaVersion: 1, apiToken: 'private', controller: { fresh: false, token: 'private' }, modules: [{ id: 'controller', phase: 'offline', ready: false, reason: 'Unity 控制模块未启动', path: 'private' }] });
  assert.equal(JSON.stringify(parsed).includes('private'), false);
  assert.equal(parsed.controller.fresh, false);
});
test('a legacy HTTP 404 disables only the optional module status poll', async () => {
  const originalWindow = globalThis.window, originalFetch = globalThis.fetch;
  const callbacks = [], requests = [];
  globalThis.window = { setTimeout, addEventListener() {}, removeEventListener() {} };
  globalThis.fetch = async (...args) => { requests.push(args); return { status: 404, ok: false }; };
  try {
    subscribeWorkstation(view => callbacks.push(view), 'http://127.0.0.1:18780/api/workstation');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(callbacks.map(view => view.kind), ['waiting', 'legacy']);
    assert.equal(requests.length, 1);
    assert.equal(requests[0][1].credentials, 'omit');
  } finally { globalThis.window = originalWindow; globalThis.fetch = originalFetch; }
});
