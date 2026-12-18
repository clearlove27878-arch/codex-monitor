'use strict';
// Standard text token prices per million. One price tier per response.
// https://developers.openai.com/api/docs/models/gpt-6.3-astra
// https://developers.openai.com/api/docs/models/gpt-6.2-sol
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const zlib=require('node:zlib'),{pipeline}=require('node:stream/promises');
const DAY=86400000, SKEW=90000;
const {apiPrice,baseline,prepare,known}=require('./model-rates.cjs');
function ingest(events,row,from,now){
 const t=Date.parse(row.timestamp),p=row.payload;
 if(!p||!Number.isFinite(t)||t<from||t>now)return;
 if(row.type==='token_usage_record'){
   if(p.model==='codex-auto-review')return;
   events.push({t,thread:p.thread_id||p.session_id,model:p.model||'unknown',id:p.response_id,price:apiPrice(p.model,p.usage)});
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
 if(!plan||!Number.isFinite(end)||!Number.isFinite(used)||used<0||used>100||
    w?.unlimited===true||end<=t||end-t>7*DAY+SKEW){
   events.push({t,clear:true});
   return;
 }
 events.push({t,end,used,plan});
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
       g={plan:x.plan,start:x.t,end:x.end,first:x.used,used:x.used,amount:0,confirmed:0};
       groups.push(g);blocked=false;
     }
     g.used=x.used;g.confirmed=g.amount;g.last=x.t;
   }else{
     if(x.id&&seen.has(x.id))continue;
     if(x.id)seen.add(x.id);
     if(!g)continue;
     if(!x.id||x.model!==model||!Number.isFinite(x.price)){blocked=true;continue;}
     g.amount+=x.price;
   }
 }
 return groups;
}
// Avoid dividing by very small changes in an integer percentage. Exclude
// mixed-model windows: a shared quota decrease cannot be attributed exactly.
const usable=x=>x&&x.used-x.first>=10&&x.confirmed>0;
const shortDate=t=>new Date(t).toLocaleDateString('en-US',{month:'numeric',day:'numeric'});
function estimate(events,selected='',now=Date.now()){
 const sorted=events.filter(x=>x.t<=now).sort((a,b)=>a.t-b.t);
 const latest=sorted.findLast(x=>x.end||x.clear);
 const model=selected||sorted.findLast(x=>x.model)?.model;
 const none=reason=>({week:'—',month:'—',model:known(model)?model:'',reason});
 if(!latest||latest.clear||latest.end<=now||!latest.plan)return none('等待有效的套餐周额度快照');
 if(!known(model))return none('该模型暂无可核实的计价规则');
 const sample=intervals(sorted,model).filter(usable).slice(-3);
 if(!sample.length)return none('同套餐、同模型的有效周额度变化不足 10 个百分点');
 const points=sample.reduce((a,g)=>a+g.used-g.first,0);
 const amount=sample.reduce((a,g)=>a+g.confirmed,0);
 const week=100*amount/points;
 const fmt=x=>'≈ $'+Math.round(x).toLocaleString('en-US');
 const details=sample.map(g=>{
   return shortDate(g.start)+'–'+shortDate(g.last)+'  $'+g.confirmed.toFixed(2)+' ÷ '+(g.used-g.first)+'%  '+fmt(g.confirmed*100/(g.used-g.first));
 });
 return {model,week:fmt(week),month:fmt(week*52/12),points,amount,windows:sample.length,range:shortDate(sample[0].start)+'–'+shortDate(sample.at(-1).last),
   basis:[model+' · '+latest.plan+' · 每周用满额度',...details,'按消耗百分点加权，按每年 52 周折算月均'].join('\n')};
}
function rollingEstimate(events,model,now){
 const history=estimate(events,model,now),ref=baseline(history.model);
 if(!ref)return history;
 for(const hours of [48,24]){
   const start=now-hours*3600000;
   if(start<ref.end)continue;
   const result=estimate(events.filter(x=>x.t>=start),history.model,now);
   if(result.points)return {...result,hours,basis:'近 '+hours+' 小时 · '+result.basis};
 }
 return history.points?{...history,basis:'近 14 天内的可用区间 · '+history.basis}:history;
}
function compareQuota(events,model,now){
 const unavailable=why=>({change:'—',comparison:why});
 const ref=baseline(model);
 if(!ref)return unavailable('缺少模型发布日期或价格');
 const date=t=>new Date(t+8*3600000).toISOString().slice(0,10);
 const range=date(ref.start)+' 至 '+date(ref.end-1);
 if(now<ref.end+DAY)return unavailable(range+' 建立基准，结束后至少再观察 24 小时');
 const sorted=events.filter(x=>x.t>=ref.start&&x.t<=now).sort((a,b)=>a.t-b.t);
 const latest=sorted.findLast(x=>x.end||x.clear);
 if(!latest?.end||latest.end<=now||latest.t<ref.end)return unavailable('等待新的周额度快照');
 function sample(start,end){
   const groups=intervals(sorted.filter(x=>x.t>=start&&x.t<end),model).filter(g=>usable(g)&&g.plan===latest.plan).slice(-3);
   const points=groups.reduce((n,g)=>n+g.used-g.first,0);
   const sum=groups.reduce((n,g)=>n+g.confirmed,0);
   return points?{points,sum,week:sum*100/points}:null;
 }
 const base=sample(ref.start,ref.end);
 if(!base)return unavailable(range+' 缺少同模型、同套餐的有效基准');
 const recent=hours=>now-hours*3600000<ref.end?null:sample(now-hours*3600000,now+1);
 const two=recent(48),one=recent(24),live=two||one;
 if(!live)return unavailable('近 24 或 48 小时内需要至少 10 个百分点的有效周额度变化');
 const delta=Math.round((live.week/base.week-1)*1000)/10;
 const dollars=x=>'$'+Math.round(x).toLocaleString('en-US');
 const change=(delta>0?'+':'')+delta.toFixed(1)+'%';
 const line=(label,x)=>label+(x?'  $'+x.sum.toFixed(2)+' ÷ '+x.points+'%  ≈ '+dollars(x.week)+'/周  ·  每 1% $'+(x.week/100).toFixed(3):'  样本不足');
 return {before:dollars(base.week),after:dollars(live.week),hours:two?48:24,change,
   comparison:[model+' · '+latest.plan+' · '+ref.source,range,
    line('发布初',base),line('近 48 小时',two),line('近 24 小时',one),
    '变化按未取整的周估值计算，负值表示折算金额降低'].join('\n')};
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
// Stream local records; do not retain content or write a history database.
async function scanFile(file,events,from,now){
 let carry=Buffer.alloc(0),dropping=false;
 const collect=async function(source){
   for await(const chunk of source){
     let i=0;
     while(i<chunk.length){
       const j=chunk.indexOf(10,i),part=chunk.subarray(i,j<0?chunk.length:j);
       if(carry.length+part.length>65536)dropping=true;
       if(!dropping){
         const line=carry.length?Buffer.concat([carry,part]):part;
         if(j<0)carry=Buffer.from(line);
         else if(/"token_(usage_record|count)"/.test(line.toString('utf8',0,192))){
           try{ingest(events,JSON.parse(line.toString('utf8')),from,now)}catch{}
         }
       }
       if(j<0)break;
       dropping=false;carry=Buffer.alloc(0);i=j+1;
     }
   }
 };
 const stages=[fs.createReadStream(file)];
 if(file.endsWith('.zst'))stages.push(zlib.createZstdDecompress());
 await pipeline(...stages,collect);
}
async function forecast(model,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),now=Date.now(),thread=''){
 const events=[],from=now-14*DAY;
 const models=new Set([model,'gpt-6.3-astra','gpt-6.2-sol'].filter(Boolean));
 const refs=Array.from(models,baseline).filter(Boolean);
 async function visit(folder,depth){
   for(const e of fs.readdirSync(folder,{withFileTypes:true})){
     const file=path.join(folder,e.name);
     if(e.isDirectory()&&depth&&/^\d{2,4}$/.test(e.name))await visit(file,depth-1);
     if(!e.isFile()||!/^rollout-.*\.jsonl(?:\.zst)?$/.test(e.name))continue;
     const active=thread&&(e.name.endsWith('-'+thread+'.jsonl')||e.name.endsWith('-'+thread+'.jsonl.zst'));
     const modified=fs.statSync(file).mtimeMs;
     const created=Date.parse(e.name.slice(8,18));
     const windows=refs.filter(r=>modified>=r.start&&(!Number.isFinite(created)||created<r.end+DAY));
     if(!active&&!windows.length&&modified<from)continue;
     const start=events.length;
     await scanFile(file,events,active?0:Math.min(from,...windows.map(r=>r.start)),now);
     // Preserve the fixed reference interval even when it ages out of the rolling sample.
     if(!active&&windows.length){
       let write=start;
       for(let i=start;i<events.length;i++){
         const x=events[i];
         if(x.t>=from||windows.some(r=>x.t>=r.start&&x.t<r.end))events[write++]=x;
       }
       events.length=write;
     }
   }
 }
 await visit(path.join(home,'sessions'),3);
 const recent=events.filter(x=>x.t>=from);
 const current=model||recent.filter(x=>known(x.model)).sort((a,b)=>b.t-a.t)[0]?.model||'gpt-6.3-astra';
 models.add(current);
 const variants={};
 for(const name of models){
   const stats=rollingEstimate(recent,name,now);
   variants[name]={...stats,...compareQuota(events,name,now)};
 }
 return {...variants[current],...actuals(events,thread,now),variants,current};
}
module.exports={apiPrice,ingest,estimate,forecast,actuals,compareQuota,rollingEstimate};
if(require.main===module)prepare(process.argv[2]).then(()=>forecast(process.argv[2]||'',undefined,Date.now(),process.argv[3])).then(x=>console.log(JSON.stringify(x))).catch(()=>{process.exitCode=1});
