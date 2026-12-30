import {applyVhs} from './vhs.mjs?v=2';
// Original Framefold motion renderer. No uploads or external encoders.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const num=(v,d)=>Number.isFinite(Number(v))?Number(v):d;
const ratioFor={'1:1':1,'9:16':9/16,'4:5':4/5,'16:9':16/9,'3:2':3/2,'4:3':4/3};
const seekQueues=new WeakMap();
const abortError=()=>new DOMException('Export canceled','AbortError');
const checkAbort=signal=>{if(signal?.aborted) throw abortError()};
// Encoders want even dimensions; rounding down keeps the output from exceeding the source.
const even=v=>Math.max(2,Math.floor((v+1e-6)/2)*2);
const portableImport=Object.freeze({bytes:500*1024*1024,label:'500 MB'});
const desktopImport=Object.freeze({bytes:2*1024*1024*1024,label:'2 GB'});
export function videoImportLimit(device=globalThis.navigator){
 const ua=String(device?.userAgent??''),platform=String(device?.userAgentData?.platform??device?.platform??'');
 const touch=Number(device?.maxTouchPoints??0);
 // iPadOS can identify itself as a desktop Mac; its touchscreen distinguishes it.
 if(device?.userAgentData?.mobile===true||/Android|iPhone|iPad|iPod|Mobile|Windows Phone|BlackBerry|BB10|webOS/i.test(ua+' '+platform)||
    (touch>0&&/Macintosh|MacIntel|macOS/i.test(ua+' '+platform)))return portableImport;
 // An unrecognized browser gets the portable budget rather than assuming desktop memory.
 return /Windows NT|Macintosh|X11|CrOS|Linux x86_64|Linux i[3-6]86/i.test(ua)||
   /^(Windows|Win32|Win64|macOS|MacIntel|Linux|Linux x86_64|Chrome OS|CrOS)$/i.test(platform)
   ?desktopImport:portableImport;
}
export function videoImportHint(device){
 return 'MP4, MOV or WebM up to '+videoImportLimit(device).label;
}
export function checkVideoImportSize(size,device){
 if(!Number.isSafeInteger(size)||size<=0)throw new Error('Choose a non-empty video file.');
 const limit=videoImportLimit(device);
 if(size>limit.bytes)throw new Error('Choose a video up to '+limit.label+' for local editing.');
}
export const QUALITY_PRESETS=Object.freeze({
 original:Object.freeze({label:'Original',note:'Source size, max 1920 px',resolution:'source',bitsPerPixel:.2}),
 high:Object.freeze({label:'High',note:'Up to 1080p',resolution:'1080',bitsPerPixel:.15}),
 balanced:Object.freeze({label:'Balanced',note:'Up to 720p',resolution:'720',bitsPerPixel:.12}),
 small:Object.freeze({label:'Small',note:'Up to 480p',resolution:'480',bitsPerPixel:.06})
});
// Automatic custom bitrate follows the matching preset, so a lower resolution never asks for a bigger file.
const autoBitsPerPixel={source:.2,1440:.15,1080:.15,720:.12,480:.06,360:.06};
// A preset tier wins; otherwise ('custom' or unset) the manual resolution and bitrate apply.
export function videoQuality(settings={}){
 if(Object.hasOwn(QUALITY_PRESETS,settings.tier)){
  const {resolution,bitsPerPixel}=QUALITY_PRESETS[settings.tier];
  return {tier:settings.tier,resolution,bitsPerPixel,mbps:0};
 }
 const resolution=String(settings.resolution??'720');
 return {tier:'custom',resolution,bitsPerPixel:autoBitsPerPixel[resolution]??autoBitsPerPixel[720],mbps:Math.max(0,num(settings.bitrate,0))};
}
export function videoBitrate(size,fps,settings={}){
 const q=videoQuality(settings);
 return Math.round(clamp(q.mbps?q.mbps*1e6:size.width*size.height*fps*q.bitsPerPixel,250000,16000000));
}
export function videoSize(source,settings={}){
 const rot=((num(settings.rotation,0)%360)+360)%360, swap=rot===90||rot===270;
 const sw=swap?source.height:source.width,sh=swap?source.width:source.height;
 if(!(sw>0&&sh>0))throw new Error('Video dimensions are unavailable.');
 const ratio=ratioFor[settings.aspect]||sw/sh;
 // Largest frame that never enlarges source pixels: inside the source when cropping or stretching,
 // around it when fitting the whole picture.
 const contain=settings.fit==='contain',wider=ratio>=sw/sh;
 const nativeHeight=contain===wider?sh:sw/ratio,nativeShort=Math.min(nativeHeight,nativeHeight*ratio);
 const {resolution}=videoQuality(settings);
 const limit=resolution==='source'?Infinity:[360,480,720,1080,1440].includes(Number(resolution))?Number(resolution):720;
 // The resolution denotes the short edge, except for panoramic content, which is bounded.
 const short=Math.min(limit,nativeShort);
 const w=ratio>=1?short*ratio:short,h=ratio>=1?short:short/ratio;
 const scale=Math.min(1,1920/Math.max(w,h));
 return {width:even(w*scale),height:even(h*scale)};
}
export function effectiveVideoFps(settings={}){return clamp(num(settings.fps,24),1,settings.format==='gif'?30:60)}
export function gifFrameDelay(index,settings={}){const delay=100/effectiveVideoFps({...settings,format:'gif'});return Math.max(2,Math.round((index+1)*delay)-Math.round(index*delay))}
export function loopTimes(settings={},duration){
 if(!Number.isFinite(duration)||duration<=0)return [];
 const fps=effectiveVideoFps(settings), start=clamp(num(settings.start,0),0,duration),
 end=clamp(num(settings.end,duration),start,duration), speed=clamp(num(settings.speed,1),.25,4);
 const mode=settings.mode||'bounce', feel=settings.feel||'linear';
 if(end<=start)return [];
 const count=Math.max(2,Math.ceil((end-start)*fps/speed));
 const hold=clamp(Math.round(num(settings.pause,0)*fps/1000),0,Math.round(fps*2));
 const repeats=clamp(Math.round(num(settings.repeats,1)),1,10);
 if(count>6000)throw new Error('This trim range is too long. Shorten it before making a loop.');
 const safeEnd=Math.min(end,Math.max(start,duration-1/1000));
 const curve=p=>feel==='smooth'?p*p*(3-2*p):feel==='snap'?p<.5?2*p*p:1-2*(1-p)*(1-p):p;
 const forward=Array.from({length:count},(_,i)=>start+(safeEnd-start)*curve(i/(count-1)));
 const reverse=forward.slice().reverse();
 const cycles=(a,b)=>[...a,...Array(hold).fill(a.at(-1)),...b.slice(1,-1),...Array(hold).fill(a[0])];
 const once=mode==='bounce'?cycles(forward,reverse):mode==='back'?cycles(reverse,forward):mode==='reverse'?reverse:forward;
 return Array.from({length:repeats},()=>once).flat();
}
// Where live playback continues after a pause or an edit: the frame nearest the shown time.
// phase (0 to 1) picks between equal frames, such as the two legs of a ping-pong.
export function previewFrameIndex(times,time,phase=0){
 let best=0,bestGap=Infinity,bestDistance=Infinity;
 times.forEach((t,i)=>{
  const gap=Math.abs(t-time),distance=Math.abs(i/times.length-phase);
  if(gap<bestGap-1e-6||(gap<bestGap+1e-6&&distance<bestDistance)){best=i;bestGap=gap;bestDistance=distance;}
 });
 return best;
}
function waitEvent(target,events,{signal,timeout=15000,action}={}){
 return new Promise((resolve,reject)=>{
  let timer,finished=false;
  const clean=()=>{clearTimeout(timer);for(const event of events)target.removeEventListener(event,done);target.removeEventListener('error',fail);signal?.removeEventListener('abort',abort)};
  const done=event=>{if(finished)return;finished=true;clean();resolve(event)};
  const fail=()=>{if(finished)return;finished=true;clean();reject(new Error('This video could not be decoded by your browser. Try MP4 (H.264) or WebM.'))};
  const abort=()=>{if(finished)return;finished=true;clean();reject(abortError())};
  const timed=()=>{if(finished)return;finished=true;clean();reject(new Error('Video decoding timed out. Try a shorter clip or another codec.'))};
  if(signal?.aborted){abort();return}
  for(const event of events)target.addEventListener(event,done,{once:true});
  target.addEventListener('error',fail,{once:true});signal?.addEventListener('abort',abort,{once:true});
  timer=setTimeout(timed,timeout);
  try{action?.()}catch(err){finished=true;clean();reject(err)}
 });
}
async function waitForPicture(video,signal){
 checkAbort(signal);
 if(video.readyState>=2)return;
 // Metadata-only browsers may need an explicit request for the first decodable frame.
 // Ask for data only during that wait; then restore the metadata preload hint.
 const preload=video.preload;
 try{
  await waitEvent(video,['loadeddata','canplay'],{signal,action:()=>{video.preload='auto'}});
 }finally{video.preload=preload}
}
async function openBlob(file,{label='Video',expectedDuration}={}){
 if(!(file instanceof Blob))throw new Error('Choose a non-empty video file.');
 checkVideoImportSize(file.size);
 const url=URL.createObjectURL(file), video=document.createElement('video');
 video.preload='metadata';video.playsInline=true;video.muted=true;video.loop=false;
 let disposed=false;
 const dispose=()=>{if(disposed)return;disposed=true;video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url)};
 try{
  await waitEvent(video,['loadedmetadata'],{action:()=>{video.src=url;video.load()}});
  if(!Number.isFinite(video.duration)||video.duration<=0){
   await waitForPicture(video);
   // Chrome recordings can be valid WebM without a finite metadata duration.
   if(!Number.isFinite(video.duration))await waitEvent(video,['durationchange','seeked'],{timeout:7000,action:()=>{video.currentTime=1e8}}).catch(()=>{});
  }
  const duration=Number.isFinite(video.duration)&&video.duration>0?video.duration:((Number.isFinite(expectedDuration)&&expectedDuration>0)?expectedDuration:0);
  if(!duration)throw new Error('The video has no finite duration. Try a different clip.');
  if(!video.videoWidth||!video.videoHeight)throw new Error('No valid picture track was found.');
  const source={video,url,duration,width:video.videoWidth,height:video.videoHeight,size:file.size,name:file.name||label,dispose};
  // Some browsers report HAVE_ENOUGH_DATA after a metadata-only load but
  // have not presented an initial drawable frame. Force a native seek into
  // the clip and back to zero before exposing the source to the editor.
  const probe=Math.min(.1,duration/2);
  if(probe>.0005){await seek(source,probe);}
  await seek(source,0);
  return source;
 }catch(err){dispose();throw err}
}
export async function loadVideo(file){
 if(file?.type&&!file.type.startsWith('video/')&&file.type!=='application/octet-stream'&&!/\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name||''))throw new Error('Choose a video file (MP4, MOV or WebM).');
 return openBlob(file);
}
async function seek(source,time,signal){
 checkAbort(signal);
 const v=source.video;
 if(!v)throw new Error('No video source has been loaded.');
 const t=clamp(num(time,0),0,Math.max(0,source.duration-.001));
 if(v.seeking||Math.abs(v.currentTime-t)>.0005){
  await waitEvent(v,['seeked'],{signal,action:()=>v.currentTime=t});
 }
 await waitForPicture(v,signal);
 checkAbort(signal);
}
export function videoColor(settings={}){
 return {brightness:clamp(num(settings.brightness,100),25,175)/100,
 contrast:clamp(num(settings.contrast,100),25,175)/100,
 saturation:clamp(num(settings.saturation,100),0,200)/100,
 warmth:clamp(num(settings.warmth,0),-100,100)/100,
 exposure:clamp(num(settings.exposure,0),-2,2)};
}
export function videoColorFilter(c,includeExposure=true){
 const parts=[];
 if(c.brightness!==1)parts.push('brightness('+c.brightness+')');
 if(c.contrast!==1)parts.push('contrast('+c.contrast+')');
 if(c.saturation!==1)parts.push('saturate('+c.saturation+')');
 if(includeExposure&&c.exposure!==0)parts.push('brightness('+2**c.exposure+')');
 return parts.length?parts.join(' '):'none';
}
export function adjustVideoPixels(data,c,filtered){
 const exp=2**c.exposure,w=c.warmth;
 if(filtered){
  // Native brightness, contrast and saturation already ran. Only warmth
  // and exposure remain, using three per-channel 256-entry lookup tables.
  const red=new Uint8ClampedArray(256),green=new Uint8ClampedArray(256),blue=new Uint8ClampedArray(256);
  for(let i=0;i<256;i++){red[i]=(i*(1+.21*w)+8*w)*exp;green[i]=i*(1+.035*w)*exp;blue[i]=(i*(1-.25*w)-8*w)*exp}
  for(let i=0;i<data.length;i+=4){data[i]=red[data[i]];data[i+1]=green[data[i+1]];data[i+2]=blue[data[i+2]]}
 }else{
  const b=c.brightness,k=c.contrast,s=c.saturation;
  for(let i=0;i<data.length;i+=4){
   let r=(data[i]*b-127.5)*k+127.5,g=(data[i+1]*b-127.5)*k+127.5,bl=(data[i+2]*b-127.5)*k+127.5;
   const l=.213*r+.715*g+.072*bl;r=l+(r-l)*s;g=l+(g-l)*s;bl=l+(bl-l)*s;
   data[i]=(r*(1+.21*w)+8*w)*exp;data[i+1]=g*(1+.035*w)*exp;data[i+2]=(bl*(1-.25*w)-8*w)*exp;
  }
 }
 return data;
}
function paint(canvas,source,settings={}){
 const ctx=canvas.getContext('2d',{alpha:false});
 if(!ctx)throw new Error('Canvas rendering is unavailable.');
 const W=canvas.width,H=canvas.height;
 const rot=((Math.round(num(settings.rotation,0)/90)*90%360)+360)%360,swap=rot===90||rot===270;
 const ow=swap?source.height:source.width,oh=swap?source.width:source.height;
 const fit=settings.fit||'crop';
 const cover=Math.max(W/ow,H/oh), contain=Math.min(W/ow,H/oh);
 let dw,dh;
 if(fit==='stretch'){
  const strength=clamp(num(settings.stretch,100)/100,0,1);
  dw=ow*contain+(W-ow*contain)*strength;dh=oh*contain+(H-oh*contain)*strength;
 }else{const scale=fit==='contain'?contain:cover;dw=ow*scale;dh=oh*scale}
 ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle=settings.background||'#111111';ctx.fillRect(0,0,W,H);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 const color=videoColor(settings), filter=videoColorFilter(color,color.warmth===0);
 const changed=filter!=='none'||color.warmth!==0;
 let native=false;
 if(changed&&typeof ctx.filter==='string'){ctx.filter=filter;native=ctx.filter===filter||filter==='none';if(!native)ctx.filter='none';}
 ctx.translate(W/2,H/2);if(settings.mirror)ctx.scale(-1,1);ctx.rotate(rot*Math.PI/180);
 const rw=swap?dh:dw,rh=swap?dw:dh;ctx.drawImage(source.video,-rw/2,-rh/2,rw,rh);ctx.restore();
 if(changed&&(!native||color.warmth!==0)){const frame=ctx.getImageData(0,0,W,H);adjustVideoPixels(frame.data,color,native);ctx.putImageData(frame,0,0);}
}
// Each source is sought through a single serial queue, including exports and scrubbing.
export async function drawVideo(canvas,source,settings={},time,signal){
 checkAbort(signal);
 const previous=seekQueues.get(source)||Promise.resolve();
 const operation=previous.catch(()=>{}).then(async()=>{
  checkAbort(signal);
  if(!canvas.width||!canvas.height){const d=videoSize(source,settings);canvas.width=d.width;canvas.height=d.height;}
  if(Number.isFinite(time))await seek(source,time,signal);
  else if(source.video.readyState<2)await seek(source,source.video.currentTime||0,signal);
  checkAbort(signal);
  paint(canvas,source,settings);
  if(settings.vhs)applyVhs(canvas,Number.isFinite(time)?time:source.video.currentTime||0,settings.vhs);
 });
 seekQueues.set(source,operation);
 if(!signal)return operation;
 let abort;
 const canceled=new Promise((_,reject)=>{
  abort=()=>reject(abortError());
  signal.addEventListener('abort',abort,{once:true});
 });
 try{await Promise.race([operation,canceled]);}
 finally{signal.removeEventListener('abort',abort);}
}
export function videoMimeCandidates(format='auto',size){
 // Above 720p, ask for an H.264 level that can hold the frame before the generic fallbacks.
 const area=size?size.width*size.height:0;
 const sized=area>1280*720?['video/mp4;codecs=avc1.'+(area>1920*1088?'640032':'640028')]:[];
 const mp4=[...sized,'video/mp4;codecs=avc1.42E01E','video/mp4'],webm=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'];
 return format==='mp4'?mp4:format==='webm'?webm:[...mp4,...webm];
}
function supportedMimes(format,size){
 if(!globalThis.MediaRecorder)return [];
 return videoMimeCandidates(format,size).filter(m=>MediaRecorder.isTypeSupported(m));
}
function supportedMime(format='auto',size){return supportedMimes(format,size)[0]||''}
export function outputType(settings={},size){
 if(settings.format==='gif')return 'gif';
 const mime=supportedMime(settings.format||'auto',size);
 return mime?(mime.startsWith('video/mp4')?'mp4':'webm'):'';
}
// Single source of truth for the on-screen estimate and the encoder parameters.
export function exportPlan(source,settings={}){
 const fps=effectiveVideoFps(settings),size=videoSize(source,settings);
 let times=[],problem='';
 // An over-long trim is reported like any other limit, so sizes and controls still update.
 try{times=loopTimes(settings,source.duration)}catch(err){problem=err.message}
 const gif=settings.format==='gif',duration=times.length/fps,bitrate=gif?0:videoBitrate(size,fps,settings);
 if(!problem){
  if(!times.length)problem='Adjust the trim so the end is after the start.';
  else if(duration>45)problem='Export loops are limited to 45 seconds. Shorten the trim or reduce repeats.';
  else if(times.length>1200)problem='Export loops are limited to 1,200 frames. Shorten the trim, reduce repeats or lower the frame rate.';
  else if(gif&&size.width*size.height*times.length>160000000)problem='This GIF is too large. Choose Small quality, a shorter clip or fewer repeats.';
 }
 // GIF compression depends on the picture, so half a byte per pixel is only a rough guide.
 const estimatedBytes=Math.round(gif?size.width*size.height*times.length*.5:bitrate*duration/8);
 return {...size,fps,times,duration,bitrate,estimatedBytes,problem};
}
export function videoFormats(){
 return {mp4:!!supportedMime('mp4'),webm:!!supportedMime('webm'),gif:typeof Worker!=='undefined'};
}
function waitMs(ms,signal){return new Promise((resolve,reject)=>{
 if(signal?.aborted){reject(abortError());return;}
 const fn=()=>{clearTimeout(timer);signal?.removeEventListener('abort',fn);reject(abortError())};
 const timer=setTimeout(()=>{signal?.removeEventListener('abort',fn);resolve()},Math.max(0,ms));
 signal?.addEventListener('abort',fn,{once:true});
})}
function makeCanvas(width,height){const c=document.createElement('canvas');c.width=width;c.height=height;return c}
function toJpeg(canvas,signal){checkAbort(signal);return new Promise((resolve,reject)=>canvas.toBlob(b=>{if(signal?.aborted)reject(abortError());else if(!b)reject(new Error('Could not prepare an export frame.'));else resolve(b)},'image/jpeg',.94))}
async function bitmap(blob){
 if(globalThis.createImageBitmap)return createImageBitmap(blob);
 const url=URL.createObjectURL(blob),img=new Image();
 try{img.src=url;await img.decode();return img}finally{URL.revokeObjectURL(url)}
}
const closeBitmap=b=>b?.close?.();
function makeRecorder(canvas,fps,mimes,bitrate){
 if(typeof canvas.captureStream!=='function')throw new Error('This browser does not support local video capture; GIF remains available.');
 let stream;
 try{stream=canvas.captureStream(0)}catch{stream=canvas.captureStream(fps)}
 let track=stream.getVideoTracks()[0];
 if(typeof track.requestFrame!=='function'){
  stream.getTracks().forEach(t=>t.stop());stream=canvas.captureStream(fps);track=stream.getVideoTracks()[0];
 }
 let recorder,mime;
 for(const candidate of mimes){
  try{recorder=new MediaRecorder(stream,{mimeType:candidate,videoBitsPerSecond:bitrate});mime=candidate;break}catch{}
 }
 if(!recorder){stream.getTracks().forEach(t=>t.stop());throw new Error('The browser could not initialize the requested video codec. Choose another format.')}
 const chunks=[];let rejectResult;
 const result=new Promise((resolve,reject)=>{
  rejectResult=reject;
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
  recorder.onerror=e=>reject(e.error||new Error('Video encoding failed.'));
  recorder.onstop=()=>{const type=(recorder.mimeType||mime).split(';')[0];const blob=new Blob(chunks,{type});if(blob.size===0)reject(new Error('Video encoder returned an empty file.'));else resolve(blob)};
 });
 // Avoid an unhandled rejection while frames are being prepared.
 result.catch(()=>{});
 const stop=()=>{if(recorder.state!=='inactive')recorder.stop()};
 return {recorder,track,result,stop,cleanup(){stop();stream.getTracks().forEach(t=>t.stop());if(recorder.state==='inactive'&&!chunks.length)rejectResult(new Error('Encoding ended before it produced a file.'))}};
}
async function exportRecorded(source,settings,{times,fps,bitrate,width,height},{signal,onProgress}){
 const size={width,height},mimes=supportedMimes(settings.format||'auto',size);
 if(!mimes.length)throw new Error('That video format is not supported in this browser. Try Auto, WebM or GIF.');
 const canvas=makeCanvas(size.width,size.height);
 const unique=[...new Set(times.slice().sort((a,b)=>a-b))];const frames=new Map();let totalBytes=0;
 for(let i=0;i<unique.length;i++){
  checkAbort(signal);const t=unique[i];
  await drawVideo(canvas,source,settings,t,signal);
  const b=await toJpeg(canvas,signal);totalBytes+=b.size;
  if(totalBytes>140*1024*1024)throw new Error('Export frame cache reached its memory limit. Try Small quality or a shorter trim.');
  frames.set(t,b);onProgress?.(.55*(i+1)/unique.length);
 }
 // Decode before scheduling each frame; seeking never holds up the real-time recorder.
 const recorder=makeRecorder(canvas,fps,mimes,bitrate),ctx=canvas.getContext('2d');
 let next=null,current=null;
 try{
  current=await bitmap(frames.get(times[0]));checkAbort(signal);
  ctx.drawImage(current,0,0,size.width,size.height);closeBitmap(current);current=null;
  recorder.recorder.start(500);recorder.track.requestFrame?.();
  const begin=performance.now();
  for(let i=1;i<times.length;i++){
   next=await bitmap(frames.get(times[i]));checkAbort(signal);
   await waitMs(begin+i*1000/fps-performance.now(),signal);
   ctx.drawImage(next,0,0,size.width,size.height);closeBitmap(next);next=null;
   recorder.track.requestFrame?.();
   onProgress?.(.55+.44*i/times.length);
  }
  await waitMs(begin+times.length*1000/fps-performance.now(),signal);
  recorder.stop();const blob=await recorder.result;checkAbort(signal);onProgress?.(1);
  const ext=blob.type.includes('mp4')?'mp4':'webm';
  return {blob,filename:'framefold-loop.'+ext,...size};
 }finally{closeBitmap(next);closeBitmap(current);recorder.cleanup();frames.clear()}
}
function askWorker(worker,message,transfer,signal){
 return new Promise((resolve,reject)=>{
  let timer;
  const clean=()=>{clearTimeout(timer);worker.removeEventListener('message',done);worker.removeEventListener('error',error);signal?.removeEventListener('abort',abort)};
  const done=e=>{clean();if(e.data?.error)reject(new Error(e.data.error));else resolve(e.data)};
  const error=e=>{clean();reject(new Error(e.message||'GIF worker failed.'))};
  const abort=()=>{clean();reject(abortError())};
  if(signal?.aborted){abort();return}
  worker.addEventListener('message',done,{once:true});worker.addEventListener('error',error,{once:true});signal?.addEventListener('abort',abort,{once:true});
  timer=setTimeout(()=>{clean();reject(new Error('GIF encoding timed out.'))},20000);
  try{worker.postMessage(message,transfer||[])}catch(err){clean();reject(err)}
 });
}
async function exportGif(source,settings,times,size,{signal,onProgress}){
 if(typeof Worker==='undefined')throw new Error('This browser does not support local GIF encoding.');
 const canvas=makeCanvas(size.width,size.height),ctx=canvas.getContext('2d',{willReadFrequently:true});
 const worker=new Worker(new URL('./gif-worker.mjs',import.meta.url),{type:'module'});
 try{

  await askWorker(worker,{type:'start',width:size.width,height:size.height},[],signal);
  for(let i=0;i<times.length;i++){
   checkAbort(signal);await drawVideo(canvas,source,settings,times[i],signal);
   const data=ctx.getImageData(0,0,size.width,size.height).data;
   const cs=gifFrameDelay(i,settings);
   await askWorker(worker,{type:'frame',buffer:data.buffer,delay:cs},[data.buffer],signal);
   onProgress?.(.98*(i+1)/times.length);
  }
  const response=await askWorker(worker,{type:'finish'},[],signal);
  const blob=new Blob([response.buffer],{type:'image/gif'});if(!blob.size)throw new Error('GIF encoder returned an empty file.');
  onProgress?.(1);return {blob,filename:'framefold-loop.gif',...size};
 }finally{worker.terminate()}
}
export async function exportVideo(source,settings={},options={}){
 if(!source?.video)throw new Error('Open a video before exporting.');
 const {signal,onProgress}=options;checkAbort(signal);
 const plan=exportPlan(source,settings);
 if(plan.problem)throw new Error(plan.problem);
 onProgress?.(0);
 return settings.format==='gif'?exportGif(source,settings,plan.times,{width:plan.width,height:plan.height},{signal,onProgress}):exportRecorded(source,settings,plan,{signal,onProgress});
}
function sampleScene(canvas,t){
 const W=canvas.width,H=canvas.height,ctx=canvas.getContext('2d'),u=t/2.4,angle=u*Math.PI*2;
 const g=ctx.createLinearGradient(0,0,W,H);g.addColorStop(0,'#162b45');g.addColorStop(.55,'#8c6070');g.addColorStop(1,'#efb27d');ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 const sky=ctx.createRadialGradient(W*.66,H*.32,0,W*.66,H*.32,W*.40);sky.addColorStop(0,'#ffd2a980');sky.addColorStop(1,'#ffd2a900');ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);
 for(let k=0;k<5;k++){
  ctx.beginPath();ctx.moveTo(0,H);
  for(let x=0;x<=W;x+=8){const y=H*(.60+k*.07)+Math.sin(x/W*7.5+angle*.25+k*.8)*H*(.05+k*.01)+Math.sin(x/W*14+k)*H*.018;ctx.lineTo(x,y)}
  ctx.lineTo(W,H);ctx.closePath();ctx.fillStyle=['#64596b','#454b63','#30394c','#222c3c','#131e2f'][k];ctx.fill();
 }
 const x=W*(.5+.23*Math.sin(angle)),y=H*(.30+.07*Math.cos(angle));
 const sun=ctx.createRadialGradient(x-12,y-12,5,x,y,40);sun.addColorStop(0,'#fff5d8');sun.addColorStop(.7,'#ffdc9a');sun.addColorStop(1,'#f1a868');ctx.fillStyle=sun;ctx.beginPath();ctx.arc(x,y,37,0,Math.PI*2);ctx.fill();
}
export async function sampleVideo(){
 const canvas=makeCanvas(640,360),fps=24,mimes=supportedMimes('auto');
 if(!mimes.length)throw new Error('This browser cannot create the sample video. Open a local MP4 instead.');
 sampleScene(canvas,0);
 const recorder=makeRecorder(canvas,fps,mimes,850000);
 try{
  recorder.recorder.start(500);const begin=performance.now();
  for(let i=0;i<Math.round(2.4*fps);i++){
   await waitMs(begin+i*1000/fps-performance.now());sampleScene(canvas,i/fps);recorder.track.requestFrame?.();
  }
  await waitMs(begin+2.4*1000-performance.now());recorder.stop();const blob=await recorder.result;
  return await openBlob(blob,{label:'Orbital dusk · sample',expectedDuration:2.4});
 }finally{recorder.cleanup()}
}



