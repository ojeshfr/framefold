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
let scratch;
export function applyVhs(canvas,time=0){
 const w=canvas.width,h=canvas.height;if(!w||!h)return;
 const d=vhsSize(w,h);
 if(!scratch)scratch=canvas.ownerDocument?.createElement('canvas')||globalThis.document?.createElement('canvas')||new OffscreenCanvas(d.width,d.height);
 if(scratch.width!==d.width||scratch.height!==d.height){scratch.width=d.width;scratch.height=d.height;}
 const sctx=scratch.getContext('2d',{willReadFrequently:true}),ctx=canvas.getContext('2d');
 if(!sctx||!ctx)throw new Error('This browser could not render the VHS effect.');
 sctx.setTransform(1,0,0,1,0,0);sctx.clearRect(0,0,d.width,d.height);sctx.imageSmoothingEnabled=true;sctx.imageSmoothingQuality='medium';sctx.drawImage(canvas,0,0,d.width,d.height);
 const signal=sctx.getImageData(0,0,d.width,d.height);
 signal.data.set(renderVhsPixels(signal.data,d.width,d.height,time));sctx.putImageData(signal,0,0);
 ctx.save();try{ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';if(typeof ctx.filter==='string')ctx.filter='none';ctx.clearRect(0,0,w,h);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';ctx.drawImage(scratch,0,0,w,h);}finally{ctx.restore();}
}
