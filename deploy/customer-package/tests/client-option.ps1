# Helpers for the command line of the installed RustDesk client. Dot-source them.
# They talk to the RustDesk service, so they need an elevated session.
# Output goes through cmd.exe into a file on purpose. Start-Process -Wait must not be used here:
# with a redirected pipe it waits for the end of the stream, which never comes when another
# client process inherits that pipe, and it also waits for descendants. The direct process
# start below returns when cmd.exe has exited, or after the timeout.
$script:RustDeskExe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'

function Invoke-RustDeskCli {
    param([string] $CommandLine, [string] $Exe = $script:RustDeskExe)
    $out = [IO.Path]::GetTempFileName()
    try {
        $startInfo = New-Object System.Diagnostics.ProcessStartInfo
        $startInfo.FileName = $env:ComSpec
        # cmd /c strips the first and the last quote of a command with several quotes,
        # so the whole command is wrapped in one extra pair.
        $startInfo.Arguments = "/c `"$CommandLine > `"$out`" 2>&1`""
        $startInfo.UseShellExecute = $false
        $process = [System.Diagnostics.Process]::Start($startInfo)
        if (-not $process.WaitForExit(15000)) {
            try { $process.Kill() } catch { }
            return '<timeout>'
        }
        return "$((Get-Content $out -Raw))".Trim()
    } finally {
        Remove-Item $out -ErrorAction SilentlyContinue
    }
}

function Read-Option {
    param([string] $Name)
    Invoke-RustDeskCli "`"$script:RustDeskExe`" --option $Name"
}

function Set-Option {
    param([string] $Name, [string] $Value)
    Invoke-RustDeskCli "`"$script:RustDeskExe`" --option $Name `"$Value`""
}

# Hands a new connection to the running interface and returns at once.
function Start-RustDeskSession {
    param([string] $Target, [string] $Password)
    Start-Process -FilePath $script:RustDeskExe -ArgumentList '--connect', $Target, '--password', $Password | Out-Null
}

# Lists the visible windows of the RustDesk processes as "<window handle>|<title>".
function Get-RustDeskWindowTitles {
    if (-not ('RustDeskWindows' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class RustDeskWindows
{
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    public static List<string> Titles(HashSet<uint> processes)
    {
        List<string> result = new List<string>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint processId;
            GetWindowThreadProcessId(hWnd, out processId);
            if (!processes.Contains(processId) || !IsWindowVisible(hWnd)) return true;
            StringBuilder text = new StringBuilder(512);
            GetWindowText(hWnd, text, text.Capacity);
            if (text.Length > 0) result.Add(hWnd.ToInt64() + "|" + text.ToString());
            return true;
        }, IntPtr.Zero);
        return result;
    }

    public static void Close(long handle)
    {
        PostMessage((IntPtr)handle, 0x0010, IntPtr.Zero, IntPtr.Zero);
    }
}
'@
    }
    $ids = New-Object 'System.Collections.Generic.HashSet[uint32]'
    Get-Process rustdesk -ErrorAction SilentlyContinue | ForEach-Object { [void]$ids.Add([uint32]$_.Id) }
    [RustDeskWindows]::Titles($ids)
}

# Closes every RustDesk window whose title matches and returns how many were closed.
function Close-RustDeskWindows {
    param([string] $TitleLike)
    $closed = 0
    foreach ($window in (Get-RustDeskWindowTitles)) {
        $parts = $window -split '\|', 2
        if ($parts[1] -like $TitleLike) {
            [RustDeskWindows]::Close([long]$parts[0])
            $closed++
        }
    }
    return $closed
}
