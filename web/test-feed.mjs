import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FeedTracker, endpointFor } from './src/viewer-feed.ts';
const base=JSON.parse(fs.readFileSync(new URL('./public/replay/recordings.json',import.meta.url))).runs[1].frames[0];
function envelope(seq=1,time=100){return {state:{...base,stream:'live',seq,timestamp_unix:time,feedback_timestamp_unix:time},received_at_unix:time,server_time_unix:time,timeout_s:5};}
test('uses current website origin, including alternate test ports',()=>assert.equal(endpointFor('http://127.0.0.1:8878'), 'http://127.0.0.1:8878/api/state'));
test('repeated cached responses never reset elapsed watchdog',()=>{const t=new FeedTracker();t.accept(envelope(),0);t.accept(envelope(),4900);assert.equal(t.status(5100),'stale');});
test('duplicate source with refreshed receipt is rejected',()=>{const t=new FeedTracker();t.accept(envelope(),0);assert.throws(()=>t.accept({...envelope(),received_at_unix:102,server_time_unix:102},2000));});
test('out of order or changed identical sequence is rejected',()=>{const t=new FeedTracker();t.accept(envelope(3),0);assert.throws(()=>t.accept(envelope(2),1));const changed=envelope(3);changed.state.activity='different';assert.throws(()=>t.accept(changed,1));});
test('stale hardware cannot become fresh via new Unity timestamp',()=>{const t=new FeedTracker();const e=envelope(3,110);e.state.feedback_timestamp_unix=100;t.accept(e,0);assert.equal(t.status(0),'stale');});
test('new session recovers and old session cannot return',()=>{const t=new FeedTracker();t.accept(envelope(),0);const e=envelope(1,110);e.state.session_id='new';t.accept(e,10000);assert.equal(t.status(10000),'fresh');assert.throws(()=>t.accept(envelope(5,111),11000));});
