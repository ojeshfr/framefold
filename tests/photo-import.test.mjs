import {test} from 'node:test';
import assert from 'node:assert/strict';
import {photoImportLimit,photoImportHint,preflightLargePhoto} from '../photo-import.mjs';
const MiB=1024*1024,desktop={userAgent:'Windows NT 10.0',platform:'Win32'}, mobile={userAgent:'iPhone'};
function virtualPng({width=5000,height=5000,depth=16,kind=6,preamble=[],extra=0,ending='IEND',idat=110*MiB}={}){
 const header=new Uint8Array(33);header.set([137,80,78,71,13,10,26,10]);const dv=new DataView(header.buffer);dv.setUint32(8,13);header.set(Buffer.from('IHDR'),12);dv.setUint32(16,width);dv.setUint32(20,height);header[24]=depth;header[25]=kind;
 const at=new Map([[0,header]]);let off=33;
 for(const [type,len] of [...preamble,['IDAT',idat],[ending,0]]){const b=new Uint8Array(8);new DataView(b.buffer).setUint32(0,len);b.set(Buffer.from(type),4);at.set(off,b);off+=12+len;}
 const reads=[];
 return {size:off+extra,reads,slice(start,end){reads.push([start,end]);return {async arrayBuffer(){const b=at.get(start);return b?.buffer||new Uint8Array(end-start).buffer}}}};
}
test('ordinary limit unchanged mobile and unknown, desktop safe PNG extension only',async()=>{
 assert.equal(photoImportLimit(mobile),100*MiB);assert.equal(photoImportLimit({}),100*MiB);assert.equal(photoImportLimit(desktop),200*MiB);
 assert.match(photoImportHint(desktop),/static PNG up to 200 MB/);assert.match(photoImportHint(mobile),/100 MB/);
 assert.equal(await preflightLargePhoto({size:100*MiB},desktop),null);assert.equal(await preflightLargePhoto({size:1},mobile),null);
});
test('verified static large PNG reads only bounded metadata',async()=>{
 const f=virtualPng();assert.deepEqual(await preflightLargePhoto(f,desktop),{width:5000,height:5000});assert.ok(f.reads.every(([s,e])=>e-s<=33));assert.ok(f.reads.length<=3);
});
test('exact desktop boundary is inclusive and one byte above rejected before reads',async()=>{
 const f=virtualPng({idat:200*MiB-57});assert.equal(f.size,200*MiB);assert.deepEqual(await preflightLargePhoto(f,desktop),{width:5000,height:5000});
 const g=virtualPng({idat:200*MiB-56});assert.equal(g.size,200*MiB+1);await assert.rejects(preflightLargePhoto(g,desktop),/200 MB/);assert.equal(g.reads.length,0);
});
test('mobile and desktop byte guard runs before any reads',async()=>{
 const f=virtualPng();await assert.rejects(preflightLargePhoto(f,mobile),/100 MB/);assert.equal(f.reads.length,0);
 const g=virtualPng({idat:201*MiB});await assert.rejects(preflightLargePhoto(g,desktop),/200 MB/);assert.equal(g.reads.length,0);
});
test('large PNG dimensions and invalid encoding rejected before payload',async()=>{
 for(const args of [{width:10000},{width:6000,height:6000},{width:0}])await assert.rejects(preflightLargePhoto(virtualPng(args),desktop),/26 megapixels/);
 await assert.rejects(preflightLargePhoto(virtualPng({depth:12}),desktop),/verified/);
});
test('animation, compressed metadata, nonterminal IEND and malformed lengths rejected',async()=>{
 for(const args of [{preamble:[['acTL',8]]},{preamble:[['iCCP',8]]},{preamble:[['zTXt',8]]},{preamble:[['tEXt',70000]]},{extra:1},{ending:'xxxx'}])await assert.rejects(preflightLargePhoto(virtualPng(args),desktop),/verified/);
 const f=virtualPng();f.size-=16;await assert.rejects(preflightLargePhoto(f,desktop),/verified/);
});
test('large unknown format rejected, not selected by extension',async()=>{
 const f={size:110*MiB,slice(){return{async arrayBuffer(){return new Uint8Array(33).buffer}}}};
 await assert.rejects(preflightLargePhoto(f,desktop),/Only static PNG/);
});
