import {drawPhoto, exportPhoto, photoSize, samplePhoto, previewPhotoSettings} from './photo.mjs?v=11';
import {loadVideo, sampleVideo, drawVideo, exportVideo, videoSize, loopTimes, videoFormats, exportPlan, outputType, videoQuality, QUALITY_PRESETS, effectiveVideoFps, previewFrameIndex, videoImportHint} from './video.mjs?v=13';
import {createPreview} from './preview.mjs?v=1';
import {photoImportHint,preflightLargePhoto} from './photo-import.mjs?v=3';
import {PRESET_KEY, capturePreset, readPresetFile, serializePreset, applyPreset, readPresetLibrary, addPreset, deletePreset} from './presets.mjs?v=2';

const $ = id => document.getElementById(id);
const themeRoot=document.documentElement,themeButton=$('theme-toggle');
const lightScheme=window.matchMedia?.('(prefers-color-scheme: light)');
let themeAnimation;
function labelTheme(){
  const action=themeRoot.dataset.theme==='light'?'Switch to dark mode':'Switch to light mode';
  themeButton.title=action;themeButton.setAttribute('aria-label',action);
}
function showTheme(theme){
  if(theme===themeRoot.dataset.theme)return;
  clearTimeout(themeAnimation);
  themeRoot.classList.add('changing-theme');
  themeRoot.dataset.theme=theme;
  document.querySelector('meta[name="theme-color"]').content=theme==='light'?'#f7f6f2':'#111315';
  labelTheme();
  themeAnimation=setTimeout(()=>themeRoot.classList.remove('changing-theme'),300);
}
themeButton.addEventListener('click',()=>{
  const next=themeRoot.dataset.theme==='light'?'dark':'light';
  themeRoot.dataset.themeChoice=next;
  try{localStorage.setItem('framefold.theme',next);}catch{}
  showTheme(next);
});
const followSystem=()=>{if(!themeRoot.dataset.themeChoice)showTheme(lightScheme?.matches?'light':'dark');};
if(lightScheme?.addEventListener)lightScheme.addEventListener('change',followSystem);
else lightScheme?.addListener?.(followSystem);
window.addEventListener('storage',event=>{
  if(event.key!=='framefold.theme'&&event.key!==null)return;
  if(event.newValue==='light'||event.newValue==='dark'){
    themeRoot.dataset.themeChoice=event.newValue;showTheme(event.newValue);
  }else{delete themeRoot.dataset.themeChoice;followSystem();}
});
labelTheme();
const canvas = $('preview');
const canvasWrap = $('canvas-wrap');
const inspector = document.querySelector('.inspector');
const exportDialog = $('export-dialog'), exportOptions = $('export-options');
const controlRoots = [inspector, exportOptions];
const controls = selector => controlRoots.flatMap(root=>[...root.querySelectorAll(selector)]);
function fitPreview(){
  const availableWidth=canvasWrap.clientWidth,availableHeight=canvasWrap.clientHeight;
  if(!availableWidth||!availableHeight||!canvas.width||!canvas.height)return;
  const scale=Math.min(1,availableWidth/canvas.width,availableHeight/canvas.height);
  canvas.style.width=(canvas.width*scale)+'px';canvas.style.height=(canvas.height*scale)+'px';
}
if(typeof ResizeObserver==='function'){new ResizeObserver(fitPreview).observe(canvasWrap);}
else window.addEventListener('resize',fitPreview);
const defaults = {
  video: () => ({vhs:"off",exposure:0,brightness:100,contrast:100,saturation:100,warmth:0,start:0,end:1,mode:'bounce',speed:1,aspect:'original',fit:'crop',stretch:100,mirror:false,rotation:0,background:'#111111',feel:'linear',pause:0,fps:24,tier:'balanced',resolution:'720',bitrate:0,repeats:1,format:'auto'}),
  photo: () => ({vhs:"off",filmEdges:'off',aspect:'original',fit:'crop',rotation:0,mirror:false,brightness:100,contrast:100,saturation:100,warmth:0,sepia:0,blur:0,exposure:0,vignette:0,resolution:'full',format:'png',quality:.92,stretch:100,background:'transparent'})
};
const sessions = {
  video:{source:null,name:'Untitled video',settings:defaults.video(),time:0},
  photo:{source:null,name:'Untitled photo',settings:defaults.photo(),time:0}
};
let mode = location.hash === '#photo' ? 'photo' : 'video';
let busy = false, exporting = false, compare = false;
let controller = null, playing = false, playbackId = 0, frameRequest = 0;
let exportUrl = null;
const timelineCache = new Map();
let dragDepth = 0;
let preset = 'Original';
const current = () => sessions[mode];
const ready = () => Boolean(current().source);
const activeSettings = () => current().settings;
const clamp = (v,min,max) => Math.min(max,Math.max(min,v));
const icon = key => '<svg aria-hidden="true"><use href="#i-'+key+'"/></svg>';
function status(message,error=false) { $('status').textContent=message; $('status').classList.toggle('error',error); }
function timecode(time) {
  const safe=Math.max(0,Number.isFinite(time)?time:0);
  const ms=Math.floor(safe*100+.00001);
  return String(Math.floor(ms/6000)).padStart(2,'0')+':'+String(Math.floor(ms/100)%60).padStart(2,'0')+'.'+String(ms%100).padStart(2,'0');
}
function filesize(bytes) {
  if(bytes>=1024*1024) return (bytes/1024/1024).toFixed(1)+' MB';
  return Math.max(1,Math.round(bytes/1024))+' KB';
}
function usableFormat(format) {
  try {const f=videoFormats();return format==='auto'?(f.mp4||f.webm):Boolean(f[format]);}
  catch {return format==='auto';}
}
// Settings for newly opened or reset media, including the GIF fallback where video recording is missing.
function freshSettings(selectedMode,source){
  const settings=defaults[selectedMode]();
  if(selectedMode==='video'){
    settings.end=Math.min(source.duration,8);
    // Small, because a ping-pong GIF at the default Balanced size exceeds the GIF limit after a few seconds.
    if(!usableFormat('auto')&&usableFormat('gif')){settings.format='gif';settings.tier='small';}
  }
  return settings;
}
function syncDisabled() {
  document.querySelectorAll('.mode').forEach(el=>el.disabled=busy||exporting);
  $('open-file').disabled=busy||exporting;
  $('pick').disabled=busy||exporting;$('sample').disabled=busy||exporting;
  $('export').disabled=!ready()||busy||exporting;
  $('reset').disabled=!ready()||busy||exporting;
  $('compare').querySelectorAll('button').forEach(el=>el.disabled=!ready()||busy||exporting);
  const timelineReady=mode==='video'&&ready()&&!busy&&!exporting;
  ['play','rewind','scrub','trim-start','trim-end','trim-handle-start','trim-handle-end'].forEach(id=>$(id).disabled=!timelineReady);
  inspector.querySelectorAll('button,input,select').forEach(el=>{
    el.disabled=!ready()||busy||exporting||el.dataset.unsupported==='true';
  });
  syncPresetActions();
}

