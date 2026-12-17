using System;
using System.IO;
using System.Web.Script.Serialization;
class ReaderCheck {
 static void Main(){
  Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);var reader=new LocalReader();
  var id=Environment.GetEnvironmentVariable("CODEX_THREAD_ID");
  var t=Console.ReadLine();
  var json=new JavaScriptSerializer();
  for(int i=0;i<2;i++)Console.WriteLine(json.Serialize(reader.Snapshot(t,id,false)));
 }
}
