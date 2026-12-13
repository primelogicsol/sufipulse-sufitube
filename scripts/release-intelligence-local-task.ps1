param([switch]$Register)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction Stop).Source
$taskName = 'SufiPulse-URIE-Daily-Local'
$args = '--conditions react-server scripts/run-server-ts.cjs scripts/release-intelligence-local-tick.ts --apply'
if(-not $Register){
 [pscustomobject]@{TaskName=$taskName;WorkingDirectory=$root;DailyLocalTime='02:45';Enabled=$false;Requires='SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED=true in local task environment';ExistingTask=[bool](Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)} | ConvertTo-Json
 return
}
if($env:SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED -ne 'true'){throw 'Explicit local write enablement required'}
if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){throw 'Existing task; refusing to overwrite'}
# The task uses a task-local flag, never embeds credentials.
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -Command "$env:SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED=''true''; & '''+$node.Replace("'","''")+''' '+$args+'; exit $LASTEXITCODE"') -WorkingDirectory $root
$trigger=New-ScheduledTaskTrigger -Daily -At '02:45'
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Local verified release analytics only; no publishing' | Out-Null
'LOCAL_TASK_REGISTERED'