function section(title,body){return '<section class="control-section"><h3>'+title+'</h3>'+body+'</section>';}
function segment(label,key,options,{className='',count=options.length}={}) {
  const data = options.map(([value,text])=>{
    const unsupported = key==='format'&&mode==='video'&&!usableFormat(value);
    return '<button type="button" data-key="'+key+'" data-val="'+value+'" aria-pressed="'+(String(activeSettings()[key])===String(value))+'"'+(unsupported?' data-unsupported="true" title="Not available in this browser"':'')+'>'+text+'</button>';
  }).join('');
  return '<div class="control-group"><p class="label">'+label+'</p><div class="segmented '+className+'" role="group" aria-label="'+label+'" style="--count:'+count+'">'+data+'</div></div>';
}
function numberText(key,value) {
  if(key==='speed') return Number(value).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+'×';
  if(key==='pause') return value+' ms';
  if(key==='warmth') return (Number(value)>0?'+':'')+value;
  if(key==='blur') return value+' px';
  if(key==='exposure') return (Number(value)>0?'+':'')+Number(value).toFixed(1)+' EV';
  if(key==='quality') return Math.round(value*100)+'%';
  if(key==='bitrate') return Number(value)?Number(value)+' Mbps':'Automatic';
  return value+'%';
}
function range(label,key,min,max,step) {
  const val=activeSettings()[key];
  return '<div class="control-group" data-group="'+key+'"><label class="label" for="ctl-'+key+'"><span>'+label+'</span><output class="control-value" id="val-'+key+'" for="ctl-'+key+'">'+numberText(key,val)+'</output></label><div class="slider-wrap"><input id="ctl-'+key+'" type="range" data-key="'+key+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'"></div></div>';
}
function select(label,key,options) {
  return '<label class="control-row" for="ctl-'+key+'">'+label+'<select id="ctl-'+key+'" data-key="'+key+'">'+options.map(([value,text])=>'<option value="'+value+'"'+(String(activeSettings()[key])===String(value)?' selected':'')+'>'+text+'</option>').join('')+'</select></label>';
}
const ratios=[['original','Original'],['1:1','Square (1:1)'],['9:16','Portrait (9:16)'],['4:5','Portrait (4:5)'],['16:9','Wide (16:9)'],['3:2','Photo (3:2)'],['4:3','Camcorder (4:3)']];
function frameControls() {
  return segment('Fit','fit',[['crop','Crop'],['contain','Fit inside'],['stretch','Stretch']])+range('Stretch amount','stretch',0,100,1)+
    '<div class="control-group"><p class="label">Orientation</p><div class="toggle-row"><button id="rotate" type="button" class="toggle">'+icon('rotate')+'<span id="rotation-label">Rotate</span></button><button id="mirror" type="button" class="toggle" aria-pressed="'+activeSettings().mirror+'">'+icon('flip')+'Mirror</button></div></div>';
}
function buildInspector() {
  const aspect=select('Aspect ratio','aspect',ratios);
  const frame=section('Framing',frameControls());
  const light=range('Exposure','exposure',-2,2,.1)+range('Brightness','brightness',25,175,1)+range('Contrast','contrast',25,175,1)+range('Saturation','saturation',0,200,1)+range('Warmth','warmth',-100,100,1);
  let essentials, advanced;
  const vhs=segment('Camcorder / VHS','vhs',[['off','Off'],['camcorder','Normal'],['gym','Warm gym'],['night','Night'],['grain','Grainy'],['tape','Tape']],{className:'vhs-presets',count:3});
  if(mode==='video'){
    const direction=select('Direction','mode',[['bounce','Ping-pong'],['reverse','Reverse'],['forward','Forward'],['back','Reverse ping-pong']]);
    essentials=direction+aspect+select('Frame rate','fps',[[12,'12 fps'],[15,'15 fps'],[18,'18 fps'],[24,'24 fps'],[25,'25 fps'],[30,'30 fps'],[50,'50 fps'],[60,'60 fps']])+range('Speed','speed',.5,3,.05);
    const motion=segment('Easing','feel',[['linear','Linear'],['smooth','Smooth'],['snap','Snap']])+range('Pause at each turn','pause',0,1000,20);
    advanced=frame+section('Light and color',light)+section('Motion',motion);
  }else{
    const looks=['Original','Crisp','Warm','Noir'];
    const presets='<div class="control-group looks"><p class="label">Look</p><div class="segmented" style="--count:4" aria-label="Color preset" role="group">'+looks.map(p=>'<button type="button" data-preset="'+p+'" aria-pressed="'+(preset===p)+'">'+p+'</button>').join('')+'</div></div>';
    essentials=presets+aspect;
    const finish=range('Vignette','vignette',0,100,1)+range('Sepia','sepia',0,100,1)+range('Blur','blur',0,12,.25);
    advanced=frame+section('Light and color',light)+section('Effects',finish);
  }
  $('inspector-controls').innerHTML=essentials+vhs+(mode==='photo'?segment('Film edges','filmEdges',[['off','Off'],['blue','Blue light leak']],{count:2}):'');
  $('advanced-controls').innerHTML=advanced;
  $('advanced-hint').textContent=mode==='video'?'Framing, motion and color':'Framing, light and effects';
  $('precise-trim').hidden=mode!=='video';
  syncInspector();syncDisabled();
}
function buildExportOptions() {
  if(mode==='photo'){
    exportOptions.innerHTML=segment('Format','format',[['png','PNG'],['jpeg','JPEG'],['webp','WebP']])+
      select('Long edge','resolution',[['full','Full size'],['720','720 px'],['1080','1080 px'],['1440','1440 px']])+range('Quality','quality',.1,1,.01);
  }else{
    const tiers=Object.entries(QUALITY_PRESETS).map(([id,p])=>'<button type="button" data-key="tier" data-val="'+id+'"><span class="quality-name">'+p.label+'<small>'+p.note+'</small></span><span class="quality-meta" data-meta="'+id+'"></span></button>').join('');
    const custom=select('Resolution','resolution',[['source','Source size (max 1920 px)'],['1440','Up to 1440p'],['1080','Up to 1080p'],['720','Up to 720p'],['480','Up to 480p'],['360','Up to 360p']])+
      range('Bitrate','bitrate',.25,16,.25)+
      select('Repeats','repeats',[[1,'1 time'],[2,'2 times'],[3,'3 times'],[5,'5 times'],[10,'10 times']]);
    exportOptions.innerHTML='<div class="control-group"><p class="label">Quality</p><div class="quality-list" role="group" aria-label="Quality">'+tiers+'</div></div>'+
      segment('Format','format',[['auto','Auto'],['mp4','MP4'],['webm','WebM'],['gif','GIF']])+
      '<details class="custom-quality"'+(activeSettings().tier==='custom'?' open':'')+'><summary>Custom</summary><div class="custom-body">'+custom+'</div></details>';
  }
  exportOptions.querySelectorAll('[data-unsupported]').forEach(el=>el.disabled=true);
  syncInspector();
}
// Dimensions and size estimates for the sheet come from the same plan the encoder uses.
function syncExportSheet() {
  if(!ready()||!exportOptions.firstChild)return;
  const s=current(),settings=s.settings;
  let summary='',problem='';
  try{
    if(mode==='photo'){
      const size=photoSize(s.source,settings);
      summary=size.width+' × '+size.height+' px · '+settings.format.toUpperCase();
    }else{
      const gif=settings.format==='gif',plan=exportPlan(s.source,settings),q=videoQuality(settings);
      for(const id of Object.keys(QUALITY_PRESETS)){
        const option=exportPlan(s.source,{...settings,tier:id});
        exportOptions.querySelector('[data-meta="'+id+'"]').textContent=option.width+' × '+option.height+(option.problem?'':' · ~'+filesize(option.estimatedBytes));
      }
      $('ctl-resolution').value=q.resolution;
      const mbps=gif?0:plan.bitrate/1e6;
      $('ctl-bitrate').value=mbps;
      const rate=gif?'Not used by GIF':(q.mbps?'':'Auto · ')+Number(mbps.toFixed(2))+' Mbps';
      $('val-bitrate').textContent=rate;$('ctl-bitrate').setAttribute('aria-valuetext',rate);
      $('ctl-bitrate').disabled=gif;
      problem=plan.problem||(usableFormat(settings.format)?'':'This format is not available in this browser.');
      summary=outputType(settings,plan).toUpperCase()+' · '+plan.width+' × '+plan.height+' · '+plan.fps+' fps · '+plan.duration.toFixed(1)+' s\nAbout '+filesize(plan.estimatedBytes)+(gif?' (rough estimate)':' (estimate)')+' · no audio';
    }
  }catch(err){problem=err.message||'These settings cannot be exported.';}
  $('export-summary').textContent=problem||summary;
  $('export-summary').classList.toggle('error',Boolean(problem));
  $('start-export').disabled=Boolean(problem)||busy||exporting;
}
function syncInspector() {
  const settings=activeSettings();
  controls('button[data-key]').forEach(el=>el.setAttribute('aria-pressed',String(String(settings[el.dataset.key])===el.dataset.val)));
  controls('input[data-key],select[data-key]').forEach(el=>{
    if(String(el.value)!==String(settings[el.dataset.key]))el.value=settings[el.dataset.key];
    const out=$('val-'+el.dataset.key);if(out)out.textContent=numberText(el.dataset.key,settings[el.dataset.key]);
  });
  inspector.querySelectorAll('[data-preset]').forEach(el=>el.setAttribute('aria-pressed',String(preset===el.dataset.preset)));
  const stretch=inspector.querySelector('[data-group="stretch"]'); if(stretch)stretch.hidden=settings.fit!=='stretch';
  const quality=exportOptions.querySelector('[data-group="quality"]'); if(quality)quality.hidden=settings.format==='png';
  if($('rotation-label'))$('rotation-label').textContent='Rotate '+settings.rotation+'°';
  if($('mirror'))$('mirror').setAttribute('aria-pressed',String(settings.mirror));
  $('ctl-fps')?.querySelectorAll('option').forEach(option=>{option.disabled=settings.format==='gif'&&Number(option.value)>30;});
  syncExportSheet();
}
const originalSettings=()=>mode==='video'?{...defaults.video(),tier:'original'}:defaults.photo();
function sizeFor(session,settings) {return mode==='video'?videoSize(session.source,settings):photoSize(session.source,settings);}
function syncMeta() {
  const s=current(), has=ready(),isVideo=mode==='video';
  document.querySelector('.app').dataset.empty=String(!has);
  document.querySelector('.doc-head').hidden=!has;
  document.querySelector('.header-actions').hidden=!has;
  inspector.hidden=!has;
  $('doc-name').textContent=s.name;
  $('doc-meta').textContent=has?(isVideo?s.source.width+' × '+s.source.height+' px  /  '+s.source.duration.toFixed(2)+' s':s.source.naturalWidth+' × '+s.source.naturalHeight+' px'):(isVideo?'Start with a clip, then make it yours.':'Reframe an image and develop your own look.');
  $('empty').hidden=has;
  $('canvas-wrap').hidden=!has;
  $('preview-info').hidden=!has;
  $('compare').hidden=!has;
  $('compare').querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String((el.dataset.view==='original')===compare)));
  $('transport').hidden=!isVideo||!has;
  if(has){
    try{
      const dim=sizeFor(s,compare?originalSettings():s.settings);
      // A video comparison restores the framing only; trim and motion still play.
      $('preview-info').textContent=(compare&&isVideo?'Original framing · ':'')+dim.width+' × '+dim.height+' px';
    }catch{}
  }
  if(isVideo)syncTimeline();
  syncDisabled();
}
function cachedTimes(session,repeats=session.settings.repeats){
  if(!session.source)return [];
  const s=session.settings,key=JSON.stringify([s.start,s.end,s.mode,s.speed,s.fps,s.format,s.feel,s.pause,repeats,session.source.duration]);
  if(timelineCache.has(key))return timelineCache.get(key);
  const result=loopTimes({...s,repeats},session.source.duration);
  if(timelineCache.size>=4)timelineCache.delete(timelineCache.keys().next().value);
  timelineCache.set(key,result);return result;
}
function syncTimeline() {
  const {source,settings,time}=sessions.video;
  const has=Boolean(source); const duration=source?.duration||1;
  const max=duration.toFixed(3);
  $('scrub').max=max; $('scrub').value=has?time:0;
  $('trim-start').max=has?Math.max(0,settings.end-.01).toFixed(3):max;
  $('trim-end').max=max; $('trim-end').min=has?Math.min(duration,settings.start+.01).toFixed(3):0;
  if(document.activeElement!==$('trim-start'))$('trim-start').value=Number(settings.start).toFixed(2);
  if(document.activeElement!==$('trim-end'))$('trim-end').value=Number(settings.end).toFixed(2);
  $('trim-region').style.setProperty('--trim-left',100*settings.start/duration+'%');
  $('trim-region').style.setProperty('--trim-right',100*(1-settings.end/duration)+'%');
  for(const key of ['start','end']){const handle=$('trim-handle-'+key);const value=settings[key];handle.setAttribute('aria-valuemin',String(key==='start'?0:settings.start));handle.setAttribute('aria-valuemax',String(key==='start'?settings.end:duration));handle.setAttribute('aria-valuenow',String(value));handle.setAttribute('aria-valuetext',value.toFixed(2)+' seconds');}
  $('timecode').innerHTML=timecode(time)+' <span>/</span> '+timecode(has?duration:0);
  let label='Loop preview';
  if(has){try{const frames=cachedTimes(sessions.video);label=(frames.length/settings.fps).toFixed(2)+' s output';}catch{label='Shorten trim to preview';}}
  $('loop-duration').textContent=label;
  // Replacing the icon on every frame can swallow a tap on Pause.
  const playIcon=playing?'pause':'play';
  if($('play').dataset.icon!==playIcon){$('play').dataset.icon=playIcon;$('play').innerHTML=icon(playIcon);}
  $('play').setAttribute('aria-label',playing?'Pause preview':'Play preview');
}
function updateMode(next) {
  if(!['video','photo'].includes(next)||busy||exporting)return;
  stopPlayback();
  if (mode !== next) presetStatus('');
  mode=next;compare=false;clearPreview();
  renderPresetLibrary();
  try{history.replaceState(null,'','#'+mode)}catch{}
  document.querySelectorAll('.mode').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.mode===mode)));
  const isVideo=mode==='video';
  $('file').accept=isVideo?'video/*,.mp4,.webm,.mov,.m4v':'image/*,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif';
  $('pick-label').textContent=isVideo?'Choose video':'Choose photo';
  $('empty-title').textContent=isVideo?'Make a video loop.':'Edit a photo.';
  $('empty-text').textContent=isVideo?'Open a clip to trim it and play it back and forth.':'Open a photo to crop it and adjust the colors.';
  exportOptions.innerHTML='';
  $('filehint').textContent=isVideo?videoImportHint():photoImportHint();
  $('advanced').open=false;buildInspector();syncMeta();status('');
  requestRender();
}
function stopPlayback() {
  playing=false;playbackId++;
  if(frameRequest)cancelAnimationFrame(frameRequest);
  frameRequest=0;
  syncTimeline();
}
function beginPlayback() {
  if(mode!=='video'||!ready()||busy||exporting)return;
  if(playing){stopPlayback();return;}
  const s=sessions.video;
  try{if(!cachedTimes(s,1).length)throw new Error('Choose a trim range first.');}
  catch(err){status(err.message,true);return;}
  playing=true;const id=++playbackId;syncTimeline();
  let sequence=null,position=0,previous=0,last=-1;
  // The loop is re-read every frame, so speed, direction and easing edits apply while playing.
  const tick=now=>{
    if(!playing||id!==playbackId||mode!=='video'||s!==current())return;
    let next;
    try{next=cachedTimes(s,1);}catch(err){stopPlayback();status(err.message,true);return;}
    if(next!==sequence){
      position=previewFrameIndex(next,s.time,sequence?(position%sequence.length)/sequence.length:s.phase);
      sequence=next;last=-1;
    }else position+=Math.max(0,now-previous)*effectiveVideoFps(s.settings)/1000;
    previous=now;
    const i=Math.floor(position)%sequence.length;
    if(i!==last&&!preview.busy()){s.time=sequence[i];s.phase=i/sequence.length;last=i;syncTimeline();requestRender();}
    frameRequest=requestAnimationFrame(tick);
  };
  frameRequest=requestAnimationFrame(tick);
}
// Draws into an independent surface so a slow video seek cannot overwrite a newly selected photo.
const preview=createPreview({
  snapshot(){
    const s=current();
    if(!s.source||exporting)return null;
    const selectedMode=mode,settings=compare?defaults[selectedMode]():{...s.settings};
    if(selectedMode==='photo'&&settings.format==='jpeg'&&settings.background==='transparent')settings.background='#ffffff';
    return {mode:selectedMode,source:s.source,settings,time:s.time};
  },
  async draw({mode:selectedMode,source,settings,time}){
    // The video preview stays sharp whatever export quality is selected.
    const output=selectedMode==='video'?videoSize(source,{...settings,tier:'custom',resolution:'source'}):photoSize(source,settings);
    const maxSide=selectedMode==='photo'?1000:840;
    const scale=Math.min(1,maxSide/Math.max(output.width,output.height));
    const scratch=document.createElement('canvas');
    scratch.width=Math.max(1,Math.round(output.width*scale));scratch.height=Math.max(1,Math.round(output.height*scale));
    if(selectedMode==='video')await drawVideo(scratch,source,settings,time);
    else drawPhoto(scratch,source,previewPhotoSettings(settings,scratch.width,output.width));
    return scratch;
  },
  publish({mode:selectedMode,settings},scratch){
    canvasWrap.dataset.transparent=String(selectedMode==='photo'&&settings.background==='transparent');
    const w=scratch.width,h=scratch.height;
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;fitPreview();}
    const ctx=canvas.getContext('2d');ctx.clearRect(0,0,w,h);ctx.drawImage(scratch,0,0);
  },
  fail(job,err){stopPlayback();status(err.message||'Preview failed. Try a smaller file.',true);},
  release(scratch){scratch.width=1;scratch.height=1;}
});
function requestRender(){preview.request();}
// Never leave the previous file or workspace on screen while the next one is still decoding.
function clearPreview(){preview.invalidate();canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);}

