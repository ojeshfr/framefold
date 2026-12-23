import {drawPhoto, exportPhoto, photoSize, samplePhoto, GLITCH_STYLES, glitchLayout} from './photo.mjs?v=4';
import {loadVideo, sampleVideo, drawVideo, exportVideo, videoSize, loopTimes, videoFormats} from './video.mjs';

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
function fitPreview(){
  const availableWidth=canvasWrap.clientWidth,availableHeight=canvasWrap.clientHeight;
  if(!availableWidth||!availableHeight||!canvas.width||!canvas.height)return;
  const scale=Math.min(1,availableWidth/canvas.width,availableHeight/canvas.height);
  canvas.style.width=(canvas.width*scale)+'px';canvas.style.height=(canvas.height*scale)+'px';
}
if(typeof ResizeObserver==='function'){new ResizeObserver(fitPreview).observe(canvasWrap);}
else window.addEventListener('resize',fitPreview);
const defaults = {
  video: () => ({start:0,end:1,mode:'bounce',speed:1,aspect:'original',fit:'crop',stretch:100,mirror:false,rotation:0,background:'#111111',feel:'linear',pause:0,fps:24,resolution:'720',repeats:1,format:'auto'}),
  photo: () => ({aspect:'original',fit:'crop',rotation:0,mirror:false,brightness:100,contrast:100,saturation:100,warmth:0,sepia:0,blur:0,exposure:0,vignette:0,resolution:'full',format:'png',quality:.92,stretch:100,background:'transparent',glitchSeed:null,glitchStyle:'auto',glitchIntensity:70})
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
let renderRevision = 0, renderRunning = false, renderPending = false;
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
function exportAvailable() {return mode==='photo' || usableFormat(activeSettings().format);}
function syncDisabled() {
  document.querySelectorAll('.mode').forEach(el=>el.disabled=busy||exporting);
  $('open-file').disabled=busy||exporting;
  $('pick').disabled=busy||exporting;$('sample').disabled=busy||exporting;
  $('export').disabled=!ready()||busy||exporting||!exportAvailable();
  $('reset').disabled=!ready()||busy||exporting;
  $('compare').disabled=!ready()||busy||exporting;
  const timelineReady=mode==='video'&&ready()&&!busy&&!exporting;
  ['play','rewind','scrub','trim-start','trim-end','trim-handle-start','trim-handle-end'].forEach(id=>$(id).disabled=!timelineReady);
  inspector.querySelectorAll('button,input,select').forEach(el=>{
    el.disabled=!ready()||busy||exporting||el.dataset.unsupported==='true';
  });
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
  return value+'%';
}
function range(label,key,min,max,step) {
  const val=activeSettings()[key];
  return '<div class="control-group" data-group="'+key+'"><label class="label" for="ctl-'+key+'"><span>'+label+'</span><output class="control-value" id="val-'+key+'" for="ctl-'+key+'">'+numberText(key,val)+'</output></label><div class="slider-wrap"><input id="ctl-'+key+'" type="range" data-key="'+key+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'"></div></div>';
}
function select(label,key,options) {
  return '<label class="control-row" for="ctl-'+key+'">'+label+'<select id="ctl-'+key+'" data-key="'+key+'">'+options.map(([value,text])=>'<option value="'+value+'"'+(String(activeSettings()[key])===String(value)?' selected':'')+'>'+text+'</option>').join('')+'</select></label>';
}
const ratios=[['original','Original'],['1:1','Square (1:1)'],['9:16','Portrait (9:16)'],['4:5','Portrait (4:5)'],['16:9','Wide (16:9)'],['3:2','Photo (3:2)']];
function frameControls() {
  return segment('Fit','fit',[['crop','Crop'],['contain','Fit inside'],['stretch','Stretch']])+range('Stretch amount','stretch',0,100,1)+
    '<div class="control-group"><p class="label">Orientation</p><div class="toggle-row"><button id="rotate" type="button" class="toggle">'+icon('rotate')+'<span id="rotation-label">Rotate</span></button><button id="mirror" type="button" class="toggle" aria-pressed="'+activeSettings().mirror+'">'+icon('flip')+'Mirror</button></div></div>';
}
function buildInspector() {
  const aspect=select('Aspect ratio','aspect',ratios);
  const frame=section('Framing',frameControls());
  let essentials, advanced;
  if(mode==='video'){
    const direction=select('Direction','mode',[['bounce','Ping-pong'],['reverse','Reverse'],['forward','Forward'],['back','Reverse ping-pong']]);
    essentials=direction+aspect+range('Speed','speed',.5,3,.05);
    const motion=segment('Easing','feel',[['linear','Linear'],['smooth','Smooth'],['snap','Snap']])+range('Pause at each turn','pause',0,1000,20);
    const output=segment('Format','format',[['auto','Auto'],['mp4','MP4'],['webm','WebM'],['gif','GIF']])+
      select('Resolution','resolution',[['480','480p'],['720','720p'],['1080','1080p'],['1440','1440p']])+
      select('Frame rate','fps',[[12,'12 fps'],[15,'15 fps'],[24,'24 fps'],[30,'30 fps'],[60,'60 fps']])+
      select('Repeats','repeats',[[1,'1 time'],[2,'2 times'],[3,'3 times'],[5,'5 times'],[10,'10 times']])+
      '<p class="mini-note">Silent loops up to 45 seconds. Resolution sets the short edge; the long edge is limited to 1,920 px.</p>';
    advanced=frame+section('Motion',motion)+section('Export settings',output);
  }else{
    const looks=['Original','Crisp','Warm','Noir','Glitchcore'];
    const presets='<div class="control-group looks"><p class="label">Look</p><div class="segmented" style="--count:5" aria-label="Color preset" role="group">'+looks.map(p=>'<button type="button" data-preset="'+p+'" aria-pressed="'+(preset===p)+'">'+p+'</button>').join('')+'</div></div>';
    essentials=presets+aspect;
    const light=range('Exposure','exposure',-2,2,.1)+range('Brightness','brightness',25,175,1)+range('Contrast','contrast',25,175,1)+range('Saturation','saturation',0,200,1)+range('Warmth','warmth',-100,100,1);
    const finish=range('Glitch intensity','glitchIntensity',0,100,1)+range('Vignette','vignette',0,100,1)+range('Sepia','sepia',0,100,1)+range('Blur','blur',0,12,.25);
    const output=segment('Format','format',[['png','PNG'],['jpeg','JPEG'],['webp','WebP']])+select('Long edge','resolution',[['full','Full size'],['720','720 px'],['1080','1080 px'],['1440','1440 px']])+range('Quality','quality',.1,1,.01);
    advanced=frame+section('Light and color',light)+section('Effects',finish)+section('Export settings',output);
  }
  $('inspector-controls').innerHTML=essentials;
  $('advanced-controls').innerHTML=advanced;
  $('glitch-tools').innerHTML=mode==='photo'?
    select('Glitch style','glitchStyle',[['auto','Random style'],...GLITCH_STYLES.map(s=>[s.id,s.name])])+
    '<button id="shuffle-glitch" type="button" class="button secondary">Shuffle</button>':'';
  $('precise-trim').hidden=mode!=='video';
  syncInspector();syncDisabled();
}
function syncInspector() {
  const settings=activeSettings();
  inspector.querySelectorAll('button[data-key]').forEach(el=>el.setAttribute('aria-pressed',String(String(settings[el.dataset.key])===el.dataset.val)));
  inspector.querySelectorAll('input[data-key],select[data-key]').forEach(el=>{
    if(String(el.value)!==String(settings[el.dataset.key]))el.value=settings[el.dataset.key];
    const out=$('val-'+el.dataset.key);if(out)out.textContent=numberText(el.dataset.key,settings[el.dataset.key]);
  });
  const glitchActive=Number.isInteger(settings.glitchSeed);
  inspector.querySelectorAll('[data-preset]').forEach(el=>{
    const isGlitch=el.dataset.preset==='Glitchcore';
    el.setAttribute('aria-pressed',String(isGlitch?glitchActive:!glitchActive&&preset===el.dataset.preset));
    if(isGlitch)el.setAttribute('aria-label',glitchActive?'Glitchcore look selected':'Apply a random Glitchcore look');
  });
  $('glitch-tools').hidden=!glitchActive;
  if(glitchActive){
    const family=glitchLayout(settings.glitchSeed,settings.glitchStyle).name;
    const auto=$('ctl-glitchStyle')?.querySelector('option[value="auto"]');
    if(auto)auto.textContent=settings.glitchStyle==='auto'?'Random: '+family:'Random style';
    $('shuffle-glitch').setAttribute('aria-label',settings.glitchStyle==='auto'?'Shuffle to a different Glitchcore style':'Shuffle the '+family+' effect');
  }
  const intensity=inspector.querySelector('[data-group="glitchIntensity"]');if(intensity)intensity.hidden=!glitchActive;
  const stretch=inspector.querySelector('[data-group="stretch"]'); if(stretch)stretch.hidden=settings.fit!=='stretch';
  const quality=inspector.querySelector('[data-group="quality"]'); if(quality)quality.hidden=settings.format==='png';
  if($('rotation-label'))$('rotation-label').textContent='Rotate '+settings.rotation+'°';
  if($('mirror'))$('mirror').setAttribute('aria-pressed',String(settings.mirror));
  const fps60=$('ctl-fps')?.querySelector('option[value="60"]');if(fps60)fps60.disabled=settings.format==='gif';
}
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
  $('output-tag').hidden=!has||!compare;
  $('output-tag').textContent=compare?'Original':'Edited preview';
  $('preview-info').hidden=!has;
  $('compare').hidden=isVideo;
  $('compare').setAttribute('aria-pressed',String(compare));
  $('compare').innerHTML=icon('compare')+(compare?'Show edits':'See original');
  $('transport').hidden=!isVideo||!has;
  if(has){
    try{const dim=sizeFor(s,compare?defaults.photo():s.settings); $('preview-info').textContent=dim.width+' × '+dim.height+' px';}catch{}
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
  $('play').innerHTML=icon(playing?'pause':'play');
  $('play').setAttribute('aria-label',playing?'Pause preview':'Play preview');
}
function updateMode(next) {
  if(!['video','photo'].includes(next)||busy||exporting)return;
  stopPlayback();
  mode=next;compare=false;renderRevision++;
  try{history.replaceState(null,'','#'+mode)}catch{}
  document.querySelectorAll('.mode').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.mode===mode)));
  const isVideo=mode==='video';
  $('file').accept=isVideo?'video/*,.mp4,.webm,.mov,.m4v':'image/*,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif';
  $('pick-label').textContent=isVideo?'Choose video':'Choose photo';
  $('empty-title').textContent=isVideo?'Make a video loop.':'Edit a photo.';
  $('empty-text').textContent=isVideo?'Open a clip to trim it and play it back and forth.':'Open a photo to crop it and adjust the colors.';
  $('filehint').textContent=isVideo?'Or drop a video here':'Or drop a photo here';
  $('advanced').open=false;buildInspector();syncMeta();status('');
  requestRender();
}
function stopPlayback() {
  playing=false;playbackId++;
  if(frameRequest)cancelAnimationFrame(frameRequest);
  frameRequest=0;
  syncTimeline();
}
async function beginPlayback() {
  if(mode!=='video'||!ready()||busy||exporting)return;
  if(playing){stopPlayback();return;}
  const s=sessions.video;
  let sequence;
  try{sequence=cachedTimes(s,1);if(!sequence.length)throw new Error('Choose a trim range first.');}
  catch(err){status(err.message,true);return;}
  playing=true;const id=++playbackId;syncTimeline();
  let anchor=performance.now();
  let last=-1;
  const tick=now=>{
    if(!playing||id!==playbackId||mode!=='video'||s!==current())return;
    const i=Math.floor((now-anchor)*s.settings.fps/1000)%sequence.length;
    if(i!==last&&!renderRunning){s.time=sequence[i];last=i;syncTimeline();requestRender();}
    frameRequest=requestAnimationFrame(tick);
  };
  frameRequest=requestAnimationFrame(tick);
}
function requestRender() {
  renderPending=true;
  renderRevision++;
  if(!renderRunning)void renderLoop();
}
async function renderLoop(){
  if(renderRunning)return;
  renderRunning=true;
  try{
    while(renderPending){
      renderPending=false;
      const rev=renderRevision, selectedMode=mode, s=current();
      if(!s.source||exporting)continue;
      let settings={...s.settings};
      if(selectedMode==='photo'&&compare)settings=defaults.photo();
      if(selectedMode==='photo'&&!compare&&settings.format==='jpeg'&&settings.background==='transparent')settings.background='#ffffff';
      $('canvas-wrap').dataset.transparent=String(selectedMode==='photo'&&settings.background==='transparent');
      const output=selectedMode==='video'?videoSize(s.source,settings):photoSize(s.source,settings);
      const maxSide=selectedMode==='photo'?1000:840;
      const scale=Math.min(1,maxSide/Math.max(output.width,output.height));
      const w=Math.max(1,Math.round(output.width*scale)),h=Math.max(1,Math.round(output.height*scale));
      // Render into an independent surface so a slow video seek cannot overwrite a newly selected photo.
      const scratch=document.createElement('canvas');scratch.width=w;scratch.height=h;
      try{
        if(selectedMode==='video')await drawVideo(scratch,s.source,settings,s.time);
        else drawPhoto(scratch,s.source,settings);
        if(mode===selectedMode&&s===current()&&rev===renderRevision&&!exporting){
          if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;fitPreview();}
          const ctx=canvas.getContext('2d');ctx.clearRect(0,0,w,h);ctx.drawImage(scratch,0,0);
        }
      }catch(err){if(mode===selectedMode&&s===current()&&rev===renderRevision){stopPlayback();status(err.message||'Preview failed. Try a smaller file.',true);}}
      finally{scratch.width=1;scratch.height=1;}
      if(renderPending)await new Promise(requestAnimationFrame);
    }
  }finally{renderRunning=false;if(renderPending)void renderLoop();}
}

