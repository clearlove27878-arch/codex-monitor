'use strict';
// Standard text token prices per million. One price tier per response.
// https://developers.openai.com/api/docs/models/gpt-6.3-astra
// https://developers.openai.com/api/docs/models/gpt-6.2-sol
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const zlib=require('node:zlib'),{pipeline}=require('node:stream/promises');
const DAY=86400000, SKEW=90000;
const {apiPrice,baseline,prepare,known}=require('./model-rates.cjs');
const {createCache,hash}=require('./usage-cache.cjs');
// https://learn.chatgpt.com/docs/pricing#speed-multipliers
// https://developers.openai.com/api/docs/pricing
// Per-thread selection, not the global feature.fast_mode capability flag.
const fastModels=new Set(['gpt-6.3-astra','gpt-6.2-astra','gpt-6.2-sol']);
function speed(tier){
 return tier==='priority'||tier==='fast'?1:tier==='default'||tier==='standard'?0:null;
}
function ingest(events,row,from,now,tier=null){
 const t=Date.parse(row.timestamp),p=row.payload;
 if(!p||!Number.isFinite(t)||t<from||t>now)return;
 if(row.type==='token_usage_record'){
   if(p.model==='codex-auto-review')return;
   const mode=Object.hasOwn(p,'service_tier')||Object.hasOwn(p,'serviceTier')?speed(p.service_tier??p.serviceTier):tier;
   const factor=mode===1&&fastModels.has(p.model)?2:1;
   const price=apiPrice(p.model,p.usage),standard=apiPrice(p.model,p.usage,true);
   events.push({t,thread:p.thread_id||p.session_id,model:p.model||'unknown',id:p.response_id,mode,
     price:price==null?null:price*factor,standard:standard==null?null:standard*factor,
     tokens:(p.usage?.input_tokens??0)+(p.usage?.output_tokens??0)});
   return;
 }
 if(row.type!=='event_msg'||p.type!=='token_count')return;
 const q=p.rate_limits??p.rateLimits;
 if(!q||String(q.limit_id??q.limitId??'codex').toLowerCase()!=='codex')return;
 const plan=q.plan_type??q.planType??'';
 if(!plan&&!Object.hasOwn(q,'primary')&&!Object.hasOwn(q,'secondary'))return;
 const w=[q.primary,q.secondary].find(x=>(x?.window_minutes??x?.windowMinutes)===10080);
 let end=w?.resets_at??w?.resetsAt,used=w?.used_percent??w?.usedPercent;
 if(end<1e11)end*=1000;
 if(typeof plan!=='string'||!Number.isFinite(end)||!Number.isFinite(used)||used<0||used>100||
    w?.unlimited===true||end<=t||end-t>7*DAY+SKEW){
   events.push({t,clear:true});
   return;
 }
 events.push({t,end,used,plan});
}
function quotaTimeline(events,now){
 // A parallel session can report a valid weekly balance without plan_type.
 // Resolve this only after merging the files in time order. Never use an
 // unnamed balance as a measurement or let it bridge incompatible windows.
 const sorted=events.filter(x=>x.t<=now).sort((a,b)=>a.t-b.t);
 const result=[];
 let last=null;
 for(const x of sorted){
   if(x.end&&!x.plan){
     if(last&&Math.abs(last.end-x.end)<=SKEW&&last.used-x.used<=1)continue;
     last=null;
     result.push({t:x.t,clear:true});
     continue;
   }
   if(x.clear||x.end)last=x.clear?null:x;
   result.push(x);
 }
 return result;
}
function intervals(sorted,model){
 // Fold only within observed intervals. Do not charge the first observation
 // against an unobserved balance, or count usage after the final snapshot.
 const groups=[],seen=new Set();let g=null,blocked=false;
 for(const x of sorted){
   if(x.clear){groups.length=0;g=null;continue;}
   if(x.end){
     // A mixed snapshot pair has no defensible allocation. Keep the clean
     // prefix and let this snapshot open a separate same-model interval.
     if(!g||blocked||x.plan!==g.plan||Math.abs(x.end-g.end)>SKEW||g.used-x.used>1){
       if(g&&g.plan!==x.plan)groups.length=0;
       g={plan:x.plan,start:x.t,end:x.end,first:x.used,used:x.used,amount:0,confirmed:0,tokenSum:0};
       groups.push(g);blocked=false;
     }
     // Capture the first observation of a new high. Repeated snapshots
     // inside a rounded percentage do not represent a full extra point.
     if(x.used>(g.high?.used??g.first)){
       const mark={used:x.used,t:x.t,amount:g.amount,tokens:g.tokenSum};
       g.steps=(g.steps||0)+1;
       if(!g.low)g.low=mark;
       g.high=mark;
     }
     g.used=x.used;g.confirmed=g.amount;g.tokens=g.tokenSum;g.last=x.t;
   }else{
     if(x.id&&seen.has(x.id))continue;
     if(x.id)seen.add(x.id);
     if(!g)continue;
     if(!x.id||x.model!==model||!Number.isFinite(x.price)){blocked=true;continue;}
     // Compare equivalent token volumes at one price tier, independent of
     // the fraction of long requests. Actuals still use the per-request tier.
     // The API equivalent includes Fast once. The observed quota already
     // includes it, and physical token counts never get multiplied.
     g.amount+=x.standard??x.price;
     g.tokenSum+=x.tokens??0;
   }
 }
 for(const g of groups){
   const {low,high}=g;
   // Two partial bins can skew short samples. Only trim with observed
   // boundaries and enough span. Sparse or single-jump logs keep raw ends.
   if(g.used-g.first<10||!low||g.steps<(g.used-g.first)/2||low.used-g.first>2||high.used!==g.used||
      high.used-low.used<9||high.amount<=low.amount)continue;
   g.first=low.used;g.confirmed=high.amount-low.amount;g.tokens=high.tokens-low.tokens;
   g.start=low.t;g.last=high.t;g.aligned=true;
 }
 return groups;
}
// Avoid dividing by very small changes in an integer percentage. Exclude
// mixed-model windows: a shared quota decrease cannot be attributed exactly.
const usable=x=>x&&(x.aligned||x.used-x.first>=10)&&x.confirmed>0;
const shortDate=t=>new Date(t).toLocaleDateString('en-US',{month:'numeric',day:'numeric'});
const dollars=x=>'$'+Math.round(x);
const fmt=x=>'≈ '+dollars(x);
function tokenText(n){
 if(!(n>0))return '—';
 if(n>=1e8)return (n/1e8).toFixed(1)+' 亿';
 if(n>=1e4)return Math.round(n/1e4)+' 万';
 return String(Math.round(n));
}
function amounts(week,tokens){
 return {week:fmt(week),month:fmt(week*52/12),weekTokens:tokenText(tokens),monthTokens:tokenText(tokens*52/12)};
}
function estimate(events,selected='',now=Date.now()){
 const sorted=quotaTimeline(events,now);
 const latest=sorted.findLast(x=>x.end||x.clear);
 const model=selected||sorted.findLast(x=>x.model)?.model;
 const none=reason=>({week:'—',month:'—',model:known(model)?model:'',reason});
 if(!latest||latest.clear||latest.end<=now||!latest.plan)return none('等待有效的套餐周额度快照');
 if(!known(model))return none('该模型暂无可核实的计价规则');
 const sample=intervals(sorted,model).filter(usable);
 if(!sample.length)return none('同套餐、同模型的有效周额度变化不足 10 个百分点');
 const points=sample.reduce((a,g)=>a+g.used-g.first,0);
 const amount=sample.reduce((a,g)=>a+g.confirmed,0);
 const week=100*amount/points;
 const tokens=sample.reduce((a,g)=>a+g.tokens,0);
 const details=sample.slice(-3).map(g=>{
   return shortDate(g.start)+'–'+shortDate(g.last)+'  $'+g.confirmed.toFixed(2)+' ÷ '+(g.used-g.first)+'%  '+fmt(g.confirmed*100/(g.used-g.first));
 });
 return {model,...amounts(week,100*tokens/points),weeklyValue:week,points,amount,tokens,windows:sample.length,
   firstAt:sample[0].start,lastAt:sample.at(-1).last,range:shortDate(sample[0].start)+'–'+shortDate(sample.at(-1).last),
   basis:[model+' · '+latest.plan+' · 短上下文等值（含 Fast）',
     ...(sample.some(g=>g.aligned)?['按完整百分点折算，剔除首尾未完成的用量']:[]),
     '共 '+sample.length+' 段  $'+amount.toFixed(2)+' ÷ '+points+'%  '+fmt(week)+'/周',
     ...(sample.length>3?['最近三段']:[]),...details,'按消耗百分点加权，按每年 52 周折算月均'].join('\n')};
}
function rollingEstimate(events,model,now){
 const history=estimate(events,model,now);
 if(!history.points)return history;
 for(const hours of [48,24]){
   const start=now-hours*3600000;
   const result=estimate(events.filter(x=>x.t>=start),history.model,now);
   if(hours===48&&!(result.firstAt<now-DAY&&result.lastAt>=now-DAY))continue;
   if(result.points)return {...result,hours,basis:'近 '+hours+' 小时 · '+result.basis};
 }
 return history.points?{...history,basis:'近 14 天内的可用区间 · '+history.basis}:history;
}
// Pro 100 started at 5x Plus. The Oct 29, 2026 release notes doubled
// its allowance. Use this as a provisional scale, never for quota readings.
// https://help.openai.com/en/articles/6825453-chatgpt-release-notes
const PRO100_SCALE=10;
function planEstimate(events,model,now,accountPlan='',referenceEvents=events){
 const sorted=quotaTimeline(events,now);
 const latest=sorted.findLast(x=>x.end||x.clear);
 const plan=accountPlan||latest?.plan;
 const matching=plan===latest?.plan;
 const result=rollingEstimate(matching?sorted:[],model,now);
 if(result.points||plan!=='prolite'||!known(model)||latest?.clear)return result;
 // Only use the previous uninterrupted Plus period. Do not treat the
 // percentage change during an upgrade as usage or as a new reset.
 const reference=referenceEvents===events?sorted:quotaTimeline(referenceEvents,now);
 const prior=reference.findLast(x=>x.clear||x.end&&x.plan!=='prolite');
 if(prior?.plan!=='plus')return result;
 const at=prior.t;
 const previous=estimate(reference.filter(x=>x.t>=at-14*DAY&&x.t<=at),model,at);
 if(!previous.points)return result;
 const factor=PRO100_SCALE;
 return {model,provisional:true,factor,weeklyValue:previous.weeklyValue*factor,reference:'$'+(100*previous.amount/previous.points).toFixed(2),range:previous.range,
   ...amounts(100*previous.amount*factor/previous.points,100*previous.tokens*factor/previous.points),
   basis:['Pro 100 暂估 · Plus 样本 × '+factor,'Plus 区间  '+previous.range,previous.basis,
     'Pro 样本足够后自动改用本套餐记录'].join('\n')};
}
function compareQuota(events,model,now){
 const unavailable=why=>({change:'—',comparison:why});
 const ref=baseline(model);
 if(!ref)return unavailable('缺少模型发布日期或价格');
 const date=t=>new Date(t+8*3600000).toISOString().slice(0,10);
 const range=date(ref.start)+' 至 '+date(ref.end-1);
 if(now<ref.end+DAY)return unavailable(range+' 建立基准，结束后至少再观察 24 小时');
 const sorted=quotaTimeline(events.filter(x=>x.t>=ref.start),now);
 const latest=sorted.findLast(x=>x.end||x.clear);
 if(!latest?.end||latest.end<=now||latest.t<ref.end)return unavailable('等待新的周额度快照');
 function sample(start,end,plan=latest.plan){
   const groups=intervals(sorted.filter(x=>x.t>=start&&x.t<end),model).filter(g=>usable(g)&&g.plan===plan);
   const points=groups.reduce((n,g)=>n+g.used-g.first,0);
   const sum=groups.reduce((n,g)=>n+g.confirmed,0);
   return points?{points,sum,week:sum*100/points,start:groups[0].start,last:groups.at(-1).last}:null;
 }
 let base=sample(ref.start,ref.end),scaledBase=false;
 if(!base&&latest.plan==='prolite'){
   const plus=sample(ref.start,ref.end,'plus');
   if(plus){base={...plus,week:plus.week*PRO100_SCALE};scaledBase=true;}
 }
 if(!base)return unavailable(range+' 缺少同模型、同套餐的有效基准');
 const recent=hours=>now-hours*3600000<ref.end?null:sample(now-hours*3600000,now+1);
 const span=recent(48),two=span&&span.start<now-DAY&&span.last>=now-DAY?span:null,one=recent(24);
 // Never compare the launch sample with itself, even when the displayed
 // projection still contains part of the launch period.
 const live=two||one||sample(Math.max(ref.end,now-14*DAY),now+1);
 if(!live)return unavailable('基期之后缺少同套餐、同模型的有效样本（至少 10 个百分点）');
 const period=two||one?null:shortDate(live.start)+'–'+shortDate(live.last);
 const delta=Math.round((live.week/base.week-1)*1000)/10;
 const change=(delta>0?'+':'')+delta.toFixed(1)+'%';
 const line=(label,x)=>label+(x?'  $'+x.sum.toFixed(2)+' ÷ '+x.points+'%  ≈ '+dollars(x.week)+'/周  ·  每 1% $'+(x.week/100).toFixed(3):'  样本不足');
 return {before:dollars(base.week),after:dollars(live.week),...(period?{comparisonRange:period}:{hours:two?48:24}),change,scaledBase,
   comparison:[model+' · '+latest.plan+' · '+ref.source,range,
    scaledBase?'发布初 Plus  '+dollars(base.week/PRO100_SCALE)+'/周 × '+PRO100_SCALE+' ≈ '+dollars(base.week)+'/周  ·  每 1% $'+(base.week/100).toFixed(3):line('发布初',base),
    ...(period?[line('历史 '+period,live)]:[]),
    line('近 48 小时',two),line('近 24 小时',one),
    '变化按未取整的周估值计算，负值表示折算金额降低'].join('\n')};
}
// Attribute only known Fast calls for this model in the current weekly
// allowance. Never allocate the account's other activity to a local thread.
function fastUsage(events,model,now,stats,accountPlan=''){
 if(!fastModels.has(model))return {};
 const sorted=quotaTimeline(events,now);
 const last=sorted.findLast(x=>x.end||x.clear);
 if(!last?.end||last.end<=now||!last.plan||accountPlan&&last.plan!==accountPlan)return {};
 const prior=sorted.findLast(x=>x.clear||x.end&&(x.plan!==last.plan||Math.abs(x.end-last.end)>SKEW));
 const reset=last.end-7*DAY;
 const start=prior&&prior.t>=reset?sorted.find(x=>x.end&&x.t>prior.t)?.t??now:reset;
 const seen=new Set();
 let cost=0,value=0,count=0,tokens=0,unknown=0;
 for(const x of sorted){
   if(x.t<start||x.model!==model||!x.id||seen.has(x.id))continue;
   seen.add(x.id);
   if(x.mode==null||!Number.isFinite(x.price)){unknown++;continue;}
   if(x.mode!==1)continue;
   count++;cost+=x.price;value+=x.standard??x.price;tokens+=x.tokens||0;
 }
 if(!seen.size||!count&&unknown)return {};
 const share=stats.weeklyValue>0?100*value/stats.weeklyValue:null;
 const amount='$'+cost.toFixed(2);
 const percent=share===null?amount:share>0&&share<.01?'<0.01%':'≈ '+share.toFixed(2)+'%';
 return {fastLabel:'本周 Fast '+percent,fastCount:count,fastTokens:tokens,fastCost:cost,fastPercent:share,
   fastDetail:[model+' · 当前周额度周期 · 本机已识别 Fast',
     count+' 次 · '+tokens+' Token · API 等价 '+amount,
     'Fast 按同模型同上下文的 2 倍计价，已计入合计',
     ...(share===null?[]:['短上下文等值 $'+value.toFixed(2)+' ÷ 预计整周 '+dollars(stats.weeklyValue)+'，按整周额度估算']),
     ...(unknown?[unknown+' 次记录缺少模式或价格，未计入 Fast']:[])].join('\n')};
}
function actuals(events,thread,now){
 const midnight=new Date(now).setHours(0,0,0,0);
 function sum(matches){
   let dollars=0,partial=false;
   const seen=new Set();
   for(const x of events){
     if(!x.model||x.t>now||!matches(x)||seen.has(x.id))continue;
     if(!x.id||!Number.isFinite(x.price)){partial=true;continue;}
     seen.add(x.id);dollars+=x.price;
   }
   return seen.size?(partial?'≥ ':'')+'$'+dollars.toFixed(2):'—';
 }
 return {session:thread?sum(x=>x.thread===thread):'—',day:sum(x=>x.t>=midnight)};
}
// Bound reads to the initial file size even when Codex is appending.
async function scanFile(file,start,end,tier=null){
 const events=[];
 if(start===end)return {events,offset:end,tier};
 let carry=Buffer.alloc(0),dropping=false,position=start,offset=start;
 const collect=async function(source){
   for await(const chunk of source){
     let i=0;
     while(i<chunk.length){
       const j=chunk.indexOf(10,i),part=chunk.subarray(i,j<0?chunk.length:j);
       if(carry.length+part.length>65536)dropping=true;
       if(!dropping){
         const line=carry.length?Buffer.concat([carry,part]):part;
         if(j<0)carry=Buffer.from(line);
         else if(/"(?:token_usage_record|token_count|thread_settings_applied|session_meta)"/.test(line.toString('utf8',0,192))){
           try{
             const n=events.length;
             const row=JSON.parse(line.toString('utf8'));
             if(row.type==='session_meta')tier=null;
             if(row.type==='event_msg'&&row.payload?.type==='thread_settings_applied'){
               const s=row.payload.thread_settings??row.payload.threadSettings;
               tier=speed(s?.service_tier??s?.serviceTier);
             }
             ingest(events,row,0,Infinity,tier);
             if(n<events.length){
               const x=events[n];
               if(x.model){
                 x.id=typeof x.id==='string'&&x.id?hash(x.id):null;
                 x.thread=typeof x.thread==='string'&&x.thread?hash(x.thread):null;
                 if(!/^[a-zA-Z0-9._-]{1,80}$/.test(x.model))x.model='unknown';
               }
               if(x.plan&&!/^[a-z0-9_-]{1,40}$/i.test(x.plan))events[n]={t:x.t,clear:true};
             }
           }catch{}
         }
       }
       if(j<0)break;
       dropping=false;if(carry.length)carry=Buffer.alloc(0);i=j+1;offset=position+i;
     }
     position+=chunk.length;
   }
 };
 const stages=[fs.createReadStream(file,{start,end:end-1,highWaterMark:128*1024})];
 if(file.endsWith('.zst'))stages.push(zlib.createZstdDecompress());
 await pipeline(...stages,collect);
 return {events,offset:file.endsWith('.zst')?end:offset,tier};
}
async function forecast(model,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),now=Date.now(),thread='',accountPlan='',anchorFile='',cacheFile=''){
 const events=[],from=now-14*DAY;
 let catalog='';
 try{catalog=fs.readFileSync(path.join(__dirname,'.model-rates.json'),'utf8')}catch{}
 const cache=createCache(cacheFile,hash(home+fs.readFileSync(__filename)+fs.readFileSync(path.join(__dirname,'model-rates.cjs'))+catalog));
 const models=new Set([model,'gpt-6.3-astra','gpt-6.2-sol'].filter(Boolean));
 const refs=Array.from(models,baseline).filter(Boolean);
 // Retain just the last Plus snapshot time locally. Recompute reference
 // amounts from logs so the rolling window cannot erode the upgrade sample.
 let anchor=0;
 if(accountPlan==='prolite'&&anchorFile){
   try{anchor=Number(fs.readFileSync(anchorFile,'utf8'))}catch{}
   if(Number.isSafeInteger(anchor)&&anchor>0&&anchor<=now)refs.push({start:anchor-14*DAY,end:anchor+1});
   else anchor=0;
 }
 async function visit(folder,depth){
   for(const e of fs.readdirSync(folder,{withFileTypes:true})){
     const file=path.join(folder,e.name);
     if(e.isDirectory()&&depth&&/^\d{2,4}$/.test(e.name))await visit(file,depth-1);
     if(!e.isFile()||!/^rollout-.*\.jsonl(?:\.zst)?$/.test(e.name))continue;
     const active=thread&&(e.name.endsWith('-'+thread+'.jsonl')||e.name.endsWith('-'+thread+'.jsonl.zst'));
     const stat=fs.statSync(file,{throwIfNoEntry:false});if(!stat)continue;
     const modified=stat.mtimeMs;
     const created=Date.parse(e.name.slice(8,18));
     const windows=refs.filter(r=>modified>=r.start&&(!Number.isFinite(created)||created<r.end+DAY));
     if(!active&&!windows.length&&modified<from)continue;
     const rows=await cache.read(file,stat,scanFile);
     for(const x of rows)if(x.t<=now&&(active||x.t>=from||windows.some(r=>x.t>=r.start&&x.t<r.end)))events.push(x);
   }
 }
 await visit(path.join(home,'sessions'),3);
 cache.finish();
 const recent=events.filter(x=>x.t>=from);
 const lastPlus=recent.reduce((t,x)=>x.plan==='plus'&&x.t>t?x.t:t,0);
 if(accountPlan==='prolite'&&lastPlus>anchor&&anchorFile){
   try{fs.writeFileSync(anchorFile,String(lastPlus))}catch{}
   anchor=lastPlus;
 }
 const reference=anchor?events.filter(x=>x.t>=from||x.t>=anchor-14*DAY&&x.t<=anchor):recent;
 const current=model||recent.filter(x=>known(x.model)).sort((a,b)=>b.t-a.t)[0]?.model||'gpt-6.3-astra';
 models.add(current);
 const variants={};
 for(const name of models){
   const stats=planEstimate(recent,name,now,accountPlan,reference);
   const comparison=stats.points?compareQuota(events,name,now):{change:'—',comparison:stats.basis||stats.reason};
   variants[name]={...stats,...comparison,...fastUsage(recent,name,now,stats,accountPlan)};
 }
 return {...variants[current],...actuals(events,thread?hash(thread):'',now),variants,current};
}
module.exports={apiPrice,ingest,estimate,forecast,actuals,compareQuota,rollingEstimate,planEstimate,scanFile,fastUsage};
if(require.main===module)prepare(process.argv[2]).then(()=>forecast(process.argv[2]||'',undefined,Date.now(),process.argv[3],process.env.CODEX_MONITOR_PLAN,path.join(__dirname,'.plus-anchor'),path.join(__dirname,'.usage-cache'))).then(x=>console.log(JSON.stringify(x))).catch(()=>{process.exitCode=1});