async function decodePhoto(file) {
  const verified=await preflightLargePhoto(file);
  const url=URL.createObjectURL(file);
  const image=new Image();
  try{
    await new Promise((resolve,reject)=>{
      image.onload=resolve;image.onerror=()=>reject(new Error('This image could not be decoded. Try JPEG, PNG or WebP.'));image.src=url;
    });
    if(verified&&(image.naturalWidth!==verified.width||image.naturalHeight!==verified.height))throw new Error('The PNG dimensions changed during decoding. Try a smaller image.');
    return image;
  }finally{URL.revokeObjectURL(url);}
}
function inferFileMode(file){
  if(file.type.startsWith('image/'))return 'photo';
  if(file.type.startsWith('video/'))return 'video';
  if(/\.(png|jpe?g|webp|gif|avif|heic|heif|bmp|svg)$/i.test(file.name))return 'photo';
  if(/\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name))return 'video';
  return mode;
}
// A backgrounded decoder may never settle. Recover the editor and dispose late video handles.
function boundedOpen(factory,limit,message){
  return new Promise((resolve,reject)=>{
    let expired=false;
    const timer=setTimeout(()=>{expired=true;reject(new Error(message));},limit);
    Promise.resolve().then(factory).then(value=>{
      clearTimeout(timer);if(expired)value?.dispose?.();else resolve(value);
    },err=>{clearTimeout(timer);reject(err);});
  });
}
async function openMedia(file=null){
  if(busy||exporting)return;
  if(file&&inferFileMode(file)!==mode)updateMode(inferFileMode(file));
  const selectedMode=mode,s=current();
  busy=true;
  let source;
  try{
    stopPlayback();compare=false;preview.invalidate();
    $('loading').hidden=false;$('loading-text').textContent=file?'Opening media.':selectedMode==='video'?'Making a sample clip.':'Making a sample image.';
    status(file?'Decoding your file.':'Generating an original sample.');syncDisabled();
    source=await boundedOpen(()=>selectedMode==='video'?(file?loadVideo(file):sampleVideo()):(file?decodePhoto(file):samplePhoto()),
      selectedMode==='video'?75000:30000,'Opening this '+selectedMode+' took too long. Try again or choose a different file.');
    const fresh=freshSettings(selectedMode,source);
    const pinned=file?pinnedLooks[selectedMode]:null;
    const nextSettings=pinned?applyPreset(selectedMode,fresh,pinned):fresh;
    // An in-flight seek on the old video never settles once it is disposed.
    const old=s.source;void preview.idle().then(()=>old?.dispose?.());
    clearPreview();s.phase=0;
    s.source=source;s.name=file?file.name:(selectedMode==='video'?'Sample: mountain dusk':'Sample: mountain light');s.isSample=!file;
    s.settings=nextSettings;
    if(selectedMode==='video')s.time=0;else preset=pinned?'':'Original';
    $('advanced').open=false;status(pinned?'Applied pinned '+selectedMode+' look.':'');
    if(pinned)presetStatus('Applied pinned '+selectedMode+' look.');
  }catch(err){source?.dispose?.();status(err.message||'Could not open this file.',true);}
  finally{busy=false;$('loading').hidden=true;buildInspector();syncMeta();requestRender();if(source&&s.source===source)$('doc-name').focus({preventScroll:true});}
}
function setSetting(key,value){
  const settings=activeSettings();
  if(['fps','repeats','speed','pause','rotation','stretch','brightness','contrast','saturation','warmth','sepia','blur','exposure','vignette','quality','bitrate'].includes(key))value=Number(value);
  if(mode==='video'){
    // Editing resolution or bitrate by hand leaves the preset, starting from what it was using.
    if((key==='resolution'||key==='bitrate')&&settings.tier!=='custom'){
      settings.resolution=videoQuality(settings).resolution;settings.bitrate=0;settings.tier='custom';
    }
    if(key==='tier')settings.bitrate=0;
  }
  settings[key]=value;
  if(mode==='video'&&settings.format==='gif'&&settings.fps>30)settings.fps=30;
  if(mode==='photo'&&['brightness','contrast','saturation','warmth','sepia','blur','exposure','vignette'].includes(key))preset='';
  const wasComparing=compare;
  if(compare){compare=false;preview.invalidate();}
  syncInspector();syncMeta();
  // Export-only settings leave the preview pixels alone.
  const exportOnly=mode==='video'?['format','repeats','tier','resolution','bitrate']:['quality'];
  if(wasComparing||!exportOnly.includes(key))requestRender();
}
function choosePreset(name) {
  const looks={
    Original:{brightness:100,contrast:100,saturation:100,warmth:0,sepia:0,blur:0,exposure:0,vignette:0},
    Crisp:{brightness:102,contrast:118,saturation:108,warmth:-4,sepia:0,blur:0,exposure:.1,vignette:5},
    Warm:{brightness:103,contrast:105,saturation:110,warmth:26,sepia:8,blur:0,exposure:.1,vignette:8},
    Noir:{brightness:100,contrast:127,saturation:0,warmth:0,sepia:0,blur:0,exposure:0,vignette:25}
  };
  const settings=activeSettings();
  if(!Object.hasOwn(looks,name))return;
  Object.assign(settings,looks[name]);
  preset=name;compare=false;preview.invalidate();syncInspector();syncMeta();requestRender();
}
function seekTo(v){
  if(!sessions.video.source||mode!=='video')return;
  stopPlayback();sessions.video.time=clamp(Number(v)||0,0,sessions.video.source.duration);syncTimeline();requestRender();
}
// live: applied while typing, so it skips unfinished values and leaves the field alone.
function trimChange(key,raw,live=false){
  if(!sessions.video.source)return;
  if(live){
    const {settings,source}=sessions.video,value=Number(raw);
    if(raw===''||value<0||value>source.duration||(key==='start'?value>=settings.end:value<=settings.start))return;
  }
  stopPlayback();
  const s=sessions.video, duration=s.source.duration,epsilon=Math.min(.01,duration/2);
  const parsed=Number(raw);
  if(Number.isFinite(parsed)&&raw!==''){
    if(key==='start')s.settings.start=clamp(parsed,0,s.settings.end-epsilon);
    else s.settings.end=clamp(parsed,s.settings.start+epsilon,duration);
  }
  if(!live){$('trim-start').value=s.settings.start.toFixed(2);$('trim-end').value=s.settings.end.toFixed(2);}
  // Show the frame at the edge being moved.
  s.time=s.settings[key];
  syncTimeline();requestRender();
}
function resetEdits(){
  if(!ready()||busy||exporting)return;
  stopPlayback();compare=false;preview.invalidate();
  const s=current();s.settings=freshSettings(mode,s.source);if(mode==='video'){s.time=0;s.phase=0;}else preset='Original';
  buildInspector();syncMeta();status('Edits reset. Original media is unchanged.');requestRender();
}
function clearExport(){
  if(exportUrl){URL.revokeObjectURL(exportUrl);exportUrl=null;}
  $('save-file').removeAttribute('href');$('save-file').removeAttribute('download');$('save-file').hidden=true;
}
function sourceDownloadFilename(engineName, sourceName, isSample){
  if(isSample || typeof sourceName!=='string')return engineName;
  const base=sourceName.split(/[\\/]/).pop().replace(/^[A-Za-z]:/,'')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/gu,'')
    .normalize('NFC').replace(/^[.\s]+|[.\s]+$/g,'');
  const dot=base.lastIndexOf('.');
  const raw=(dot>0?base.slice(0,dot):base).replace(/[<>:"|?*\s]+/g,'-').replace(/-+/g,'-').replace(/\.+/g,'.').replace(/^[.\-]+|[.\-]+$/g,'');
  const encoder=new TextEncoder();
  const parts=typeof Intl.Segmenter==='function'?Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(raw),p=>p.segment):Array.from(raw);
  let stem='',bytes=0,count=0;
  for(const part of parts){
    const b=encoder.encode(part).length,n=Array.from(part).length;
    if(bytes+b>120||count+n>64)break;
    stem+=part;bytes+=b;count+=n;
  }
  stem=stem.replace(/[.\-]+$/g,'');
  const ext=engineName.lastIndexOf('.');
  return stem&&ext>0?engineName.slice(0,ext)+'-'+stem+engineName.slice(ext):engineName;
}
function prepareDownload(result){
  clearExport();exportUrl=URL.createObjectURL(result.blob);
  $('save-file').href=exportUrl;$('save-file').download=result.filename;$('save-file').hidden=false;
}
function showSetup(){
  clearExport();
  $('export-title').textContent=mode==='video'?'Export video':'Export photo';
  $('export-setup').hidden=false;$('export-status').hidden=true;$('close-export').hidden=false;
  buildExportOptions();syncDisabled();
}
function openExport(){
  if(!ready()||busy||exporting)return;
  stopPlayback();showSetup();exportDialog.showModal();exportDialog.scrollTop=0;
}
function showProgress(value){
  if(typeof value==='object'&&value)value=value.progress;
  if(!Number.isFinite(value))return;
  const pct=clamp(value<=1?Math.round(value*100):Math.round(value),0,100);
  $('export-progress').value=pct;$('export-percent').textContent=pct+'%';
}
async function doExport() {
  if(!ready()||busy||exporting||$('start-export').disabled)return;
  stopPlayback();exporting=true;preview.invalidate();
  clearExport();controller=new AbortController();
  const selectedMode=mode,s=current(),settings={...s.settings};
  $('export-title').textContent='Preparing export';$('export-description').textContent=selectedMode==='video'?'Encoding frames on your device. Keep this tab open.':'Rendering your photograph locally.';
  $('cancel-export').hidden=false;$('cancel-export').disabled=false;$('cancel-export').textContent='Cancel';$('done-export').hidden=true;$('back-export').hidden=true;
  $('export-progress').hidden=false;showProgress(0);
  $('export-setup').hidden=true;$('export-status').hidden=false;$('close-export').hidden=true;
  // The Export button just disappeared; keep keyboard focus inside the sheet.
  $('cancel-export').focus();
  syncDisabled();status('Export in progress…');
  try{
    // An in-flight preview seek uses the same video queue. Let it complete before export.
    const signal=controller.signal;
    let onAbort;
    try{
      await Promise.race([
        preview.idle(),
        new Promise((_,reject)=>{
          onAbort=()=>reject(new DOMException('Canceled','AbortError'));
          signal.addEventListener('abort',onAbort,{once:true});
          if(signal.aborted)onAbort();
        })
      ]);
    }finally{
      if(onAbort)signal.removeEventListener('abort',onAbort);
    }
    if(controller.signal.aborted)throw new DOMException('Canceled','AbortError');
    const result=selectedMode==='video'?await exportVideo(s.source,settings,{signal:controller.signal,onProgress:showProgress}):await exportPhoto(s.source,settings);
    if(controller.signal.aborted)throw new DOMException('Canceled','AbortError');
    result.filename=sourceDownloadFilename(result.filename,s.name,s.isSample);
    prepareDownload(result);showProgress(1);
    $('export-title').textContent='Export ready';
    const original=selectedMode==='video'?s.source.size:0;
    $('export-description').textContent=filesize(result.blob.size)+' · '+result.width+' × '+result.height+' px · '+result.filename+
      (original?'\nSource file: '+filesize(original)+(result.blob.size>=original?'. For a smaller file, choose a lower quality.':'.'):'');
    status('Export ready: '+result.filename);
  }catch(err){
    const canceled=err.name==='AbortError'||controller.signal.aborted;
    $('export-title').textContent=canceled?'Export canceled':'Could not export';
    $('export-description').textContent=canceled?'Your original and edits are safe.':(err.message||'Try a lower resolution or another format.');
    $('export-progress').hidden=true;$('export-percent').textContent='';
    status(canceled?'Export canceled':$('export-description').textContent,!canceled);
  }finally{
    exporting=false;controller=null;$('cancel-export').hidden=true;$('done-export').hidden=false;$('back-export').hidden=false;$('close-export').hidden=false;syncDisabled();requestRender();
    // Escape can close the sheet mid-export, while the header button is still disabled.
    $(!exportDialog.open?'export':$('save-file').hidden?'back-export':'save-file').focus();
  }
}
function cancelExport() {
  if(controller){controller.abort();$('cancel-export').disabled=true;$('cancel-export').textContent='Canceling…';}
}
const presetList = $('preset-list');
const presetDownload = $('preset-download');
const presetModeLabel = value => value === 'photo' ? 'Photo' : 'Video';
let savedPresets = [];
let presetUrl = null;
let readingPreset = false;
const pinnedLooks = { video: null, photo: null };

