// Extra-large image imports are intentionally limited to bounded static PNGs.
// Ordinary images keep the existing 100 MiB import behavior and codec support.
import {videoImportLimit} from './video.mjs?v=10';
const MiB=1024*1024;
export const NORMAL_PHOTO_LIMIT=100*MiB;
const LARGE_PHOTO_LIMIT=200*MiB;
const LARGE_PIXEL_LIMIT=26_000_000, LARGE_EDGE_LIMIT=8192;
const MAX_CHUNKS=8192;
const PNG_MAGIC=[137,80,78,71,13,10,26,10];
const SAFE_ANCILLARY=new Set(['tRNS','gAMA','cHRM','sRGB','sBIT','pHYs','bKGD','hIST','tIME','eXIf','tEXt','sPLT']);
export function photoImportLimit(device){
 return videoImportLimit(device).bytes===2*1024*MiB?LARGE_PHOTO_LIMIT:NORMAL_PHOTO_LIMIT;
}
export function photoImportHint(device){
 return photoImportLimit(device)>NORMAL_PHOTO_LIMIT?'JPEG, WebP up to 100 MB · static PNG up to 200 MB':'JPEG, PNG or WebP up to 100 MB';
}
function error(message){return new Error(message)}
function badPng(){return error('This large image could not be verified as a static PNG. Try a smaller JPEG, PNG or WebP.');}
async function bytesAt(file,offset,length){
 if(!Number.isSafeInteger(offset)||offset<0||offset+length>file.size)throw badPng();
 const bytes=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());
 if(bytes.length!==length)throw badPng();
 return bytes;
}
function u32(b,i){return new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(i,false);}
function name(b,i=4){return String.fromCharCode(...b.subarray(i,i+4));}
const validDepth={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
// Read only header/length/type fields from disk. Never load a whole large image into JS.
// Scan all chunk boundaries, reject APNG, compressed metadata and unsupported chunks.
export async function preflightLargePhoto(file,device){
 const size=file?.size;
 if(!Number.isSafeInteger(size)||size<=0)throw error('Choose a non-empty image.');
 if(size<=NORMAL_PHOTO_LIMIT)return null;
 if(size>photoImportLimit(device))throw error('Choose an image up to '+(photoImportLimit(device)/MiB)+' MB for local editing.');
 const deadline=Date.now()+12000;
 const header=await bytesAt(file,0,33);
 if(!PNG_MAGIC.every((v,i)=>header[i]===v)||u32(header,8)!==13||name(header,12)!=='IHDR')throw error('Only static PNG files can exceed 100 MB on desktop. Try a smaller JPEG, PNG or WebP.');
 const width=u32(header,16),height=u32(header,20),depth=header[24],kind=header[25];
 if(!width||!height||width>LARGE_EDGE_LIMIT||height>LARGE_EDGE_LIMIT||width*height>LARGE_PIXEL_LIMIT)throw error('Large PNGs must be at most 26 megapixels and 8192 pixels per side. Reduce resolution to import.');
 if(!validDepth[kind]?.includes(depth)||header[26]!==0||header[27]!==0||header[28]>1)throw badPng();
 let offset=33,idat=false,idatEnded=false,plte=0,trns=false,ancillaryBytes=0;
 for(let count=0;count<MAX_CHUNKS;count++){
  const b=await bytesAt(file,offset,8),len=u32(b,0),type=name(b);
  if(Date.now()>deadline)throw error('This large PNG took too long to check. Try a smaller file.');
  if(!/^[A-Za-z]{4}$/.test(type)||len>0x7fffffff)throw badPng();
  const end=offset+12+len;if(end>size)throw badPng();
  if(type==='IEND'){
   if(len!==0||!idat||end!==size||(kind===3&&!plte))throw badPng();
   return {width,height};
  }
  if(type==='IDAT'){
   if(idatEnded)throw badPng();idat=true;
  }else{
   if(idat)idatEnded=true;
   if(type==='PLTE'){
    if(idat||plte||trns||len===0||len>768||len%3!==0||[0,4].includes(kind)||(kind===3&&len/3>2**depth))throw badPng();plte=len/3;
   }else{
    // No APNG or compressed ICC/text metadata; limit uncompressed optional metadata.
    if(!SAFE_ANCILLARY.has(type)||len>65536||(ancillaryBytes+=len)>1024*1024)throw badPng();
    if(type==='tRNS'){
     if(idat||trns||(kind===0&&len!==2)||(kind===2&&len!==6)||(kind===3&&(!plte||len>plte))||kind===4||kind===6)throw badPng();trns=true;
    }
   }
  }
  offset=end;
 }
 throw badPng();
}
