import test from 'node:test';
import assert from 'node:assert/strict';
import {videoImportLimit, videoImportHint, checkVideoImportSize} from '../video.mjs';

const mib=1024*1024;
const windows={userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/133.0.0.0',platform:'Win32'};
const iphone={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',maxTouchPoints:5};
const ipadDesktop={userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',platform:'MacIntel',maxTouchPoints:5};

test('recognized desktop platforms get a 2 GiB input ceiling',()=>{
 for(const device of [windows,
  {userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',maxTouchPoints:0},
  {userAgent:'Mozilla/5.0 (X11; Linux x86_64)'},
  {userAgent:'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)'},
  {userAgentData:{mobile:false,platform:'Windows'},maxTouchPoints:10}]){
  assert.equal(videoImportLimit(device).bytes,2048*mib);
  assert.equal(videoImportHint(device),'MP4, MOV or WebM up to 2 GB');
 }
});

test('phones, Android tablets, desktop-UA iPads and unknown devices stay conservative',()=>{
 for(const device of [iphone,ipadDesktop,
  {userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel Tablet)'},
  {userAgentData:{mobile:true,platform:'Windows'}},
  {userAgentData:{mobile:false,platform:'Android'}},
  {platform:'iPad'}, {}, {userAgent:'Unknown/1.0'}]){
  assert.equal(videoImportLimit(device).bytes,500*mib);
  assert.equal(videoImportHint(device),'MP4, MOV or WebM up to 500 MB');
 }
});

test('input validation agrees with the advertised cap, including the exact boundary',()=>{
 for(const [device,limit,label] of [[iphone,500*mib,'500 MB'],[windows,2048*mib,'2 GB']]){
  assert.doesNotThrow(()=>checkVideoImportSize(251*mib,device));
  assert.doesNotThrow(()=>checkVideoImportSize(limit,device));
  assert.throws(()=>checkVideoImportSize(limit+1,device),{message:'Choose a video up to '+label+' for local editing.'});
 }
 for(const size of [0,-1,NaN,Infinity,0.5])assert.throws(()=>checkVideoImportSize(size,iphone),/non-empty/);
});
