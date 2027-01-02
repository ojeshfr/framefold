import {applyVhs} from './vhs.mjs?v=2';
const RATIOS = Object.freeze({'1:1':1,'9:16':9/16,'4:5':4/5,'16:9':16/9,'3:2':3/2,'4:3':4/3});
const MIME = Object.freeze({png:'image/png',jpeg:'image/jpeg',webp:'image/webp'});
const MAX_AREA = 16 * 1024 * 1024;
const MAX_EDGE = 8192;
const clamp = (v,min,max) => Math.min(max,Math.max(min,v));
const number = (v,fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;

function dimensions(image,settings={}) {
  const w = number(image?.naturalWidth || image?.videoWidth || image?.width,0);
  const h = number(image?.naturalHeight || image?.videoHeight || image?.height,0);
  if (!(w > 0 && h > 0)) throw new Error('Choose a readable photo first.');
  const rotation = ((Math.round(number(settings.rotation,0)/90)*90)%360+360)%360;
  return {w,h,rotation,ow:rotation%180 ? h:w,oh:rotation%180 ? w:h};
}

export function photoSize(image,settings={}) {
  const {ow,oh} = dimensions(image,settings);
  const ratio = RATIOS[settings.aspect] || ow/oh;
  let width,height;
  if (settings.fit === 'crop' || !settings.fit) {
    width = Math.min(ow,oh*ratio);
    height = width/ratio;
  } else {
    const long = Math.max(ow,oh);
    width = ratio >= 1 ? long:long*ratio;
    height = width/ratio;
  }
  if (settings.resolution && settings.resolution !== 'full') {
    const long = Number(settings.resolution);
    if (Number.isFinite(long) && long > 0) {
      const scale = long/Math.max(width,height);
      width *= scale; height *= scale;
    }
  }
  const scale = Math.min(1,MAX_EDGE/Math.max(width,height),Math.sqrt(MAX_AREA/(width*height)));
  return {width:Math.max(1,Math.floor(width*scale+.000001)),height:Math.max(1,Math.floor(height*scale+.000001))};
}

function geometry(image,settings,canvas) {
  const d = dimensions(image,settings);
  const {ow,oh} = d;
  const x = canvas.width/ow, y = canvas.height/oh;
  const fit = settings.fit || 'crop';
  const small = Math.min(x,y);
  const large = Math.max(x,y);
  let sx,sy;
  if (fit === 'stretch') {
    const fraction = clamp(number(settings.stretch,100),0,100)/100;
    sx = small+(x-small)*fraction;
    sy = small+(y-small)*fraction;
  } else if (fit === 'contain') {sx=sy=small;}
  else {sx=sy=large;}
  return {...d,sx,sy};
}

function colorOptions(settings) {
  let exposure=number(settings.exposure,0);
  if (Math.abs(exposure)>2) exposure/=50;
  return {
    brightness:clamp(number(settings.brightness,100),0,300)/100,
    contrast:clamp(number(settings.contrast,100),0,300)/100,
    saturation:clamp(number(settings.saturation,100),0,300)/100,
    warmth:clamp(number(settings.warmth,0),-100,100)/100,
    exposure:clamp(exposure,-3,3),
    sepia:clamp(number(settings.sepia,0),0,100)/100,
    blur:clamp(number(settings.blur,0),0,30),
    vignette:clamp(number(settings.vignette,0),0,100)/100
  };
}

function pixelAdjust(ctx,w,h,c,hasFilter) {
  const adjust = c.exposure!==0 || c.warmth!==0 || c.vignette!==0 ||
    (!hasFilter && (c.brightness!==1 || c.contrast!==1 || c.saturation!==1 || c.sepia!==0));
  if (!adjust) return;
  const pixels = ctx.getImageData(0,0,w,h);
  const p = pixels.data;
  const exposure = Math.pow(2,c.exposure);
  const warmth = c.warmth;
  const vx= Math.max(1,w/2), vy=Math.max(1,h/2);
  // Coefficients match the browser saturate/sepia matrices, with exposure measured in stops.
  for (let y=0,i=0;y<h;y++) {
    for (let x=0;x<w;x++,i+=4) {
      let r=p[i],g=p[i+1],b=p[i+2];
      if (!hasFilter) {
        r=clamp(r*c.brightness,0,255);
        g=clamp(g*c.brightness,0,255);
        b=clamp(b*c.brightness,0,255);
        r=clamp((r-127.5)*c.contrast+127.5,0,255);
        g=clamp((g-127.5)*c.contrast+127.5,0,255);
        b=clamp((b-127.5)*c.contrast+127.5,0,255);
        const lum=.213*r+.715*g+.072*b;
        r=clamp(lum+(r-lum)*c.saturation,0,255);
        g=clamp(lum+(g-lum)*c.saturation,0,255);
        b=clamp(lum+(b-lum)*c.saturation,0,255);
        if(c.sepia) {
          let sr=.393*r+.769*g+.189*b,sg=.349*r+.686*g+.168*b,sb=.272*r+.534*g+.131*b;
          r=clamp(r+(sr-r)*c.sepia,0,255);g=clamp(g+(sg-g)*c.sepia,0,255);b=clamp(b+(sb-b)*c.sepia,0,255);
        }
      }
      let gain=exposure;
      if(c.vignette) {
        const dx=(x+.5-vx)/vx,dy=(y+.5-vy)/vy;
        const t=clamp((Math.sqrt(dx*dx+dy*dy)-.3)/1.1,0,1);
        gain*=1-c.vignette*.82*t*t*(3-2*t);
      }
      p[i]=(r*(1+.21*warmth)+8*warmth)*gain;
      p[i+1]=(g*(1+.035*warmth))*gain;
      p[i+2]=(b*(1-.25*warmth)-8*warmth)*gain;
    }
  }
  ctx.putImageData(pixels,0,0);
}

// Separable box blur, bounded scratch memory and O(pixels) time. Used only where Canvas filters are absent.
function fallbackBlur(ctx,w,h,amount) {
  const radius=Math.max(1,Math.round(amount*1.4));
  const img=ctx.getImageData(0,0,w,h);
  const d=img.data,scratch=new Uint8ClampedArray(Math.max(w,h)*4);
  const pass=(length,lines,stride,offset)=>{
    for(let n=0;n<lines;n++){
      const base=n*offset;
      for(let i=0;i<length;i++){
        const index=base+i*stride;
        scratch[i*4]=d[index];scratch[i*4+1]=d[index+1];scratch[i*4+2]=d[index+2];scratch[i*4+3]=d[index+3];
      }
      const sum=[0,0,0,0],size=2*radius+1;
      for(let j=-radius;j<=radius;j++){
        const k=clamp(j,0,length-1)*4;
        for(let c=0;c<4;c++)sum[c]+=scratch[k+c];
      }
      for(let i=0;i<length;i++){
        const index=base+i*stride;
        for(let c=0;c<4;c++)d[index+c]=sum[c]/size;
        const leaving=clamp(i-radius,0,length-1)*4;
        const entering=clamp(i+radius+1,0,length-1)*4;
        for(let c=0;c<4;c++)sum[c]+=scratch[entering+c]-scratch[leaving+c];
      }
    }
  };
  pass(w,h,4,w*4);
  pass(h,w,w*4,4);
  ctx.putImageData(img,0,0);
}

// Blur is measured in output pixels, so a downscaled preview needs proportionally less of it.
export function previewPhotoSettings(settings,previewWidth,outputWidth) {
  return {...settings,blur:number(settings.blur,0)*previewWidth/outputWidth};
}

// Two separately sampled color profiles, from the outer cream edge inward.
// The final three samples feather the dark fringe into the underlying photo.
const BLUE_EDGE_TOP = [
  [247,240,214],[245,241,216],[242,242,218],[223,244,218],[201,241,215],
  [174,240,217],[146,237,222],[118,222,223],[87,195,221],[59,164,218],
  [37,137,209],[26,107,192],[15,78,170],[12,49,146],[4,20,114],
  [0,4,83],[3,3,58],[3,2,33],[2,1,17],[3,1,4],[3,1,3]
];
const BLUE_EDGE_BOTTOM = [
  [247,240,212],[245,240,215],[233,239,217],[212,237,216],[186,236,211],
  [161,236,211],[133,229,216],[99,207,213],[66,182,204],[43,155,207],
  [21,129,201],[5,101,189],[0,75,166],[1,46,141],[1,19,121],
  [0,4,94],[2,2,72],[3,1,49],[1,0,32],[0,1,12],[2,2,1]
];
const EDGE_SPAN = 24;
function edgePaint(ctx,y0,y1,profile) {
  const gradient=ctx.createLinearGradient(0,y0,0,y1);
  for(let i=0;i<profile.length;i++) {
    gradient.addColorStop(i/(EDGE_SPAN-1),'rgb('+profile[i].join(',')+')');
  }
  const tail=profile.at(-1).join(',');
  for(const [i,alpha] of [[21,.68],[22,.32],[23,0]]) gradient.addColorStop(i/(EDGE_SPAN-1),'rgba('+tail+','+alpha+')');
  return gradient;
}
export function drawFilmEdges(ctx,w,h,style) {
  if(style!=='blue'||w<2||h<8)return;
  const depth=Math.min(Math.floor(h/2),Math.max(2,Math.round(Math.min(w,h)*EDGE_SPAN/709)));
  ctx.save();
  try {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha=1;
    ctx.globalCompositeOperation='source-over';
    const top=edgePaint(ctx,.5,depth-.5,BLUE_EDGE_TOP);
    const bottom=edgePaint(ctx,h-.5,h-depth+.5,BLUE_EDGE_BOTTOM);
    ctx.fillStyle=top;ctx.fillRect(0,0,w,depth);
    ctx.fillStyle=bottom;ctx.fillRect(0,h-depth,w,depth);
  } finally {ctx.restore();}
}

export function drawPhoto(canvas,image,settings={}) {
  if (!canvas?.getContext) throw new Error('Photo preview canvas is unavailable.');
  if (!canvas.width || !canvas.height) {
    const size=photoSize(image,settings);canvas.width=size.width;canvas.height=size.height;
  }
  const w=canvas.width,h=canvas.height;
  if (w>MAX_EDGE || h>MAX_EDGE || w*h>MAX_AREA) throw new Error('Photo exceeds the browser-safe render size. Reduce resolution.');
  const d=geometry(image,settings,canvas);
  const c=colorOptions(settings);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx) throw new Error('This browser could not create a photo canvas.');
  ctx.save();
  try {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha=1;
    ctx.globalCompositeOperation='source-over';
    if(typeof ctx.filter==='string')ctx.filter='none';
    ctx.clearRect(0,0,w,h);
    if(settings.background!==null && settings.background!=='transparent') {
      ctx.fillStyle = typeof settings.background==='string' ? settings.background:'#111111';
      ctx.fillRect(0,0,w,h);
    }
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    // For orientation: output-space mirror, then scale bounding box, then rotate the source.
    ctx.translate(w/2,h/2);
    ctx.scale((settings.mirror?-1:1)*d.sx,d.sy);
    ctx.rotate(d.rotation*Math.PI/180);
    const filter='brightness('+c.brightness+') contrast('+c.contrast+') saturate('+c.saturation+') sepia('+c.sepia+') blur('+c.blur+'px)';
    let hasFilter=false;
    if (typeof ctx.filter==='string') {
      ctx.filter=filter;
      hasFilter=ctx.filter!=='none' && typeof ctx.filter==='string';
    }
    ctx.drawImage(image,-d.w/2,-d.h/2,d.w,d.h);
    ctx.setTransform(1,0,0,1,0,0);
    if(typeof ctx.filter==='string')ctx.filter='none';
    if(!hasFilter && c.blur>0)fallbackBlur(ctx,w,h,c.blur);
    pixelAdjust(ctx,w,h,c,hasFilter);
    applyGlitch(ctx,canvas,settings);
    if(settings.vhs)applyVhs(canvas,0,settings.vhs);
    drawFilmEdges(ctx,w,h,settings.filmEdges);
  } finally {
    ctx.restore();
  }
  return {width:w,height:h};
}
function canvasBlob(canvas,mime,quality) {
  return new Promise((resolve,reject)=>{
    try {
      canvas.toBlob(blob=>{
        if(!blob) {reject(new Error('The browser could not export this image. Try a smaller resolution.'));return;}
        if(blob.type!==mime) {reject(new Error('This browser does not support '+mime.split('/')[1].toUpperCase()+' export. Choose PNG or JPEG.'));return;}
        resolve(blob);
      },mime,quality);
    } catch(error) {reject(error);}
  });
}
export async function exportPhoto(image,settings={}) {
  const size=photoSize(image,settings);
  const canvas=document.createElement('canvas');
  try {
    canvas.width=size.width;canvas.height=size.height;
    const format=String(settings.format||'png').toLowerCase().replace(/^jpg$/,'jpeg');
    if(!MIME[format])throw new Error('Choose PNG, JPEG or WebP.');
    drawPhoto(canvas,image,{...settings,background:format==='jpeg' && (settings.background===null || settings.background==='transparent')?'#ffffff':settings.background});
    if(format==='jpeg') {
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx) throw new Error('This browser could not create a photo canvas.');
      ctx.save();
      try {
        ctx.setTransform(1,0,0,1,0,0);
        ctx.globalAlpha=1;
        ctx.globalCompositeOperation='destination-over';
        if(typeof ctx.filter==='string') ctx.filter='none';
        ctx.shadowColor='rgba(0,0,0,0)';
        ctx.fillStyle='#ffffff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      } finally { ctx.restore(); }
    }
    const blob=await canvasBlob(canvas,MIME[format],clamp(number(settings.quality,.92),.01,1));
    return {blob,filename:'framefold-photo-'+size.width+'x'+size.height+'.'+(format==='jpeg'?'jpg':format),...size};
  } finally {canvas.width=1;canvas.height=1;}
}

