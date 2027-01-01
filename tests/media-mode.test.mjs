import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
const start=source.indexOf('function inferFileMode(');
const end=source.indexOf('// A backgrounded decoder',start);
assert.ok(start>=0&&end>start);
const fn=new Function('mode',source.slice(start,end)+';return inferFileMode');
test('recognized media MIME beats misleading extensions, generic inputs use extensions',()=>{
 const cases=[['video/mp4','video.png','video'],['image/jpeg','photo.mov','photo'],['video/webm','clip.svg','video'],['','clip.MOV','video'],['application/octet-stream','frame.PNG','photo'],['','unknown.bin','photo']];
 for(const [type,name,expected] of cases) assert.equal(fn('photo')({type,name}),expected);
 assert.equal(fn('video')({type:'',name:'unknown.bin'}),'video');
});