function selectedPreset() {
  return savedPresets.find(record => record.mode === mode && record.name === presetList.value);
}

function presetStatus(message, error = false) {
  const output = $('preset-status');
  output.textContent = message;
  output.classList.toggle('error', error);
}

function syncPresetActions() {
  const locked = busy || exporting;
  $('preset-help').hidden = ready();
  $('preset-help').textContent = 'Open ' + (mode === 'photo' ? 'a photo' : 'a video') + ' to save or apply a look.';
  const selected = Boolean(selectedPreset());
  $('preset-name').disabled = $('preset-save').disabled = locked || !ready();
  presetList.disabled = locked || !selected;
  $('preset-apply').disabled = locked || !ready() || !selected;
  $('preset-delete').disabled = locked || !selected;
  $('preset-upload').disabled = locked || readingPreset;
  presetDownload.hidden = locked || !presetUrl;
  const pinButton = $('preset-pin');
  const pinned = Boolean(pinnedLooks[mode]);
  pinButton.setAttribute('aria-pressed', String(pinned));
  pinButton.classList.toggle('primary', pinned);
  pinButton.classList.toggle('secondary', !pinned);
  pinButton.disabled = locked || (!pinned && !ready());
  $('preset-pin-status').textContent = pinned
    ? presetModeLabel(mode) + ' look pinned. New files reuse it; trim and export settings start fresh. Click again to unpin.'
    : 'Pin a snapshot of this look for new ' + mode + ' files in this session.';
}

