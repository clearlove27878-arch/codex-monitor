'use strict';
// Only run on an explicit refresh. The installed Codex CLI manages sign-in.
// https://developers.openai.com/codex/app-server/
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const {createInterface}=require('node:readline');
function quota(result){
 const q=result?.rateLimitsByLimitId?.codex??result?.rateLimits;
 if(!q||(q.limitId??q.limit_id??'codex')!=='codex')return null;
 const plan=q.planType??q.plan_type;
 if(typeof plan!=='string'||!/^[a-z0-9_-]{1,40}$/i.test(plan))return null;
 function window(w){
   const minutes=w?.windowDurationMins??w?.windowMinutes??w?.window_minutes;
   if(minutes!==300&&minutes!==10080)return null;
   if(w.unlimited===true)return {window_minutes:minutes,unlimited:true};
   const used=w.usedPercent??w.used_percent,reset=w.resetsAt??w.resets_at;
   if(!Number.isFinite(used)||used<0||used>100||!Number.isSafeInteger(reset)||reset<=0)return null;
   return {window_minutes:minutes,used_percent:used,resets_at:reset};
 }
 const primary=window(q.primary),secondary=window(q.secondary);
 if(!primary&&!secondary)return null;
 return {plan_type:plan.toLowerCase(),limit_id:'codex',primary,secondary};
}
function readQuota(){
 if(process.env.CODEX_MONITOR_OFFLINE==='1')return Promise.resolve(null);
 const dirs=[process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs','OpenAI','Codex','bin'),
   ...(process.env.PATH||'').split(path.delimiter)];
 const exe=dirs.filter(d=>d&&path.isAbsolute(d)).map(d=>path.join(d,'codex.exe')).find(f=>fs.existsSync(f));
 if(!exe)return Promise.resolve(null);
 return new Promise(resolve=>{
   const proc=spawn(exe,['app-server','--listen','stdio://'],{windowsHide:true,stdio:['pipe','pipe','ignore'],cwd:path.dirname(exe)});
   const lines=createInterface({input:proc.stdout});
   let done=false;
   const timeout=setTimeout(()=>finish(null),12000);
   function finish(q){
     if(done)return;done=true;clearTimeout(timeout);lines.close();
     proc.stdin.end();if(proc.exitCode===null)proc.kill();resolve(q);
   }
   const send=x=>proc.stdin.write(JSON.stringify(x)+'\n');
   proc.on('error',()=>finish(null));proc.on('exit',()=>finish(null));proc.stdin.on('error',()=>finish(null));
   lines.on('line',line=>{
     let msg;try{msg=JSON.parse(line)}catch{return}
     if(msg.id===1&&msg.result){
       send({method:'initialized',params:{}});
       send({id:2,method:'account/rateLimits/read',params:null});
     }else if(msg.id===2)finish(quota(msg.result));
     else if(msg.id===1&&msg.error)finish(null);
   });
   send({id:1,method:'initialize',params:{clientInfo:{name:'codex_monitor',title:'Codex Monitor',version:'1.0.0'}}});
 });
}
module.exports={quota,readQuota};
if(require.main===module)readQuota().then(q=>{if(q)console.log(JSON.stringify(q));else process.exitCode=1});
