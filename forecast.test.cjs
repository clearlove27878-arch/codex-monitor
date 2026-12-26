'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {estimate,apiPrice,forecast,ingest}=require('./forecast.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib');
const A='gpt-6.3-astra',S='gpt-6.2-sol',day=86400000,now=Date.parse('2026-12-18T11:00:00Z');
const win=(n,used,reset=1,plan='plus')=>({t:now+(n-100)*1000,used,end:now+reset*day,plan});
const charge=(n,price,model=A,id='r'+n)=>({t:now+(n-100)*1000,price,model,id});
test('Sol and Astra standard prices: cache counted once, threshold is per request',()=>{
 let u={input_tokens:272000,cached_input_tokens:200000,output_tokens:1000,reasoning_output_tokens:900};
 assert.equal(apiPrice(A,u),.696);assert.equal(apiPrice(S,u),.174);
 u.input_tokens++;assert.equal(apiPrice(A,u),1.372016);assert.equal(apiPrice(S,u),.343004);
 assert.equal(apiPrice('unknown',u),null);
 assert.equal(apiPrice(A,{...u,cached_input_tokens:999999}),null);
});
test('three resets are weighted by spent percentage points, not summed as a week',()=>{
 const e=[win(0,0),charge(1,45),win(2,30),win(3,1,2),charge(4,72),win(5,61,2),win(6,6,3),charge(7,27),win(8,36,3)];
 const r=estimate(e,A,now);assert.equal(r.amount,144);assert.equal(r.points,120);assert.equal(r.windows,3);
 assert.equal(r.week,'≈ $120');assert.equal(r.month,'≈ $520');
});
test('exclude Sol, mixed windows, replay, post-snapshot use and a missing opening balance',()=>{
 const e=[win(0,0),charge(1,99,S),win(2,85),win(3,0,2),charge(4,2,S),charge(5,9),win(6,10,2),
 win(7,25,3),charge(8,14),charge(9,14,A,'r8'),win(10,35,3),charge(11,10)];
 const r=estimate(e,A,now);assert.equal(r.amount,14);assert.equal(r.points,10);assert.equal(r.week,'≈ $140');
});
test('plan changes, lack of evidence or an expired window suppress projection',()=>{
 const e=[win(0,0),charge(1,36),win(2,30)];
 assert.equal(estimate([...e,win(3,0,3,'pro')],A,now).week,'—');
 assert.equal(estimate([win(0,0),charge(1,7),win(2,6)],A,now).week,'—');
 assert.equal(estimate(e,A,now+2*day).week,'—');
});
test('a plan-only or unlimited update clears the previous plan, even on return',()=>{
 for(const limits of [{plan_type:'pro'},{plan_type:'pro',primary:{window_minutes:10080,unlimited:true}},{primary:null,secondary:null}]){
   const e=[win(0,0),charge(1,36),win(2,30)];
   ingest(e,{timestamp:new Date(win(3,0).t).toISOString(),type:'event_msg',payload:{type:'token_count',rate_limits:limits}},now-day,now);
   assert.equal(estimate(e,A,now).week,'—');
   assert.equal(estimate([...e,win(4,0,2)],A,now).week,'—');
   assert.equal(estimate([...e,win(4,0,2,'pro'),charge(5,65),win(6,10,2,'pro')],A,now).week,'≈ $650');
 }
});
test('timestamp jitter within one reset does not cause a split',()=>{
 const e=[win(0,10),charge(1,22),{...win(2,30),end:now+day+3000}];
 assert.equal(estimate(e,A,now).week,'≈ $110');
});
test('stream compressed and plain logs without including approval traffic',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'forecast-')),folder=path.join(tmp,'sessions');
 fs.mkdirSync(folder);
 const a=path.join(folder,'rollout-a.jsonl'),b=path.join(folder,'rollout-b.jsonl.zst');
 const time=Date.now(),ts=n=>new Date(time-n*1000).toISOString();
 const snap=(n,used)=>JSON.stringify({timestamp:ts(n),type:'event_msg',payload:{type:'token_count',rate_limits:{limit_id:'codex',plan_type:'plus',primary:{window_minutes:10080,used_percent:used,resets_at:Math.floor(time/1000)+100000}}}})+'\n';
 const req=model=>JSON.stringify({timestamp:ts(2),type:'token_usage_record',payload:{model,response_id:model,usage:{input_tokens:0,cached_input_tokens:0,output_tokens:300000}}})+'\n';
 try{
  fs.writeFileSync(a,'x'.repeat(180000)+'\n'+snap(3,5)+req('codex-auto-review'));
  fs.writeFileSync(b,zlib.zstdCompressSync(Buffer.from(req(A)+snap(1,15))));
  assert.equal((await forecast(A,tmp,time)).week,'≈ $120');
 }finally{for(const f of [a,b])if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(folder);fs.rmdirSync(tmp)}
});
const {actuals,compareQuota,rollingEstimate}=require('./forecast.cjs');
const {addCatalog,baseline}=require('./model-rates.cjs');
test('today and this conversation count different sets and deduplicate response ids',()=>{
 const midnight=new Date(now).setHours(0,0,0,0);
 const rows=[
   {t:midnight-1,model:S,thread:'current',id:'a',price:1},
   {t:midnight,model:A,thread:'current',id:'b',price:2},
   {t:midnight+1,model:A,thread:'copy',id:'b',price:2},
   {t:midnight+2,model:S,thread:'other',id:'c',price:4},
   {t:now+1,model:A,thread:'current',id:'d',price:8}
 ];
 assert.deepEqual(actuals(rows,'current',now),{session:'$3.00',day:'$6.00'});
 rows.push({t:now,model:'unpriced',thread:'other',id:'e',price:null});
 assert.deepEqual(actuals(rows,'',now),{session:'—',day:'≥ $6.00'});
});
function sample(from,to,model,amount,points,plan='plus'){
 return [{t:from,used:3,end:from+7*day,plan},{t:from+1,model,price:amount,id:'sample-'+from},
   {t:to,used:3+points,end:from+7*day,plan}];
}
test('exclude launch day and overlapping windows, use 48h for both numbers, show 24h detail',()=>{
 const ref=baseline(A);
 assert.equal(ref.start,Date.parse('2026-12-13T00:00:00+08:00'));
 const rows=[...sample(ref.start-day,ref.start-1,A,150,20),...sample(ref.start,ref.end-1,A,60,50),
   ...sample(now-2*day,now-day-1,A,21,20),...sample(now-day,now,A,15,20)];
 const r=compareQuota(rows,A,now);
 assert.equal(r.change,'-25.0%');assert.equal(r.hours,48);
 assert.equal(r.before,'$120');assert.equal(r.after,'$90');
 assert.match(r.comparison,/近 24 小时.*75\/周/);
 const projected=rollingEstimate(rows,A,now);
 assert.equal(projected.week,'≈ '+r.after);assert.equal(projected.month,'≈ $390');
 assert.equal(compareQuota(rows,S,now).change,'—');
 assert.equal(compareQuota(rows,A,ref.end+day-1).change,'—');
 assert.equal(compareQuota([...rows,win(100,20,3,'pro')],A,now).change,'—');
});
test('catalog adds independent releases and price tiers without overriding verified prices',()=>{
 const model='gpt-99-example';
 const row={id:model,release_date:'2027-05-20',cost:{input:4,cache_read:1,output:8,
   tiers:[{tier:{type:'context',size:500},input:12,cache_read:2,output:16}]}};
 addCatalog({[model]:row,[A]:{...row,id:A},'gpt-bad':{...row,id:'gpt-bad',release_date:'bad'}});
 assert.equal(baseline('gpt-bad'),null);
 assert.equal(baseline(A).start,Date.parse('2026-12-13T00:00:00+08:00'));
 assert.equal(apiPrice(model,{input_tokens:501,cached_input_tokens:1,output_tokens:1}),.006018);
 const ref=baseline(model),end=ref.end+day;
 const rows=[...sample(ref.start,ref.end-1,model,12,10),...sample(ref.end,end,model,13,10)];
 const result=compareQuota(rows,model,end);
 assert.equal(result.hours,24);assert.equal(result.change,'+8.3%');
 assert.equal(rollingEstimate(rows,model,end).week,'≈ $130');
 assert.equal(compareQuota(rows,A,end).change,'—');
});
test('older baseline stays available for a new rolling sample after 14 days',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'quota-ref-')),folder=path.join(temp,'sessions');
 fs.mkdirSync(folder);
 const ref=baseline(A),end=ref.end+40*day;
 const files=[];
 try{
   for(const from of [ref.start,end-day]){
     const file=path.join(folder,'rollout-'+new Date(from).toISOString().slice(0,10)+'-abc.jsonl');
     files.push(file);
     const records=sample(from,from+1000,A,12,10).map(e=>({timestamp:new Date(e.t).toISOString(),
       type:e.end?'event_msg':'token_usage_record',payload:e.end?{type:'token_count',rate_limits:{
         plan_type:'plus',secondary:{window_minutes:10080,used_percent:e.used,resets_at:e.end}}}:
         {model:A,response_id:e.id,thread_id:'abc',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:300000}}}));
     fs.writeFileSync(file,records.map(x=>JSON.stringify(x)).join('\n')+'\n');
     fs.utimesSync(file,new Date(from+2000),new Date(from+2000));
   }
   const result=await forecast(A,temp,end);
   assert.equal(result.change,'0.0%');assert.equal(result.week,'≈ $120');
   assert.equal((await forecast(A,temp,end,'abc')).session,'$24.00');
 }finally{for(const f of files)if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(folder);fs.rmdirSync(temp)}
});
test('model switch keeps clean spans on both sides of a mixed interval and separates rates',()=>{
 const e=[win(0,0),charge(1,10,S),win(2,10),charge(3,50),charge(4,70,S),win(5,18),
   charge(6,26),win(7,38),charge(8,50,S),charge(8.5,50,A),win(9,40),charge(10,8,S),win(11,50)];
 const a=estimate(e,A,now),sol=estimate(e,S,now);
 assert.equal(a.week,'≈ $130');assert.equal(a.points,20);
 assert.equal(sol.week,'≈ $90');assert.equal(sol.points,20);
 assert.equal(sol.month,'≈ $390');
 const pure=estimate(e.filter(x=>x.t!==charge(8.5,50,A).t),S,now);
 assert.equal(pure.amount,68);assert.equal(pure.points,22);
});
const {planEstimate}=require('./forecast.cjs');
const {quota}=require('./quota.cjs');
test('Pro 100 uses a labeled Plus reference until direct 24h, then 48h evidence exists',()=>{
 const prior=sample(now-6*day,now-4*day,A,24,20);
 prior[1].tokens=35000000;
 const upgrade={...win(90,9,4,'prolite'),t:now-2*day};
 const first=planEstimate([...prior,upgrade],A,now);
 assert.equal(first.provisional,true);assert.equal(first.week,'≈ $1200');assert.equal(first.month,'≈ $5200');
 assert.equal(first.weekTokens,'17.5 亿');assert.equal(first.monthTokens,'75.8 亿');
 assert.equal(planEstimate(prior,A,now,'prolite').week,'≈ $1200');
 assert.equal(planEstimate(prior,A,now,'pro').week,'—');
 assert.equal(planEstimate([...prior,upgrade],S,now).week,'—');
 const direct=sample(now-day/2,now,A,130,10,'prolite');
 const one=planEstimate([...prior,upgrade,...direct],A,now);
 assert.equal(one.hours,24);assert.equal(one.week,'≈ $1300');assert.ok(!one.provisional);
 const two=planEstimate([...prior,...sample(now-1.9*day,now-day-1,A,110,10,'prolite'),...direct],A,now);
 assert.equal(two.hours,48);assert.equal(two.week,'≈ $1200');
 assert.equal(planEstimate([...prior,upgrade,{t:now,clear:true}],A,now,'prolite').week,'—');
});
test('Pro weekly quota comparison scales the Plus launch baseline only',()=>{
 const ref=baseline(A);
 const rows=[...sample(ref.start,ref.end-1,A,12,10),...sample(now-day/2,now,A,108,10,'prolite')];
 const c=compareQuota(rows,A,now);
 assert.equal(c.hours,24);assert.equal(c.scaledBase,true);assert.equal(c.before,'$1200');
 assert.equal(c.after,'$1080');assert.equal(c.change,'-10.0%');
});
test('historical comparison excludes the baseline, keeps scaled Pro and restores rolling samples when ready',()=>{
 const ref=baseline(A),end=ref.end+6*day;
 const base=sample(ref.start,ref.end-1,A,12,10);
 const earlier=sample(ref.end+day,ref.end+2*day,A,240,20,'prolite');
 const recent=sample(end-day+1,end,A,90,9,'prolite');
 const history=compareQuota([...base,...earlier,...recent],A,end);
 assert.equal(history.change,'0.0%');assert.equal(history.hours,undefined);
 assert.ok(history.scaledBase);assert.match(history.comparisonRange,/\d+\/\d+–\d+\/\d+/);
 assert.match(history.comparison,/历史 .*1200\/周/);
 assert.equal(compareQuota([...base,...recent],A,end).change,'—');
 assert.equal(compareQuota([...base,...earlier,...recent,{...recent[2],t:end,plan:'pro'}],A,end).change,'—');
 const restored=compareQuota([...base,...earlier,...sample(end-day+1,end,A,90,10,'prolite')],A,end);
 assert.equal(restored.hours,24);assert.equal(restored.change,'-25.0%');
});
test('Fast rates apply once to uncached, cached and output prices, not physical tokens or quota points',()=>{
 for(const model of [A,S]){
   const events=[win(0,0)];
   const usage={input_tokens:300000,cached_input_tokens:200000,output_tokens:4000};
   for(const [i,tier] of ['default','priority','fast'].entries()){
     ingest(events,{type:'token_usage_record',timestamp:new Date(win(i+1,0).t).toISOString(),
       payload:{usage,model,response_id:'r'+i,thread_id:'current',service_tier:tier}},now-day,now);
   }
   events.push(events[2],win(6,10));
   const r=estimate(events,model,now);
   assert.equal(r.points,10);assert.equal(r.tokens,3*304000);
   assert.ok(Math.abs(r.amount-5*apiPrice(model,usage,true))<1e-8);
   assert.equal(actuals(events,'current',now).session,'$'+(5*apiPrice(model,usage)).toFixed(2));
   const {fastUsage}=require('./forecast.cjs');
   const fast=fastUsage(events,model,now,r);
   assert.equal(fast.fastCount,2);assert.equal(fast.fastTokens,608000);
   assert.ok(Math.abs(fast.fastPercent-8)<1e-8);
   assert.equal(fast.fastCost,4*apiPrice(model,usage));
   assert.deepEqual(fastUsage(events,model,now,r,'prolite'),{});
 }
});
test('Fast totals respect the weekly reset, mode coverage and plan changes',()=>{
 const {fastUsage}=require('./forecast.cjs'),stats={weeklyValue:1000};
 const fast=n=>({...charge(n,10),mode:1});
 const events=[win(0,12),fast(1),win(2,22),win(3,0,2,'prolite'),fast(4),win(5,1,2,'prolite')];
 assert.equal(fastUsage(events,A,now,stats).fastPercent,1);
 assert.deepEqual(fastUsage([win(1,1),charge(3,2)],A,now,stats),{});
 assert.deepEqual(fastUsage([win(1,1),fast(4)],A,now+2*day,stats),{});
 assert.equal(fastUsage([win(1,1),{...fast(2),mode:0}],A,now,stats).fastCount,0);
});
function planless(n,used,reset=1){
 const w=win(n,used,reset),rows=[];
 ingest(rows,{timestamp:new Date(w.t).toISOString(),type:'event_msg',payload:{
   type:'token_count',rate_limits:{limit_id:'codex',plan_type:null,primary:{
     used_percent:used,window_minutes:10080,resets_at:w.end/1000},secondary:null}
 }},now-day,now);
 return rows;
}
test('a parallel session missing plan_type cannot erase verified Pro history or the launch comparison',()=>{
 const ref=baseline(A),base=sample(ref.start,ref.end-1,A,12,10);
 const pro=(n,used)=>win(n,used,1,'prolite');
 const first=[...base,pro(1,13),{...charge(10,132),tokens:204600000},pro(20,24)];
 const last=[pro(27,24),{...charge(34,24),tokens:36000000},pro(50,26)];
 const normal=[...first,...last],gap=[...first,...planless(23,24),...last];
 const result=planEstimate(gap,A,now,'prolite');
 assert.equal(result.week,'≈ $1200');assert.equal(result.month,'≈ $5200');
 assert.equal(result.weekTokens,'18.5 亿');assert.equal(result.monthTokens,'80.2 亿');
 assert.deepEqual(result,planEstimate(normal,A,now,'prolite'));
 assert.deepEqual(compareQuota(gap,A,now),compareQuota(normal,A,now));
 assert.equal(compareQuota(gap,A,now).change,'0.0%');
});
test('an unnamed snapshot never adds percentage points or joins different quota windows',()=>{
 const rows=[win(1,2),charge(5,11),win(10,13)];
 const partial=[...rows,charge(20,25),...planless(22,30)];
 assert.deepEqual(estimate(partial,A,now),estimate(rows,A,now));
 assert.equal(estimate([...planless(3,3),charge(4,30),win(5,30)],A,now).week,'—');
 for(const gap of [planless(15,13,2),planless(15,1)]){
   assert.equal(estimate([...rows,...gap,win(28,13)],A,now).week,'—');
 }
 assert.equal(estimate([...rows,...planless(16,13),win(22,13,1,'prolite')],A,now).week,'—');
});
test('a valid weekly update without a plan preserves the provisional Plus reference',()=>{
 const rows=[...sample(now-6*day,now-4*day,A,24,20),win(10,5,1,'prolite')];
 assert.equal(planEstimate([...rows,...planless(11,5),win(12,5,1,'prolite')],A,now,'prolite').provisional,true);
});
test('long-context API cost remains tiered while quota uses base rates and counts tokens once',()=>{
 const rows=[win(0,1)];
 ingest(rows,{timestamp:new Date(win(1,0).t).toISOString(),type:'token_usage_record',
   payload:{model:S,response_id:'only',thread_id:'current',usage:{input_tokens:1000000,cached_input_tokens:500000,output_tokens:10000,reasoning_output_tokens:2000}}},now-day,now);
 rows.push(win(2,11));
 assert.equal(actuals(rows,'current',now).session,'$2.25');
 const r=estimate(rows,S,now);assert.equal(r.amount,1.15);assert.equal(r.tokens,1010000);
 assert.equal(r.weekTokens,'1010 万');
});
test('all qualifying intervals contribute even if last three are atypical',()=>{
 const rows=[];
 for(let i=0;i<4;i++)rows.push(win(i*3,0,i+1),charge(i*3+1,i?9:30,S),win(i*3+2,i?10:70,i+1));
 const r=estimate(rows,S,now);assert.equal(r.windows,4);assert.equal(r.week,'≈ $57');
});
test('manual refresh selects the Codex allowance and discards other account fields',()=>{
 const w={windowDurationMins:10080,usedPercent:9,resetsAt:1800000000};
 const res=quota({rateLimits:{planType:'plus'},rateLimitsByLimitId:{codex:{planType:'prolite',primary:w,credits:{unlimited:true}}}});
 assert.deepEqual(res,{limit_id:'codex',plan_type:'prolite',primary:{window_minutes:10080,used_percent:9,resets_at:w.resetsAt},secondary:null});
 assert.equal(quota({rateLimits:{limitId:'review',planType:'prolite',primary:w}}),null);
 assert.equal(quota({rateLimits:{planType:'prolite',primary:{...w,usedPercent:101}}}),null);
});
