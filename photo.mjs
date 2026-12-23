const RATIOS = Object.freeze({'1:1':1,'9:16':9/16,'4:5':4/5,'16:9':16/9,'3:2':3/2});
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
        r=(r*c.brightness-127.5)*c.contrast+127.5;
        g=(g*c.brightness-127.5)*c.contrast+127.5;
        b=(b*c.brightness-127.5)*c.contrast+127.5;
        const lum=.213*r+.715*g+.072*b;
        r=lum+(r-lum)*c.saturation;
        g=lum+(g-lum)*c.saturation;
        b=lum+(b-lum)*c.saturation;
        if(c.sepia) {
          let sr=.393*r+.769*g+.189*b,sg=.349*r+.686*g+.168*b,sb=.272*r+.534*g+.131*b;
          r+=(sr-r)*c.sepia;g+=(sg-g)*c.sepia;b+=(sb-b)*c.sepia;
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
  canvas.width=size.width;canvas.height=size.height;
  const format=String(settings.format||'png').toLowerCase().replace(/^jpg$/,'jpeg');
  if(!MIME[format])throw new Error('Choose PNG, JPEG or WebP.');
  drawPhoto(canvas,image,{...settings,background:format==='jpeg' && settings.background==='transparent'?'#ffffff':settings.background});
  try {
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
  const blob=await canvasBlob(canvas,'image/png',1);
  const url=URL.createObjectURL(blob);
  const image=new Image();
  return new Promise((resolve,reject)=>{
    image.onload=()=>{URL.revokeObjectURL(url);resolve(image);};
    image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('The sample could not be loaded.'));};
    image.src=url;
  });
}
