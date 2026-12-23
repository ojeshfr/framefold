import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GLITCH_STYLES,glitchLayout,drawPhoto,photoSize} from '../photo.mjs';

test('six treatments, deterministic explicit or automatic composition, predictable shuffle family',()=>{
  const ids=GLITCH_STYLES.map(x=>x.id);
  assert.equal(ids.length,6);assert.equal(new Set(ids).size,6);
  assert.deepEqual(glitchLayout(42),glitchLayout(42));
  assert.notDeepEqual(glitchLayout(42),glitchLayout(48));
  assert.deepEqual(Array.from({length:6},(_,i)=>glitchLayout(i).family),ids);
  for(const id of ids)assert.equal(glitchLayout(17,id).family,id);
  assert.equal(glitchLayout(17,'unknown').family,glitchLayout(17).family);
});

function mockRender(style,seed=42,intensity=70){
  const calls=[];
  let scratchCount=0,pixels;
  function context(canvas,scratch=false){
    const p=new Uint8ClampedArray(canvas.width*canvas.height*4);
    for(let i=0;i<p.length;i+=4){
      const x=i/4%canvas.width,y=Math.floor(i/(4*canvas.width));
      p[i]=(x*3+y*5)%256;p[i+1]=(x*7+y*2)%256;p[i+2]=(x+y*8)%256;p[i+3]= x<12 ? 0:255;
    }
    const c={canvas,filter:'none',save(){},restore(){},setTransform(){},clearRect(){},translate(){},scale(){},rotate(){},
      fillRect(...a){calls.push(['rect',...a,c.fillStyle])},strokeRect(...a){calls.push(['frame',...a])},
      createLinearGradient(...a){calls.push(['gradient',...a]);return {addColorStop(...a){calls.push(['stop',...a])}}},
      drawImage(...a){calls.push([scratch?'scratch':'main',c.globalCompositeOperation,...a.slice(1)])},
      getImageData(){return {data:p.slice()}},createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)}},
      putImageData(i){if(scratch)pixels=i.data.slice()},
      beginPath(){},ellipse(...a){calls.push(['ellipse',...a])},moveTo(){},lineTo(){},closePath(){},fill(){},stroke(){},
      fillText(...a){calls.push(['type',...a])},strokeText(...a){calls.push(['inkType',...a])}};
    return c;
  }
  const originalDocument=globalThis.document;
  globalThis.document={createElement(){scratchCount++;let canvas={width:300,height:150};canvas.getContext=()=>context(canvas,true);return canvas}};
  try{
    const main={width:240,height:300};main.getContext=()=>context(main);
    drawPhoto(main,{naturalWidth:480,naturalHeight:600},{fit:'contain',background:'transparent',glitchStyle:style,glitchSeed:seed,glitchIntensity:intensity});
  }finally{if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;}
  return {pixelsHash:pixels&&createHash('sha256').update(pixels).digest('hex'),geometryHash:createHash('sha256').update(JSON.stringify(calls)).digest('hex'),scratchCount,calls,pixels};
}

test('families differ radically in processed pixels and graphic composition, and repeat exactly',()=>{
  const results=GLITCH_STYLES.map(x=>mockRender(x.id,42));
  assert.equal(new Set(results.map(r=>r.pixelsHash)).size,6);
  assert.equal(new Set(results.map(r=>r.geometryHash)).size,6);
  for(const [i,x] of GLITCH_STYLES.entries()){
    const r=results[i],replay=mockRender(x.id,42),reroll=mockRender(x.id,43);
    assert.equal(r.pixelsHash,replay.pixelsHash);
    assert.equal(r.geometryHash,replay.geometryHash);
    assert.notEqual(r.geometryHash,reroll.geometryHash);
    assert.ok(r.calls.some(c=>c[0]==='scratch'&&c[1]==='destination-in'),'alpha coverage mask present for '+x.id);
    assert.ok(r.calls.some(c=>c[0]==='type'));
    assert.equal(r.scratchCount,1);
  }
  // A common sample must have materially different pixels, not six labels on one filter.
  for(let i=0;i<results.length;i++)for(let j=i+1;j<results.length;j++){
    const a=results[i].pixels,b=results[j].pixels;
    let distance=0,count=0;
    for(let k=0;k<a.length;k++)if(k%4!==3){distance+=Math.abs(a[k]-b[k]);count++}
    assert.ok(distance/count>10,GLITCH_STYLES[i].id+' and '+GLITCH_STYLES[j].id+' mean pixel distance '+(distance/count).toFixed(2));
  }
});

test('off and zero intensity do not allocate scratch or touch photo dimensions; seed zero is valid',()=>{
  assert.equal(mockRender('auto',null).scratchCount,0);
  assert.equal(mockRender('auto',42,0).scratchCount,0);
  assert.equal(mockRender('auto',0,70).scratchCount,1);
  assert.deepEqual(photoSize({width:1600,height:900},{aspect:'original',rotation:90}),{width:900,height:1600});
  assert.notEqual(mockRender('xerox',42,20).pixelsHash,mockRender('xerox',42,90).pixelsHash);
});
