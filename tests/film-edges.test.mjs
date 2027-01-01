import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFilmEdges} from '../photo.mjs';
import {capturePreset,parsePreset,serializePreset} from '../presets.mjs';
test('film edges are opt-in, symmetric and only affect a narrow area',()=>{
  const rects=[],grads=[];const ctx={save(){},restore(){},setTransform(){},createLinearGradient(...args){const stops=[];grads.push({args,stops});return {addColorStop(...s){stops.push(s)}}},fillRect(...args){rects.push(args)}};
  drawFilmEdges(ctx,1000,800,'off');assert.deepEqual(rects,[]);
  drawFilmEdges(ctx,1000,800,'blue');assert.deepEqual(rects,[[0,0,1000,14],[0,786,1000,14]]);
  assert.deepEqual(grads[0].stops,grads[1].stops);assert.equal(grads[0].stops.at(-1)[0],1);
});
test('legacy photo presets load off, new presets remember film edges',()=>{
  const settings={vhs:'night',exposure:0,brightness:100,contrast:100,saturation:100,warmth:0,aspect:'4:3',fit:'crop',stretch:100,rotation:0,mirror:false,vignette:0,sepia:0,blur:0};
  const legacy=capturePreset('photo','Legacy',settings);delete legacy.settings.filmEdges;
  assert.equal(parsePreset(JSON.stringify(legacy)).settings.filmEdges,'off');
  const active=capturePreset('photo','Blue',{...settings,filmEdges:'blue'});
  assert.equal(parsePreset(serializePreset(active)).settings.filmEdges,'blue');
  assert.throws(()=>capturePreset('photo','Invalid',{...settings,filmEdges:'invalid'}));
});
