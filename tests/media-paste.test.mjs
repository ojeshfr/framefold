import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
const begin=source.indexOf("window.addEventListener('paste',");
const end=source.indexOf("$('play').addEventListener",begin);
assert.ok(begin>=0&&end>begin);
function setup({busy=false,exporting=false,editable=false,modal=false}={}){
 let handler;const imported=[];
 class Element { isContentEditable=editable; closest(){return null} }
 const editor=new Element(); const dialog={tagName:'DIALOG',open:true,closest:()=>null,getClientRects:()=>[{}]};
 const window={addEventListener(type,fn){assert.equal(type,'paste');handler=fn}};
 const document={activeElement:editor,querySelectorAll:()=>modal?[dialog]:[]};
 new Function('window','document','Element','getComputedStyle','busy','exporting','openMedia',source.slice(begin,end))(window,document,Element,()=>({visibility:'visible'}),busy,exporting,file=>imported.push(file));
 const paste=(data,prevented=false)=>{const e={target:editor,clipboardData:data,defaultPrevented:prevented,preventDefault(){this.defaultPrevented=true}};handler(e);return e.defaultPrevented};
 return {paste,imported};
}
test('paste imports first supported file and ignores other clipboard entries',()=>{
 const {paste,imported}=setup();assert.deepEqual(imported,[]);
 const pdf={type:'application/pdf'},image={type:'image/png'},video={type:'video/webm'};
 assert.equal(paste({files:[pdf,image,video]}),true);assert.deepEqual(imported,[image]);
 assert.equal(paste({files:[],items:[{kind:'string',type:'text/plain'},{kind:'file',type:'video/webm',getAsFile:()=>video}]}),true);assert.deepEqual(imported,[image,video]);
 assert.equal(paste({files:[pdf,{type:'image/'},{type:''}]}),false);assert.equal(paste(null),false);assert.deepEqual(imported,[image,video]);
});
test('paste never imports when editing, busy, exporting, modal or already handled',()=>{
 for(const flags of [{editable:true},{busy:true},{exporting:true},{modal:true}]){
   const {paste,imported}=setup(flags);assert.equal(paste({files:[{type:'image/png'}]}),false);assert.deepEqual(imported,[]);
 }
 const {paste,imported}=setup();assert.equal(paste({files:[{type:'image/png'}]},true),true);assert.deepEqual(imported,[]);
});
