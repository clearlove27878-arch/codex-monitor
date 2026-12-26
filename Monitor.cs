using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using System.Windows.Threading;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Forms=System.Windows.Forms;
using Dict=System.Collections.Generic.Dictionary<string,object>;
using Reg=Microsoft.Win32.Registry;

class MonitorApp : Application {
 [StructLayout(LayoutKind.Sequential)] struct RectI { public int l,t,r,b; }
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int p);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RectI r);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW")] static extern IntPtr Style(IntPtr h,int i,IntPtr v);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetStyle(IntPtr h,int i);
 [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int result,int size);
 delegate void WindowEvent(IntPtr hook,uint kind,IntPtr hwnd,int obj,int child,uint thread,uint time);
 [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first,uint last,IntPtr dll,WindowEvent proc,uint pid,uint tid,uint flags);
 [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
 const uint LocationChanged=0x800B,ForegroundChanged=3,SkipOwnProcess=2;
 const uint NoMove=2,NoSize=1,NoZOrder=4,NoActivate=16,NoOwnerZOrder=512;
 const uint PreviousWindow=3,OwnerWindow=4;
 WindowEvent eventProc;
 IntPtr locationHook,focusHook;
 bool layoutPending,focusPending,pinned,narrow;
 int hostPid;
 static string dir=AppDomain.CurrentDomain.BaseDirectory;
 static string S(Dict d,string k,string def="—"){object v;return d!=null&&d.TryGetValue(k,out v)&&v!=null?v.ToString():def;}
 static long L(Dict d,string k){long x;long.TryParse(S(d,k),out x);return x;}
 static string N(Dict d,string k){return S(d,k)=="—"?"—":L(d,k).ToString("N0",CultureInfo.InvariantCulture);}
 static readonly Dictionary<string,Brush> brushes=new Dictionary<string,Brush>();
 static Brush B(string s){Brush b;if(!brushes.TryGetValue(s,out b)){b=(Brush)new BrushConverter().ConvertFromString(s);b.Freeze();brushes[s]=b;}return b;}
 static string ink,sub,paper,track,accent,green,orange,red,soft;
 static bool dark;
 static void Palette(){
   ApplyPalette(Convert.ToInt32(Reg.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize","AppsUseLightTheme",1))==0);
 }
 static void ApplyPalette(bool useDark){
   dark=useDark;
   ink=dark?"#F4F6F9":"#202632";sub=dark?"#C2CDDB":"#495568";paper=dark?"#202329":"#FFFFFF";track=dark?"#404753":"#DFE5EB";
   accent=dark?"#ADBDFF":"#435AC4";green=dark?"#61D3B0":"#107B62";orange=dark?"#FFBF76":"#A75109";red=dark?"#FF9393":"#C23840";soft=dark?"#292F39":"#F3F6FA";
 }
 static TextBlock Txt(string s,double sz,string color,bool bold=false){
   return new TextBlock{Text=s,FontSize=sz,Foreground=B(color),FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
 }
 static StackPanel Row(){return new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};}
 static Border Box(UIElement child,string color,double radius,double x,double y){
   return new Border{Child=child,Background=B(color),CornerRadius=new CornerRadius(radius),Padding=new Thickness(x,y,x,y)};
 }
 static Grid Pair(UIElement left,UIElement right,double margin=0){
   Grid g=new Grid{Margin=new Thickness(0,margin,0,margin)};
   g.ColumnDefinitions.Add(new ColumnDefinition());g.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
   Grid.SetColumn(right,1);g.Children.Add(left);g.Children.Add(right);return g;
 }
 static Border ControlLink(string label,Action action,bool header=false){
   var b=Box(Txt(label,14,header?"#F3F7FF":accent,true),"Transparent",7,9,5);
   b.Cursor=Cursors.Hand;
   b.MouseEnter+=(o,e)=>b.Background=B(header?"#31465D":soft);
   b.MouseLeave+=(o,e)=>b.Background=Brushes.Transparent;
   b.MouseLeftButtonUp+=(o,e)=>{e.Handled=true;action();};return b;
 }
 static double Percent(string t){double n;return double.TryParse(t.TrimEnd('%'),NumberStyles.Float,CultureInfo.InvariantCulture,out n)?Math.Min(100,Math.Max(0,n)):0;}
 static string Shade(string t){return t=="—"||t=="∞"?sub:Percent(t)<=10?red:Percent(t)<=30?orange:dark?"#8FC8B6":"#458474";}
 static LinearGradientBrush Violet(){
   var b=new LinearGradientBrush{StartPoint=new Point(0,.8),EndPoint=new Point(1,.2)};
   b.GradientStops.Add(new GradientStop(Color.FromRgb(117,201,255),0));
   b.GradientStops.Add(new GradientStop(Color.FromRgb(174,128,255),.46));
   b.GradientStops.Add(new GradientStop(Color.FromRgb(255,146,225),1));
   b.Freeze();return b;
 }
 static readonly Brush violetDark=Violet();
 static Brush BarViolet(){return B(dark?"#C0B4D9":"#796B9E");}
 // Leave room around both semicircles so DPI rounding cannot clip the stroke.
 static readonly Geometry barLoop=Geometry.Parse(
   "M 6,1.5 C 8.4,1.5 9.7,3.9 11.5,6 S 14.6,10.5 17,10.5 "+
   "A 4.5,4.5 0 0 0 17,1.5 C 14.6,1.5 13.3,3.9 11.5,6 S 8.4,10.5 6,10.5 A 4.5,4.5 0 0 1 6,1.5 Z");
 static readonly Geometry dialLoop=Geometry.Parse(
   "M 12.5,4 C 17.5,4 21,8.5 25,13 S 32.5,22 37.5,22 "+
   "A 9,9 0 0 0 37.5,4 C 32.5,4 29,8.5 25,13 S 17.5,22 12.5,22 A 9,9 0 0 1 12.5,4 Z");
 static FrameworkElement InfinityMark(bool small){
   var stroke=small?BarViolet():violetDark;
   return new System.Windows.Shapes.Path{Data=small?barLoop:dialLoop,Stroke=stroke,StrokeThickness=small?2.3:3.8,
     Stretch=Stretch.None,StrokeLineJoin=PenLineJoin.Round,Width=small?23:50,Height=small?12:26,
     VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center,
     Margin=new Thickness(0,small?0:7,0,0)};
 }
 static FrameworkElement Ring(string t,string color){
   var g=new Grid{Width=15,Height=15,Margin=new Thickness(0,0,8,0)};
   g.Children.Add(new Ellipse{Stroke=B(dark?"#535A67":"#CDD1D7"),StrokeThickness=2.5});
   var n=Percent(t);
   if(n>0){
    double r=6.25,rad=Math.Min(99.99,n)*Math.PI/50;
    var fig=new PathFigure{StartPoint=new Point(7.5,1.25)};
    fig.Segments.Add(new ArcSegment(new Point(7.5+r*Math.Sin(rad),7.5-r*Math.Cos(rad)),new Size(r,r),0,n>50,SweepDirection.Clockwise,true));
    var geom=new PathGeometry();geom.Figures.Add(fig);
    g.Children.Add(new System.Windows.Shapes.Path{Stroke=B(color),StrokeThickness=2.5,Data=geom});
   }
   return g;
 }
 Window bar,panel;IntPtr hb,hp,host,lastFg;bool allowed,paused,compact,request,probing,refresh,standalone;
 int ticks,seq;string title="",choice="",seed="",lastKey="",nodePath;
 Dict data=new Dict();Forms.NotifyIcon tray;Forms.ContextMenuStrip menu;bool trayRequested;
 DispatcherTimer timer; DateTime probeTime;int offset;
 Window Overlay(){
   var w=new Window{WindowStyle=WindowStyle.None,AllowsTransparency=true,Background=Brushes.Transparent,ResizeMode=ResizeMode.NoResize,ShowInTaskbar=false,ShowActivated=false,Topmost=false,SizeToContent=SizeToContent.WidthAndHeight,FontFamily=new FontFamily("Segoe UI, Microsoft YaHei UI"),UseLayoutRounding=true,Left=-10000,Top=-10000};
   TextOptions.SetTextFormattingMode(w,TextFormattingMode.Display);
   var h=new WindowInteropHelper(w).EnsureHandle();Style(h,-20,new IntPtr(GetStyle(h,-20).ToInt64()|0x08000080));
   return w;
 }
 string T(string k){return S(data,k);}
 // Keep one native button across live updates so refreshing a number never breaks mouse capture.
 const double BarPad=9;
 sealed class MonitorButton:Button {
   readonly SolidColorBrush fill=new SolidColorBrush();
   readonly TranslateTransform travel=new TranslateTransform();
   readonly DropShadowEffect shadow=new DropShadowEffect{BlurRadius=7,ShadowDepth=2,Direction=270,Color=Color.FromRgb(14,20,34),Opacity=0};
   readonly Border values=Box(null,"Transparent",10,.33,3.33);
   bool night;
   public MonitorButton(){
     Focusable=false;Cursor=Cursors.Hand;
     values.BorderThickness=new Thickness(.67);
     Template=new ControlTemplate(typeof(Button)){VisualTree=new FrameworkElementFactory(typeof(ContentPresenter))};
     var layers=new Grid{RenderTransform=travel};
     layers.Children.Add(new Border{Background=fill,CornerRadius=new CornerRadius(10),Effect=shadow,IsHitTestVisible=false});
     layers.Children.Add(values);Content=layers;
     MouseEnter+=(o,e)=>State(true,IsPressed,true);
     MouseLeave+=(o,e)=>State(false,false,true);
     night=dark;State(false,false,false);
   }
   public void UpdateValues(UIElement row){
     values.Child=row;
     if(night!=dark){night=dark;State(IsMouseOver,IsPressed,false);}
   }
   protected override void OnIsPressedChanged(DependencyPropertyChangedEventArgs e){
     base.OnIsPressedChanged(e);State(IsMouseOver,IsPressed,true);
   }
   void State(bool hover,bool down,bool animate){
     // The light Codex title bar is #F5F6FB. Use a slightly lighter flat face at rest.
     string bg=night?(down?"#30343C":hover?"#414650":"#393D46"):(down?"#EBEEF5":hover?"#FDFEFF":"#FAFBFE");
     values.BorderBrush=B(night?"#494E5A":down?"#D8DEEA":"#E5E8F1");
     var color=((SolidColorBrush)B(bg)).Color;
     double opacity=hover&&!down?(night ? .44 : .18):0,depth=down?1.5:0;
     if(!animate||down){
       fill.BeginAnimation(SolidColorBrush.ColorProperty,null);fill.Color=color;
       shadow.BeginAnimation(DropShadowEffect.OpacityProperty,null);shadow.Opacity=opacity;
       travel.BeginAnimation(TranslateTransform.YProperty,null);travel.Y=depth;return;
     }
     var duration=new Duration(TimeSpan.FromMilliseconds(115));
     fill.BeginAnimation(SolidColorBrush.ColorProperty,new ColorAnimation(color,duration));
     shadow.BeginAnimation(DropShadowEffect.OpacityProperty,new DoubleAnimation(opacity,duration));
     travel.BeginAnimation(TranslateTransform.YProperty,new DoubleAnimation(depth,duration));
   }
 }
 MonitorButton barButton;
 StackPanel buttonsRow;Button trioButton;bool chipDark;
 Type trioType;
 Type TrioType(){return trioType??(trioType=System.Reflection.Assembly.LoadFrom(trioExe).GetType("TrioPanel",true));}
 void UpdateLauncher(){
   if(trioButton!=null&&chipDark==dark)return;
   if(!File.Exists(trioExe))return;
   try{
     var chip=(Button)TrioType().GetMethod("Launcher").Invoke(null,new object[]{dark});
     chip.Click+=(o,e)=>{if(TrioVisible)HideTrio();else OpenTrio();};
     chip.Margin=new Thickness(0,0,7,0);chip.VerticalAlignment=VerticalAlignment.Center;
     if(trioButton!=null)buttonsRow.Children.Remove(trioButton);
     trioButton=chip;chipDark=dark;buttonsRow.Children.Insert(0,chip);
   }catch(Exception){/* A standalone monitor works without Trio installed. */}
 }
 StackPanel BarValues(){
   var row=Row();
   string blue=dark?"#ACBEDD":"#667CA6";
   string secondary=dark?"#C5CAD3":"#515964";
   foreach(string k in new[]{"short","long","ctx","speed"}){
     if(narrow?(k=="ctx"||k=="speed"):(compact&&(k==(T("weeklyOnly")=="True"?"short":"long")||k=="speed")))continue;
     bool unlimited=k=="short"&&(T("proWeekly")=="True"||T(k)=="∞");
     var a=Row();string v=T(k),c=k=="ctx"?blue:k=="speed"?secondary:Shade(v);
     if(row.Children.Count>0)row.Children.Add(new Border{Height=13,Width=1,Background=B(dark?"#59616C":"#C7CBD1"),VerticalAlignment=VerticalAlignment.Center});
     if(k!="speed"){
       if(unlimited)a.Children.Add(new Ellipse{Width=15,Height=15,Stroke=BarViolet(),StrokeThickness=2.5,Margin=new Thickness(0,0,8,0)});
       else a.Children.Add(Ring(v,c));
       var label=Txt(k=="short"?"5h":k=="long"?"周":"上下文",14,secondary);
       label.Margin=new Thickness(0,0,7,0);a.Children.Add(label);
     }else{
       // Lucide Activity, ISC license in Lucide-LICENSE.txt
       a.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse("M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"),Stroke=B(blue),StrokeThickness=1.9,StrokeLineJoin=PenLineJoin.Round,Stretch=Stretch.Uniform,Width=18,Height=18,Margin=new Thickness(0,0,7,0)});
     }
     var value=Txt(v,14,dark?"#F0F1F5":"#2E3540",true);System.Windows.Documents.Typography.SetNumeralAlignment(value,FontNumeralAlignment.Tabular);
     if(unlimited)a.Children.Add(InfinityMark(true));else a.Children.Add(value);
     if(k=="speed"){var unit=Txt("t/s",14,secondary);unit.Margin=new Thickness(5,0,0,0);a.Children.Add(unit);}
     a.Margin=new Thickness(compact?9:12,0,compact?9:12,0);row.Children.Add(a);
   }
   return row;
 }
 void DrawBar(){
   if(barButton==null){
     barButton=new MonitorButton{ToolTip=""};
     barButton.ToolTipOpening+=(o,e)=>barButton.ToolTip=PlanName()+"  "+Local(L(data,"longAt"),"MM/dd HH:mm:ss")+"\n"+(T("weeklyOnly")=="True"?"":"5 小时剩余 · ")+"周剩余 · 上下文估算 · "+(T("active")=="True"?"本轮":"上轮")+"平均输出速度（含等待）";
     barButton.Click+=(o,e)=>{if(panel.IsVisible)HidePanel();else OpenPanel(false);};
     barButton.PreviewMouseRightButtonUp+=(o,e)=>{e.Handled=true;menu.Show(Forms.Cursor.Position);};
     buttonsRow=Row();buttonsRow.Margin=new Thickness(BarPad);buttonsRow.Children.Add(barButton);bar.Content=buttonsRow;
   }
   UpdateLauncher();barButton.UpdateValues(BarValues());bar.UpdateLayout();
 }
 static string Local(long ms,string format){return ms<=0?"—":DateTimeOffset.FromUnixTimeMilliseconds(ms).LocalDateTime.ToString(format);}
 string Reset(string key){
   long stamp=L(data,key+"Reset");if(stamp<=0)return "等待记录";
   var t=DateTimeOffset.FromUnixTimeMilliseconds(stamp).LocalDateTime-DateTime.Now;
   if(t.TotalSeconds<=0)return "已到重置时间，等待新记录";
   return Local(stamp,"MM/dd HH:mm")+" 重置  ·  "+(t.Days>0?t.Days+"天":"")+t.Hours+"时"+t.Minutes+"分";
 }
 static Grid Columns(params FrameworkElement[] items){
   var g=new Grid();
   for(int n=0;n<items.Length;n++){
     g.ColumnDefinitions.Add(new ColumnDefinition());
     Grid.SetColumn(items[n],n);g.Children.Add(items[n]);
   }
   return g;
 }
 static TextBlock Center(string s,double size,string color,bool bold=false){
   var t=Txt(s,size,color,bold);t.TextAlignment=TextAlignment.Center;return t;
 }
 const double PanelWidth=540,PanelHeight=608,ShadowPad=24,PanelRadius=14;
 ScrollViewer panelScroll;
 static DropShadowEffect Shadow(double blur,double depth,double opacity){
   var fx=new DropShadowEffect{Color=Color.FromRgb(14,23,36),BlurRadius=blur,ShadowDepth=depth,Direction=270,Opacity=opacity};
   fx.Freeze();return fx;
 }
 // Only cast shadows from the back plate. Text and meters stay on the native pixel grid.
 static Grid SurfaceCard(FrameworkElement content,bool outer=false){
   var g=new Grid();
   var plate=Box(null,outer?(dark?"#15191F":"#F1F2F4"):paper,outer?PanelRadius:10,0,0);
   plate.IsHitTestVisible=false;
   plate.Effect=outer?Shadow(22,5,dark ? .52 : .24):Shadow(5,1.5,dark ? .28 : .085);
   g.Children.Add(plate);g.Children.Add(content);
   return g;
 }
 static Grid Rows(double gap,params FrameworkElement[] parts){
   var grid=new Grid();
   for(int n=0;n<parts.Length;n++){
     if(n>0)grid.RowDefinitions.Add(new RowDefinition{Height=new GridLength(gap)});
     grid.RowDefinitions.Add(new RowDefinition{Height=new GridLength(parts[n].Height)});
     Grid.SetRow(parts[n],2*n);grid.Children.Add(parts[n]);
   }
   return grid;
 }
 static FrameworkElement SectionTitle(string label,string glyph){
   var row=Row();
   row.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse(glyph),Stretch=Stretch.Uniform,Stroke=B(ink),StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeThickness=1.55,Width=16,Height=16,Margin=new Thickness(0,0,7,0)});
   row.Children.Add(Txt(label,15,ink,true));return row;
 }
 static Point DialPoint(double deg,double r){
   double v=deg*Math.PI/180;return new Point(74+r*Math.Cos(v),63+r*Math.Sin(v));
 }
 static DrawingImage infinityFace;
 static DrawingImage DialFace(double pct,string hue,bool unlimited){
   if(unlimited&&infinityFace!=null)return infinityFace;
   var ticks=new DrawingGroup();
   using(var dc=ticks.Open()){
    var off=new Pen(B("#42546B"),3.6);var on=new Pen(B(hue),3.6);
    for(int j=0;j<51;j++){
      double angle=144+j*5.04;
      var pen=j<Math.Round(pct*51/100)?on:off;
      if(unlimited){
        double u=j/50.0;
        var color=u<.48?Color.Add(Color.Multiply(Color.FromRgb(102,199,255),(float)(1-u/.48)),Color.Multiply(Color.FromRgb(158,107,255),(float)(u/.48))):
          Color.Add(Color.Multiply(Color.FromRgb(158,107,255),(float)((1-u)/.52)),Color.Multiply(Color.FromRgb(255,133,220),(float)((u-.48)/.52)));
        pen=new Pen(new SolidColorBrush(color),3.6);
      }
      dc.DrawLine(pen,DialPoint(angle,48),DialPoint(angle,59));
    }
    // Preserve the drawing's exact coordinate space.
    dc.DrawRectangle(Brushes.Transparent,null,new Rect(0,0,148,119));
   }
   var image=new DrawingImage(ticks);image.Freeze();if(unlimited)infinityFace=image;return image;
 }
 StackPanel Dial(string key,string label,string hue){
   var p=new StackPanel();
   string v=T(key);
   bool unlimited=key=="short"&&(T("proWeekly")=="True"||v=="∞");
   double pct=Percent(v);
   if(v!="—"&&v!="∞"&&pct<=10)hue="#FF8F8B";
   var g=new Grid{Width=148,Height=119};
   g.Children.Add(new Image{Source=DialFace(pct,hue,unlimited),Stretch=Stretch.Fill});
   if(unlimited){
     g.Children.Add(InfinityMark(false));hue="#D4B9FF";label="5 小时不限量";
   }else{
     var val=Center(v,v.Length>4?24:30,"#FFFFFF",true);
     val.Margin=new Thickness(0,4,0,0);g.Children.Add(val);
   }
   var name=Center(label,14,hue,true);name.VerticalAlignment=VerticalAlignment.Bottom;
   if(unlimited)name.Foreground=violetDark;
   name.Margin=new Thickness(0,0,0,6);g.Children.Add(name);
   p.Children.Add(g);
   long stamp=L(data,key+"Reset");
   string reset=stamp>0?Local(stamp,"MM/dd  HH:mm")+" 重置":"等待记录";
   if(v=="—")reset=key=="short"&&T("weeklyOnly")=="True"?"仅显示周额度":"等待新记录";
   if(v=="∞")reset="此窗口不限量";
   if(unlimited)reset=T("proWeekly")=="True"?"共享周额度":"无独立上限";
   p.Children.Add(Center(reset,14,"#D2DFEE"));
   p.ToolTip=unlimited?"无独立的 5 小时上限，仍受每周额度限制":v=="—"||v=="∞"?reset:Reset(key);return p;
 }
 static string HitRate(Dict total){
   long all=L(total,"input_tokens"),hits=L(total,"cached_input_tokens");
   if(all<=0||S(total,"cached_input_tokens")=="—"||hits<0||hits>all)return "—";
   return (100m*hits/all).ToString("0.0",CultureInfo.InvariantCulture)+"%";
 }
 static StackPanel Metric(string label,string value,string color,string unit="",bool prominent=false){
   var cell=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
   cell.Children.Add(Txt(label,14,sub));
   var num=Txt(value,prominent?(value.Length>8?17:21):(value.Length>12?15:17),color,true);
   num.Margin=new Thickness(0,2,0,0);num.ToolTip=value+unit;
   if(unit!=""&&value!="—")num.Inlines.Add(new System.Windows.Documents.Run(" "+unit){FontSize=14,Foreground=B(sub),FontWeight=FontWeights.Normal});
   cell.Children.Add(num);
   return cell;
 }
 static FrameworkElement Pulse(string label,string value,string color,string unit=""){
   var m=Metric(label,value,color,unit,true);m.Margin=new Thickness(10,0,8,0);
   return SurfaceCard(m);
 }
 static string ShortTitle(string text){
   var clean=System.Text.RegularExpressions.Regex.Replace(text??"",@"\s+"," ").Trim();
   if(clean=="")return "对话";
   var chars=new StringInfo(clean);
   return chars.LengthInTextElements>11?chars.SubstringByTextElements(0,11)+"…":clean;
 }
 static StackPanel CostCell(string label,string value,string detail,bool projection=false){
   var cell=Metric(label,value,projection?accent:ink);cell.ToolTip=detail;return cell;
 }
 string modelChoice="",followedModel="";
 static string ModelLabel(string model){
   return model.Replace("gpt-","").Replace("-astra"," Astra").Replace("-sol"," Sol").Replace("-terra"," Terra").Replace("-luna"," Luna");
 }
 void CycleEstimate(string[] models,string current){
   modelChoice=models[(Array.IndexOf(models,current)+1)%models.Length];
   DrawPanel();Place();
 }
 string PlanName(){
   var n=S(data,"plan","").ToLowerInvariant();
   if(n=="prolite")return "Pro 100";
   if(n=="pro")return "Pro 200";
   if(n=="promax")return "Pro 500";
   if(n=="plus")return "Plus";
   return n.Length>12?"":n;
 }
 static readonly string trioExe=System.IO.Path.GetFullPath(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(typeof(MonitorApp).Assembly.Location),@"..\Trio\Trio.exe"));
 Window trioWindow;IntPtr ht;readonly WeakReference recentTrio=new WeakReference(null);
 bool TrioVisible{get{return trioWindow!=null&&trioWindow.IsVisible;}}
 void HideTrio(){
   if(trioWindow==null)return;
   trioWindow.Hide();trioWindow.Content=null;
   if(panel.IsVisible)Place();
 }
 Grid TrioFrame(){
   var trioFrame=recentTrio.Target as Grid;
   if(trioFrame==null){
     var view=(FrameworkElement)Activator.CreateInstance(TrioType(),new object[]{"codex",null,(Action)HideTrio});
     trioFrame=SurfaceCard(view,true);trioFrame.Width=PanelWidth;trioFrame.Margin=new Thickness(ShadowPad);
     recentTrio.Target=trioFrame;
   }
   trioFrame.Height=Math.Min(PanelHeight,Math.Max(215,WorkHeight()-46-ShadowPad));
   return trioFrame;
 }
 void OpenTrio(){
   if(TrioVisible)return;
   try{
     if(!allowed)throw new InvalidOperationException();
     if(trioWindow==null){trioWindow=Overlay();ht=new WindowInteropHelper(trioWindow).Handle;trioWindow.Topmost=true;}
     trioWindow.Content=TrioFrame();trioWindow.Show();trioWindow.UpdateLayout();Place();
   }catch(Exception){
     HideTrio();recentTrio.Target=null;
     try{Process.Start(new ProcessStartInfo(trioExe){WorkingDirectory=System.IO.Path.GetDirectoryName(trioExe),UseShellExecute=false});}
     catch(System.ComponentModel.Win32Exception){MessageBox.Show("无法打开 Trio 协作面板","Codex Monitor");}
   }
 }
 FrameworkElement QuotaCard(){
   var head=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
   var buttons=Row();
   var update=ControlLink(syncing?"同步中":syncResult!=""&&DateTime.UtcNow<syncUntil?syncResult:"刷新",RefreshAccount,true);
   update.ToolTip="通过 Codex 查询账户额度 · 最近快照 "+Local(L(data,"longAt"),"MM/dd HH:mm:ss");
   buttons.Children.Add(update);
   buttons.Children.Add(new Border{Width=1,Height=14,Background=B("#526178"),Margin=new Thickness(4,0,4,0)});
   buttons.Children.Add(ControlLink("关闭",HidePanel,true));
   var titleRow=Row();
   titleRow.Children.Add(Txt("Codex",19,"#FFFFFF",true));
   var word=Txt("Monitor",19,"#C2D1E6");word.Margin=new Thickness(5,0,0,0);titleRow.Children.Add(word);
   var plan=PlanName();
   if(plan!=""){
     var badge=Box(Txt(plan,14,"#84EAD3",true),"#204348",8,8,2);
     badge.VerticalAlignment=VerticalAlignment.Center;badge.Margin=new Thickness(10,2,0,0);titleRow.Children.Add(badge);
   }
   head.Children.Add(Pair(titleRow,buttons));
   var dials=Columns(Dial("short","5 小时剩余","#69DFC5"),Dial("long","每周剩余","#A0B9FF"));
   var divide=new Border{Background=B("#35485F"),Height=86,Width=1,HorizontalAlignment=HorizontalAlignment.Center,Margin=new Thickness(0,0,0,14)};
   Grid.SetColumnSpan(divide,2);dials.Children.Add(divide);
   dials.Margin=new Thickness(0,3,0,0);head.Children.Add(dials);
   var top=Box(head,"#162639",0,18,0);top.CornerRadius=new CornerRadius(PanelRadius,PanelRadius,0,0);
   top.Height=196;return top;
 }
 FrameworkElement PulseCards(Dict total,Dict cost){
   string ttft=T("ttft");
   var session=Pulse("本对话估算",S(cost,"session"),ink);
   session.ToolTip="本对话 API 等价费用，按请求模型、上下文长度和速度档位折算";
   var stats=Columns(
     Pulse((T("active")=="True"?"本轮":"上轮")+"均速",T("speed"),green,"t/s"),
     Pulse("上轮首字",ttft.EndsWith(" s")?ttft.Substring(0,ttft.Length-2):ttft,ink,ttft.EndsWith(" s")?"s":""),
     Pulse("缓存命中率",HitRate(total),green),
     session);
   for(int i=0;i<4;i++)((FrameworkElement)stats.Children[i]).Margin=new Thickness(i==0?0:3,0,i==3?0:3,0);
   stats.Height=72;return stats;
 }
 FrameworkElement ContextCard(Dict total){
   var body=new StackPanel{Margin=new Thickness(13,0,13,0),VerticalAlignment=VerticalAlignment.Center};
   var name=Txt(S(data,"status","正在读取"),16,ink,true);
   string model=name.Text;
   if(model.StartsWith("gpt-"))name.Text="GPT-"+ModelLabel(model);
   if(T("fast")=="True")name.Text="Fast · "+name.Text;
   name.ToolTip=name.Text;
   var heading=Row();
   heading.Children.Add(SectionTitle("上下文窗口","M1,5 L10,1 L19,5 L10,9 Z M1,9 L10,13 L19,9 M1,13 L10,17 L19,13"));
   name.FontSize=14;name.Foreground=B(sub);name.FontWeight=FontWeights.Normal;
   name.Margin=new Thickness(10,1,0,0);name.MaxWidth=220;heading.Children.Add(name);
   object opt;
   if(data.TryGetValue("options",out opt)&&((System.Collections.IList)opt).Count>1){
     var opts=((System.Collections.IEnumerable)opt).Cast<Dict>().OrderBy(x=>S(x,"id"),StringComparer.Ordinal).ToArray();
     int i=Array.FindIndex(opts,x=>S(x,"id")==T("id"));
     string pos=i<0?"选择分支":(i+1)+"/"+opts.Length;
     var swap=ControlLink("",()=>{
       choice=S(opts[(i+1)%opts.Length],"id");seq++;Poll();
     });
     name.MaxWidth=139;swap.MaxWidth=218;swap.Padding=new Thickness(5,0,0,0);
     var branch=Pair(Txt(ShortTitle(title),14,accent,true),Txt("  "+pos+"  ⇄",14,accent,true));
     swap.Child=branch;
     var created=i<0?"":S(opts[i],"label","").Split('·')[0].Trim();
     swap.ToolTip=title+(created==""?"":"\n创建时间  "+created)+"\n点击切换同名会话";
     body.Children.Add(Pair(heading,swap));
   }else body.Children.Add(heading);
   var usage=Pair(Txt("已用  "+N(data,"used")+" / "+N(data,"max"),14,sub),Txt(T("ctx"),14,accent,true));
   usage.Margin=new Thickness(0,5,0,5);body.Children.Add(usage);
   var line=new Grid{Height=6,Margin=new Thickness(0,0,0,9)};
   line.Children.Add(Box(null,track,3,0,0));
   var fill=Box(null,dark?"#A0B9FF":"#5277CA",3,0,0);fill.HorizontalAlignment=HorizontalAlignment.Left;
   double ratio=Percent(T("ctx"))/100.0;line.SizeChanged+=(o,e)=>fill.Width=e.NewSize.Width*ratio;
   line.Children.Add(fill);line.ToolTip="上下文占用估算";body.Children.Add(line);
   var stats=Columns(Metric("输入",N(total,"input_tokens"),ink),Metric("输出",N(total,"output_tokens"),ink),Metric("缓存命中",N(total,"cached_input_tokens"),ink));
   body.Children.Add(stats);
   var card=SurfaceCard(body);card.Height=136;return card;
 }
 FrameworkElement CostCard(Dict bill){
   var body=new StackPanel{Margin=new Thickness(13,0,13,0),VerticalAlignment=VerticalAlignment.Center};
   var variants=bill!=null&&bill.ContainsKey("variants")?bill["variants"] as Dict:null;
   var selected=bill;
   var selector=Row();
   if(variants!=null&&variants.Count>0){
     var models=variants.Keys.ToArray();
     string current=variants.ContainsKey(modelChoice)?modelChoice:S(bill,"current",models[0]);
     selected=variants[current] as Dict;
     var switcher=ControlLink(ModelLabel(current)+"   ⇄",()=>CycleEstimate(models,current));
     switcher.Padding=new Thickness(6,0,0,0);switcher.MaxWidth=175;
     switcher.ToolTip="切换周额度和月均估算模型，不改变对话模型";
     selector.Children.Add(switcher);
   }else selector.Children.Add(Txt(T("loading")=="True"?"估算中":S(bill,"error")=="True"?"无法读取":"USD",14,sub));
   var heading=Row();
   heading.Children.Add(SectionTitle("API 等价估算","M3,16 L3,10 M9,16 L9,4 M15,16 L15,7 M0,19 L18,19"));
   if(S(selected,"fastLabel")!="—"){
     var fast=Txt(S(selected,"fastLabel"),14,accent,true);
     fast.Margin=new Thickness(15,0,0,0);
     fast.ToolTip=new ToolTip{Content=S(selected,"fastDetail"),FontSize=14};
     ToolTipService.SetShowDuration(fast,20000);heading.Children.Add(fast);
   }
   body.Children.Add(Pair(heading,selector));
   var detail=S(selected,"basis",S(selected,"reason","按相同模型和套餐的额度消耗估算"));
   bool provisional=S(selected,"provisional")=="True";
   var costs=Columns(CostCell("今天",S(bill,"day"),"本机所有对话从今天零点至今的 API 等价费用，已含识别到的 Fast 倍率"),
     CostCell(provisional?"每周暂估":"预计每周",S(selected,"week"),detail,true),CostCell(provisional?"月均暂估":"预计月均",S(selected,"month"),detail,true));
   costs.Margin=new Thickness(0,8,0,0);body.Children.Add(costs);
   body.Children.Add(new Border{Height=1,Background=B(track),Margin=new Thickness(0,9,0,8)});
   var capacity=Pair(Txt("可用 Token",14,sub,true),Txt("周  "+S(selected,"weekTokens")+"     月  "+S(selected,"monthTokens"),15,ink,true));
   capacity.ToolTip=new ToolTip{Content="按样本中的实际输入和输出合计，缓存输入只计一次\n沿用样本中的 Fast 使用比例，按每周用满额度、每月平均 52/12 周估算",FontSize=14};
   body.Children.Add(capacity);
   string change=S(selected,"change"),hours=S(selected,"hours");
   bool history=hours=="—"&&S(selected,"range")!="—";
   var trend=Row();
   if(provisional){
     trend.Children.Add(Txt("Plus  "+S(selected,"reference")+"  × "+S(selected,"factor"),15,ink,true));
   }else if(change!="—"){
     trend.Children.Add(Txt(S(selected,"before")+"  →  "+S(selected,"after")+"    ",15,ink,true));
     trend.Children.Add(Txt(change,15,change.StartsWith("-")?red:change.StartsWith("+")?green:ink,true));
   }else trend.Children.Add(Txt(history?S(selected,"range"):hours!="—"?"近 "+hours+" 小时":T("loading")=="True"?"估算中":"样本不足",14,sub));
   string baseLabel=S(selected,"scaledBase")=="True"?"发布初 ×10":"周额度  发布初";
   string period=S(selected,"comparisonRange","近 "+hours+"h");
   string caption=provisional?"周额度暂估依据":change!="—"?baseLabel+" → "+period:history?"历史估算区间":"周额度估算样本";
   var compare=Pair(Txt(caption,14,sub),trend);
   compare.Margin=new Thickness(0,6,0,0);
   compare.ToolTip=new ToolTip{Content=S(selected,"comparison","等待模型和周额度记录"),FontSize=14};
   ToolTipService.SetShowDuration(compare,20000);
   body.Children.Add(compare);
   var card=SurfaceCard(body);card.Height=168;return card;
 }
 Grid PanelSurface(double height){
   var total=data.ContainsKey("total")?data["total"] as Dict:null;
   var cost=data.ContainsKey("bill")?data["bill"] as Dict:null;
   var modules=Rows(8,PulseCards(total,cost),ContextCard(total),CostCard(cost));
   modules.Margin=new Thickness(10,10,10,10);
   var page=new StackPanel{Height=PanelHeight};
   page.Children.Add(QuotaCard());page.Children.Add(modules);
   panelScroll=new ScrollViewer{Content=page,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled,
     Clip=new RectangleGeometry(new Rect(0,0,PanelWidth,height),PanelRadius,PanelRadius)};
   var card=SurfaceCard(panelScroll,true);card.Width=PanelWidth;card.Height=height;
   return card;
 }
 void DrawPanel(){
   double scroll=panelScroll==null?0:panelScroll.VerticalOffset;
   double height=Math.Min(PanelHeight,Math.Max(215,WorkHeight()-46-ShadowPad));
   var frame=new Grid();
   var card=PanelSurface(height);
   card.Width=PanelWidth;card.Height=height;card.Margin=new Thickness(ShadowPad);
   // Fade only the top gutter, keeping the open panel's shadow off the title-bar button.
   if(!standalone){
     var mask=new LinearGradientBrush(Colors.Transparent,Colors.Black,new Point(0,ShadowPad-8),new Point(0,ShadowPad));
     mask.MappingMode=BrushMappingMode.Absolute;mask.Freeze();frame.OpacityMask=mask;
   }
   frame.Children.Add(card);
   panel.Content=frame;panel.UpdateLayout();if(scroll>0)panelScroll.ScrollToVerticalOffset(scroll);
 }
 double Scale(IntPtr h){uint d=GetDpiForWindow(h);return d>0?d/96.0:1;}
 double WorkHeight(){return Forms.Screen.FromHandle(standalone?hp:host).WorkingArea.Height/Scale(standalone?hp:host);}
 void OpenPanel(bool solo){standalone=solo;panel.Topmost=true;DrawPanel();panel.Show();panel.UpdateLayout();Place();Poll();}
 void HidePanel(){panel.Hide();panel.Content=null;panelScroll=null;panelKey="";modelChoice="";standalone=false;if(TrioVisible)Place();}
 static void Move(IntPtr h,int x,int y){
   RectI r;if(!GetWindowRect(h,out r)||r.l!=x||r.t!=y)SetWindowPos(h,IntPtr.Zero,x,y,0,0,NoSize|NoZOrder|NoActivate|NoOwnerZOrder);
 }
 // Leave other applications above a background Codex window, even when the
 // overlay needs to move. Position changes must not change focus or Z order.
 void StackBar(){
   if(!bar.IsVisible||pinned)return;
   IntPtr above=GetWindow(host,PreviousWindow);
   if(above==hb)return;
   if(above!=IntPtr.Zero&&(GetStyle(above,-20).ToInt64()&8)!=0)above=IntPtr.Zero;
   SetWindowPos(hb,above,0,0,0,0,NoMove|NoSize|NoActivate|NoOwnerZOrder);
 }
 static bool VisibleHost(IntPtr h){
   if(h==IntPtr.Zero||!IsWindowVisible(h)||IsIconic(h))return false;
   int cloaked;RectI r;
   return (DwmGetWindowAttribute(h,14,out cloaked,4)!=0||cloaked==0)
     &&GetWindowRect(h,out r)&&r.r-r.l>=425*(Math.Max(96u,GetDpiForWindow(h))/96.0)&&r.b-r.t>=150;
 }
 void OnWindowEvent(IntPtr hook,uint kind,IntPtr hwnd,int obj,int child,uint thread,uint time){
   // Out-of-context callbacks arrive on the registering UI thread. Queue at
   // most one placement; read the latest rectangle rather than replaying it.
   if(Dispatcher.HasShutdownStarted||Dispatcher.HasShutdownFinished)return;
   if(kind==ForegroundChanged){
     if(focusPending)return;
     focusPending=true;
     Dispatcher.BeginInvoke(DispatcherPriority.Input,new Action(delegate{
       focusPending=false;SyncHost(false);
     }));
   }else if(kind==LocationChanged&&hwnd==host&&obj==0&&child==0&&!layoutPending){
     layoutPending=true;
     Dispatcher.BeginInvoke(DispatcherPriority.Render,new Action(delegate{
       layoutPending=false;
       if(!paused&&allowed&&bar.IsVisible&&!standalone&&VisibleHost(host))Place();
     }));
   }
 }
 void Track(IntPtr next){
   if(locationHook!=IntPtr.Zero){UnhookWinEvent(locationHook);locationHook=IntPtr.Zero;}
   host=next;hostPid=0;seq++;choice="";title="";lastKey="";probeTime=DateTime.MinValue;
   if(host!=IntPtr.Zero){
     GetWindowThreadProcessId(host,out hostPid);
     if(hostPid!=0)locationHook=SetWinEventHook(LocationChanged,LocationChanged,IntPtr.Zero,eventProc,(uint)hostPid,0,SkipOwnProcess);
   }
   ClearSession();
 }
 void ClearSession(){
   var keep=new Dict();
   foreach(var k in new[]{"short","long","shortAt","longAt","shortReset","longReset","weeklyOnly","proWeekly","plan"})
     if(data.ContainsKey(k))keep[k]=data[k];
   data=keep;lastKey="";panelKey="";DrawBar();if(panel.IsVisible&&!standalone)DrawPanel();
 }
 void Place(){
   RectI r; if(!GetWindowRect(host,out r)&&!standalone)return;
   var screen=(standalone||panel.IsVisible||TrioVisible||IsZoomed(host))?Forms.Screen.FromHandle(standalone?hp:host).WorkingArea:System.Drawing.Rectangle.Empty;
   if(standalone){var pt=Forms.Cursor.Position;screen=Forms.Screen.FromPoint(pt).WorkingArea;}
   double d=Scale(host),width=(r.r-r.l)/d;
   // Align to the conversation edge on wide windows, preserving narrow layouts.
   double inset=162+Math.Min(32,Math.Max(0,width-975));
   int right=r.r-(int)Math.Round((inset+Math.Min(offset,Math.Max(0,width-1000)))*d);
   if(!standalone){
    bool small=(r.r-r.l)/d<975;
    bool tiny=(r.r-r.l)/d<650;
    if(compact!=small||narrow!=tiny){compact=small;narrow=tiny;DrawBar();}
    int top=IsZoomed(host)?Math.Max(screen.Top,r.t):r.t;
    if(trioButton!=null){
      var visibility=width>=490?Visibility.Visible:Visibility.Collapsed;
      if(visibility!=trioButton.Visibility){trioButton.Visibility=visibility;bar.UpdateLayout();}
    }
    RectI br;GetWindowRect(hb,out br);
    Move(hb,right-(br.r-br.l)+(int)Math.Round(BarPad*d),top+((int)(40*d)-(br.b-br.t))/2);
   }
   int meterLeft=right-(int)Math.Round(PanelWidth*d);
   if(panel.IsVisible){
    RectI pr;GetWindowRect(hp,out pr);
     // Anchor the visible card. Its transparent shadow gutter is outside the panel dimensions.
     int pad=(int)Math.Round(ShadowPad*Scale(hp)),w=pr.r-pr.l-2*pad,h=pr.b-pr.t-2*pad;
     int x=(standalone?screen.Right-16:right)-w;
     int y=standalone?screen.Bottom-16-h:Math.Max(screen.Top,r.t)+(int)(43*d);
     if(TrioVisible&&screen.Width>=2*w+(int)(12*d))x=Math.Max(x,screen.Left+w+(int)(12*d));
     meterLeft=Math.Max(screen.Left,Math.Min(x,screen.Right-w));
     Move(hp,meterLeft-pad,Math.Max(screen.Top,Math.Min(y,screen.Bottom-h))-pad);
   }
   if(TrioVisible){
     RectI tr,br;GetWindowRect(ht,out tr);GetWindowRect(hb,out br);
     int pad=(int)Math.Round(ShadowPad*Scale(ht)),w=tr.r-tr.l-2*pad,h=tr.b-tr.t-2*pad;
     int x=panel.IsVisible?meterLeft-w-(int)Math.Round(12*d):br.l+(int)Math.Round(BarPad*d);
     int y=Math.Max(screen.Top,r.t)+(int)Math.Round(43*d);
     Move(ht,Math.Max(screen.Left,Math.Min(x,screen.Right-w))-pad,Math.Max(screen.Top,Math.Min(y,screen.Bottom-h))-pad);
   }
 }
 static bool MatchesHost(string name,string path){
   return name.Equals("codex",StringComparison.OrdinalIgnoreCase)||
     (name.Equals("chatgpt",StringComparison.OrdinalIgnoreCase)&&path.IndexOf("OpenAI.Codex",StringComparison.OrdinalIgnoreCase)>=0);
 }
 bool IsHost(IntPtr h){
   int pid;GetWindowThreadProcessId(h,out pid);
   try{using(var p=Process.GetProcessById(pid)){
     string name=p.ProcessName.ToLowerInvariant();if(name!="chatgpt"&&name!="codex")return false;
     string path=p.MainModule.FileName;
     return MatchesHost(name,path);
   }}catch{return false;}
 }
 void Probe(){
   if(probing)return;probing=true;probeTime=DateTime.Now;IntPtr target=host;
   ThreadPool.QueueUserWorkItem(delegate{
    string value="";
    try{
     var root=AutomationElement.FromHandle(target);
     var doc=root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document));
     if(doc!=null)value=doc.Current.Name.Trim();
    }catch{}
    Dispatcher.BeginInvoke(new Action(delegate{
     probing=false;if(host!=target||!allowed)return;
     if(value!=title){title=value;choice=seed;seed="";seq++;ClearSession();Poll();}
    }));
   });
 }
 readonly LocalReader reader=new LocalReader();
 bool syncing;string syncResult="";DateTime syncUntil;
 Dict pendingQuota;long queriedAt;
 void RefreshAccount(){
   if(syncing)return;
   syncing=true;long started=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
   if(panel.IsVisible)DrawPanel();
   ThreadPool.QueueUserWorkItem(delegate{
     Dict result=null;
     try{
       var psi=new ProcessStartInfo(nodePath,"--no-warnings quota.cjs"){WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8};
       using(var proc=Process.Start(psi)){
         var output=proc.StandardOutput.ReadToEndAsync();
         if(!proc.WaitForExit(18000))proc.Kill();
         else if(proc.ExitCode==0)result=new JavaScriptSerializer().Deserialize<Dict>(output.Result);
       }
     }catch{}
     Dispatcher.BeginInvoke(new Action(delegate{
       pendingQuota=result;queriedAt=started;syncing=false;refresh=true;
       syncResult=result!=null?"已同步":"仅本地";syncUntil=DateTime.UtcNow.AddSeconds(6);
       Poll();
     }));
   });
 }
 Dict bill;string billedId="",panelKey="";bool calculating;
 DateTime billedAt;long billedSnapshot;
 void Bill(string id,string model,string thread,string plan){
   calculating=true;long snapshot=L(data,"longAt");
   ThreadPool.QueueUserWorkItem(delegate{
     Dict result=new Dict{{"error",true}};
     try{
       string arg=System.Text.RegularExpressions.Regex.IsMatch(model,@"\A[a-zA-Z0-9._-]{1,80}\z")?model:"\"\"";
       Guid guid;if(Guid.TryParseExact(thread,"D",out guid))arg+=" "+guid.ToString("D");
       var psi=new ProcessStartInfo(nodePath,"--no-warnings forecast.cjs "+arg){WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8};
       psi.EnvironmentVariables["CODEX_MONITOR_PLAN"]=plan;
       using(var proc=Process.Start(psi)){
         var output=proc.StandardOutput.ReadToEndAsync();
         if(!proc.WaitForExit(125000))proc.Kill();
         else if(proc.ExitCode==0)result=new JavaScriptSerializer().Deserialize<Dict>(output.Result);
       }
     }catch{}
     Dispatcher.BeginInvoke(new Action(delegate{
       calculating=false;bill=result;billedAt=DateTime.Now;billedId=id;billedSnapshot=snapshot;
       if(panel.IsVisible)Poll();
     }));
   });
 }
 void Poll(){
   if(request||(!allowed&&!panel.IsVisible))return;
   int n=seq;string current=title,selected=choice;bool force=refresh;
   var account=pendingQuota;long stamp=queriedAt;pendingQuota=null;
   request=true;refresh=false;
   ThreadPool.QueueUserWorkItem(delegate{
     Dict result;
     try{result=reader.Snapshot(current,selected,force,account,stamp);}
     catch{result=new Dict{{"status","日志暂不可用"}};}
     Dispatcher.BeginInvoke(new Action(delegate{
       request=false;if(n!=seq){Poll();return;}
       data=result;
       string model=S(data,"status","");
       if(!model.StartsWith("gpt-",StringComparison.OrdinalIgnoreCase))model="";
       string thread=S(data,"id","");
       if(followedModel!=thread+"|"+model){followedModel=thread+"|"+model;modelChoice="";}
       string id=thread+"|"+model+"|"+S(data,"plan","")+"|"+(L(data,"longReset")/600000)+"|"+DateTime.Today.Ticks;
       var age=(DateTime.Now-billedAt).TotalSeconds;
       bool changed=billedSnapshot!=L(data,"longAt");
       if(panel.IsVisible&&!calculating&&(force||bill==null||billedId!=id||age>=120||changed&&age>=20))Bill(id,model,thread,S(data,"plan",""));
       if(bill!=null&&billedId==id)data["bill"]=bill;
       data["loading"]=calculating;
       string key=T("short")+T("long")+T("ctx")+T("speed")+T("active")+T("weeklyOnly")+T("plan");
       if(key!=lastKey){lastKey=key;DrawBar();}
       if(panel.IsVisible){
          string state=new JavaScriptSerializer().Serialize(data)+DateTime.Now.Minute+syncing+(DateTime.UtcNow<syncUntil?syncResult:"");
          if(panelKey!=state){DrawPanel();panelKey=state;Place();}
       }
     }));
   });
 }
 // Antigravity also has its own startup entry. If it has not been picked up yet,
 // use the same single-instance switch for this user's installed monitor.
 DateTime lastTrioProbe;
 void EnsureTrioSwitch(IntPtr foreground){
   if(foreground==IntPtr.Zero||foreground==host||(DateTime.UtcNow-lastTrioProbe).TotalSeconds<3)return;
   lastTrioProbe=DateTime.UtcNow;
   try{
     int pid;GetWindowThreadProcessId(foreground,out pid);
     using(var app=Process.GetProcessById(pid))
       if(!app.ProcessName.Equals("Antigravity",StringComparison.OrdinalIgnoreCase))return;
     if(!File.Exists(trioExe)||!File.Exists(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        @".gemini\config\plugins\usage-monitor\plugin.json")))return;
     Mutex current;
     if(Mutex.TryOpenExisting(@"Local\Trio.AntigravityButton.1",out current)){current.Dispose();return;}
     using(Process.Start(new ProcessStartInfo(trioExe,"--antigravity-button"){UseShellExecute=false,
        WorkingDirectory=System.IO.Path.GetDirectoryName(trioExe),CreateNoWindow=true})){}
   }catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}catch(ArgumentException){}catch(UnauthorizedAccessException){}
 }
 void SyncHost(bool recheck){
   if(standalone)return;
   var fg=GetForegroundWindow();
   if(fg==hp||fg==hb)fg=host;
   int pid=0;
   if(host!=IntPtr.Zero)GetWindowThreadProcessId(host,out pid);
   bool lost=host!=IntPtr.Zero&&(pid==0||pid!=hostPid);
   bool switched=fg!=lastFg;
   if(switched||recheck||lost){
     lastFg=fg;
     if(followCodex)EnsureTrioSwitch(fg);
     if(fg!=IntPtr.Zero&&(fg!=host||lost)&&VisibleHost(fg)&&IsHost(fg)
        &&(GetWindow(fg,OwnerWindow)==IntPtr.Zero||lost||!VisibleHost(host)))Track(fg);
     else if(lost)Track(IntPtr.Zero);
   }
   allowed=!paused&&VisibleHost(host);
   if(!allowed){
     if(bar.IsVisible)bar.Hide();if(TrioVisible)HideTrio();if(panel.IsVisible)HidePanel();
     return;
   }
   if(switched&&fg!=host&&fg!=hb&&fg!=hp&&fg!=ht&&!pinned){if(TrioVisible)HideTrio();if(panel.IsVisible)HidePanel();}
   if(!bar.IsVisible){bar.Show();bar.UpdateLayout();Poll();}
   Place();StackBar();
 }
 // The optional activation task has no resident launcher. Allow time for
 // desktop startup and transient window replacement during an app update.
 bool followCodex;
 DateTime noHostDeadline;
 static bool PackagedDesktopRunning(){
   int session;
   using(var current=Process.GetCurrentProcess())session=current.SessionId;
   bool found=false;
   foreach(var p in Process.GetProcessesByName("ChatGPT")){
     using(p){
       if(found)continue;
       try{found=p.SessionId==session&&MatchesHost(p.ProcessName,p.MainModule.FileName);}
       catch(System.ComponentModel.Win32Exception){}
       catch(InvalidOperationException){}
     }
   }
   return found;
 }
 void Tick(){
   ticks++;
   if(followCodex&&ticks%50==0){
     int currentPid;
     if(host!=IntPtr.Zero&&GetWindowThreadProcessId(host,out currentPid)!=0&&currentPid==hostPid)
       noHostDeadline=DateTime.UtcNow.AddSeconds(15);
     else if(DateTime.UtcNow>=noHostDeadline){
       if(!PackagedDesktopRunning()){Shutdown();return;}
       noHostDeadline=DateTime.UtcNow.AddSeconds(15);
     }
   }
   if(panel.IsVisible||TrioVisible){
     bool outside=(GetAsyncKeyState(1)&32768)!=0&&!bar.IsMouseOver&&!panel.IsMouseOver&&!panel.IsMouseCaptureWithin&&
       (!TrioVisible||(!trioWindow.IsMouseOver&&!trioWindow.IsMouseCaptureWithin));
     if(outside||(GetAsyncKeyState(27)&32768)!=0){if(TrioVisible)HideTrio();if(panel.IsVisible)HidePanel();}
   }
   if(standalone){
     if(bar.IsVisible)bar.Hide();
     if(ticks%14==0)Poll();return;
   }
   if(ticks%300==0){bool wasDark=dark;Palette();if(wasDark!=dark){DrawBar();if(panel.IsVisible)DrawPanel();}}
   // The slow tick also recovers if Windows drops an event.
   if(ticks==1||ticks%5==0||locationHook==IntPtr.Zero&&allowed)SyncHost(ticks%15==0);
   if(!allowed)return;
   if((DateTime.Now-probeTime).TotalSeconds>(lastFg==host||panel.IsVisible?2.5:12))Probe();
   if(ticks%15==0)Poll();
 }
 // The title bar owns the menu. Keep a way back when the user pauses it.
 bool NeedsTray(){return paused||trayRequested;}
 void SyncTray(){
   if(!NeedsTray()){
     if(tray!=null){tray.Visible=false;tray.ContextMenuStrip=null;tray.Dispose();tray=null;}
     return;
   }
   if(tray!=null)return;
   tray=new Forms.NotifyIcon{Text="Codex Monitor",Icon=System.Drawing.SystemIcons.Information,ContextMenuStrip=menu};
   tray.MouseClick+=(o,e)=>{if(e.Button==Forms.MouseButtons.Left)OpenPanel(true);};
   tray.Visible=true;
 }
 void BuildMenu(){
   menu=new Forms.ContextMenuStrip();
   menu.Items.Add("查看用量",null,(o,e)=>OpenPanel(!allowed));
   if(File.Exists(trioExe))menu.Items.Add("Trio 协作面板",null,(o,e)=>OpenTrio());
   var hide=new Forms.ToolStripMenuItem("暂停标题栏"){CheckOnClick=true};
   var icon=new Forms.ToolStripMenuItem("显示托盘图标"){CheckOnClick=true,Checked=trayRequested};
   hide.CheckedChanged+=(o,e)=>{
     paused=hide.Checked;hide.Text=paused?"恢复标题栏":"暂停标题栏";icon.Enabled=!paused;SyncTray();SyncHost(false);
   };
   menu.Items.Add(hide);
   icon.CheckedChanged+=(o,e)=>{trayRequested=icon.Checked;SyncTray();};menu.Items.Add(icon);
   var pin=new Forms.ToolStripMenuItem("切换应用时保持置顶"){CheckOnClick=true};
   pin.CheckedChanged+=(o,e)=>{pinned=pin.Checked;bar.Topmost=pinned;SyncHost(false);};menu.Items.Add(pin);
   menu.Items.Add("向左移动",null,(o,e)=>offset=Math.Min(200,offset+20));
   menu.Items.Add("向右移动",null,(o,e)=>offset=Math.Max(-10,offset-20));
   const string run=@"Software\Microsoft\Windows\CurrentVersion\Run";
   var login=new Forms.ToolStripMenuItem("登录 Windows 时启动"){CheckOnClick=true};
   try{login.Checked=Reg.GetValue(@"HKEY_CURRENT_USER\"+run,"CodexMonitor",null)!=null;}
   catch(System.Security.SecurityException){login.Enabled=false;}
   catch(UnauthorizedAccessException){login.Enabled=false;}
   catch(IOException){login.Enabled=false;}
   login.Click+=(o,e)=>{try{using(var k=Reg.CurrentUser.CreateSubKey(run)){
    if(login.Checked)k.SetValue("CodexMonitor","\""+System.Reflection.Assembly.GetExecutingAssembly().Location+"\"");else k.DeleteValue("CodexMonitor",false);
   }}catch{login.Checked=!login.Checked;}};
   menu.Items.Add(login);menu.Items.Add("退出",null,(o,e)=>Shutdown());
   SyncTray();
 }
 protected override void OnStartup(StartupEventArgs e){
   base.OnStartup(e);ShutdownMode=ShutdownMode.OnExplicitShutdown;
   followCodex=e.Args.Contains("--follow-codex");
   noHostDeadline=DateTime.UtcNow.AddSeconds(90);
   nodePath=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"nodejs\node.exe");
   if(!File.Exists(nodePath))nodePath="node.exe";
   // Let WPF choose hardware acceleration and its supported fallback.
   Palette();bar=Overlay();panel=Overlay();hb=new WindowInteropHelper(bar).Handle;hp=new WindowInteropHelper(panel).Handle;
   seed=e.Args.FirstOrDefault(a=>Guid.TryParse(a,out temp))??"";
   trayRequested=e.Args.Contains("--tray");
   BuildMenu();DrawBar();
   eventProc=OnWindowEvent;
   focusHook=SetWinEventHook(ForegroundChanged,ForegroundChanged,IntPtr.Zero,eventProc,0,0,SkipOwnProcess);
   timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(100)};timer.Tick+=(o,a)=>Tick();timer.Start();
   if(e.Args.Contains("--check"))Check();
 }
 static Guid temp;
 void Check(){
    Tick();if(!allowed){Shutdown(2);return;}
    OpenPanel(false);
    if(Environment.GetCommandLineArgs().Contains("--check-quota"))RefreshAccount();
    var t=new DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};int count=0;
    t.Tick+=(o,a)=>{count++;if((!syncing&&!refresh&&!request&&data.ContainsKey("bill")&&T("loading")=="False")||count>=28){
      t.Stop();Save(bar,"bar.png");Save(panel,"panel.png");
        if(Environment.GetCommandLineArgs().Contains("--check-switch")&&bill!=null&&bill.ContainsKey("variants")){
          var models=((Dict)bill["variants"]).Keys.ToArray();
          CycleEstimate(models,S(bill,"current"));panel.UpdateLayout();Save(panel,"panel-switch.png");
        }
      RectI r,b,p;GetWindowRect(host,out r);GetWindowRect(hb,out b);GetWindowRect(hp,out p);
      File.WriteAllText(System.IO.Path.Combine(dir,"geometry.txt"),String.Format("scale={0} host={1}x{2} bar=({3},{4})-({5},{6}) panel=({7},{8})-({9},{10})",Scale(host),r.r-r.l,r.b-r.t,b.l-r.l,b.t-r.t,b.r-r.l,b.b-r.t,p.l-r.l,p.t-r.t,p.r-r.l,p.b-r.t));
      Shutdown();
    }};t.Start();
 }
 void Save(Window w,string name){
    var v=(FrameworkElement)w.Content;v.UpdateLayout();var b=new RenderTargetBitmap((int)Math.Ceiling(v.ActualWidth*1.5),(int)Math.Ceiling(v.ActualHeight*1.5),144,144,PixelFormats.Pbgra32);b.Render(v);
    var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(b));using(var f=File.Create(System.IO.Path.Combine(dir,name)))png.Save(f);
 }
 protected override void OnExit(ExitEventArgs e){
   if(locationHook!=IntPtr.Zero)UnhookWinEvent(locationHook);
   if(focusHook!=IntPtr.Zero)UnhookWinEvent(focusHook);
   if(tray!=null){tray.Visible=false;tray.Dispose();}
   if(menu!=null)menu.Dispose();base.OnExit(e);}
 [STAThread] static void Main(string[] args){
   try{SetProcessDpiAwarenessContext(new IntPtr(-4));}catch{}
   bool first;using(var mutex=new Mutex(true,@"Local\CodexMonitor.Desktop.1",out first)){
     if(!first&&!args.Contains("--check"))return;
     try{new MonitorApp().Run();}catch(Exception x){File.WriteAllText(System.IO.Path.Combine(dir,"diagnostic.txt"),x.GetType().Name+"\n"+x.StackTrace);}
   }
 }
}
