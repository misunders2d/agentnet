# MEL-909 native check on a disposable Windows runner: start the built
# shell as its login entry does (--autostart) once per saved choice and read
# the main window's real state. A process launch, not a Windows sign-in: the
# sign-in itself stays a manual check on a real PC.
#   window  -> visible, not minimized
#   taskbar -> visible and minimized (a taskbar button); the taskbar's own
#              restore (WM_SYSCOMMAND SC_RESTORE) brings the window back
#   tray    -> hidden
# An ordinary start (no --autostart) opens the window whatever was saved.
# It writes the app's real config file and stops every agentnet process it
# started; run it only on a disposable machine.
param([Parameter(Mandatory = $true)][string]$Shell)
$ErrorActionPreference = 'Stop'
$Shell = (Resolve-Path $Shell).Path

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class LoginWindowProbe {
    delegate bool EnumProc(IntPtr h, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static IntPtr Find(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, p) => {
            uint owner; GetWindowThreadProcessId(h, out owner);
            var title = new StringBuilder(64); GetWindowText(h, title, 64);
            if (owner == pid && title.ToString() == "AgentNet") { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@

$config = Join-Path $env:APPDATA 'io.github.misunders2d.agentnet'
New-Item -ItemType Directory -Force -Path $config | Out-Null

function Stop-AgentNet {
    Get-Process -Name agentnet-app, agentnet -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 2
}

function Window-State([IntPtr]$hwnd) {
    if (-not [LoginWindowProbe]::IsWindowVisible($hwnd)) { return 'tray' }
    if ([LoginWindowProbe]::IsIconic($hwnd)) { return 'taskbar' }
    return 'window'
}

function Probe([string]$saved, [string[]]$arguments, [string]$expect) {
    Stop-AgentNet
    Set-Content -Path (Join-Path $config 'login-window') -Value $saved -Encoding ascii -NoNewline
    $p = if ($arguments.Count) { Start-Process -FilePath $Shell -ArgumentList $arguments -PassThru } else { Start-Process -FilePath $Shell -PassThru }
    $hwnd = [IntPtr]::Zero
    for ($i = 0; $i -lt 60 -and $hwnd -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 500; $hwnd = [LoginWindowProbe]::Find([uint32]$p.Id) }
    if ($hwnd -eq [IntPtr]::Zero) { throw "saved=$saved args=${arguments}: no AgentNet window" }
    # The window exists hidden before WebView2 is ready, and a taskbar start
    # shows it only after that: on a slow runner more than 5 s later. Wait for
    # the state within the same 30 s the window itself gets, then hold.
    for ($i = 0; $i -lt 60 -and (Window-State $hwnd) -ne $expect; $i++) { Start-Sleep -Milliseconds 500 }
    Write-Host "saved=$saved args=${arguments}: $expect after $($i / 2) s"
    Start-Sleep -Seconds 5 # let startup settle: the state must hold, not just pass by
    $state = Window-State $hwnd
    Write-Host "saved=$saved args=${arguments} -> $state"
    if ($state -ne $expect) { throw "saved=$saved args=${arguments}: expected $expect, got $state" }
    if ($arguments.Count -and $state -ne 'window') {
        $duplicate = Start-Process -FilePath $Shell -ArgumentList '--autostart' -PassThru
        if (-not $duplicate.WaitForExit(10000)) { throw 'duplicate login process did not exit' }
        if ((Window-State $hwnd) -ne $expect) { throw "duplicate login changed $expect window state" }
        Write-Host "duplicate login -> $expect"
    }
    if ($state -eq 'taskbar') {
        [void][LoginWindowProbe]::SendMessage($hwnd, 0x0112, [IntPtr]0xF120, [IntPtr]::Zero) # WM_SYSCOMMAND, SC_RESTORE
        Start-Sleep -Seconds 2
        if (-not [LoginWindowProbe]::IsWindowVisible($hwnd) -or [LoginWindowProbe]::IsIconic($hwnd)) { throw 'taskbar restore did not show the window' }
        Write-Host 'taskbar restore -> window'
    }
    if ($state -eq 'tray') {
        $ordinary = Start-Process -FilePath $Shell -PassThru
        if (-not $ordinary.WaitForExit(10000)) { throw 'ordinary second process did not exit' }
        if ((Window-State $hwnd) -ne 'window') { throw 'ordinary second launch did not restore tray window' }
        Write-Host 'ordinary second launch -> window'
    }
}

try {
    Probe 'window' @('--autostart') 'window'
    Probe 'taskbar' @('--autostart') 'taskbar'
    Probe 'tray' @('--autostart') 'tray'
    Probe 'damaged' @('--autostart') 'tray'
    Probe 'tray' @() 'window'
    Probe 'taskbar' @() 'window'
} finally {
    Stop-AgentNet
    Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $config 'login-window')
}
