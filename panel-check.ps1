param([string]$Exe='CodexMonitor.exe',[switch]$Capture)
# Run with Windows PowerShell -STA. The WPF surface is measured offscreen with synthetic values only.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,System.Web.Extensions
$assembly=[Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath (Join-Path $PSScriptRoot $Exe)).Path)
$type=$assembly.GetType('MonitorApp')
$app=[Activator]::CreateInstance($type)
$instance=[Reflection.BindingFlags]'Instance,NonPublic'
$static=[Reflection.BindingFlags]'Static,NonPublic'
$serializer=[Web.Script.Serialization.JavaScriptSerializer]::new()
$type.GetField('panel',$instance).SetValue($app,[Windows.Window]::new())
$type.GetMethod('BuildMenu',$instance).Invoke($app,@())
$menu=$type.GetField('menu',$instance).GetValue($app)
if($null -ne $type.GetField('tray',$instance).GetValue($app)){throw 'Unexpected default notification icon'}
foreach($label in '查看用量','暂停标题栏','显示托盘图标','退出'){
  if($menu.Items.Text -notcontains $label){throw "Missing menu item $label"}
}
foreach($paused in $false,$true){
  foreach($requested in $false,$true){
    $type.GetField('paused',$instance).SetValue($app,$paused)
    $type.GetField('trayRequested',$instance).SetValue($app,$requested)
    if($type.GetMethod('NeedsTray',$instance).Invoke($app,@()) -ne ($paused -or $requested)){throw 'Icon recovery failed'}
  }
}
$type.GetField('paused',$instance).SetValue($app,$false)
$type.GetField('trayRequested',$instance).SetValue($app,$false)
Write-Output 'PASS no default tray, menu, pause recovery and opt-in'
function Find-PanelElement($Element){
  if($Element -is [Windows.Controls.TextBlock]){$Element}
  $count=[Windows.Media.VisualTreeHelper]::GetChildrenCount($Element)
  for($i=0;$i -lt $count;$i++){Find-PanelElement ([Windows.Media.VisualTreeHelper]::GetChild($Element,$i))}
}
function Find-TrioBackControl($Element){
  if($Element -is [Windows.Controls.Button] -and [Windows.Automation.AutomationProperties]::GetAutomationId($Element) -eq 'back'){return $Element}
  $count=[Windows.Media.VisualTreeHelper]::GetChildrenCount($Element)
  for($i=0;$i -lt $count;$i++){
    $control=Find-TrioBackControl ([Windows.Media.VisualTreeHelper]::GetChild($Element,$i))
    if($null -ne $control){return $control}
  }
}
function Invoke-PanelClick($Text){
  while($null -ne $Text -and $Text -isnot [Windows.Controls.Border]){$Text=[Windows.Media.VisualTreeHelper]::GetParent($Text)}
  if($null -eq $Text){throw 'No matching control'}
  $argsClick=[Windows.Input.MouseButtonEventArgs]::new([Windows.Input.Mouse]::PrimaryDevice,1,[Windows.Input.MouseButton]::Left)
  $argsClick.RoutedEvent=[Windows.UIElement]::MouseLeftButtonUpEvent
  $Text.RaiseEvent($argsClick)
}
function Test-ButtonStates([string]$Name,[bool]$Dark){
  $stack=[Windows.Controls.StackPanel]::new()
  $stack.Background=if($Dark){[Windows.Media.BrushConverter]::new().ConvertFromString('#262930')}else{[Windows.Media.BrushConverter]::new().ConvertFromString('#F5F6FB')}
  [Windows.Documents.TextElement]::SetFontFamily($stack,[Windows.Media.FontFamily]::new('Segoe UI, Microsoft YaHei UI'))
  [Windows.Media.TextOptions]::SetTextFormattingMode($stack,[Windows.Media.TextFormattingMode]::Display)
  $buttonType=$type.GetNestedType('MonitorButton',[Reflection.BindingFlags]::NonPublic)
  $colors=@()
  foreach($state in 'rest','hover','press'){
    $button=[Activator]::CreateInstance($buttonType)
    $button.UpdateValues($type.GetMethod('BarValues',$instance).Invoke($app,@()))
    $button.Margin=[Windows.Thickness]::new(16,11,16,11)
    $buttonType.GetMethod('State',$instance).Invoke($button,@(($state -ne 'rest'),($state -eq 'press'),$false))
    $plate=$button.Content.Children[0]
    if(($state -eq 'hover') -ne ($plate.Effect.Opacity -gt 0)){throw 'Hover shadow failed'}
    if(($state -eq 'press') -ne ($button.Content.RenderTransform.Y -gt 0)){throw 'Press translation failed'}
    $colors+=$plate.Background.Color.ToString()
    [void]$stack.Children.Add($button)
  }
  if(($colors|Select-Object -Unique).Count -ne 3){throw 'Expected three different surfaces'}
  if(!$Dark -and $colors[0] -ne '#FFFAFBFE'){throw 'Unexpected light title bar color'}
  $press=[Windows.Controls.Primitives.ButtonBase].GetProperty('IsPressed').GetSetMethod($true)
  $press.Invoke($button,@($true))
  $button.UpdateValues($type.GetMethod('BarValues',$instance).Invoke($app,@()))
  if(!$button.IsPressed -or $button.Content.RenderTransform.Y -le 0){throw 'Refresh interrupted press'}
  $press.Invoke($button,@($false))
  $buttonType.GetMethod('State',$instance).Invoke($button,@($true,$true,$false))
  $stack.Measure([Windows.Size]::new(1000,1000));$stack.Arrange([Windows.Rect]::new($stack.DesiredSize));$stack.UpdateLayout()
  if($stack.ActualWidth -lt 300 -or $stack.ActualHeight -lt 120){throw 'Empty monitor button'}
  $bmp=[Windows.Media.Imaging.RenderTargetBitmap]::new([int][math]::Ceiling($stack.ActualWidth*1.5),[int][math]::Ceiling($stack.ActualHeight*1.5),144,144,[Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($stack)
  $encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new()
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  if($Capture){
    $file=[IO.File]::Create((Join-Path $PSScriptRoot "bar-test-$Name.png"))
    try{$encoder.Save($file)}finally{$file.Dispose()}
  }
  if($Capture -and !$Dark){
    $rest=[Windows.Media.Imaging.RenderTargetBitmap]::new($bmp.PixelWidth,[int]($bmp.PixelHeight/3),144,144,[Windows.Media.PixelFormats]::Pbgra32)
    $rest.Render($stack)
    $single=[Windows.Media.Imaging.PngBitmapEncoder]::new()
    $single.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($rest))
    $file=[IO.File]::Create((Join-Path $PSScriptRoot 'bar-test-rest.png'))
    try{$single.Save($file)}finally{$file.Dispose()}
  }
  Write-Output "PASS $Name button rest, hover, press"
}
function Test-PanelLayout([string]$Name,[hashtable]$Data,[bool]$Dark,[int]$Dpi,[double]$Height=608){
  $snapshot=$serializer.DeserializeObject(($Data|ConvertTo-Json -Depth 8 -Compress))
  $type.GetField('data',$instance).SetValue($app,$snapshot)
  $type.GetField('modelChoice',$instance).SetValue($app,'')
  $type.GetMethod('ApplyPalette',$static).Invoke($null,@($Dark))
  $surface=$type.GetMethod('PanelSurface',$instance).Invoke($app,@($Height))
  $root=[Windows.Controls.Grid]::new()
  [Windows.Documents.TextElement]::SetFontFamily($root,[Windows.Media.FontFamily]::new('Segoe UI, Microsoft YaHei UI'))
  [Windows.Media.TextOptions]::SetTextFormattingMode($root,[Windows.Media.TextFormattingMode]::Display)
  $root.Background=if($Dark){[Windows.Media.Brushes]::DimGray}else{[Windows.Media.Brushes]::White}
  $surface.Margin=[Windows.Thickness]::new(24)
  [void]$root.Children.Add($surface)
  $size=[Windows.Size]::new(588,($Height+48))
  $root.Measure($size);$root.Arrange([Windows.Rect]::new($size));$root.UpdateLayout()
  $scroll=$type.GetField('panelScroll',$instance).GetValue($app)
  if($surface.ActualWidth -ne 540 -or $surface.ActualHeight -ne $Height){throw "Unexpected size $Name"}
  if(($Height -lt 608) -ne ($scroll.ScrollableHeight -gt 0) -or $scroll.ScrollableWidth -gt 0){throw "Unexpected scroll $Name"}
  $labels=@(Find-PanelElement $root)
  foreach($key in 'Codex','Monitor','上下文窗口','缓存命中率','本对话估算','API 等价估算','可用 Token'){
    if($labels.Text -notcontains $key){throw "Missing label $Name $key"}
  }
  $scale=$Dpi/96
  $bmp=[Windows.Media.Imaging.RenderTargetBitmap]::new([int]($size.Width*$scale),[int]($size.Height*$scale),$Dpi,$Dpi,[Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($root)
  if($Name -eq 'light'){
    foreach($label in '本周 Fast ≈ 0.89%','发布初 ×10 → 12/18–12/20','+7.7%','Fast · GPT-6.3 Astra'){
      if($labels.Text -notcontains $label){throw "Missing sample field $label"}
    }
    Test-ButtonStates $Name $Dark
    $sample=[byte[]]::new(4)
    $bmp.CopyPixels([Windows.Int32Rect]::new(30,400,1,1),$sample,4,0)
    if($sample[0] -ge 254){throw 'No outer shadow on the left edge'}
    if($labels.Text -notcontains '98.2%' -or $labels.Text -notcontains '9,260,128'){throw 'Missing token counts'}
    if($labels.Text -contains 'Trio'){throw 'Quota header still switches to Trio'}
    if(Test-Path -LiteralPath (Join-Path $PSScriptRoot '..\Trio\Trio.exe')){
      $trioName=if($Exe.EndsWith('.Stage.exe')){'Trio.Stage.exe'}else{'Trio.exe'}
      $trioAssembly=[Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..\Trio\$trioName")).Path)
      $type.GetField('trioType',$instance).SetValue($app,$trioAssembly.GetType('TrioPanel'))
      foreach($part in 'bar','panel','trioWindow'){
        $w=$type.GetMethod('Overlay',$instance).Invoke($app,@())
        $w.Opacity=0
        $type.GetField($part,$instance).SetValue($app,$w)
      }
      $type.GetMethod('DrawBar',$instance).Invoke($app,@())
      $row=$type.GetField('buttonsRow',$instance).GetValue($app)
      $row.Measure([Windows.Size]::new(1100,90));$row.Arrange([Windows.Rect]::new($row.DesiredSize));$row.UpdateLayout()
      $chip=$type.GetField('trioButton',$instance).GetValue($app)
      $meter=$type.GetField('barButton',$instance).GetValue($app)
      if(!$chip -or $row.Children[0] -ne $chip -or $row.Children[1] -ne $meter -or $chip.ActualWidth -ne 64){throw 'Missing left launcher'}
      if($Capture){
        $barImage=[Windows.Media.Imaging.RenderTargetBitmap]::new([int][math]::Ceiling($row.DesiredSize.Width*1.5),[int][math]::Ceiling($row.DesiredSize.Height*1.5),144,144,[Windows.Media.PixelFormats]::Pbgra32)
        $barImage.Render($row)
        $barEncoder=[Windows.Media.Imaging.PngBitmapEncoder]::new()
        $barEncoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($barImage))
        $barFile=[IO.File]::Create((Join-Path $PSScriptRoot 'bar-test-launcher.png'))
        try{$barEncoder.Save($barFile)}finally{$barFile.Dispose()}
      }
      $window=$type.GetField('panel',$instance).GetValue($app)
      $board=$type.GetField('trioWindow',$instance).GetValue($app)
      $type.GetField('allowed',$instance).SetValue($app,$true)
      $type.GetField('request',$instance).SetValue($app,$true)
      $frame=$type.GetMethod('TrioFrame',$instance).Invoke($app,@())
      $frame.Measure($size);$frame.Arrange([Windows.Rect]::new($size));$frame.UpdateLayout()
      if(Find-TrioBackControl $frame){throw 'Linked monitor navigation remains'}
      foreach($step in @('Trio','Meter','Trio','Trio','Meter','Trio')){
        $target=if($step -eq 'Trio'){$chip}else{$meter}
        $trioWas=$board.IsVisible;$meterWas=$window.IsVisible
        $target.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
        if($board.IsVisible -ne ($trioWas -xor ($step -eq 'Trio')) -or $window.IsVisible -ne ($meterWas -xor ($step -eq 'Meter'))){throw "Cross-toggle on $step"}
        if($board.IsVisible -and $board.Content -ne $frame){throw 'Board rebuilt on toggle'}
        if($window.IsVisible){$type.GetMethod('DrawPanel',$instance).Invoke($app,@())}
      }
      $type.GetField('request',$instance).SetValue($app,$false)
      $type.GetField('allowed',$instance).SetValue($app,$false)
      Write-Output 'PASS independent Trio left chip and quota controls, concurrent windows, reuse across toggles'
    }
    $switch=$labels | Where-Object {$_.Text -like '*Astra*⇄*'} | Select-Object -First 1
    Invoke-PanelClick $switch
    if($type.GetField('modelChoice',$instance).GetValue($app) -ne 'gpt-6.2-sol'){throw 'Model switch failed'}
  }
  if($Name -eq 'dark'){
    Test-ButtonStates $Name $Dark
    $branch=$labels | Where-Object {$_.Text -like '*1/2*⇄*'} | Select-Object -First 1
    Invoke-PanelClick $branch
    if($type.GetField('choice',$instance).GetValue($app) -ne 'b'){throw 'Branch switch failed'}
  }
  $encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new()
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  if($Capture){
    $file=[IO.File]::Create((Join-Path $PSScriptRoot "panel-test-$Name.png"))
    try{$encoder.Save($file)}finally{$file.Dispose()}
  }
  Write-Output "PASS $Name $Dpi DPI, body $([int](540*$scale)) x $([int]($Height*$scale))"
}
$fixture=@{
  plan='prolite';proWeekly=$true;weeklyOnly=$true;short='—';long='80%';longReset=([DateTimeOffset]::new(2026,12,23,4,24,0,[TimeSpan]::FromHours(8))).ToUnixTimeMilliseconds()
  status='gpt-6.3-astra';fast=$true;active=$true;speed='35.8';ttft='1.77 s';ctx='65%';used=166869;max=258400
  total=@{input_tokens=9260128;output_tokens=39879;cached_input_tokens=9093162}
  bill=@{session='$6.57';day='$169.72';current='gpt-6.3-astra';variants=[ordered]@{
    'gpt-6.3-astra'=@{week='≈ $1196';month='≈ $5183';weekTokens='18.4 亿';monthTokens='79.6 亿';fastLabel='本周 Fast ≈ 0.89%';comparisonRange='12/18–12/20';scaledBase=$true;before='$1110';after='$1196';change='+7.7%'}
    'gpt-6.2-sol'=@{week='≈ $575';month='≈ $2492';weekTokens='35.0 亿';monthTokens='151.7 亿'}
  }}
}
Test-PanelLayout 'light' $fixture $false 144
$variant=$fixture.bill.variants['gpt-6.3-astra']
$variant.Remove('comparisonRange');$variant.hours=48;$variant.scaledBase=$false
$fixture.plan='plus';$fixture.proWeekly=$false;$fixture.weeklyOnly=$false;$fixture.short='9%';$fixture.shortReset=$fixture.longReset
$fixture.id='a';$fixture.options=@(@{id='a';label='18:35'},@{id='b';label='20:35'})
$type.GetField('title',$instance).SetValue($app,'经济学动画知识库设计与分析')
Test-PanelLayout 'dark' $fixture $true 144
Test-PanelLayout 'small' $fixture $false 120 465
Test-PanelLayout 'empty' @{} $false 96
Test-PanelLayout 'large' $fixture $false 192
