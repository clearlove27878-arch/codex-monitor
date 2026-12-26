const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'codex-monitor-compat-'));
process.env.CODEX_HOME=tmp;
const id='00000000-0000-0000-0000-000000000001';
process.env.CODEX_THREAD_ID=id;
const dir=path.join(tmp,'sessions'),file=path.join(dir,'rollout-'+id+'.jsonl'),idx=path.join(tmp,'session_index.jsonl');
fs.mkdirSync(dir);fs.writeFileSync(idx,JSON.stringify({id,thread_name:'fixture'})+'\n');
const {event}=require('./metrics.cjs'),s={};
const now=Date.now(),future=Math.floor(now/1000)+20000;
const short={window_minutes:300,used_percent:43,resets_at:future},week={window_minutes:10080,used_percent:34,resets_at:future};
const plus={plan_type:'plus',primary:short,secondary:week};
let count=0;
function check(name,limits,a,b,extra={}){
 const row={type:'event_msg',timestamp:new Date(now+(extra.at??count)*1000).toISOString(),payload:{type:'token_count',[extra.camel?'rateLimits':'rate_limits']:limits}};
 fs.appendFileSync(file,JSON.stringify(row)+'\n');event(s,row);
 const [x,y]=cp.execFileSync(path.join(__dirname,'ReaderCheck.exe'),[],{input:'fixture\n',encoding:'utf8',windowsHide:true}).trim().split('\n').map(JSON.parse);
 assert.deepEqual(x,y);
 assert.deepEqual([x.short,x.long],[a,b],name);
 assert.equal(x.proWeekly,!!extra.proWeekly,name+' Pro indicator');
 const format=q=>q.unlimited?'∞':q.reset>Date.now()?q.left+'%':'—';
 assert.deepEqual([format(s.short),format(s.long)],[a,b],name);
 if(a==='—'&&b==='66%'&&name.startsWith('Pro')){assert.equal(x.shortReset,0);assert.equal(x.weeklyOnly,true)}
 console.log('PASS',++count,name,a,b);
}
try{
 check('Plus',plus,'57%','66%');
 check('Plus fresh windows',{...plus,primary:{...short,used_percent:0},secondary:{...week,used_percent:0}},'100%','100%');
 check('Plus exhausted 5h, unlimited credits',{...plus,credits:{unlimited:true},primary:{...short,used_percent:100}},'0%','66%');
 check('Plus expired 5h',{...plus,primary:{...short,resets_at:1}},'—','66%');
 check('Pro 100 from upgraded account',{limit_id:'codex',plan_type:'prolite',primary:{...week,used_percent:9},secondary:null},'—','91%',{proWeekly:true});
 check('Pro 100 to Plus with both windows',plus,'57%','66%');
 check('Pro weekly primary',{limit_id:'codex',plan_type:'pro',primary:week,secondary:null},'—','66%',{proWeekly:true});
 check('older Plus snapshot',plus,'—','66%',{at:0,proWeekly:true});
 check('Pro secondary only',{plan_type:'pro',secondary:week,credits:{unlimited:true}},'—','66%',{proWeekly:true});
 check('other limit',{limit_id:'review',primary:short},'—','66%',{proWeekly:true});
 check('usage without limits',null,'—','66%',{proWeekly:true});
 check('invalid Pro short window',{plan_type:'prolite',primary:{...short,used_percent:150},secondary:week},'—','66%');
 check('missing Plus short window',{plan_type:'plus',primary:week},'—','66%');
 check('Pro 500 weekly only',{plan_type:'promax',primary:week},'—','66%',{proWeekly:true});
 check('explicit unlimited window',{primary:{window_minutes:300,unlimited:true},secondary:week},'∞','66%');
 check('downgrade Plus',plus,'57%','66%');
 check('reversed slots, decimal percent, ms',{limitId:'codex',primary:{windowMinutes:10080,usedPercent:11.5,resetsAt:future*1000},secondary:short},'57%','88.5%',{camel:true});
 check('expired',{primary:{...short,resets_at:1},secondary:week},'—','66%');
 check('malformed reset',{primary:{...short,resets_at:999999999999999},secondary:week},'—','66%');
 check('unknown window',{primary:{...short,window_minutes:1440}},'—','—');
 check('explicit empty',{primary:null,secondary:null},'—','—');
 check('bounded Pro actual limit',{plan_type:'pro',primary:{...short,used_percent:100},secondary:week},'0%','66%');
 check('Pro plan only',{plan_type:'pro'},'—','—');
 check('return to Plus',plus,'57%','66%');
 for(const tier of ['priority','default','fast',null]){
   fs.appendFileSync(file,JSON.stringify({timestamp:new Date(now+count*1000).toISOString(),type:'event_msg',
     payload:{type:'thread_settings_applied',thread_settings:{service_tier:tier}}})+'\n');
   const [x,y]=cp.execFileSync(path.join(__dirname,'ReaderCheck.exe'),[],{input:'fixture\n',encoding:'utf8',windowsHide:true}).trim().split('\n').map(JSON.parse);
   assert.deepEqual(x,y);
   assert.equal(x.fast,tier==='priority'||tier==='fast');
   assert.deepEqual([x.short,x.long],['57%','66%']);
   console.log('PASS',++count,'thread tier',tier);
 }
}finally{for(const f of [file,idx])if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(dir);fs.rmdirSync(tmp)}