async function decodePhoto(file) {
  if(!file.size)throw new Error('Choose a non-empty image.');
  if(file.size>100*1024*1024)throw new Error('Choose an image smaller than 100 MB.');
  const url=URL.createObjectURL(file);
  const image=new Image();
  try{
    await new Promise((resolve,reject)=>{
      image.onload=resolve;image.onerror=()=>reject(new Error('This image could not be decoded. Try JPEG, PNG or WebP.'));image.src=url;
    });
    return image;
  }finally{URL.revokeObjectURL(url);}
}
function inferFileMode(file){
  if(file.type.startsWith('image/')||/\.(png|jpe?g|webp|gif|avif|heic|heif|bmp|svg)$/i.test(file.name))return 'photo';
  if(file.type.startsWith('video/')||/\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name))return 'video';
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
    stopPlayback();compare=false;renderRevision++;
    $('loading').hidden=false;$('loading-text').textContent=file?'Opening media.':selectedMode==='video'?'Making a sample clip.':'Making a sample image.';
    status(file?'Decoding your file.':'Generating an original sample.');syncDisabled();
    source=await boundedOpen(()=>selectedMode==='video'?(file?loadVideo(file):sampleVideo()):(file?decodePhoto(file):samplePhoto()),
      selectedMode==='video'?75000:30000,'Opening this '+selectedMode+' took too long. Try again or choose a different file.');
    s.source?.dispose?.();
    s.source=source;s.name=file?file.name:(selectedMode==='video'?'Sample: mountain dusk':'Sample: mountain light');
    s.settings=defaults[selectedMode]();
    if(selectedMode==='video'){
      s.settings.end=Math.min(source.duration,8);
      s.time=0;
      if(!usableFormat('auto')&&usableFormat('gif'))s.settings.format='gif';
    }else{preset='Original';}
    $('advanced').open=false;status('');
  }catch(err){source?.dispose?.();status(err.message||'Could not open this file.',true);}
  finally{busy=false;$('loading').hidden=true;buildInspector();syncMeta();requestRender();if(source&&s.source===source)$('doc-name').focus({preventScroll:true});}
}
function setSetting(key,value){
  const settings=activeSettings();
  if(mode==='video'&&playing)stopPlayback();
  if(['fps','repeats','speed','pause','rotation','stretch','brightness','contrast','saturation','warmth','sepia','blur','exposure','vignette','quality','glitchIntensity'].includes(key))value=Number(value);
  settings[key]=value;
  if(mode==='video'&&settings.format==='gif'&&settings.fps>30)settings.fps=30;
  if(mode==='photo'&&['brightness','contrast','saturation','warmth','sepia','blur','exposure','vignette'].includes(key))preset='';
  if(compare)compare=false;
  syncInspector();syncMeta();
  if(mode==='photo'&&key==='format'||!['format','quality','repeats'].includes(key))requestRender();
}
function choosePreset(name) {
  const looks={
    Original:{brightness:100,contrast:100,saturation:100,warmth:0,sepia:0,blur:0,exposure:0,vignette:0},
    Crisp:{brightness:102,contrast:118,saturation:108,warmth:-4,sepia:0,blur:0,exposure:.1,vignette:5},
    Warm:{brightness:103,contrast:105,saturation:110,warmth:26,sepia:8,blur:0,exposure:.1,vignette:8},
    Noir:{brightness:100,contrast:127,saturation:0,warmth:0,sepia:0,blur:0,exposure:0,vignette:25}
  };
  const settings=activeSettings();
  if(name==='Glitchcore'){
    let seed=crypto.getRandomValues(new Uint32Array(1))[0];
    const prev=settings.glitchSeed;
    if(!Number.isInteger(prev)){Object.assign(settings,looks.Original);settings.glitchStyle='auto';}
    else if(seed===prev||(settings.glitchStyle==='auto'&&seed%GLITCH_STYLES.length===prev%GLITCH_STYLES.length))seed=(seed+1)>>>0;
    settings.glitchSeed=seed;
  }else{if(!looks[name])return;Object.assign(settings,looks[name]);settings.glitchSeed=null;}
  preset=name;compare=false;syncInspector();syncMeta();requestRender();
}
function seekTo(v){
  if(!sessions.video.source||mode!=='video')return;
  stopPlayback();sessions.video.time=clamp(Number(v)||0,0,sessions.video.source.duration);syncTimeline();requestRender();
}
function trimChange(key,raw){
  if(!sessions.video.source)return;
  stopPlayback();
  const s=sessions.video, duration=s.source.duration,epsilon=Math.min(.01,duration/2);
  const parsed=Number(raw);
  if(Number.isFinite(parsed)&&raw!==''){
    if(key==='start')s.settings.start=clamp(parsed,0,s.settings.end-epsilon);
    else s.settings.end=clamp(parsed,s.settings.start+epsilon,duration);
  }
  $('trim-start').value=s.settings.start.toFixed(2);$('trim-end').value=s.settings.end.toFixed(2);
  s.time=clamp(s.time,s.settings.start,s.settings.end);
  syncTimeline();requestRender();
}
function resetEdits(){
  if(!ready()||busy||exporting)return;
  stopPlayback();compare=false;
  const s=current();s.settings=defaults[mode]();if(mode==='video'){s.settings.end=Math.min(s.source.duration,8);s.time=0;}else preset='Original';
  buildInspector();syncMeta();status('Edits reset. Original media is unchanged.');requestRender();
}
function clearExport(){
  if(exportUrl){URL.revokeObjectURL(exportUrl);exportUrl=null;}
  $('save-file').removeAttribute('href');$('save-file').removeAttribute('download');$('save-file').hidden=true;
}
function prepareDownload(result){
  clearExport();exportUrl=URL.createObjectURL(result.blob);
  $('save-file').href=exportUrl;$('save-file').download=result.filename;$('save-file').hidden=false;
}
function showProgress(value){
  if(typeof value==='object'&&value)value=value.progress;
  if(!Number.isFinite(value))return;
  const pct=clamp(value<=1?Math.round(value*100):Math.round(value),0,100);
  $('export-progress').value=pct;$('export-percent').textContent=pct+'%';
}
async function doExport() {
  if(!ready()||busy||exporting||!exportAvailable())return;
  stopPlayback();exporting=true;renderRevision++;renderPending=false;
  clearExport();controller=new AbortController();
  const selectedMode=mode,s=current(),settings={...s.settings};
  $('export-title').textContent='Preparing export';$('export-description').textContent=selectedMode==='video'?'Encoding frames on your device. Keep this tab open.':'Rendering your photograph locally.';
  $('cancel-export').hidden=false;$('cancel-export').disabled=false;$('cancel-export').textContent='Cancel';$('done-export').hidden=true;
  $('export-progress').hidden=false;showProgress(0);
  $('export-dialog').showModal();syncDisabled();status('Export in progress…');
  try{
    // An in-flight preview seek uses the same video queue. Let it complete before export.
    while(renderRunning)await new Promise(resolve=>setTimeout(resolve,20));
    if(controller.signal.aborted)throw new DOMException('Canceled','AbortError');
    const result=selectedMode==='video'?await exportVideo(s.source,settings,{signal:controller.signal,onProgress:showProgress}):await exportPhoto(s.source,settings);
    if(controller.signal.aborted)throw new DOMException('Canceled','AbortError');
    prepareDownload(result);showProgress(1);
    $('export-title').textContent='Export ready';
    $('export-description').textContent=result.width+' × '+result.height+' px, '+filesize(result.blob.size)+'. Choose Save file to download '+result.filename+'.';
    status('Export ready: '+result.filename);
  }catch(err){
    const canceled=err.name==='AbortError'||controller.signal.aborted;
    $('export-title').textContent=canceled?'Export canceled':'Could not export';
    $('export-description').textContent=canceled?'Your original and edits are safe.':(err.message||'Try a lower resolution or another format.');
    $('export-progress').hidden=true;$('export-percent').textContent='';
    status(canceled?'Export canceled':$('export-description').textContent,!canceled);
  }finally{
    exporting=false;controller=null;$('cancel-export').hidden=true;$('done-export').hidden=false;syncDisabled();requestRender();
  }
}
function cancelExport() {
  if(controller){controller.abort();$('cancel-export').disabled=true;$('cancel-export').textContent='Canceling…';}
}
inspector.addEventListener('click',event=>{
  const el=event.target.closest('button');if(!el||!ready()||busy||exporting)return;
  if(el.dataset.key!==undefined){setSetting(el.dataset.key,el.dataset.val);return;}
  if(el.id==='shuffle-glitch'){choosePreset('Glitchcore');return;}
  if(el.dataset.preset){if(el.dataset.preset!=='Glitchcore'||!Number.isInteger(activeSettings().glitchSeed))choosePreset(el.dataset.preset);return;}
  if(el.id==='rotate')setSetting('rotation',(activeSettings().rotation+90)%360);
  if(el.id==='mirror')setSetting('mirror',!activeSettings().mirror);
});
inspector.addEventListener('input',event=>{
  const el=event.target;
  if(el.type==='range'&&el.dataset.key!==undefined&&ready()&&!busy&&!exporting)setSetting(el.dataset.key,el.value);
});
inspector.addEventListener('change',event=>{
  const el=event.target;
  if(el.tagName==='SELECT'&&el.dataset.key!==undefined&&ready()&&!busy&&!exporting)setSetting(el.dataset.key,el.value);
});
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
$('play').addEventListener('click',()=>void beginPlayback());
$('rewind').addEventListener('click',()=>seekTo(sessions.video.settings.start));
$('scrub').addEventListener('input',()=>seekTo($('scrub').value));
$('trim-start').addEventListener('change',()=>trimChange('start',$('trim-start').value));
$('trim-end').addEventListener('change',()=>trimChange('end',$('trim-end').value));
for(const key of ['start','end']){
  const handle=$('trim-handle-'+key);
  const applyPointer=e=>{const s=sessions.video;if(!s.source)return;const rect=$('scrub').getBoundingClientRect();trimChange(key,clamp((e.clientX-rect.left)/rect.width,0,1)*s.source.duration);};
  handle.addEventListener('pointerdown',e=>{if(handle.disabled||e.button!==0)return;e.preventDefault();handle.focus();handle.setPointerCapture(e.pointerId);applyPointer(e);});
  handle.addEventListener('pointermove',e=>{if(handle.hasPointerCapture(e.pointerId))applyPointer(e);});
  handle.addEventListener('pointerup',e=>{if(handle.hasPointerCapture(e.pointerId)){applyPointer(e);handle.releasePointerCapture(e.pointerId);}});
  handle.addEventListener('keydown',e=>{if(!sessions.video.source)return;const s=sessions.video;let value=s.settings[key],delta=e.shiftKey?.01:.1;if(e.key==='ArrowLeft'||e.key==='ArrowDown')value-=delta;else if(e.key==='ArrowRight'||e.key==='ArrowUp')value+=delta;else if(e.key==='Home')value=key==='start'?0:s.settings.start+.01;else if(e.key==='End')value=key==='start'?s.settings.end-.01:s.source.duration;else return;e.preventDefault();trimChange(key,value);});
}
$('compare').addEventListener('click',()=>{compare=!compare;syncMeta();requestRender();});
$('reset').addEventListener('click',resetEdits);$('export').addEventListener('click',()=>void doExport());
$('cancel-export').addEventListener('click',cancelExport);
$('done-export').addEventListener('click',()=>{$('export-dialog').close();$('cancel-export').textContent='Cancel';});
$('export-dialog').addEventListener('close',()=>{clearExport();});
$('export-dialog').addEventListener('cancel',e=>{if(exporting){e.preventDefault();cancelExport();}else $('cancel-export').textContent='Cancel';});
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.target?.matches?.('input,textarea,select,button,summary,[contenteditable]')||exporting||busy||mode!=='video'||!ready())return;
  if(e.code==='Space'){e.preventDefault();void beginPlayback();}
  else if(e.code==='ArrowLeft'||e.code==='ArrowRight'){e.preventDefault();seekTo(sessions.video.time+(e.code==='ArrowLeft'?-1:1)/sessions.video.settings.fps);}
});
window.addEventListener('pagehide',e=>{if(e.persisted)return;clearExport();sessions.video.source?.dispose?.();});
updateMode(mode);
