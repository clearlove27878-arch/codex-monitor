# Optional per-user launch integration for the packaged Windows app.
[CmdletBinding()]
param([ValidateSet('Status','Enable','Disable')][string]$Mode='Status')
$ErrorActionPreference='Stop'
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name="CodexMonitor-OnCodex-$sid"
$exe=Join-Path $PSScriptRoot 'CodexMonitor.exe'
$app='OpenAI.Codex_2p2nqsd0c76g0!App'
$log='Microsoft-Windows-TWinUI/Operational'
$filter="*[System[Provider[@Name='Microsoft-Windows-Immersive-Shell'] and EventID=1621 and Security[@UserID='$sid']] and EventData[Data[@Name='ApplicationId']='$app' and Data[@Name='Result']='0']]"
$subscription="<QueryList><Query Id='0' Path='$log'><Select Path='$log'>$filter</Select></Query></QueryList>"
$service=New-Object -ComObject 'Schedule.Service'
$service.Connect()
$folder=$service.GetFolder('\')
$task=$null
try {$task=$folder.GetTask($name)} catch {if($_.Exception.HResult -ne -2147024894){throw}}
if($task){
  $def=$task.Definition
  if($def.Actions.Count -ne 1 -or $def.Actions.Item(1).Path -ne $exe -or $def.Actions.Item(1).Arguments -ne '--follow-codex'){
    throw 'Task name already in use. Check the registered installation path before continuing.'
  }
}
if($Mode -eq 'Disable'){
  if($task){$folder.DeleteTask($name,0)}
  'Codex launch integration disabled.'
  return
}
if($Mode -eq 'Enable' -and !$task){
  if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Build CodexMonitor.exe first.'}
  if(!(Get-WinEvent -ListLog $log).IsEnabled){throw 'The Windows application activation log is unavailable.'}
  if(!(Get-WinEvent -LogName $log -FilterXPath $filter -MaxEvents 1 -ErrorAction SilentlyContinue)){
    throw 'No matching activation. Open the packaged Codex desktop app first, then try again.'
  }
  $def=$service.NewTask(0)
  $def.RegistrationInfo.Description='Start Codex Monitor when this user opens the packaged Codex desktop app.'
  $def.Principal.UserId=$sid
  $def.Principal.LogonType=3 # TASK_LOGON_INTERACTIVE_TOKEN
  $def.Principal.RunLevel=0
  $def.Settings.MultipleInstances=2 # Ignore overlapping starts
  $def.Settings.DisallowStartIfOnBatteries=$false
  $def.Settings.StopIfGoingOnBatteries=$false
  $def.Settings.ExecutionTimeLimit='PT0S'
  $trigger=$def.Triggers.Create(0) # TASK_TRIGGER_EVENT
  $trigger.Subscription=$subscription
  $trigger.Enabled=$true
  $action=$def.Actions.Create(0)
  $action.Path=$exe
  $action.Arguments='--follow-codex'
  $action.WorkingDirectory=$PSScriptRoot
  # Create only. Never replace an existing task.
  $task=$folder.RegisterTaskDefinition($name,$def,2,$sid,$null,3)
}
if(!$task){'Not registered.';return}
if($Mode -eq 'Enable' -and !$task.Enabled){$task.Enabled=$true}
[pscustomobject]@{Enabled=$task.Enabled;CurrentUserOnly=($task.Definition.Triggers.Item(1).Subscription -like "*$sid*");Action=$task.Definition.Actions.Item(1).Arguments;LastRun=$task.LastRunTime;State=$task.State}
