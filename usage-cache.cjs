'use strict';
// Rebuildable, local-only cache. Neither raw lines nor session/response IDs
// are serialized. A partial final line is reread from the last newline.
const fs=require('node:fs'),crypto=require('node:crypto');
const {gzipSync,gunzipSync}=require('node:zlib');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,24);
const MAX=32*1024*1024;
function pack(data){
 const raw=Buffer.from(hash(data)+data);
 return raw.length<4096?raw:gzipSync(raw,{level:1});
}
function unpack(bytes){
 const packed=bytes[0]===0x1f&&bytes[1]===0x8b;
 const raw=packed?gunzipSync(bytes,{maxOutputLength:MAX}):bytes;
 if(raw.length>=MAX||raw.length<=24)return null;
 const body=raw.subarray(24);
 if(raw.toString('ascii',0,24)!==hash(body))return null;
 return JSON.parse(body.toString('utf8'));
}
function boundary(file,end){
 const fd=fs.openSync(file,'r');
 try{
   const n=Math.min(2048,end),b=Buffer.alloc(n);
   if(fs.readSync(fd,b,0,n,end-n)!==n)return null;
   return hash(b);
 }finally{fs.closeSync(fd)}
}
function encode(row){
 if(row.clear)return [row.t,0];
 if(row.end)return [row.t,1,row.end,row.used,row.plan];
 return [row.t,2,row.model,row.id,row.thread,row.price,row.standard,row.tokens,row.mode];
}
function decode(r){
 if(r[1]===0)return {t:r[0],clear:true};
 if(r[1]===1)return {t:r[0],end:r[2],used:r[3],plan:r[4]};
 return {t:r[0],model:r[2],id:r[3],thread:r[4],price:r[5],standard:r[6],tokens:r[7],mode:r[8]??null};
}
function createCache(target,version){
 let old={},dirty=false,used=0;
 const entries=Object.create(null);
 if(target)try{
   const st=fs.lstatSync(target);
   if(st.isFile()&&st.size<MAX){
     const bytes=fs.readFileSync(target),parsed=unpack(bytes);
     if(parsed?.version===version&&parsed.entries){
       old=parsed.entries;
       dirty=bytes.length>=4096&&bytes[0]!==0x1f;
     }
   }
 }catch{}
 async function read(file,stat,scan){
   const key=hash(file),prev=old[key],end=stat.size;
   const stamp=stat.birthtimeMs+'-'+stat.ino;
   const intact=prev&&prev.stamp===stamp&&prev.offset<=prev.size&&prev.offset>=0;
   used++;
   if(intact&&prev.size===end&&prev.time===stat.mtimeMs){
     entries[key]=prev;
     return prev.rows.map(decode);
   }
   dirty=true;
   const append=intact&&!file.endsWith('.zst')&&end>prev.size&&prev.check&&boundary(file,prev.size)===prev.check;
   const start=append?prev.offset:0;
   const chunk=await scan(file,start,end,append?prev.tier:null);
   const rows=append?prev.rows.concat(chunk.events.map(encode)):chunk.events.map(encode);
   if(target)entries[key]={stamp,time:stat.mtimeMs,size:end,offset:chunk.offset,tier:chunk.tier,
     check:file.endsWith('.zst')?null:boundary(file,end),rows};
   return append?rows.map(decode):chunk.events;
 }
 function finish(){
   if(!target||!dirty&&used===Object.keys(old).length)return;
   const tmp=target+'.'+process.pid+'.tmp';
   let created=false;
   try{
     const data=JSON.stringify({version,entries});
     if(Buffer.byteLength(data)+24>=MAX)return;
     fs.writeFileSync(tmp,pack(data),{flag:'wx',mode:0o600});
     created=true;fs.renameSync(tmp,target);
   }catch{if(created)try{fs.unlinkSync(tmp)}catch{}}
 }
 return {read,finish};
}
module.exports={createCache,hash};
