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
 const format=q=>q.unlimited?'∞':q.reset>Date.now()?q.left+'%':'—';
 assert.deepEqual([format(s.short),format(s.long)],[a,b],name);
 if(a==='—'&&b==='66%'&&name.startsWith('Pro')){assert.equal(x.shortReset,0);assert.equal(x.weeklyOnly,true)}
 console.log('PASS',++count,name,a,b);
}
try{
 check('Plus',plus,'57%','66%');
 check('Pro weekly primary',{limit_id:'codex',plan_type:'pro',primary:week,secondary:null},'—','66%');
 check('older Plus snapshot',plus,'—','66%',{at:0});
 check('Pro secondary only',{plan_type:'pro',secondary:week,credits:{unlimited:true}},'—','66%');
 check('other limit',{limit_id:'review',primary:short},'—','66%');
 check('usage without limits',null,'—','66%');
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
}finally{for(const f of [file,idx])if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(dir);fs.rmdirSync(tmp)}
