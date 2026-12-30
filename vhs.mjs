// Original local VHS-style renderer. A bounded analog-signal canvas is shared by both media pipelines.
// Tape artifacts are stable per photo and per source timestamp, with no clock/random/UI dependence.
const W_LIMIT=416,H_LIMIT=360;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function vhsSize(width,height){
 const w=Math.max(1,Math.floor(width)),h=Math.max(1,Math.floor(height));
 const s=Math.min(1,W_LIMIT/w,H_LIMIT/h);
 return {width:Math.max(1,Math.round(w*s)),height:Math.max(1,Math.round(h*s))};
}
export function vhsFrameSeed(time=0){return Number.isFinite(time)?Math.max(0,Math.floor(time*24+.000001))>>>0:0;}
function hash(n){n=Math.imul(n^(n>>>16),0x21f0aaad);n=Math.imul(n^(n>>>15),0x735a2d97);return (n^(n>>>15))>>>0;}
function luma(a,i){return .299*a[i]+.587*a[i+1]+.114*a[i+2];}
// Chroma comes from a horizontally broadened, shifted sample; luma stays more detailed.
export function renderVhsPixels(input,width,height,time=0){
 if(!(width>0&&height>0&&width<=W_LIMIT&&height<=H_LIMIT&&input.length===width*height*4))throw new Error('VHS signal dimensions unavailable.');
 const out=new Uint8ClampedArray(input.length),frame=vhsFrameSeed(time),phase=frame*.37;
 const chromaOffset=Math.max(1,Math.round(width/175));
 const bottom=Math.max(1,Math.round(height*.035));
 let rng=hash(0xaad801+frame*9973)||1;
 for(let y=0;y<height;y++){
  const row=y*width*4,head=y>=height-bottom,field=(y&1)?-.8:0;
  const lineHash=hash(y+Math.imul(frame+1,0x9e3779b1));
  const jitter=Math.round(.65*Math.sin(y*.15+phase)+(head?(lineHash%7-3):0));
  const tear=head?1.4+Math.sin(y*.72+phase)*1.3:0;
  const dropout=(lineHash%103===0),dropStart=(lineHash>>>8)%width,dropLen=Math.max(2,Math.round(width*.045));
  for(let x=0;x<width;x++){
   // Clamp rather than wrap; no seams or invented pixels outside the image.
   const sx=clamp(x+jitter,0,width-1),i=row+sx*4,o=row+x*4;
   const a=input[i+3];out[o+3]=a;if(!a)continue;
   let left=row+Math.max(0,sx-1)*4,right=row+Math.min(width-1,sx+1)*4;
   if(!input[left+3])left=i;if(!input[right+3])right=i;
   const Y=luma(input,i),soft=.68*Y+.16*(luma(input,left)+luma(input,right));
   let c1=row+clamp(sx-chromaOffset*2,0,width-1)*4,c2=row+clamp(sx-chromaOffset,0,width-1)*4,c3=row+clamp(sx+chromaOffset,0,width-1)*4;
   if(!input[c1+3])c1=i;if(!input[c2+3])c2=i;if(!input[c3+3])c3=i;
   // An intentionally softer chroma channel evokes color-under tape rather than huge RGB split.
   const y1=luma(input,c1),y2=luma(input,c2),y3=luma(input,c3);
   const U=.79*(.27*(input[c1+2]-y1)+.53*(input[c2+2]-y2)+.20*(input[c3+2]-y3));
   const V=.83*(.27*(input[c1]-y1)+.53*(input[c2]-y2)+.20*(input[c3]-y3));
   rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;
   const grain=((rng>>>0)&255)/255-.5;
   // Mild raised blacks, soft whites, visible fine tape hiss and restrained sync disturbances.
   let l=soft*.91+11+field*2.3+grain*(head?31:13)+tear*3;
   if(dropout&&x>=dropStart&&x<dropStart+dropLen)l+=31;
   const R=l+V+1.7,B=l+U-1.5,G=(l-.299*R-.114*B)/.587;
   out[o]=R;out[o+1]=G;out[o+2]=B;
  }
 }
 return out;
}