function seeded(seed) {
  return () => { seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
}
function ridge(ctx,points,base,fill) {
  ctx.beginPath();ctx.moveTo(points[0][0],base);
  points.forEach(([x,y])=>ctx.lineTo(x,y));ctx.lineTo(points.at(-1)[0],base);ctx.closePath();
  ctx.fillStyle=fill;ctx.fill();
}
function grad(ctx,x,y,x2,y2,stops){const g=ctx.createLinearGradient(x,y,x2,y2);for(const [p,c] of stops)g.addColorStop(p,c);return g;}

// An original, deterministic landscape: soft dawn, layered coastal ridges, tidal water and film grain.
export async function samplePhoto() {
  const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=1000;
  const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw new Error('Canvas is unavailable.');
  const rand=seeded(72841);
  ctx.fillStyle=grad(ctx,0,0,0,h*.78,[[0,'#829ba5'],[.44,'#c3c5b6'],[.72,'#e1c1a2'],[1,'#9caaa6']]);ctx.fillRect(0,0,w,h);
  const glow=ctx.createRadialGradient(1130,310,20,1130,310,415);
  glow.addColorStop(0,'rgba(255,231,181,.64)');glow.addColorStop(.45,'rgba(249,216,171,.20)');glow.addColorStop(1,'rgba(249,216,171,0)');ctx.fillStyle=glow;ctx.fillRect(650,0,950,750);
  ctx.beginPath();ctx.arc(1130,309,49,0,Math.PI*2);ctx.fillStyle='#ffe6be';ctx.fill();
  // A flowing sequence of misted peaks; each layer is intentionally softer as distance increases.
  const distant=[[0,474],[130,433],[216,450],[315,391],[395,422],[473,332],[520,355],[580,327],[655,397],[723,430],[772,380],[832,403],[944,455],[1049,418],[1113,440],[1214,390],[1329,447],[1426,421],[1600,470]];
  ridge(ctx,distant,705,grad(ctx,0,330,0,705,[[0,'#8e9a96'],[1,'#bdafa0']]));
  const mid=[[0,372],[75,338],[157,261],[237,312],[286,287],[359,389],[430,414],[520,472],[586,457],[634,508],[714,520],[778,473],[870,513],[982,519],[1055,486],[1132,522],[1276,497],[1403,530],[1600,520]];
  ridge(ctx,mid,720,grad(ctx,0,260,0,730,[[0,'#627c7b'],[.7,'#829793'],[1,'#a6a89e']]));
  const nearer=[[0,300],[74,333],[152,395],[205,391],[272,467],[336,484],[404,539],[492,566],[570,596],[706,593],[818,616],[884,635],[0,635]];
  ridge(ctx,nearer,730,grad(ctx,0,290,0,740,[[0,'#36585a'],[1,'#758a80']]));
  ctx.fillStyle=grad(ctx,0,600,0,h,[[0,'#909e92'],[.15,'#7d918b'],[.57,'#496d70'],[1,'#183e44']]);ctx.fillRect(0,630,w,h-630);
  for(let j=0;j<1250;j++){
    let y=630+rand()*370;const perspective=(y-630)/370;
    let x=rand()*w, len=(4+rand()*50)*(.15+perspective*1.8);
    if(Math.abs(x-1130)<20+perspective*240 && rand()>.55)ctx.strokeStyle='rgba(239,202,160,'+(0.07+rand()*.22)+')';
    else ctx.strokeStyle=rand()>.45?'rgba(194,211,192,'+(0.03+rand()*.15)+')':'rgba(13,55,62,'+(0.04+rand()*.13)+')';
    ctx.lineWidth=.45+perspective*1.6;
    ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+len*.5,y-.7,x+len,y);ctx.stroke();
  }
  ridge(ctx,[[0,742],[58,733],[143,751],[205,775],[283,790],[354,832],[463,870],[512,901],[600,934],[688,974],[755,1000],[0,1000]],1000,grad(ctx,0,750,0,1000,[[0,'#25463f'],[1,'#112624']]));
  ridge(ctx,[[1110,1000],[1180,941],[1275,916],[1320,872],[1404,872],[1472,825],[1540,830],[1600,815]],1000,grad(ctx,0,830,0,1000,[[0,'#344f43'],[1,'#122a28']]));
  for(let i=0;i<250;i++){
    const x=rand()*490; const y=830+x*.27+rand()*78;const len=16+rand()*49;
    ctx.strokeStyle=rand()>.5?'rgba(118,146,112,.25)':'rgba(9,32,26,.55)';ctx.lineWidth=.6+rand()*1.4;
    ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x-6,y-len*.6,x+(rand()-.5)*32,y-len);ctx.stroke();
  }
  const v=ctx.createRadialGradient(w*.55,380,300,w*.55,380,950);
  v.addColorStop(0,'rgba(12,23,23,0)');v.addColorStop(1,'rgba(12,23,23,.22)');ctx.fillStyle=v;ctx.fillRect(0,0,w,h);
  const texture=ctx.getImageData(0,0,w,h),p=texture.data;
  for(let i=0;i<p.length;i+=4){const n=(rand()-.5)*11;p[i]+=n;p[i+1]+=n;p[i+2]+=n;}
  ctx.putImageData(texture,0,0);
  function decodeSample(url,release=null){
    return new Promise((resolve,reject)=>{
      const image=new Image();
      let done=false;
      const timer=setTimeout(()=>finish(new Error('Sample decoding timed out.')),6000);
      function finish(err){
        if(done)return;done=true;clearTimeout(timer);image.onload=null;image.onerror=null;
        if(err){if(release)release();reject(err);}
        else{
          if(release)image.dispose=release;
          resolve(image);
        }
      }
      image.onload=()=>finish();
      image.onerror=()=>finish(new Error('The sample could not be decoded.'));
      image.src=url;
      if(image.complete&&image.naturalWidth>0)finish();
    });
  }
  try{
    const data=canvas.toDataURL('image/png');
    if(data==='data:,')throw new Error('Sample encoding failed.');
    return await decodeSample(data);
  }catch{
    const blob=await canvasBlob(canvas,'image/png',1);
    const url=URL.createObjectURL(blob);
    return decodeSample(url,()=>URL.revokeObjectURL(url));
  }
}



