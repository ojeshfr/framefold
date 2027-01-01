// Original, dependency-free GIF89a worker. Fixed 3-3-2 RGB palette; 9-bit
// LZW with periodic dictionary reset avoids width-boundary ambiguity.
const bytes=(...v)=>Uint8Array.from(v);
const word=n=>[n&255,n>>>8&255];
const ascii=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
const buildNearestLut=(steps,shift)=>{
 const levels=Array.from({length:steps},(_,k)=>Math.round(k*255/(steps-1)));
 const lut=new Uint8Array(256);
 for(let v=0,k=0;v<256;v++){
  while(k+1<steps&&Math.abs(v-levels[k+1])<Math.abs(v-levels[k]))k++;
  lut[v]=k<<shift;
 }
 return lut;
};
const R_LUT=buildNearestLut(8,5),G_LUT=buildNearestLut(8,2),B_LUT=buildNearestLut(4,0);
function validateDimensions(w,h){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>1920||h>1920)throw new Error('Invalid GIF dimensions.');
}
export function gifHeader(w,h){
 validateDimensions(w,h);
 const pal=new Uint8Array(256*3);
 for(let i=0;i<256;i++){
  pal[i*3]=Math.round(((i>>5)&7)*255/7);
  pal[i*3+1]=Math.round(((i>>2)&7)*255/7);
  pal[i*3+2]=Math.round((i&3)*255/3);
 }
 return [ascii('GIF89a'),bytes(...word(w),...word(h),0xf7,0,0),pal,
  bytes(0x21,0xff,11),ascii('NETSCAPE2.0'),bytes(3,1,0,0,0)];
}
export function gifFrame(w,h,rgba,delay=4){
 validateDimensions(w,h);
 if(rgba.length!==w*h*4)throw new Error('GIF frame dimensions differ from their pixel buffer.');
 const count=w*h,out=new Uint8Array(Math.ceil((count+Math.ceil(count/200)+4)*9/8)+4);
 let off=0,bits=0,acc=0;
 const emit=code=>{acc|=code<<bits;bits+=9;while(bits>=8){out[off++]=acc&255;acc>>>=8;bits-=8}};
 const index=i=>R_LUT[rgba[i*4]]|G_LUT[rgba[i*4+1]]|B_LUT[rgba[i*4+2]];
 const dict=new Map();let next=258,prefix=index(0);emit(256);
 for(let i=1;i<count;i++){
  const suffix=index(i),key=prefix*256+suffix,found=dict.get(key);
  if(found!==undefined){prefix=found;continue}
  emit(prefix);
  if(next<500){dict.set(key,next++);}
  else {emit(256);dict.clear();next=258;}
  prefix=suffix;
 }
 emit(prefix);emit(257);if(bits)out[off++]=acc&255;
 const parts=[bytes(0x21,0xf9,4,4,...word(Math.max(2,Math.min(65535,Math.round(delay)))),0,0),
  bytes(0x2c,0,0,0,0,...word(w),...word(h),0,8)];
 for(let k=0;k<off;k+=255){const n=Math.min(255,off-k);parts.push(bytes(n),out.subarray(k,k+n))}
 parts.push(bytes(0));return parts;
}
let width=0,height=0,parts=[],length=0;
function add(incoming){for(const p of incoming){parts.push(p);length+=p.byteLength}if(length>200*1024*1024)throw new Error('GIF reached the 200 MB memory limit; use a shorter clip.');}
if(typeof self!=='undefined'&&typeof self.postMessage==='function'){
 self.onmessage=({data})=>{
  try{
   if(data.type==='start'){width=data.width;height=data.height;parts=[];length=0;add(gifHeader(width,height));self.postMessage({ok:true});}
   else if(data.type==='frame'){if(!width)throw new Error('GIF encoding has not started.');add(gifFrame(width,height,new Uint8Array(data.buffer),data.delay));self.postMessage({ok:true});}
   else if(data.type==='finish'){add([bytes(0x3b)]);const result=new Uint8Array(length);let at=0;for(const p of parts){result.set(p,at);at+=p.byteLength;}parts=[];length=0;width=height=0;self.postMessage({buffer:result.buffer},[result.buffer]);}
   else throw new Error('Unknown GIF worker operation.');
  }catch(e){self.postMessage({error:e.message||'GIF encoding error'});}
 };
}

