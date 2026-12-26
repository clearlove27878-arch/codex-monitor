using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Dict=System.Collections.Generic.Dictionary<string,object>;

// A single background reader. Retain counters, never message text.
sealed class LocalReader {
 readonly string home=Environment.GetEnvironmentVariable("CODEX_HOME")??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
 readonly JavaScriptSerializer json=new JavaScriptSerializer();
 readonly Regex uuid=new Regex(@"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}");
 readonly byte[] block=new byte[32768],line=new byte[65536];
 class Log {
  public string id,path,model,turn,activeId;
  public long pos,start,output,max,used,modified;
  public Dict total;
  public double speed=-1,live=-1,ttft=-1;
  public bool busy,fast;
 }
 class Limit { public long time,reset;public double left;public bool unlimited,present; }
 string plan="";
 Limit shortQ=new Limit(),longQ=new Limit();
 readonly Dictionary<string,string> names=new Dictionary<string,string>();
 readonly Dictionary<string,Log> cache=new Dictionary<string,Log>();
 List<Log> logs=new List<Log>();
 DateTime scan,indexTime;
 FileSystemWatcher watcher;
 volatile bool changed;
 void Watch(string root){
  if(watcher!=null||!Directory.Exists(root))return;
  try{
   var w=new FileSystemWatcher(root,"*.jsonl"){IncludeSubdirectories=true,NotifyFilter=NotifyFilters.FileName|NotifyFilters.DirectoryName};
   w.Created+=(o,e)=>changed=true;w.Renamed+=(o,e)=>changed=true;w.Deleted+=(o,e)=>changed=true;
   w.Error+=(o,e)=>changed=true;w.EnableRaisingEvents=true;watcher=w;
  }catch(IOException){}catch(UnauthorizedAccessException){}catch(ArgumentException){}
 }
 static string Str(Dict d,string k){object v;return d!=null&&d.TryGetValue(k,out v)&&v!=null?v.ToString():"";}
 static Dict Obj(Dict d,string k){object v;return d!=null&&d.TryGetValue(k,out v)?v as Dict:null;}
 static long Num(Dict d,string k){long n;return long.TryParse(Str(d,k),out n)?n:0;}
 static IEnumerable<FileInfo> Files(DirectoryInfo d,int level){
  foreach(var f in d.EnumerateFiles("*.jsonl"))if((f.Attributes&FileAttributes.ReparsePoint)==0)yield return f;
  if(level>0)foreach(var sub in d.EnumerateDirectories())if((sub.Attributes&FileAttributes.ReparsePoint)==0&&sub.Name.All(char.IsDigit))foreach(var f in Files(sub,level-1))yield return f;
 }
 void Inventory(){
  changed=false;
  Watch(Path.Combine(home,"sessions"));
  string idx=Path.Combine(home,"session_index.jsonl");
  var t=File.GetLastWriteTimeUtc(idx);
  if(t!=indexTime&&File.Exists(idx)){
   using(var r=new StreamReader(new FileStream(idx,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))){
    names.Clear();string l;
    while((l=r.ReadLine())!=null)try{
     var a=json.Deserialize<Dict>(l);names[Str(a,"id")]=Str(a,"thread_name").Trim();
    }catch(ArgumentException){}
   }
   indexTime=t;
  }
  var found=new List<Log>();var seen=new HashSet<string>();
  foreach(var f in Files(new DirectoryInfo(Path.Combine(home,"sessions")),3).OrderByDescending(x=>x.LastWriteTimeUtc)){
   string id=uuid.Match(f.Name).Value;if(id==""||!seen.Add(id))continue;
   Log s;if(!cache.TryGetValue(f.FullName,out s))s=new Log{path=f.FullName,id=id};
   found.Add(s);
  }
  logs=found;scan=DateTime.UtcNow;
 }
 static long Either(Dict d,string a,string b){return Num(d,Str(d,a)!=""?a:b);}
 static string Field(Dict d,string a,string b){var s=Str(d,a);return s!=""?s:Str(d,b);}
 void Quota(Dict q){
  long m=Either(q,"window_minutes","windowMinutes");if(m!=300&&m!=10080)return;
  var dest=m==300?shortQ:longQ;
  dest.present=true;
  // Only a window-specific flag can describe an unlimited window. Credits are unrelated.
  object flag;if(q.TryGetValue("unlimited",out flag)&&flag is bool&&(bool)flag){dest.unlimited=true;return;}
  long reset=Either(q,"resets_at","resetsAt");
  if(reset>0&&reset<100000000000L)reset*=1000;
  double used;string value=Field(q,"used_percent","usedPercent");
  if(reset<=0||reset>253402300799999L||!double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out used)||double.IsNaN(used)||used<0||used>100)return;
  dest.reset=reset;dest.left=100-used;
 }
 void Limits(Dict limits,long at){
  if(limits==null||at<shortQ.time)return;
  string id=Field(limits,"limit_id","limitId");
  if(id!=""&&!id.Equals("codex",StringComparison.OrdinalIgnoreCase))return;
  if(!limits.ContainsKey("primary")&&!limits.ContainsKey("secondary")&&Field(limits,"plan_type","planType")=="")return;
  // One account snapshot replaces both windows, including a removed Plus window.
  plan=Field(limits,"plan_type","planType");
  shortQ=new Limit{time=at};longQ=new Limit{time=at};
  Quota(Obj(limits,"primary"));Quota(Obj(limits,"secondary"));
 }
 void Apply(Log s,Dict row){
   var p=Obj(row,"payload");if(p==null)return;
   DateTimeOffset ts;if(!DateTimeOffset.TryParse(Str(row,"timestamp"),out ts))return;
   long at=ts.ToUnixTimeMilliseconds();string turn=Str(p,"turn_id");
   if(Str(row,"type")=="token_usage_record"){
    if(Str(p,"model")!="")s.model=Str(p,"model");
    var u=Obj(p,"turn_token_usage");if(u==null||turn=="")return;
    s.turn=turn;s.output=Num(u,"output_tokens");
    if(s.busy&&turn==s.activeId&&at-s.start>=500)s.live=s.output*1000.0/(at-s.start);
    return;
   }
   if(Str(row,"type")!="event_msg")return;
   switch(Str(p,"type")){
    case "thread_settings_applied":
     var settings=Obj(p,"thread_settings")??Obj(p,"threadSettings");
     string tier=Field(settings,"service_tier","serviceTier");
     s.fast=tier=="fast"||tier=="priority";break;
    case "token_count":
     Limits(Obj(p,"rate_limits")??Obj(p,"rateLimits"),at);
     var info=Obj(p,"info");s.total=Obj(info,"total_token_usage")??s.total;
     var last=Obj(info,"last_token_usage");
     if(last!=null&&Num(info,"model_context_window")>0){s.max=Num(info,"model_context_window");s.used=Num(last,"total_tokens");}
     break;
    case "task_started":s.busy=true;s.start=at;s.activeId=turn;s.live=-1;break;
    case "turn_aborted":s.busy=false;break;
    case "task_complete":
     s.busy=false;long ms=Num(p,"duration_ms");
     s.speed=ms>0&&turn==s.turn&&s.output>0?s.output*1000.0/ms:-1;
     s.ttft=Str(p,"time_to_first_token_ms")==""?-1:Num(p,"time_to_first_token_ms")/1000.0;break;
   }
 }
 void Read(Log s){
  using(var f=new FileStream(s.path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete,4096,FileOptions.SequentialScan)){
   long end=f.Length,modified=File.GetLastWriteTimeUtc(s.path).Ticks;
   if(end==s.pos&&modified==s.modified)return;
   if(s.pos>end||end==s.pos&&modified!=s.modified){s.pos=0;s.activeId=null;s.live=-1;s.total=null;s.max=0;s.model=null;s.busy=false;s.fast=false;s.turn=null;s.speed=s.ttft=-1;}
   s.modified=modified;
   f.Position=s.pos;long pos=s.pos;int length=0;
   while(pos<end){
    int n=f.Read(block,0,(int)Math.Min(end-pos,block.Length));if(n<=0)return;
    for(int i=0;i<n;){
     int j=Array.IndexOf(block,(byte)10,i,n-i);int bytes=(j<0?n:j)-i;
     if(length+bytes<=line.Length)Buffer.BlockCopy(block,i,line,length,bytes);
     length+=bytes;if(j<0)break;
     if(length>0&&length<=line.Length){
      string prefix=Encoding.UTF8.GetString(line,0,Math.Min(192,length));
      if(prefix.Contains("\"thread_settings_applied\"")||prefix.Contains("\"token_count\"")||prefix.Contains("\"token_usage_record\"")||prefix.Contains("\"task_started\"")||prefix.Contains("\"turn_aborted\"")||prefix.Contains("\"task_complete\"")){
       try{Apply(s,json.Deserialize<Dict>(Encoding.UTF8.GetString(line,0,length)));}catch(ArgumentException){}catch(InvalidOperationException){}
      }
     }
     length=0;i=j+1;s.pos=pos+i;
    }
    pos+=n;
   }
  }
 }
 static string Label(Log s){
  DateTime d;var n=Path.GetFileName(s.path);
  return (n.Length>=27&&DateTime.TryParseExact(n.Substring(8,19),"yyyy-MM-ddTHH-mm-ss",CultureInfo.InvariantCulture,DateTimeStyles.None,out d)?d.ToString("MM-dd HH:mm:ss"):"")+"   ·   "+s.id.Substring(30);
 }
 static void Stamp(Dict result,string key,Limit q){
  result[key]=q.unlimited?"∞":q.reset>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()?q.left.ToString("0.#",CultureInfo.InvariantCulture)+"%":"—";
  result[key+"At"]=q.time;result[key+"Reset"]=q.reset;
 }
 public Dict Snapshot(string title,string choice,bool force,Dict account=null,long queriedAt=0){
  if(force||changed||(DateTime.UtcNow-scan).TotalSeconds>=(watcher==null?9:60)||
     File.GetLastWriteTimeUtc(Path.Combine(home,"session_index.jsonl"))!=indexTime)Inventory();
  var options=logs.Where(x=>title!=""&&names.ContainsKey(x.id)&&names[x.id]==title).ToList();
  var sel=options.Count==1?options[0]:options.FirstOrDefault(x=>x.id==choice);
  var active=logs.Take(shortQ.time==0||longQ.time==0?12:5).ToList();
  if(sel!=null&&!active.Contains(sel))active.Add(sel);
  cache.Clear();
  foreach(var l in active)try{Read(l);cache[l.path]=l;}catch(IOException){}catch(UnauthorizedAccessException){}
  // A live read can be newer than any session log. Do not overwrite a
  // snapshot written while the server request was in flight.
  if(account!=null&&queriedAt>shortQ.time)Limits(account,queriedAt);
  var s=sel??new Log();bool live=s.busy&&s.live>=0;double speed=live?s.live:s.speed;
  var result=new Dict{
   {"plan",plan},{"id",s.id??""},{"active",live},{"status",sel!=null?s.model??"当前对话":title==""?"未识别对话":options.Count==0?"未匹配本地会话":"请选择同名对话"},
   {"options",options.Select(x=>new Dict{{"id",x.id},{"label",Label(x)}}).ToArray()},
   {"fast",s.fast},{"speed",speed<0?"—":speed.ToString("0.0")},{"ttft",s.ttft<0?"—":s.ttft.ToString("0.00")+" s"},
   {"ctx",s.max>0?Math.Round(100.0*s.used/s.max,MidpointRounding.AwayFromZero)+"%":"—"},{"total",s.total}};
  if(s.max>0){result["used"]=s.used;result["max"]=s.max;}
  Stamp(result,"short",shortQ);Stamp(result,"long",longQ);
  bool onlyWeek=!shortQ.present&&(longQ.unlimited||longQ.reset>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
  result["weeklyOnly"]=onlyWeek;
  result["proWeekly"]=onlyWeek&&(plan=="prolite"||plan=="pro"||plan=="promax");
  return result;
 }
}
