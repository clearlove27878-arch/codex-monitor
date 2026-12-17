const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path');
const home=process.env.CODEX_HOME||path.join(require('node:os').homedir(),'.codex');
const id=process.env.CODEX_THREAD_ID;
const title=fs.readFileSync(path.join(home,'session_index.jsonl'),'utf8').trim().split('\n').map(JSON.parse).findLast(r=>r.id===id).thread_name;
const old=require('./metrics.cjs').snapshot({choice:id,title});
const output=require('child_process').execFileSync(path.join(__dirname,'ReaderCheck.exe'),[],{encoding:'utf8',input:title+'\n',windowsHide:true});
const [one,two]=output.trim().split('\n').map(JSON.parse);
assert.deepEqual(one,two);
assert.equal(one.id,id);
// Ignore intentional display spacing only.
for(const r of [old,one])for(const item of r.options)item.label=item.label.replace(/ +/g,' ');
for(const key of ['short','long','shortReset','longReset','shortAt','longAt','used','max','ctx','total','speed','ttft','active','id','status','options'])assert.deepEqual(one[key],old[key],key);
console.log('16 fields match, repeat snapshot stable');