export const GLITCH_STYLES=Object.freeze([
  {id:'acid-chrome',name:'Acid Chrome',palette:[[8,13,12],[231,255,221],[190,255,0],[46,210,255],[255,115,0]]},
  {id:'crt-noise',name:'CRT Cybergrunge',palette:[[5,16,11],[222,251,203],[255,40,48],[49,255,113],[245,242,113]]},
  {id:'vaporwave',name:'Vaporwave',palette:[[37,20,66],[255,235,224],[255,103,169],[99,222,255],[204,178,255]]},
  {id:'xerox',name:'Xerox Riot',palette:[[10,10,10],[246,239,218],[219,19,35],[110,110,104],[232,229,214]]},
  {id:'datamosh',name:'Datamosh',palette:[[2,5,17],[221,252,248],[248,17,232],[0,231,255],[247,255,8]]},
  {id:'manga',name:'Cyber Manga',palette:[[13,12,31],[255,247,213],[247,26,117],[0,217,242],[255,224,0]]}
]);
const cssColor=(a)=>'rgb('+a.join(',')+')';
function glitchHash(a,b,seed){
  let x=(Math.imul(a+1,0x9e3779b1)^Math.imul(b+1,0x85ebca6b)^seed)|0;
  x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}
export function glitchLayout(seed,style='auto'){
  const key=Number(seed)>>>0;
  const spec=GLITCH_STYLES.find(s=>s.id===style)||GLITCH_STYLES[key%GLITCH_STYLES.length];
  const rand=seeded(key^0x3a697f15);
  const between=(a,b)=>a+(b-a)*rand();
  const bands=Array.from({length:15},()=>({y:between(.02,.96),height:between(.008,.074),offset:(rand()<.5?-1:1)*between(.02,.19),split:between(.003,.028),mode:Math.floor(rand()*4)}));
  const tiles=Array.from({length:72},()=>({x:between(-.28,.28),y:between(-.15,.15),mode:Math.floor(rand()*5),amount:rand()}));
  const marks=Array.from({length:36},()=>({x:rand(),y:rand(),w:between(.012,.24),h:between(.003,.06),tone:Math.floor(rand()*4)}));
  const serial=String(Math.floor(rand()*100)).padStart(2,'0')+'/'+String(Math.floor(rand()*1000)).padStart(3,'0');
  const [ink,paper,accent,secondary,signal]=spec.palette;
  return {family:spec.id,name:spec.name,palette:{ink,paper,accent,secondary,signal},bands,tiles,marks,serial,
    flip:rand()>.5,header:rand()>.5,phase:rand()*Math.PI*2,scanRows:Math.floor(between(142,230)),salt:Math.floor(rand()*2147483647),layout:Math.floor(rand()*3)};
}
function glitchLabel(s,fallback){
  const clean=typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,'').trim():'';
  return clean ? Array.from(clean).slice(0,24).join('') : fallback;
}
function mix(a,b,t){return a+(b-a)*t}
function lumaAt(src,w,h,x,y){
  const i=(clamp(y|0,0,h-1)*w+clamp(x|0,0,w-1))*4;
  return .213*src[i]+.715*src[i+1]+.072*src[i+2];
}
function renderPixels(src,out,w,h,plan,s,seed){
  const type=plan.family,p=plan.palette,contrast=1+.75*s,blend=Math.pow(s,.57),salt=plan.salt;
  const dx=1/w,dy=1/h,short=Math.min(w,h);
  const ink=p.ink,paper=p.paper;
  const bandWeight=type==='datamosh'?1.4:type==='crt-noise'?1.05:type==='acid-chrome'?.28:type==='manga'?.28:.12;
  const edgeStep=Math.max(1,Math.round(short*.002));
  for(let y=0;y<h;y++){
    const ny=(y+.5)*dy,row=y*w*4,gy=Math.floor(ny*400);
    let band=null;
    for(let j=0;j<plan.bands.length;j++){
      const b=plan.bands[j];if(j>(type==='datamosh'?14:8))break;
      if(ny>=b.y&&ny<b.y+b.height*s){band=b;break;}
    }
    const shift=band?Math.round(band.offset*w*s*bandWeight):0;
    const split=Math.round((band?band.split:.003)*w*s*(type==='crt-noise'?1.5:type==='datamosh'?2:.25));
    const scan=type==='crt-noise'?(Math.floor(ny*plan.scanRows*2)%2?1-.50*s:1):type==='datamosh'?(Math.floor(ny*105)%2?1-.11*s:1):1;
    for(let x=0;x<w;x++){
      const nx=(x+.5)*dx,gx=Math.floor(nx*512);
      const hash=glitchHash(gx,gy,salt),noise=(hash-.5)*((type==='xerox'?95:type==='crt-noise'?60:type==='datamosh'?40:15)*s);
      let sx=clamp(x+shift,0,w-1),sy=y,tile=null;
      if(type==='datamosh'){
        const cx=Math.min(8,Math.floor(nx*9)),cy=Math.min(7,Math.floor(ny*8));
        tile=plan.tiles[cy*9+cx];
        if(tile.amount<.68*s){
          sx=clamp(x+Math.round(tile.x*w*s),0,w-1);
          sy=clamp(y+Math.round(tile.y*h*s),0,h-1);
          if(tile.mode===1||tile.mode===3){
            const b=Math.max(2,Math.round(short*(tile.mode===1?.021:.048)));
            sx=clamp(Math.floor(sx/b)*b,0,w-1);sy=clamp(Math.floor(sy/b)*b,0,h-1);
          }else if(tile.mode===4)sy=clamp(Math.floor(sy/(h/32))*(h/32)|0,0,h-1);
        }
      }
      const i=(sy*w+sx)*4,ri=(sy*w+clamp(sx+split,0,w-1))*4,bi=(sy*w+clamp(sx-split,0,w-1))*4;
      const sr=src[i],sg=src[i+1],sb=src[i+2],lv=.213*sr+.715*sg+.072*sb;
      const l=clamp((lv-127.5)*contrast+127.5,0,255)/255,q=Math.round(l*5)/5;
      let r=sr,g=sg,b=sb;
      switch(type){
        case 'acid-chrome': {
          // A nonlinear solarized silver ramp produces genuine metallic highlight reversals.
          const chrome=(.5+.5*Math.cos((l*2.7+.08)*Math.PI*2));
          const silver=clamp(.15+.58*l+.58*chrome,0,1);
          r=13+230*silver;g=20+230*silver;b=20+219*silver;
          const pulse=Math.pow(1-Math.abs(silver-.48),5)*.37;
          r=mix(r,p.accent[0],pulse);g=mix(g,p.accent[1],pulse);b=mix(b,p.accent[2],pulse);
          if(plan.layout===1){
            const t=clamp((silver-.25)*1.1,0,1);
            r=mix(8,198,t);g=mix(18,255,t);b=mix(10,22,t);
          }else if(plan.layout===2){
            const t=Math.pow(Math.max(0,1-Math.abs(silver-.65)*2),2);
            r=mix(r,255,t*.73);g=mix(g,94,t*.52);b=mix(b,22,t*.57);
          }
          if(band&&band.mode===2){r=mix(r,p.accent[0],.48);g=mix(g,p.accent[1],.48);b=mix(b,p.accent[2],.48)}
          break;
        }
        case 'crt-noise':{
          // Split phosphor channels: dark green screen, red bleeding ghosts, broken chroma.
          r=clamp((src[ri]-80)*1.73+32,0,255)*.86;
          g=clamp(l*212+src[i+1]*.42,0,255);b=l*88+src[bi+2]*.24;
          if(band&&band.mode===0){r=255-l*65;g=l*104;b=20+l*32}
          if(band&&band.mode===2){r=l*31;g=255-l*58;b=l*88}
          if(hash>.992){r=255;g=255;b=220}
          break;
        }
        case 'vaporwave':{
          // Soft posterized pastel shadows and iridescent highlights; no hard CRT bands.
          const t=clamp(Math.pow(l,.7),0,1),hue=.5+.5*Math.sin(plan.phase+nx*4+ny*5+l*4);
          const low=[48+28*hue,18+38*hue,91+50*hue],high=[255,216+40*hue,238-30*hue];
          r=mix(low[0],high[0],t);g=mix(low[1],high[1],t);b=mix(low[2],high[2],t);
          const pastel=.22;r=mix(r,sr,pastel);g=mix(g,sg,pastel);b=mix(b,sb,pastel);
          break;
        }
        case 'xerox':{
          // Dense stochastic photocopy ink with deliberately crushed paper whites.
          const d=glitchHash(gx>>2,gy>>2,salt^0x163b);
          const k=l+(d-.5)*.24;
          const v=k<.29?0:k>.70?1:Math.round(clamp((k-.25)*2,0,1)*3)/3;
          r=mix(ink[0],paper[0],v);g=mix(ink[1],paper[1],v);b=mix(ink[2],paper[2],v);
          break;
        }
        case 'datamosh':{
          const contrast=1.45,ls=lv;
          r=clamp(ls+(src[ri]-ls)*2.3,0,255);g=clamp(ls+(sg-ls)*2.3,0,255);b=clamp(ls+(src[bi+2]-ls)*2.3,0,255);
          r=(r-128)*contrast+128;g=(g-128)*contrast+128;b=(b-128)*contrast+128;
          if(tile&&tile.amount<.68*s){
            if(tile.mode===0)[r,g,b]=[b,r,g];else if(tile.mode===2)[r,g,b]=[g,b,r];
            else if(tile.mode===3){r=mix(r,p.accent[0],.5);b=mix(b,p.secondary[2],.55)}
          }
          if(band&&band.mode===3){r=255-r;g=255-g;b=255-b}
          break;
        }
        case 'manga':{
          // Comic contour ink and reduced color plates based on image intensity and chroma.
          const edge=Math.abs(lumaAt(src,w,h,sx-edgeStep,sy)-lumaAt(src,w,h,sx+edgeStep,sy))+Math.abs(lumaAt(src,w,h,sx,sy-edgeStep)-lumaAt(src,w,h,sx,sy+edgeStep));
          const contour=clamp((edge-15)/56,0,1)*.94;
          r=clamp((sr-lv)*1.8+q*255,0,255);g=clamp((sg-lv)*1.8+q*255,0,255);b=clamp((sb-lv)*1.8+q*255,0,255);
          if(q<.34){r=mix(r,17,.65);g=mix(g,20,.65);b=mix(b,42,.65)}else if(q>.65){r=mix(r,255,.30);g=mix(g,247,.30);b=mix(b,213,.30)}
          r=mix(r,ink[0],contour);g=mix(g,ink[1],contour);b=mix(b,ink[2],contour);break;
        }
      }
      const o=row+x*4;
      const intensityNoise=noise*(type==='vaporwave'?.22:1);
      out[o]=(mix(src[o],r,blend)+intensityNoise)*scan;
      out[o+1]=(mix(src[o+1],g,blend)+intensityNoise)*scan;
      out[o+2]=(mix(src[o+2],b,blend)+intensityNoise)*scan;
      out[o+3]=255;
    }
  }
}
function textAt(ctx,label,x,y,maxW,size,fill,opts={}){
  ctx.save();
  ctx.font=(opts.font||'900')+' '+Math.max(8,size|0)+'px '+(opts.face||'Arial Black, Arial, sans-serif');
  ctx.textAlign=opts.align||'left';ctx.textBaseline=opts.baseline||'middle';
  if(opts.stroke){ctx.lineJoin='round';ctx.strokeStyle=opts.stroke;ctx.lineWidth=opts.width||Math.max(1,size*.035);ctx.strokeText(label,x,y,maxW)}
  ctx.fillStyle=fill;ctx.fillText(label,x,y,maxW);ctx.restore();
}
function rect(ctx,x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
function ellipse(ctx,x,y,rx,ry,rot,fill,stroke,line){ctx.beginPath();ctx.ellipse(x,y,Math.max(.1,rx),Math.max(.1,ry),rot,0,Math.PI*2);if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=line||1;ctx.stroke()}}
function poly(ctx,points,color,stroke,line=1){ctx.beginPath();for(let i=0;i<points.length;i++)i?ctx.lineTo(...points[i]):ctx.moveTo(...points[i]);ctx.closePath();if(color){ctx.fillStyle=color;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=line;ctx.stroke()}}
function line(ctx,x,y,x2,y2,color,width=1){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()}
function barcode(ctx,plan,x,y,w,h,color,bg){
  if(bg)rect(ctx,x,y,w,h,bg);
  let cell=w/38;for(let i=0;i<38;i++){const n=glitchHash(i,3,plan.salt);if(n>.18)rect(ctx,x+i*cell,y,Math.max(.5,cell*(.23+n*.61)),h,color)}
}
function frame(ctx,x,y,w,h,color,stroke){ctx.strokeStyle=color;ctx.lineWidth=stroke;ctx.strokeRect(x,y,w,h)}
function inset(ctx,w,h,source,box,filter='none'){
  if(!ctx.canvas)return;
  const sx=Math.floor(source.x*w),sy=Math.floor(source.y*h),sw=Math.max(1,Math.floor(source.w*w)),sh=Math.max(1,Math.floor(source.h*h));
  ctx.save();
  if(typeof ctx.filter==='string')ctx.filter=filter;
  ctx.drawImage(ctx.canvas,sx,sy,sw,sh,box.x,box.y,box.w,box.h);
  ctx.restore();
}
function halftone(ctx,data,w,h,box,step,shade,bright=false){
  ctx.save();ctx.beginPath();
  for(let yy=Math.floor(box.y*h),row=0;yy<Math.min(h,(box.y+box.h)*h);yy+=step,row++){
    for(let xx=Math.floor(box.x*w)+(row%2)*step/2;xx<Math.min(w,(box.x+box.w)*w);xx+=step){
      const val=lumaAt(data,w,h,xx,yy)/255,rad=(.09+.43*(bright?val:1-val))*step;
      ctx.moveTo(xx+rad,yy);ctx.ellipse(xx,yy,rad,rad*.82,0,0,Math.PI*2);
    }
  }
  ctx.fillStyle=shade;ctx.fill();ctx.restore();
}
function drawComposition(ctx,w,h,plan,s,label,data){
  const p=plan.palette,ink=cssColor(p.ink),paper=cssColor(p.paper),accent=cssColor(p.accent),second=cssColor(p.secondary),signal=cssColor(p.signal);
  const d=Math.min(w,h),m=d*.04,unit=Math.max(1,d*.0056),a=Math.min(1,s*1.3);
  const side=plan.flip?1:0;
  ctx.save();ctx.globalAlpha=a;
  switch(plan.family){
    case 'acid-chrome':{
      // Flyer-like chrome plate: abstract orbital chrome geometry, fluorescent type and negative-space anchors.
      const mx=side?w*.77:w*.24,my=plan.header?h*.22:h*.75;
      let ring=ctx.createLinearGradient(mx-d*.25,my-d*.2,mx+d*.3,my+d*.26);
      ring.addColorStop(0,'#060b09');ring.addColorStop(.20,'#e2f4e6');ring.addColorStop(.39,'#576b67');ring.addColorStop(.51,'#f5ffee');ring.addColorStop(.67,'#152a26');ring.addColorStop(.85,'#d9f3e4');ring.addColorStop(1,'#0e1b17');
      ellipse(ctx,mx,my,d*.29,d*.099,-.46,null,ring,d*.038);
      ellipse(ctx,mx,my,d*.20,d*.073,.67,null,accent,d*.009);
      ellipse(ctx,mx,my,d*.083,d*.083,0,ring,ink,d*.005);
      const cx=side?w*.18:w*.82,cy=plan.header?h*.69:h*.24;
      const points=[];for(let i=0;i<16;i++){const theta=i*Math.PI/8,rr=i%2?d*.022:d*.091;points.push([cx+Math.cos(theta)*rr,cy+Math.sin(theta)*rr])}
      poly(ctx,points,accent,ink,unit);
      rect(ctx,0,plan.header?h-d*.10:0,w,d*.10,ink);
      textAt(ctx,label,side?w-m:m,plan.header?h-d*.054:d*.05,w-m*2,d*.113,accent,{align:side?'right':'left',font:'950',face:'Impact, Arial Black, sans-serif'});
      ctx.globalAlpha=.7*a;
      for(let i=0;i<6;i++)line(ctx,m+i*d*.027,plan.header?m:h-m-d*.06,m+i*d*.027,plan.header?m+d*.06:h-m,accent,unit);
      barcode(ctx,plan,w-m-d*.19,plan.header?m:h-m-d*.05,d*.19,d*.05,ink,accent);
      break;
    }
    case 'crt-noise':{
      // Broken viewfinder gutters, neon warning fragments, tape skew and a small terminal strip.
      const colors=[accent,second,signal,ink];
      for(let i=0;i<24;i++){const b=plan.marks[i];const x=Math.floor(b.x*w),y=Math.floor(b.y*h);
        if(i%3){ctx.globalAlpha=a*(.27+.45*b.y);rect(ctx,x,y,w*b.w,h*b.h*.38,colors[b.tone])}}
      ctx.globalAlpha=a*.55;
      frame(ctx,m,m,w-2*m,h-2*m,second,unit*.68);
      for(const yy of [h*.23,h*.58])line(ctx,0,yy,w,yy,accent,unit*1.2);
      ctx.globalAlpha=a;
      const y=plan.header?m:h-d*.16;
      rect(ctx,side?w*.42:0,y,w*.58,d*.117,ink);
      rect(ctx,side?w*.42:0,y,w*.58,d*.012,accent);
      textAt(ctx,label,side?w-m:m,y+d*.065,w*.53,d*.084,second,{align:side?'right':'left',font:'900',face:'monospace'});
      const bx=side?m:w-m-d*.22,by=plan.header?h-m-d*.05:m;
      barcode(ctx,plan,bx,by,d*.22,d*.05,ink,signal);
      for(let i=0;i<5;i++)rect(ctx,bx,by-d*(i+1)*.011,d*.05*(i+1),unit*.6,second);
      break;
    }
    case 'vaporwave':{
      // A pastel virtual window, wireframe horizon and two luminous sun/moon discs.
      const gy=plan.header?h*.57:h*.73,gx=side?w*.24:w*.76;
      const sun=ctx.createLinearGradient(gx,gy-d*.43,gx,gy);
      sun.addColorStop(0,'#fff2d1');sun.addColorStop(.47,accent);sun.addColorStop(1,'#a48aff');
      ellipse(ctx,gx,gy-d*.20,d*.185,d*.185,0,sun,paper,unit);
      ctx.globalAlpha=a*.58;
      for(let i=0;i<9;i++)line(ctx,0,gy+Math.pow(i/8,1.8)*(h-gy),w,gy+Math.pow(i/8,1.8)*(h-gy),second,Math.max(.8,unit*.55));
      for(let i=-5;i<=5;i++)line(ctx,w*.5+i*w*.028,gy,w*.5+i*w*.25,h,second,Math.max(.75,unit*.55));
      ctx.globalAlpha=a*.85;
      const px=side?w*.53:w*.07,py=h*.09,pw=w*.40,ph=d*.23;
      rect(ctx,px+d*.014,py+d*.014,pw,ph,'rgba(41,22,68,.44)');
      inset(ctx,w,h,{x:.25,y:.22,w:.50,h:.43},{x:px,y:py,w:pw,h:ph},'saturate(.65) hue-rotate(18deg)');
      frame(ctx,px,py,pw,ph,paper,unit*.8);
      rect(ctx,px,py,pw,d*.058,'rgba(255,231,247,.88)');
      for(let i=0;i<3;i++)ellipse(ctx,px+d*.019+i*d*.026,py+d*.028,d*.008,d*.008,0,[accent,second,signal][i]);
      textAt(ctx,label,px+pw*.5,py+ph*.62,pw-d*.032,d*.078,paper,{align:'center',font:'600 italic',face:'Georgia, Times New Roman, serif'});
      textAt(ctx,'· '+plan.serial+' ·',px+pw*.5,py+ph*.83,pw-d*.02,d*.025,signal,{align:'center',font:'400',face:'monospace'});
      break;
    }
    case 'xerox':{
      // Deliberately monochrome xerographic zine: torn paper, diagonal slab and one red stamp.
      ctx.globalAlpha=a*.80;
      const y=plan.header?.19:.76;
      const torn=[[0,(y-.07)*h]];for(let i=0;i<=28;i++){let x=i*w/28,dy=(glitchHash(i,6,plan.salt)-.5)*d*.024;torn.push([x,y*h+dy])}
      torn.push([w,(y+.19)*h],[0,(y+.18)*h]);poly(ctx,torn,paper);
      ctx.globalAlpha=a*.51;halftone(ctx,data,w,h,{x:side?.02:.64,y:plan.header?.46:.04,w:.34,h:.40},Math.max(4,d*.012|0),ink);
      ctx.globalAlpha=a;
      ctx.save();ctx.translate(w*.49,y*h+d*.059);ctx.rotate(side?-.055:.043);
      textAt(ctx,label,0,0,w*.9,d*.21,ink,{align:'center',font:'950',face:'Impact, Arial Black, sans-serif'});
      ctx.restore();
      const stampX=side?m:w-m-d*.23,stampY=plan.header?h-m-d*.12:m;
      ctx.save();ctx.translate(stampX+d*.115,stampY+d*.06);ctx.rotate(side?.1:-.1);
      rect(ctx,-d*.115,-d*.06,d*.23,d*.12,accent);
      textAt(ctx,'// '+plan.serial,0,0,d*.2,d*.037,paper,{align:'center',font:'900',face:'monospace'});
      ctx.restore();
      for(let i=0;i<4;i++)line(ctx,side?w-m-d*.20:m,stampY+(i+1)*d*.018,side?w-m:m+d*.20,stampY+(i+1)*d*.018,ink,unit);
      break;
    }
    case 'datamosh':{
      // Pixel-sorted mosaic with stacked monochrome contact-sheet frames and geometry fragments.
      const px=side?m:w-m-d*.24,py=h*.10,pw=d*.24,ph=h*.22;
      for(let i=0;i<3;i++){
        const yy=py+i*(ph+m*.18),xx=px+(i%2)*d*.015;
        const stripColor=[accent,second,signal][i];
        ctx.globalAlpha=a*.79;rect(ctx,xx-unit,yy-unit,pw+2*unit,ph+2*unit,ink);
        ctx.globalAlpha=a;
        inset(ctx,w,h,{x:.28+i*.03,y:.23+i*.05,w:.40,h:.42},{x:xx,y:yy,w:pw,h:ph},i===1?'grayscale(1) contrast(1.45)':'saturate(1.3) contrast(1.1)');
        frame(ctx,xx,yy,pw,ph,stripColor,unit*1.5);
        ctx.globalAlpha=a*.36;
        for(let k=0;k<11;k++){const q=glitchHash(k,i,plan.salt);rect(ctx,xx,yy+(k/11)*ph,pw*q,Math.max(unit,ph*.022),stripColor)}
        // The real source remains visible beneath the projected grid.
        for(let k=1;k<4;k++)line(ctx,xx+k*pw/4,yy,xx+k*pw/4,yy+ph,stripColor,unit*.35);
      }
      ctx.globalAlpha=a*.88;
      const tx=side?w*.34:m,ty=plan.header?m:h-d*.106,tw=side?w*.66-m:w*.63;
      rect(ctx,tx,ty,tw,d*.10,ink);rect(ctx,tx+d*.025,ty+d*.014,tw-d*.05,d*.011,second);
      textAt(ctx,label,tx+tw*.5,ty+d*.064,tw-d*.06,d*.064,accent,{align:'center',font:'900',face:'monospace',stroke:second,width:unit*.55});
      const colors=[accent,second,signal];for(let i=0;i<9;i++){const b=plan.marks[i];rect(ctx,b.x*w,b.y*h,w*b.w*.34,Math.max(1,b.h*h*.34),colors[i%3])}
      break;
    }
    case 'manga':{
      // Inked comics: radial speed lines, broken panel gutters, halftone corner and oversized caption burst.
      const cx=w*.5,cy=h*.48;
      ctx.globalAlpha=a*.56;
      for(let i=0;i<48;i++){
        const r=glitchHash(i,8,plan.salt),ang=i*Math.PI*2/48+(r-.5)*.035;
        const cos=Math.cos(ang),sin=Math.sin(ang),distance=Math.min((w*.54)/Math.max(.001,Math.abs(cos)),(h*.54)/Math.max(.001,Math.abs(sin)));
        const inner=distance*(.46+.35*r);line(ctx,cx+cos*inner,cy+sin*inner,cx+cos*distance,cy+sin*distance,ink,Math.max(.8,unit*(.35+r)));
      }
      halftone(ctx,data,w,h,{x:side?.71:.02,y:.06,w:.25,h:.30},Math.max(4,d*.014|0),ink);
      ctx.globalAlpha=a*.93;frame(ctx,m*.6,m*.6,w-m*1.2,h-m*1.2,paper,unit*3);
      frame(ctx,m*.9,m*.9,w-m*1.8,h-m*1.8,ink,unit*1.2);
      const detailX=side?w-m-d*.22:m,detailY=plan.header?h-m-d*.25:m;
      ctx.globalAlpha=a*.89;
      rect(ctx,detailX-unit,detailY-unit,d*.22+unit*2,d*.19+unit*2,paper);
      inset(ctx,w,h,{x:.35,y:.23,w:.25,h:.30},{x:detailX,y:detailY,w:d*.22,h:d*.19},'grayscale(1) contrast(1.9)');
      frame(ctx,detailX,detailY,d*.22,d*.19,ink,unit);
      const bx=side?w*.70:w*.30,by=plan.header?h*.22:h*.82,bw=Math.min(w*.43,d*.45),bh=d*.12;
      const pts=[];for(let i=0;i<22;i++){const theta=i*Math.PI/11,rr=i%2?.76:1;pts.push([bx+Math.cos(theta)*bw*rr,by+Math.sin(theta)*bh*rr])}
      ctx.globalAlpha=a;poly(ctx,pts,signal,ink,unit*1.5);
      textAt(ctx,label,bx,by,bw*1.52,d*.083,accent,{align:'center',font:'900 italic',face:'Arial Black, Arial, sans-serif',stroke:ink,width:unit*2.0});
      const tx=side?m:w-m-d*.28,ty=plan.header?h-m-d*.048:m;
      rect(ctx,tx,ty,d*.28,d*.048,ink);textAt(ctx,plan.serial+'  >>',tx+d*.14,ty+d*.024,d*.24,d*.028,second,{align:'center',font:'700',face:'monospace'});
      break;
    }
  }
  ctx.restore();
}
function applyGlitch(ctx,canvas,settings) {
  const seed=settings.glitchSeed;
  if(seed===null || seed===undefined || !Number.isFinite(Number(seed)))return;
  const strength=clamp(number(settings.glitchIntensity,70),0,100)/100;
  if(!strength)return;
  const scale=Math.min(1,1280/Math.max(canvas.width,canvas.height));
  const w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale));
  const work=document.createElement('canvas');work.width=w;work.height=h;
  const sctx=work.getContext('2d',{willReadFrequently:true});
  if(!sctx)throw new Error('Glitch preview is unavailable.');
  const plan=glitchLayout(Number(seed),settings.glitchStyle);
  sctx.imageSmoothingQuality='high';sctx.drawImage(canvas,0,0,w,h);
  const image=sctx.getImageData(0,0,w,h),src=image.data;
  const result=sctx.createImageData(w,h);
  renderPixels(src,result.data,w,h,plan,strength,Number(seed)|0);
  sctx.putImageData(result,0,0);
  drawComposition(sctx,w,h,plan,strength,glitchLabel(settings.glitchText,plan.serial),result.data);
  // Retain exactly the source alpha coverage even after the intentionally opaque ink and paper layers.
  sctx.globalCompositeOperation='destination-in';sctx.drawImage(canvas,0,0,w,h);sctx.globalCompositeOperation='source-over';
  ctx.save();
  try{
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingEnabled=scale===1 || strength<.45 || plan.family==='vaporwave'||plan.family==='acid-chrome';
    if(ctx.imageSmoothingEnabled)ctx.imageSmoothingQuality='high';
    ctx.drawImage(work,0,0,canvas.width,canvas.height);
  }finally{ctx.restore();work.width=work.height=1;}
}
