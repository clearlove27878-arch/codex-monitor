const test=require('node:test'), assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'monitor-check-'));
process.env.CODEX_HOME=tmp;
const {prices,event,periods,snapshot,update}=require('./metrics.cjs');
const id='00000000-0000-0000-0000-000000000001',alt=id.slice(0,-1)+'2';
const record=(type,p={},time=0)=>({type:type==='token_usage_record'?type:'event_msg',timestamp:new Date(1700000000000+time).toISOString(),payload:{type,...p}});
test('Astra 6.2 and 6.3, cache separate and no double billing',()=>{
 let m={inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,missingPricing:true};
 for(let v of ['gpt-6.2-astra','gpt-6.3-astra']){
 assert.equal(prices({costUSD:1,models:{[v]:m}}).amount,49.4);
 assert.equal(prices({totalCost:2,models:{[v]:{...m,missingPricing:false}}}).amount,2);
 }
 assert.deepEqual(prices({costUSD:0,models:{future:m}}).missing,['future']);
});
test('local week crosses month/year',()=>assert.deepEqual(periods(new Date(2027,0,1)),{week:'2026-12-28',month:'2027-01-01',today:'2027-01-01',start:'2026-12-28'}));
test('speed uses current turn then switches to completed duration; ignores mismatched turn',()=>{
 const s={};event(s,record('task_started',{turn_id:id}));
 event(s,record('token_usage_record',{turn_id:id,turn_token_usage:{output_tokens:240}},2000));assert.equal(s.live,120);
 event(s,record('task_complete',{turn_id:id,duration_ms:3000,time_to_first_token_ms:255}));assert.equal(s.speed,80);assert.equal(s.ttft,.255);
 event(s,record('task_complete',{turn_id:alt,duration_ms:100}));assert.equal(s.speed,null);
});
test('duplicate titles, expired window, newer quota, partial records and truncation',()=>{
 const d=path.join(tmp,'sessions');fs.mkdirSync(d);
 const lines=[id,alt].map(id=>JSON.stringify({id,thread_name:'重名'})).join('\n');
 fs.writeFileSync(path.join(tmp,'session_index.jsonl'),lines);
 const one=path.join(d,'rollout-'+id+'.jsonl'),two=path.join(d,'rollout-'+alt+'.jsonl');
 let q={window_minutes:300,used_percent:35,resets_at:Date.now()/1000+1000};
 let r=record('token_count',{rate_limits:{primary:q,secondary:{window_minutes:10080,used_percent:15,resets_at:1}},info:{model_context_window:2000,last_token_usage:{total_tokens:600}}});
 fs.writeFileSync(one,'bad\n'+JSON.stringify(r)+'\n');
 fs.writeFileSync(two,JSON.stringify(record('token_count',{rate_limits:{primary:{...q,used_percent:40}}},30))+'\n');
 let x=snapshot({title:'重名'});assert.equal(x.id,'');assert.equal(x.ctx,'—');assert.equal(x.short,'60%');assert.equal(x.long,'—');
 assert.equal(snapshot({title:'重名',choice:id}).ctx,'30%');
 fs.appendFileSync(one,JSON.stringify(record('token_usage_record',{model:'新模型'})));assert.equal(update(one,fs.statSync(one)).model,undefined);
 fs.appendFileSync(one,'\n');assert.equal(update(one,fs.statSync(one)).model,'新模型');
 fs.writeFileSync(one,'{}\n');assert.equal(update(one,fs.statSync(one)).model,undefined);
});
test.after(()=>{for(const f of [id,alt])fs.unlinkSync(path.join(tmp,'sessions','rollout-'+f+'.jsonl'));fs.unlinkSync(path.join(tmp,'session_index.jsonl'));fs.rmdirSync(path.join(tmp,'sessions'));fs.rmdirSync(tmp)});
