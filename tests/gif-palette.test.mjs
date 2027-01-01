import test from 'node:test';
import assert from 'node:assert/strict';
import {gifHeader, gifFrame} from '../gif-worker.mjs';

// Decode the fixed-width codes emitted by the GIF encoder independently.
function decodeIndices(frame){
 const data=Buffer.concat(frame.slice(3,-1).filter((_,i)=>i%2===0).map(Buffer.from));
 let acc=0,bits=0,prev=null,next=258;
 const dict=new Map(),out=[];
 const entry=code=>code<256?[code]:dict.get(code);
 for(const byte of data){
  acc|=byte<<bits;bits+=8;
  while(bits>=9){
   const code=acc&511;acc>>>=9;bits-=9;
   if(code===256){dict.clear();next=258;prev=null;continue}
   if(code===257)return out;
   const current=entry(code)??(code===next&&prev?[...prev,prev[0]]:null);
   assert.ok(current,'valid LZW code');
   out.push(...current);
   if(prev)dict.set(next++,[...prev,current[0]]);
   prev=current;
  }
 }
 assert.fail('missing end code');
}

test('decoded GIF colors choose the nearest actual fixed palette entries',()=>{
 const w=256,h=4,rgba=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  rgba.set([y===0||y===3?x:0,y===1||y===3?x:0,y===2||y===3?x:0,255],(y*w+x)*4);
 }
 const palette=gifHeader(w,h)[2],frame=gifFrame(w,h,rgba,4);
 const indices=decodeIndices(frame);
 assert.equal(indices.length,w*h);
 assert.equal(frame[0][4],4);
 const levels=[7,7,3].map(n=>Array.from({length:n+1},(_,k)=>Math.round(k*255/n)));
 const max=[0,0,0];
 for(let i=0;i<indices.length;i++)for(let c=0;c<3;c++){
  const v=rgba[i*4+c],got=palette[indices[i]*3+c];
  const err=Math.abs(v-got);
  assert.equal(err,Math.min(...levels[c].map(n=>Math.abs(n-v))));
  max[c]=Math.max(max[c],err);
 }
 assert.deepEqual(max,[18,18,42]);
});
