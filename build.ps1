param([string]$Output='CodexMonitor.exe')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$refs='WindowsBase','PresentationFramework','PresentationCore','UIAutomationClient','UIAutomationTypes' | ForEach-Object {"/r:$fx\WPF\$_.dll"}
& "$fx\csc.exe" /nologo /r:System.Xaml.dll /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$Output" /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll @refs Monitor.cs LocalReader.cs
if($LASTEXITCODE){throw 'Build failed'}
# An older installation may still have a separate copy or a shortcut to the previous name.
if($Output -eq 'CodexMonitor.exe' -and (Test-Path -LiteralPath '.\CodexMonitor.Trio.exe')){
  if((Get-FileHash -LiteralPath '.\CodexMonitor.Trio.exe').Hash -ne (Get-FileHash -LiteralPath $Output).Hash){
    Copy-Item -LiteralPath $Output -Destination '.\CodexMonitor.Trio.exe' -Force
  }
}
