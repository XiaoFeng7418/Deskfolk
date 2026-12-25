import { execFile } from 'node:child_process';
import { join, win32 } from 'node:path';
import { isCodexSessionId } from '../shared/codex-session.ts';

// Activate the official installed desktop app, preserving its selected chat and native question panel.
// Fixed script: no user/event text is ever interpolated into PowerShell.
export const ACTIVATE_CODEX_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CodexWindow {
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int n);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,IntPtr pid);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
 [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
}
'@
$target=Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object {
 $_.MainWindowHandle -ne 0 -and $_.Path -match '(OpenAI\.Codex_|OpenAI\\Codex\\.*\\app\\)'
} | Select-Object -First 1
if (!$target) {
 $pkg=Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
 if (!$pkg) { throw 'Official Codex desktop app was not found.' }
 Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$pkg.PackageFamilyName+'!App') -WindowStyle Hidden
 for($i=0;$i -lt 30;$i++) {
  Start-Sleep -Milliseconds 150
  $target=Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -match 'OpenAI\.Codex_' } | Select-Object -First 1
  if($target){break}
 }
}
if(!$target){throw 'Codex has no available desktop window.'}
$handle=$target.MainWindowHandle
if([CodexWindow]::IsIconic($handle)){[void][CodexWindow]::ShowWindowAsync($handle,9)}
else{[void][CodexWindow]::ShowWindowAsync($handle,5)}
[void][CodexWindow]::SetForegroundWindow($handle)
if([CodexWindow]::GetForegroundWindow() -ne $handle) {
 $current=[CodexWindow]::GetCurrentThreadId()
 $foreground=[CodexWindow]::GetWindowThreadProcessId([CodexWindow]::GetForegroundWindow(),[IntPtr]::Zero)
 $attached=$false
 try {
  if($foreground -ne $current){$attached=[CodexWindow]::AttachThreadInput($current,$foreground,$true)}
  [void][CodexWindow]::BringWindowToTop($handle)
  [void][CodexWindow]::SetForegroundWindow($handle)
 } finally {if($attached){[void][CodexWindow]::AttachThreadInput($current,$foreground,$false)}}
}
Start-Sleep -Milliseconds 150
@{ok=([CodexWindow]::GetForegroundWindow() -eq $handle);pid=$target.Id} | ConvertTo-Json -Compress
`;

// Send only to the installed Codex package, even if another program has
// claimed the protocol. The ASCII URI arrives on stdin, never in a command
// line or in script source. LaunchUriAsync acknowledges dispatch, not delivery.
const OPEN_LINK_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$uri=[Uri][Console]::In.ReadLine()
$family='OpenAI.Codex_2p2nqsd0c76g0'
$package=Get-AppxPackage -Name OpenAI.Codex | Where-Object { $_.PackageFamilyName -eq $family } | Select-Object -First 1
if (!$package) { throw 'Codex is unavailable.' }
$manifest=Get-AppxPackageManifest -Package $package
if ($manifest.Package.Applications.Application.Extensions.Extension.Protocol.Name -notcontains 'codex') { throw 'Codex links are unavailable.' }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.System.Launcher, Windows.System, ContentType=WindowsRuntime]
$null=[Windows.System.LauncherOptions, Windows.System, ContentType=WindowsRuntime]
$options=New-Object Windows.System.LauncherOptions
$options.TargetApplicationPackageFamilyName=$family
$asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
 $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation'+[char]96+'1')
} | Select-Object -First 1
$operation=[Windows.System.Launcher]::LaunchUriAsync($uri,$options)
$task=$asTask.MakeGenericMethod([bool]).Invoke($null,@($operation))
@{ok=$task.GetAwaiter().GetResult()} | ConvertTo-Json -Compress
`;

type Dispatch=(uri?:string)=>Promise<boolean>;
type OpenResult={ok:boolean;error?:string;targeted?:boolean};

const dispatch:Dispatch=async uri=>{
  if(process.platform!=='win32'||process.env.PET_TEST_MODE==='1')return false;
  const powershell=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const command=Buffer.from(uri?OPEN_LINK_SCRIPT:ACTIVATE_CODEX_SCRIPT,'utf16le').toString('base64');
  return new Promise(resolve=>{
    const child=execFile(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',command],
      {windowsHide:true,timeout:12000,maxBuffer:16384},(error,stdout)=>{
        if(error)return resolve(false);
        try{resolve(JSON.parse(stdout.trim())?.ok===true);}catch{resolve(false);}
      });
    child.stdin?.on('error',()=>resolve(false));
    child.stdin?.end(uri?uri+'\n':undefined);
  });
};

/** https://developers.openai.com/codex/app/commands/#deep-links */
export async function activateCodex(sessionId?:string,open:Dispatch=dispatch):Promise<OpenResult>{
  if(sessionId!==undefined){
    if(!isCodexSessionId(sessionId)){
      return {ok:false,error:'无法识别 Codex 会话。'};
    }
    if(await open('codex://threads/'+sessionId.toLowerCase()))return {ok:true,targeted:true};
  }
  if(!await open())return {ok:false,error:'未能唤起 Codex，请从任务栏打开。'};
  return sessionId?{ok:true,targeted:false}:{ok:true};
}

/** A new, editable prompt only. No file upload, attachment or turn submission. */
export async function openCodexDraft(prompt:string,path?:string,open:Dispatch=dispatch):Promise<OpenResult>{
  const invalid={ok:false,error:'草稿内容无效或过长。'};
  if(typeof prompt!=='string'||prompt.length>8192||!prompt.trim()||prompt.includes('\0'))return invalid;
  if(path!==undefined&&(typeof path!=='string'||path.length>8192||!win32.isAbsolute(path)||/[\r\n\0]/.test(path)))return invalid;
  let uri:string;
  try{
    uri='codex://new?prompt='+encodeURIComponent(prompt)+(path?'&path='+encodeURIComponent(path):'');
  }catch{return invalid;}
  if(uri.length>8192)return invalid;
  return await open(uri)?{ok:true}:{ok:false,error:'未能打开 Codex 草稿。'};
}
