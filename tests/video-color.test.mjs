import test from 'node:test';
import assert from 'node:assert/strict';
import {videoColor,videoColorFilter,adjustVideoPixels} from '../video.mjs';
test('neutral video color has no native filter and preserves RGBA',()=>{
 const c=videoColor({});assert.equal(videoColorFilter(c),'none');
 const p=new Uint8ClampedArray([40,80,160,17,255,0,120,255]),original=p.slice();
 assert.deepEqual(adjustVideoPixels(p,c,false),original);
});
test('video color controls clamp and form a composited filter in correct order',()=>{
 const c=videoColor({brightness:200,contrast:0,saturation:300,warmth:150,exposure:9});
 assert.deepEqual(c,{brightness:1.75,contrast:.25,saturation:2,warmth:1,exposure:2});
 assert.equal(videoColorFilter(c),'brightness(1.75) contrast(0.25) saturate(2) brightness(4)');
 assert.equal(videoColorFilter(c,false),'brightness(1.75) contrast(0.25) saturate(2)');
});
test('no-native-filter fallback desaturates, preserves alpha, and warmth works in both directions',()=>{
 const src=new Uint8ClampedArray([50,100,150,100]);
 const mono=adjustVideoPixels(src.slice(),videoColor({saturation:0}),false);
 assert.equal(mono[0],mono[1]);assert.equal(mono[1],mono[2]);assert.equal(mono[3],100);
 const hot=adjustVideoPixels(src.slice(),videoColor({warmth:70}),true);
 const cold=adjustVideoPixels(src.slice(),videoColor({warmth:-70}),true);
 assert.ok(hot[0]>src[0]&&hot[2]<src[2]);assert.ok(cold[0]<src[0]&&cold[2]>src[2]);
 assert.equal(hot[3],100);assert.equal(cold[3],100);
});
