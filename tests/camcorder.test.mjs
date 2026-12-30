import test from 'node:test';
import assert from 'node:assert/strict';
import {renderVhsPixels,renderCamcorderPixels,vhsProfile,vhsSize} from '../vhs.mjs';
import {photoSize} from '../photo.mjs';
import {videoSize} from '../video.mjs';
const w=96,h=72,keys=['camcorder','gym','night','grain','tape'];
function source(){
 const a=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4;
  const l=Math.round(x/(w-1)*245+4),mix=y<h/3?0:y<2*h/3?1:2;
  a[i]=l+(mix===1?22:0);a[i+1]=l+(mix===2?16:0);a[i+2]=l-(mix===1?17:0);a[i+3]=x<3?0:x<6?128:255;
 }
 return a;
}
function delta(a,b){let s=0,c=0;for(let i=0;i<a.length;i++)if(i%4!==3){s+=Math.abs(a[i]-b[i]);c++;}return s/c;}
test('profiles are recognized with exact legacy tape and no arbitrary fallback',()=>{
 const a=source();assert.equal(vhsProfile(true),'tape');assert.equal(vhsProfile(false),'off');assert.equal(vhsProfile('unknown'),'off');
 assert.deepEqual(renderCamcorderPixels(a,w,h,1,'tape'),renderVhsPixels(a,w,h,1));
 assert.deepEqual(renderCamcorderPixels(a,w,h,1,true),renderVhsPixels(a,w,h,1));
 assert.deepEqual(renderCamcorderPixels(a,w,h,1,'off'),a);
 assert.deepEqual(renderCamcorderPixels(a,w,h,1,'unknown'),a);
});
test('all new looks are deterministic, varied and retain source alpha',()=>{
 const a=source(),before=a.slice(),frames=keys.map(k=>renderCamcorderPixels(a,w,h,1,k));assert.deepEqual(a,before);
 for(let i=0;i<keys.length;i++){
  const out=frames[i];assert.deepEqual(out,renderCamcorderPixels(a,w,h,1,keys[i]));
  assert.notDeepEqual(out,renderCamcorderPixels(a,w,h,2,keys[i]));
  assert.ok(delta(out,a)>2,keys[i]);
  if(keys[i]!=='tape')for(let j=3;j<a.length;j+=4)assert.equal(out[j],a[j],keys[i]);
  for(let j=0;j<i;j++)assert.ok(delta(out,frames[j])>1.5,keys[i]+' '+keys[j]);
 }
});
test('clean camcorder has no fixed CRT line or switch stripe on uniform field',()=>{
 const a=new Uint8ClampedArray(w*h*4);for(let i=0;i<a.length;i+=4){a[i]=a[i+1]=a[i+2]=128;a[i+3]=255;}
 const r=renderCamcorderPixels(a,w,h,0,'camcorder');
 function rows(first,last){let s=0,n=0;for(let y=first;y<last;y++)for(let x=0;x<w;x++){s+=r[(y*w+x)*4];n++;}return s/n;}
 assert.ok(Math.abs(rows(h-4,h)-rows(h/2-2,h/2+2))<3);
 assert.ok(Math.abs(rows(0,4)-rows(h-4,h))<2);
 const blank=new Uint8ClampedArray(w*h*4);for(const k of keys)assert.deepEqual(renderCamcorderPixels(blank,w,h,0,k),blank);
});
test('four-by-three supported independently of profile and no forced crop',()=>{
 assert.deepEqual(photoSize({width:1920,height:1080},{aspect:'4:3',fit:'crop'}),{width:1440,height:1080});
 assert.deepEqual(photoSize({width:1920,height:1080},{vhs:'camcorder'}),{width:1920,height:1080});
 const v=videoSize({width:1920,height:1080},{aspect:'4:3',resolution:1080});assert.equal(v.width/v.height,4/3);
 assert.deepEqual(videoSize({width:1920,height:1080},{resolution:1080,vhs:'camcorder'}),videoSize({width:1920,height:1080},{resolution:1080,vhs:'off'}));
 assert.ok(vhsSize(8192,8192).width*vhsSize(8192,8192).height<=149760);
});