// The clean camcorder looks intentionally omit CRT scanlines, timestamps
// and tape tracking. All values are local, deterministic and source-relative.
const CAMCORDER_PROFILES=Object.freeze({
 camcorder:Object.freeze({soft:.21,sat:.79,black:5,gain:1.06,contrast:.95,shade:2,warm:2,noise:6,chroma:1.3,vignette:.018}),
 gym:Object.freeze({soft:.16,sat:.88,black:2,gain:1.025,contrast:1.09,shade:0,warm:7,noise:5,chroma:.8,vignette:.035}),
 night:Object.freeze({soft:.29,sat:.76,black:4,gain:.93,contrast:1.04,shade:1,warm:10,noise:12,chroma:1.4,vignette:.08}),
 grain:Object.freeze({soft:.27,sat:.70,black:4,gain:.91,contrast:1.08,shade:2,warm:8,noise:27,chroma:1.7,vignette:.15})
});
export function vhsProfile(value){
 if(value===true||value==='tape')return 'tape';
 return typeof value==='string'&&Object.hasOwn(CAMCORDER_PROFILES,value)?value:'off';
}
export function renderCamcorderPixels(input,width,height,time=0,profile='camcorder'){
 if(!(width>0&&height>0&&Number.isInteger(width)&&Number.isInteger(height)&&width<=W_LIMIT&&height<=H_LIMIT&&input.length===width*height*4))throw new Error('Camcorder signal dimensions unavailable.');
 const key=vhsProfile(profile);if(key==='off')return new Uint8ClampedArray(input);if(key==='tape')return renderVhsPixels(input,width,height,time);
 const p=CAMCORDER_PROFILES[key],out=new Uint8ClampedArray(input.length),frame=vhsFrameSeed(time);
 let rng=hash(0xbad81+Math.imul(frame+1,9973))||1;
 const offset=Math.max(1,Math.round(width/210*p.chroma));
 for(let y=0;y<height;y++){
  const row=y*width*4,ny=2*(y+.5)/height-1;
  for(let x=0;x<width;x++){
   const i=row+x*4,alpha=input[i+3];out[i+3]=alpha;
   if(!alpha)continue;
   let left=row+Math.max(0,x-1)*4,right=row+Math.min(width-1,x+1)*4;
   let cl=row+Math.max(0,x-offset)*4,cr=row+Math.min(width-1,x+offset)*4;
   if(!input[left+3])left=i;if(!input[right+3])right=i;if(!input[cl+3])cl=i;if(!input[cr+3])cr=i;
   const l0=luma(input,i),ll=luma(input,left),lr=luma(input,right),lc=luma(input,cl),rc=luma(input,cr);
   const soft=(1-p.soft)*l0+p.soft*.5*(ll+lr);
   const u=p.sat*(.64*(input[i+2]-l0)+.18*(input[cl+2]-lc)+.18*(input[cr+2]-rc));
   const v=p.sat*(.64*(input[i]-l0)+.18*(input[cl]-lc)+.18*(input[cr]-rc));
   rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;
   const random=((rng>>>0)&1023)/1023-.5;
   const n=soft/255,shadow=1-clamp(n,0,1),highlight=clamp((n-.65)/.35,0,1);
   // Smooth exposure rolloff: soft bright whites and shadow-dependent sensor grain.
   let lum=(soft-128)*p.contrast+128;
   lum=lum*p.gain+p.black+(p.gain>1?5*highlight:0)+random*p.noise*(.55+.65*shadow);
   const nx=2*(x+.5)/width-1;
   lum*=1-p.vignette*clamp((nx*nx+ny*ny)*.5,0,1);
   const warmth=p.warm*(.40+.60*n),green=p.shade*shadow;
   const r=lum+v+warmth-green*.35,b=lum+u-warmth-green*.5;
   out[i]=r;out[i+2]=b;out[i+1]=(lum-.299*r-.114*b)/.587+green;
  }
 }
 return out;
}

let scratch;
export function applyVhs(canvas,time=0,profile=true){
 const key=vhsProfile(profile);if(key==="off")return;
 const w=canvas.width,h=canvas.height;if(!w||!h)return;
 const d=vhsSize(w,h);
 if(!scratch)scratch=canvas.ownerDocument?.createElement('canvas')||globalThis.document?.createElement('canvas')||new OffscreenCanvas(d.width,d.height);
 if(scratch.width!==d.width||scratch.height!==d.height){scratch.width=d.width;scratch.height=d.height;}
 const sctx=scratch.getContext('2d',{willReadFrequently:true}),ctx=canvas.getContext('2d');
 if(!sctx||!ctx)throw new Error('This browser could not render the VHS effect.');
 sctx.setTransform(1,0,0,1,0,0);sctx.clearRect(0,0,d.width,d.height);sctx.imageSmoothingEnabled=true;sctx.imageSmoothingQuality='medium';sctx.drawImage(canvas,0,0,d.width,d.height);
 const signal=sctx.getImageData(0,0,d.width,d.height);
 signal.data.set(key==="tape"?renderVhsPixels(signal.data,d.width,d.height,time):renderCamcorderPixels(signal.data,d.width,d.height,time,key));sctx.putImageData(signal,0,0);
 ctx.save();try{ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';if(typeof ctx.filter==='string')ctx.filter='none';ctx.clearRect(0,0,w,h);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';ctx.drawImage(scratch,0,0,w,h);}finally{ctx.restore();}
}
