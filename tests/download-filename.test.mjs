import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
const begin=source.indexOf('function sourceDownloadFilename('),end=source.indexOf('function prepareDownload(',begin);
assert.ok(begin>=0&&end>begin);
const fn=new Function(source.slice(begin,end)+';return sourceDownloadFilename;')();
test('source filename is sanitized locally; encoder extension and samples persist',()=>{
 for(const [engine,name,sample,want] of [
 ['framefold-loop.webm','clip A.mov',false,'framefold-loop-clip-A.webm'],
 ['framefold-loop.gif','clip B.mp4',false,'framefold-loop-clip-B.gif'],
 ['framefold-photo-1200x800.jpg','photo.final.png',false,'framefold-photo-1200x800-photo.final.jpg'],
 ['framefold-loop.mp4','Sample: mountain dusk',true,'framefold-loop.mp4'],
 ['framefold-loop.mp4','Sample: mountain dusk.mp4',false,'framefold-loop-Sample-mountain-dusk.mp4'],
 ['framefold-loop.mp4','C:\\private\\take.mov',false,'framefold-loop-take.mp4'],
 ['framefold-loop.mp4','../../secret/take.mov',false,'framefold-loop-take.mp4'],
 ['framefold-loop.mp4','東京🌄.mov',false,'framefold-loop-東京🌄.mp4'],
 ['framefold-loop.mp4','clip\u202ename.mov',false,'framefold-loop-clipname.mp4'],
 ['framefold-loop.webm','.hidden',false,'framefold-loop-hidden.webm'],
 ['framefold-loop.mp4','...',false,'framefold-loop.mp4'],
 ['framefold-loop.mp4','bad<name>?.mov',false,'framefold-loop-bad-name.mp4'],
 ['framefold-loop.mp4','clip\uD800name.mov',false,'framefold-loop-clipname.mp4'],
 ])assert.equal(fn(engine,name,sample),want);
 assert.equal(fn('framefold-loop.mp4','a'.repeat(200)+'.mov',false),'framefold-loop-'+'a'.repeat(64)+'.mp4');
 assert.equal(fn('framefold-loop.mp4','🌄'.repeat(100)+'.mov',false),'framefold-loop-'+'🌄'.repeat(30)+'.mp4');
});
