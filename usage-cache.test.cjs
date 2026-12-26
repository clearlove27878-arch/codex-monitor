'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),z=require('node:zlib');
const test=require('node:test'),assert=require('node:assert/strict');
const {createCache}=require('./usage-cache.cjs'),{scanFile,estimate}=require('./forecast.cjs');
const model='gpt-6.3-astra';
const row=n=>JSON.stringify({timestamp:'2026-12-18T06:00:00Z',type:'token_usage_record',
 payload:{response_id:'secret-response-'+n,thread_id:'private-thread',model,usage:{input_tokens:1000,cached_input_tokens:500,output_tokens:n},extra:'sensitive-content'}})+'\n';
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'meter-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'secret-session.jsonl'),target=path.join(dir,'cache');
 const starts=[];
 async function read(version='v1',name=file){
   const c=createCache(target,version);
   const result=await c.read(name,fs.statSync(name),(f,start,end,tier)=>{starts.push(start);return scanFile(f,start,end,tier)});
   c.finish();return result;
 }
 return {file,target,starts,read};
}
test('private cache, no rescan, partial line, new bytes only, pricing invalidation',async t=>{
 const {file,target,starts,read}=fixture(t);
 fs.writeFileSync(file,row(1)+row(2).slice(0,48));
 const one=await read();assert.equal(one.length,1);assert.deepEqual(await read(),one);
 assert.doesNotMatch(fs.readFileSync(target,'utf8'),/secret|private|sensitive|session.jsonl/);
 fs.appendFileSync(file,row(2).slice(48));assert.equal((await read()).length,2);
 assert.deepEqual(starts,[0,Buffer.byteLength(row(1))]);
 assert.equal((await read('v2')).length,2);assert.equal(starts.at(-1),0);
});
test('Fast settings are file-local, survive incremental reads, and change only after complete settings rows',async t=>{
 const {file,read}=fixture(t);
 const setting=tier=>JSON.stringify({timestamp:'2026-12-18T06:00:00Z',type:'event_msg',payload:{
   type:'thread_settings_applied',thread_settings:{service_tier:tier}}})+'\n';
 fs.writeFileSync(file,row(1)+setting('priority'));
 assert.equal((await read())[0].mode,null);
 const normal=setting('default');
 fs.appendFileSync(file,row(2)+normal.slice(0,-5));
 const first=await read();assert.equal(first[1].mode,1);
 fs.appendFileSync(file,normal.slice(-5)+row(3)+setting(null)+row(4));
 const all=await read();assert.deepEqual(all.map(x=>x.mode),[null,1,0,null]);
 assert.deepEqual(await read(),all);
 assert.deepEqual((await scanFile(file,0,fs.statSync(file).size)).events,all);
 fs.writeFileSync(file+'.zst',z.zstdCompressSync(Buffer.from(row(1)+setting('fast')+row(2))));
 assert.deepEqual((await read('v1',file+'.zst')).map(x=>x.mode),[null,1]);
});
test('truncation, same size edits, rewrite then growth, invalid cache and deletion',async t=>{
 const {file,target,starts,read}=fixture(t);
 fs.writeFileSync(file,row(1)+row(2));await read();
 fs.writeFileSync(file,row(3));assert.equal((await read())[0].tokens,1003);
 fs.writeFileSync(file,row(4));fs.utimesSync(file,123456789,123456789);assert.equal((await read())[0].tokens,1004);
 fs.writeFileSync(file,row(5)+row(6));assert.equal((await read())[0].tokens,1005);
 fs.writeFileSync(target,'damaged');assert.equal((await read()).length,2);
 assert.deepEqual(starts,[0,0,0,0,0]);
 const empty=createCache(target,'v1');empty.finish();assert.ok(!fs.readFileSync(target,'utf8').includes(model));
});
test('changed compressed file rescans and a huge partial line never enters cache',async t=>{
 const {file,starts,read}=fixture(t);
 const zip=file+'.zst';
 fs.writeFileSync(zip,z.zstdCompressSync(Buffer.from(row(1))));await read('v',zip);
 fs.writeFileSync(zip,z.zstdCompressSync(Buffer.from(row(1)+row(2))));assert.equal((await read('v',zip)).length,2);
 assert.deepEqual(starts,[0,0]);
 fs.writeFileSync(file,'x'.repeat(180000)+'\n'+row(3));assert.equal((await read())[0].tokens,1003);
});
test('trim only the incomplete edge bins in a dense run, not 5h or actual costs',()=>{
 const now=Date.now(),events=[];
 for(let i=0;i<=12;i++){
   if(i)events.push({t:now-100+i*2-1,model,id:'r'+i,price:i===1?7:1,tokens:500});
   events.push({t:now-100+i*2,plan:'plus',used:i,end:now+3600000});
 }
 events.push({t:now-3,model,id:'tail',price:9,tokens:1},{t:now-1,plan:'plus',used:12,end:now+3600000});
 const r=estimate(events,model,now);
 assert.equal(r.week,'≈ $100');assert.equal(r.points,11);assert.equal(r.tokens,5500);
});
test('gzip migration preserves all rows and incrementality, damaged data is rebuilt',async t=>{
 const {file,target,starts,read}=fixture(t);
 fs.writeFileSync(file,Array.from({length:320},(_,n)=>row(n)).join(''));
 const all=await read(),packed=fs.readFileSync(target),legacy=z.gunzipSync(packed);
 assert.ok(packed.length<legacy.length/2);
 fs.writeFileSync(target,legacy);
 assert.deepEqual(await read(),all);assert.deepEqual(starts,[0]);
 assert.deepEqual(z.gunzipSync(fs.readFileSync(target)),legacy);
 const cut=fs.statSync(file).size;
 fs.appendFileSync(file,row(320));assert.equal((await read()).length,321);
 assert.deepEqual(starts,[0,cut]);
 fs.writeFileSync(target,packed.subarray(0,-5));assert.equal((await read()).length,321);
 assert.deepEqual(starts,[0,cut,0]);
});