function clearPresetDownload() {
  if (presetUrl) URL.revokeObjectURL(presetUrl);
  presetUrl = null;
  presetDownload.removeAttribute('href');
  presetDownload.removeAttribute('download');
}

function syncPresetDownload() {
  clearPresetDownload();
  const record = selectedPreset();
  if (record) {
    const blob = new Blob([serializePreset(record)], { type: 'application/json' });
    const slug = record.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
    presetUrl = URL.createObjectURL(blob);
    presetDownload.href = presetUrl;
    presetDownload.download = ['framefold', record.mode, slug].filter(Boolean).join('-') + '.framefold.json';
  }
  syncPresetActions();
}

function renderPresetLibrary(preferred = presetList.value) {
  $('preset-mode').textContent = presetModeLabel(mode);
  const records = savedPresets.filter(record => record.mode === mode);
  const options = records.map(record => new Option(record.name, record.name));
  presetList.replaceChildren(...(options.length ? options : [new Option('No saved presets', '')]));
  if (records.some(record => record.name === preferred)) presetList.value = preferred;
  syncPresetDownload();
}

function refreshPresetLibrary() {
  try {
    savedPresets = readPresetLibrary(window.localStorage);
    renderPresetLibrary();
  } catch {
    presetStatus('The saved preset library could not be read in this browser.', true);
  }
}

