'use strict';
const fs=require('fs'), path=require('path'), os=require('os'), cp=require('child_process');
const home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
const uuid=/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
const exe=path.join(__dirname,'node_modules','@ccusage','ccusage-win32-x64','bin','ccusage.exe');
const num=Number.isFinite;
function prices(row){
  let amount=row.costUSD??row.totalCost, missing=[],fallback=false;
  if(!num(amount))return {amount:0,missing:['未知价格'],fallback:false};
  for(const [id,m] of Object.entries(row.models||{})){
    if(m.isFallback)fallback=true;
    if(!m.missingPricing)continue;
    // ccusage separates cache hits from inputTokens. Never subtract twice.
    if(/^gpt-6\.[23]-astra$/.test(id)&&[m.inputTokens,m.cacheReadTokens,m.outputTokens].every(num))
      amount+=(m.inputTokens*8+m.cacheReadTokens*.4+m.outputTokens*40)/1e6;
    else missing.push(id);
  }
  return {amount,missing,fallback};
}
function dateKey(d){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function periods(now=new Date()){
  // Calendar arithmetic keeps midnight boundaries correct through DST changes.
  const back=n=>dateKey(new Date(now.getFullYear(),now.getMonth(),now.getDate()-n,12));
  const today=back(0),week=back((now.getDay()+6)%7),month=today.slice(0,8)+'01';
  const last7=back(6),last30=back(29);
  return {today,week,month,last7,last30,start:month<last30?month:last30};
}
function money(p){return (p.missing.length?'≥ ':'')+'$'+p.amount.toFixed(2)}
function cc(args){
 return new Promise((resolve,reject)=>cp.execFile(exe,['codex',...args,'--offline','--json','--speed','standard','--timezone',Intl.DateTimeFormat().resolvedOptions().timeZone],{windowsHide:true,timeout:60000,maxBuffer:16e6,cwd:__dirname},(err,out,warn)=>{
   if(err)return reject(err);
   try{resolve({row:JSON.parse(out),warn:/counted twice|missing parent/i.test(warn)})}catch(e){reject(e)}
 }));
}
function summarize(daily,p,current=null,warn=false){
 const items=daily.map(r=>({date:r.date,...prices(r)})).filter(i=>i.date>=p.start&&i.date<=p.today);
 const sum=since=>items.filter(i=>i.date>=since).reduce((s,i)=>({amount:s.amount+i.amount,missing:s.missing.concat(i.missing),fallback:s.fallback||i.fallback}),{amount:0,missing:[],fallback:false});
 const all=sum(p.start),miss=[...new Set([...all.missing,...(current?.missing||[])])];
 const result={session:current?money(current):'—',asOf:p.today,
   note:[miss.length?'缺价 '+miss.join(', '):'',all.fallback||current?.fallback?'部分模型按近似价估算':'',warn?'分支记录可能重复':''].filter(Boolean).join(' · ')};
 for(const key of ['day','week','month','last7','last30']){
   const from=key==='day'?p.today:p[key];
   result[key]=money(sum(from));
   result[key+'Range']=from===p.today?from:from+' 至 '+p.today;
 }
 return result;
}
async function costs(id){
 const p=periods(),res=await cc(['daily','--since',p.start,'--until',p.today]);
 let current=null,w=res.warn;
 if(id)try{
   const x=await cc(['session','--id',id]);current=prices(x.row);w||=x.warn;
 }catch{}
 return summarize(res.row.daily,p,current,w);
}
function event(s,r){
 const p=r.payload||{},t=Date.parse(r.timestamp);
 if(r.type==='token_usage_record'){
   if(p.model)s.model=p.model;
   if(p.turn_id&&num(p.turn_token_usage?.output_tokens)){
     s.turn=p.turn_id;s.out=p.turn_token_usage.output_tokens;
     if(s.busy&&s.startedId===s.turn&&t-s.started>=500)s.live=s.out*1000/(t-s.started);
   }
 }
 if(r.type!=='event_msg')return;
 if(p.type==='token_count'){
   const lim=p.rate_limits??p.rateLimits;
   if(lim&&String(lim.limit_id??lim.limitId??'codex').toLowerCase()==='codex'&&num(t)&&(!s.short||s.short.at<=t)
      &&('primary' in lim||'secondary' in lim||lim.plan_type||lim.planType)){
     s.short={at:t,reset:0};s.long={at:t,reset:0};
     for(const q of [lim.primary,lim.secondary]){
       if(!q)continue;
       const key=({300:'short',10080:'long'})[q.window_minutes??q.windowMinutes];
       if(!key)continue;
       if(q.unlimited===true){s[key].unlimited=true;continue;}
       const used=q.used_percent??q.usedPercent,raw=q.resets_at??q.resetsAt;
       const reset=raw<1e11?raw*1000:raw;
       if(num(used)&&used>=0&&used<=100&&num(reset)&&reset>0&&reset<=253402300799999)
         s[key]={left:Math.round((100-used)*10)/10,reset,at:t};
     }
   }
   let a=p.info,b=a?.last_token_usage;
   if(a?.total_token_usage)s.total=a.total_token_usage;
   if(b&&num(b.total_tokens)&&a.model_context_window>0){s.used=b.total_tokens;s.max=a.model_context_window}
 }
 if(p.type==='task_started'){s.busy=true;s.started=t;s.startedId=p.turn_id;s.live=null}
 if(p.type==='turn_aborted')s.busy=false;
 if(p.type==='task_complete'){
   s.busy=false;
   s.speed=p.turn_id===s.turn&&p.duration_ms>0&&s.out>0?s.out*1000/p.duration_ms:null;
   s.ttft=num(p.time_to_first_token_ms)?p.time_to_first_token_ms/1000:null;
 }
}
const cache=new Map();
// Read only complete records. Keep at most the unfinished suffix offset, never chat text.
function update(file,stat){
 let s=cache.get(file);
 if(!s||s.pos>stat.size||s.birth!==stat.birthtimeMs)s={pos:0,birth:stat.birthtimeMs};
 if(s.pos===stat.size)return s;
 let fd=fs.openSync(file,'r');
 try{
  let buf=Buffer.allocUnsafe(128*1024),off=s.pos,parts=[],len=0;
  while(off<stat.size){
   const n=fs.readSync(fd,buf,0,Math.min(buf.length,stat.size-off),off);if(!n)break;
   let i=0;
   while(i<n){
    let j=buf.subarray(0,n).indexOf(10,i),end=j<0?n:j;
    if(len<262144)parts.push(Buffer.from(buf.subarray(i,end)));
    len+=end-i;
    if(j<0)break;
    if(len<=262144){
      let str=Buffer.concat(parts).toString();
      if(/"(token_count|token_usage_record|task_complete|task_started|turn_aborted)"/.test(str))try{event(s,JSON.parse(str))}catch{}
    }
    parts=[];len=0;s.pos=off+j+1;i=j+1;
   }
   off+=n;
  }
 }finally{fs.closeSync(fd)}
 cache.set(file,s);return s;
}
function inventory(){
 let names=new Map(),files=[];
 try{for(let line of fs.readFileSync(path.join(home,'session_index.jsonl'),'utf8').split('\n'))try{
   let x=JSON.parse(line);if(x.id&&x.thread_name)names.set(x.id,x.thread_name.trim());
 }catch{}}catch{}
 function walk(d){
  let entries;try{entries=fs.readdirSync(d,{withFileTypes:true})}catch{return}
  for(let e of entries){
    const file=path.join(d,e.name);
    if(e.isDirectory()&&/^\d{2,4}$/.test(e.name))walk(file);
    if(!e.isFile()||!e.name.endsWith('.jsonl'))continue;
    let id=e.name.match(uuid)?.[0];if(!id)continue;
    try{let st=fs.statSync(file);files.push({file,id,st,name:names.get(id)})}catch{}
  }
 }
 walk(path.join(home,'sessions'));
 return files.sort((a,b)=>b.st.mtimeMs-a.st.mtimeMs);
}
let list=[],last=0,quota={},billing=new Map(),busy=false;
function snapshot({title='',choice='',open=false,refresh=false}){
 if(refresh||Date.now()-last>7000||!last){list=inventory();last=Date.now()}
 let matches=list.filter(x=>x.name&&x.name===title),byId=new Map();
 for(let x of matches)if(!byId.has(x.id))byId.set(x.id,x);
 let choices=[...byId.values()],sel=byId.get(choice)||(choices.length===1?choices[0]:null);
 let s={},seen=new Set();
 for(let x of [sel,...list.slice(0,quota.long&&quota.short?5:16)]){
  if(!x||seen.has(x.file))continue;seen.add(x.file);
  try{
   const v=update(x.file,fs.statSync(x.file));
   if(x===sel)s=v;
   for(let k of ['short','long'])if(v[k]&&(!quota[k]||quota[k].at<v[k].at))quota[k]=v[k];
  }catch{}
 }
 if(cache.size>25)for(let k of cache.keys())if(!seen.has(k))cache.delete(k);
 let id=sel?.id||'',bill=billing.get(id);
 if(open&&!busy&&(refresh||!bill||Date.now()-bill.at>120000)){
  busy=true;
  costs(id).then(x=>billing.set(id,{...x,at:Date.now()})).catch(()=>billing.set(id,{error:true,at:Date.now()})).finally(()=>busy=false);
 }
 const o={id,options:choices.map(x=>({id:x.id,label:x.file.split('rollout-').pop().slice(5,19).replace('T',' ').replace(/-(\d\d)-(\d\d)$/i,':$1:$2')+'  ·  '+x.id.slice(-6)})),
  status:!title?'未识别对话':!choices.length?'未匹配本地会话':!sel?'请选择同名对话':s.model||'当前对话',
  model:s.model||'',ctx:s.max?Math.round(100*s.used/s.max)+'%':'—',used:s.used,max:s.max,speed:s.busy&&num(s.live)?s.live.toFixed(1):num(s.speed)?s.speed.toFixed(1):'—',ttft:num(s.ttft)?(Math.round(Math.round(s.ttft*1000)/10)/100).toFixed(2)+' s':'—',total:s.total,active:!!s.busy&&num(s.live),bill,loading:busy};
 for(let k of ['short','long']){
   let q=quota[k];o[k]=q?.unlimited?'∞':q&&q.reset>Date.now()?q.left+'%':'—';
   o[k+'Reset']=q?.reset||0;o[k+'At']=q?.at||0;
 }
 return o;
}
module.exports={event,prices,periods,summarize,snapshot,update,costs};
if(require.main===module&&process.argv[2]==='--cost'){
 costs(process.argv[3]||'').then(x=>console.log(JSON.stringify(x))).catch(()=>{process.exitCode=1});
}else if(require.main===module){
 const rl=require('readline').createInterface({input:process.stdin});
 rl.on('line',line=>{try{console.log(JSON.stringify(snapshot(JSON.parse(line))))}catch{console.log('{"status":"日志暂不可用"}')}});
 rl.on('close',()=>process.exit(0));
}
