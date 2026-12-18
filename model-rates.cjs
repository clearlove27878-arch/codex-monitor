'use strict';
const fs=require('node:fs'),path=require('node:path');
// Verified launch dates in Beijing. Prices in USD per million text tokens.
// https://developers.openai.com/api/docs/pricing
const astra=[8,.4,40],sol=[2,.1,10];
function standard(released,prices){
 const [i,c,o]=prices;
 return {released,prices,tiers:[{over:272000,prices:[i*2,c*2,o*1.5]}],source:'北京时间'};
}
const models=new Map([
 ['gpt-6.3-astra',standard('2026-12-12',astra)],
 ['gpt-6.2-astra',standard('2026-11-18',astra)],
 ['gpt-6.2-sol',standard('2026-11-18',sol)]
]);
function prices(v){
 const p=[v?.input,v?.cache_read,v?.output];
 return p.every(n=>Number.isFinite(n)&&n>=0&&n<1e6)&&p[0]>0&&p[2]>0?p:null;
}
function parseModel(row){
 const released=row?.release_date,c=row?.cost;
 if(!/^\d{4}-\d\d-\d\d$/.test(released)||!Number.isFinite(Date.parse(released))||
    new Date(released).toISOString().slice(0,10)!==released||!prices(c))return;
 const tiers=[];
 if(c.tiers!=null&&!Array.isArray(c.tiers))return;
 for(const t of c.tiers||[]){
   const over=t?.tier?.size;
   if(t?.tier?.type!=='context'||!Number.isSafeInteger(over)||over<=0||!prices(t))return;
   tiers.push({over,prices:prices(t)});
 }
 if(!tiers.length&&c.context_over_200k)return; // Ambiguous legacy threshold.
 return {released,prices:prices(c),tiers:tiers.sort((a,b)=>a.over-b.over),source:'models.dev 发布日期'};
}
const nameOK=id=>/^gpt-[a-z0-9][a-z0-9.-]{0,75}$/.test(id);
function addCatalog(rows){
 for(const [id,row] of Object.entries(rows||{})){
   if(!nameOK(id)||models.has(id)||row?.id!==id)continue;
   const m=parseModel(row);
   if(m)models.set(id,m);
 }
}
// Only a new, unknown foreground model can trigger a public catalog lookup.
// No user information or even a model name is placed in the request.
async function prepare(id){
 const cache=path.join(__dirname,'.model-rates.json');
 let checked=0;
 try{
   const data=JSON.parse(fs.readFileSync(cache,'utf8'));
   addCatalog(data.rows);checked=data.checked;
 }catch{}
 if(!nameOK(id)||models.has(id)||process.env.CODEX_MONITOR_OFFLINE==='1'||Date.now()-checked<86400000)return;
 try{
   const res=await fetch('https://models.dev/api.json',{redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw Error('catalog unavailable');
   const rows={};
   for(const [key,r] of Object.entries((await res.json()).openai.models)){
     if(!nameOK(key)||key!==r.id||!parseModel(r))continue;
     rows[key]={id:key,release_date:r.release_date,cost:r.cost};
   }
   if(!Object.keys(rows).length)return;
   addCatalog(rows);
   fs.writeFileSync(cache,JSON.stringify({checked:Date.now(),rows}));
 }catch{
   // A temporary failure must not erase a previously valid catalog.
   try{
     const data=fs.existsSync(cache)?JSON.parse(fs.readFileSync(cache,'utf8')):{rows:{}};
     fs.writeFileSync(cache,JSON.stringify({...data,checked:Date.now()-23*3600000}));
   }catch{}
 }
}
function baseline(model){
 const record=models.get(model);
 if(!record)return null;
 const start=Date.parse(record.released+'T00:00:00+08:00')+86400000;
 return {start,end:start+3*86400000,source:record.source};
}
function apiPrice(model,u,baseRates=false){
 const record=models.get(model);
 if(!record||!u)return null;
 const {input_tokens:i,cached_input_tokens:c,output_tokens:o}=u;
 if(![i,c,o].every(x=>Number.isSafeInteger(x)&&x>=0)||c>i||(u.cache_write_input_tokens??0)!==0)return null;
 const [input,cache,output]=baseRates?record.prices:(record.tiers.findLast(t=>i>t.over)?.prices??record.prices);
 return ((i-c)*input+c*cache+o*output)/1e6;
}
module.exports={apiPrice,baseline,prepare,addCatalog,known:m=>models.has(m)};
