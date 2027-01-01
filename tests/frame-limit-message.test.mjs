import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPlan } from '../video.mjs';
test('export limit messages distinguish frames from duration',()=>{
 const src={width:1080,height:1920,duration:60};
 const base={start:0,end:25,mode:'forward',speed:1,fps:60,format:'mp4',tier:'balanced',aspect:'4:3',vhs:'camcorder'};
 const p=exportPlan(src,base);assert.equal(p.times.length,1500);assert.equal(p.duration,25);assert.match(p.problem,/1,200 frames/);
 const d=exportPlan(src,{...base,end:46,fps:12});assert.match(d.problem,/45 seconds/);
 const ok=exportPlan(src,{...base,end:10,fps:24});assert.equal(ok.times.length,240);assert.ok(!ok.problem);
});
