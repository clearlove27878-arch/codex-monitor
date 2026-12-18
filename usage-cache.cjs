'use strict';
// Rebuildable, local-only cache. Neither raw lines nor session/response IDs
// are serialized. A partial final line is reread from the last newline.
const fs=require('node:fs'),crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,24);
const MAX=32*1024*1024;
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
 return [row.t,2,row.model,row.id,row.thread,row.price,row.standard,row.tokens];
}
function decode(r){
 if(r[1]===0)return {t:r[0],clear:true};
 if(r[1]===1)return {t:r[0],end:r[2],used:r[3],plan:r[4]};
 return {t:r[0],model:r[2],id:r[3],thread:r[4],price:r[5],standard:r[6],tokens:r[7]};
}
function createCache(target,version){
 let old={},dirty=false,used=0;
 const entries=Object.create(null);
 if(target)try{
   const st=fs.lstatSync(target);
   if(st.isFile()&&st.size<MAX){
     const data=fs.readFileSync(target,'utf8');
     if(data.slice(0,24)===hash(data.slice(24))){
       const parsed=JSON.parse(data.slice(24));
       if(parsed.version===version&&parsed.entries)old=parsed.entries;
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
   const chunk=await scan(file,start,end);
   const rows=append?prev.rows.concat(chunk.events.map(encode)):chunk.events.map(encode);
   if(target)entries[key]={stamp,time:stat.mtimeMs,size:end,offset:chunk.offset,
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
     fs.writeFileSync(tmp,hash(data)+data,{flag:'wx',mode:0o600});
     created=true;fs.renameSync(tmp,target);
   }catch{if(created)try{fs.unlinkSync(tmp)}catch{}}
 }
 return {read,finish};
}
module.exports={createCache,hash};