function saveToPresetLibrary(record) {
  savedPresets = addPreset(window.localStorage, record);
  renderPresetLibrary(record.mode === mode ? record.name : undefined);
}

$('preset-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || exporting || !ready()) return;
  const field = $('preset-name');
  try {
    const record = capturePreset(mode, field.value, activeSettings());
    saveToPresetLibrary(record);
    field.value = '';
    presetStatus('Saved “' + record.name + '”.');
  } catch (error) {
    presetStatus(error instanceof DOMException ? 'This browser could not save the preset.' : error.message, true);
  }
});

$('preset-pin').addEventListener('click', () => {
  if (busy || exporting) return;
  if (pinnedLooks[mode]) {
    pinnedLooks[mode] = null;
    syncPresetActions();
    presetStatus('Unpinned ' + mode + ' look. New ' + mode + ' imports use defaults.');
    return;
  }
  if (!ready()) return;
  try {
    pinnedLooks[mode] = capturePreset(mode, 'Pinned session look', activeSettings());
    syncPresetActions();
    presetStatus('Pinned ' + mode + ' look snapshot for new ' + mode + ' imports. Session only; edits do not change it.');
  } catch (error) {
    presetStatus(error?.message || 'Could not pin the current look.', true);
  }
});

presetList.addEventListener('change', syncPresetDownload);
$('preset-apply').addEventListener('click', () => {
  const record = selectedPreset();
  if (busy || exporting || !ready() || !record) return;
  current().settings = applyPreset(mode, activeSettings(), record);
  if (mode === 'photo') preset = '';
  compare = false;
  preview.invalidate();
  syncInspector();
  syncMeta();
  requestRender();
  presetStatus('Applied “' + record.name + '”.');
});

