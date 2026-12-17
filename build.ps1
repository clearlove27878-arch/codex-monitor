param([string]$Output='CodexMonitor.exe')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$refs='WindowsBase','PresentationFramework','PresentationCore','UIAutomationClient','UIAutomationTypes' | ForEach-Object {"/r:$fx\WPF\$_.dll"}
& "$fx\csc.exe" /nologo /r:System.Xaml.dll /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$Output" /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll @refs Monitor.cs LocalReader.cs
if($LASTEXITCODE){throw 'Build failed'}
