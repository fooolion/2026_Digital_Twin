import test from 'node:test';
import assert from 'node:assert/strict';
import { safetyText } from './src/safety-text.ts';

test('unknown and empty safety never become healthy',()=>{
 assert.equal(safetyText(null),'未记录安全状态');
 assert.match(safetyText(''),/不代表安全确认/);
 assert.match(safetyText('  '),/不代表安全确认/);
 assert.equal(safetyText('J1 timeout'),'J1 timeout');
});