$('preset-delete').addEventListener('click', () => {
  const record = selectedPreset();
  if (busy || exporting || !record || !window.confirm('Delete “' + record.name + '” from saved presets?')) return;
  try {
    savedPresets = deletePreset(window.localStorage, record.mode, record.name);
    renderPresetLibrary();
    $('preset-upload').focus();
    presetStatus('Deleted “' + record.name + '”.');
  } catch {
    presetStatus('This browser could not delete the preset.', true);
  }
});

$('preset-upload').addEventListener('click', () => $('preset-file').click());
$('preset-file').addEventListener('change', async () => {
  const input = $('preset-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file || busy || exporting || readingPreset) return;
  readingPreset = true;
  syncPresetActions();
  presetStatus('Reading preset…');
  try {
    const record = await readPresetFile(file);
    saveToPresetLibrary(record);
    const workspace = presetModeLabel(record.mode);
    const next = record.mode === mode && ready() ? ' Choose Apply to use it.' : ' Open media in ' + workspace + ' to apply it.';
    presetStatus('Imported “' + record.name + '” into ' + workspace + '.' + next);
  } catch (error) {
    presetStatus(error instanceof DOMException ? 'This browser could not read or save the preset.' : error.message, true);
  } finally {
    readingPreset = false;
    syncPresetActions();
  }
});

window.addEventListener('storage', event => {
  if (event.key === PRESET_KEY || event.key === null) refreshPresetLibrary();
});

for(const root of controlRoots){
  root.addEventListener('click',event=>{
    const el=event.target.closest('button');if(!el||!ready()||busy||exporting)return;
    if(el.dataset.key!==undefined){setSetting(el.dataset.key,el.dataset.val);return;}
    if(el.dataset.preset){choosePreset(el.dataset.preset);return;}
    if(el.id==='rotate')setSetting('rotation',(activeSettings().rotation+90)%360);
    if(el.id==='mirror')setSetting('mirror',!activeSettings().mirror);
  });
  root.addEventListener('input',event=>{
    const el=event.target;
    if(el.type==='range'&&el.dataset.key!==undefined&&ready()&&!busy&&!exporting)setSetting(el.dataset.key,el.value);
  });
  root.addEventListener('change',event=>{
    const el=event.target;
    if(el.tagName==='SELECT'&&el.dataset.key!==undefined&&ready()&&!busy&&!exporting)setSetting(el.dataset.key,el.value);
  });
}
document.querySelectorAll('.mode').forEach(el=>el.addEventListener('click',()=>updateMode(el.dataset.mode)));
$('open-file').addEventListener('click',()=>$('file').click());$('pick').addEventListener('click',()=>$('file').click());
$('file').addEventListener('change',()=>{const file=$('file').files?.[0];$('file').value='';if(file)void openMedia(file);});
$('sample').addEventListener('click',()=>void openMedia());
$('stage').addEventListener('dragenter',e=>{e.preventDefault();if(busy||exporting)return;dragDepth++;$('stage').dataset.dragging='true';});
$('stage').addEventListener('dragover',e=>{e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect=busy||exporting?'none':'copy';});
$('stage').addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)delete $('stage').dataset.dragging;});
$('stage').addEventListener('drop',e=>{e.preventDefault();dragDepth=0;delete $('stage').dataset.dragging;const file=e.dataTransfer?.files?.[0];if(file)void openMedia(file);});
window.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault();});
window.addEventListener('drop',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault();});
window.addEventListener('paste',e=>{
  if(e.defaultPrevented||busy||exporting)return;
  const el=(e.target instanceof Element?e.target:e.target?.parentElement)||
    (document.activeElement instanceof Element?document.activeElement:null);
  if(el&&(el.isContentEditable||el.closest('input,textarea,select,[contenteditable]:not([contenteditable="false" i]),[role="textbox"],[role="combobox"]')))return;
  if([...document.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"]')].some(m=>
    (m.tagName!=='DIALOG'||m.open)&&!m.closest('[hidden],[aria-hidden="true"]')&&
    m.getClientRects().length>0&&getComputedStyle(m).visibility!=='hidden'))return;
  const dt=e.clipboardData;
  if(!dt)return;
  const isMediaType=t=>typeof t==='string'&&/^(image|video)\/.+/.test(t);
  let file=null;
  for(const f of dt.files||[]){if(isMediaType(f?.type)){file=f;break;}}
  if(!file){
    for(const item of dt.items||[]){
      if(item?.kind!=='file'||(item.type&&!isMediaType(item.type)))continue;
      const f=item.getAsFile?.();
      if(isMediaType(f?.type)){file=f;break;}
    }
  }
  if(!file)return;
  e.preventDefault();
  void openMedia(file);
});
$('play').addEventListener('click',beginPlayback);
$('rewind').addEventListener('click',()=>seekTo(sessions.video.settings.start));
$('scrub').addEventListener('input',()=>seekTo($('scrub').value));
for(const key of ['start','end']){
  const field=$('trim-'+key);
  field.addEventListener('input',()=>trimChange(key,field.value,true));
  field.addEventListener('change',()=>trimChange(key,field.value));
}
for(const key of ['start','end']){
  const handle=$('trim-handle-'+key);
  const applyPointer=e=>{const s=sessions.video;if(!s.source)return;const rect=$('scrub').getBoundingClientRect();trimChange(key,clamp((e.clientX-rect.left)/rect.width,0,1)*s.source.duration);};
  handle.addEventListener('pointerdown',e=>{if(handle.disabled||e.button!==0)return;e.preventDefault();handle.focus();handle.setPointerCapture(e.pointerId);applyPointer(e);});
  handle.addEventListener('pointermove',e=>{if(handle.hasPointerCapture(e.pointerId))applyPointer(e);});
  handle.addEventListener('pointerup',e=>{if(handle.hasPointerCapture(e.pointerId)){applyPointer(e);handle.releasePointerCapture(e.pointerId);}});
  handle.addEventListener('keydown',e=>{if(!sessions.video.source)return;const s=sessions.video;let value=s.settings[key],delta=e.shiftKey?.01:.1;if(e.key==='ArrowLeft'||e.key==='ArrowDown')value-=delta;else if(e.key==='ArrowRight'||e.key==='ArrowUp')value+=delta;else if(e.key==='Home')value=key==='start'?0:s.settings.start+.01;else if(e.key==='End')value=key==='start'?s.settings.end-.01:s.source.duration;else return;e.preventDefault();trimChange(key,value);});
}
$('compare').addEventListener('click',event=>{
  const el=event.target.closest('button');if(!el||!ready()||busy||exporting)return;
  compare=el.dataset.view==='original';preview.invalidate();syncMeta();requestRender();
});
$('reset').addEventListener('click',resetEdits);$('export').addEventListener('click',openExport);
$('start-export').addEventListener('click',()=>void doExport());
$('cancel-export').addEventListener('click',cancelExport);
$('back-export').addEventListener('click',()=>{
  showSetup();
  (exportOptions.querySelector('button[aria-pressed=true]:not(:disabled)')||$('close-export')).focus();
});
$('close-export').addEventListener('click',()=>exportDialog.close());
$('done-export').addEventListener('click',()=>exportDialog.close());
// The close event arrives after close() returns, so the sheet may already be open again.
exportDialog.addEventListener('close',()=>{if(exportDialog.open)return;cancelExport();clearExport();exportOptions.innerHTML='';});
exportDialog.addEventListener('cancel',e=>{if(exporting){e.preventDefault();cancelExport();}});
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.target?.matches?.('input,textarea,select,button,a[href],summary,[contenteditable]')||exportDialog.open||exporting||busy||mode!=='video'||!ready())return;
  if(e.code==='Space'){e.preventDefault();beginPlayback();}
  else if(e.code==='ArrowLeft'||e.code==='ArrowRight'){e.preventDefault();seekTo(sessions.video.time+(e.code==='ArrowLeft'?-1:1)/sessions.video.settings.fps);}
});
window.addEventListener('pagehide',e=>{if(e.persisted)return;clearPresetDownload();clearExport();sessions.video.source?.dispose?.();});
refreshPresetLibrary();
updateMode(mode);
