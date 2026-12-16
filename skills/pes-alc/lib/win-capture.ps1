param(
  [Parameter(Mandatory=$true)][ValidateSet('terminal','screen','window')][string]$Mode,
  [Parameter(Mandatory=$true)][string]$OutFile,
  [string]$InnerBase64 = '',
  [string]$Title = '',
  [string]$OutText = '',
  [string]$Sentinel = '',
  [string]$DoneFile = '',
  [string]$MetaFile = '',
  [int]$WaitMs = 20000,
  [string]$App = ''
)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

$code = @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class LPWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT rect, int size);

  public static string TitleOf(IntPtr hwnd) {
    StringBuilder sb = new StringBuilder(512);
    GetWindowText(hwnd, sb, 512);
    return sb.ToString();
  }

  public static IntPtr FindByPid(uint wanted) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == wanted) {
        RECT r;
        if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) > 200 && (r.Bottom - r.Top) > 120) { found = hWnd; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static IntPtr FindByTitle(string needle) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      string title = TitleOf(hWnd);
      if (title != null && title.Contains(needle)) {
        RECT r;
        if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) > 200 && (r.Bottom - r.Top) > 120) { found = hWnd; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static double Spread(Bitmap bmp) {
    int step = Math.Max(1, Math.Min(bmp.Width, bmp.Height) / 64);
    int min = 765;
    int max = 0;
    int count = 0;
    for (int y = 0; y < bmp.Height; y += step) {
      for (int x = 0; x < bmp.Width; x += step) {
        Color c = bmp.GetPixel(x, y);
        int lum = c.R + c.G + c.B;
        if (lum < min) min = lum;
        if (lum > max) max = lum;
        count++;
      }
    }
    if (count == 0) return 0;
    return max - min;
  }

  public static string SaveWindow(IntPtr hwnd, string path, bool screenFallback) {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
    if (IsIconic(hwnd)) return "";
    RECT r;
    if (!GetWindowRect(hwnd, out r)) return "";
    int w = r.Right - r.Left;
    int h = r.Bottom - r.Top;
    if (w < 160 || h < 100) return "";
    using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      bool printed = false;
      using (Graphics g = Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        try { printed = PrintWindow(hwnd, hdc, 2); } finally { g.ReleaseHdc(hdc); }
      }
      if (printed && Spread(bmp) >= 12) {
        bmp.Save(path, ImageFormat.Png);
        return "printwindow";
      }
      if (!screenFallback) return "";
      try {
        ShowWindow(hwnd, 9);
        SetForegroundWindow(hwnd);
        System.Threading.Thread.Sleep(350);
        RECT vr;
        RECT use = r;
        if (DwmGetWindowAttribute(hwnd, 9, out vr, Marshal.SizeOf(typeof(RECT))) == 0 && (vr.Right - vr.Left) > 100) use = vr;
        int vw = use.Right - use.Left;
        int vh = use.Bottom - use.Top;
        using (Bitmap shot = new Bitmap(vw, vh, PixelFormat.Format32bppArgb)) {
          using (Graphics g2 = Graphics.FromImage(shot)) {
            g2.CopyFromScreen(use.Left, use.Top, 0, 0, new Size(vw, vh), CopyPixelOperation.SourceCopy);
          }
          if (Spread(shot) < 4) return "";
          shot.Save(path, ImageFormat.Png);
          return "screen-region";
        }
      } catch { return ""; }
    }
  }

  public static string SaveScreen(string path) {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
    Rectangle r = System.Windows.Forms.SystemInformation.VirtualScreen;
    using (Bitmap bmp = new Bitmap(r.Width, r.Height, PixelFormat.Format32bppArgb)) {
      using (Graphics g = Graphics.FromImage(bmp)) {
        g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(r.Width, r.Height), CopyPixelOperation.SourceCopy);
      }
      if (Spread(bmp) < 4) return "";
      bmp.Save(path, ImageFormat.Png);
      return "copyfromscreen";
    }
  }
}
"@

Add-Type -TypeDefinition $code -ReferencedAssemblies @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll')

function Write-Meta([string]$value) {
  if ($MetaFile -ne '') {
    try { [IO.File]::WriteAllText($MetaFile, $value) } catch {}
  }
}

function Stop-Tree([System.Diagnostics.Process]$proc) {
  if ($null -eq $proc) { return }
  try { if (-not $proc.HasExited) { $proc.CloseMainWindow() | Out-Null } } catch {}
  Start-Sleep -Milliseconds 200
  try {
    if (-not $proc.HasExited) { & taskkill.exe /PID $proc.Id /T /F 2>$null | Out-Null }
  } catch {}
}

if ($Mode -eq 'screen') {
  $method = [LPWin]::SaveScreen($OutFile)
  if ($method -eq '') { [Console]::Error.WriteLine('PES-ALC: screen capture was blank or failed. Is this an interactive desktop session?'); exit 2 }
  Write-Meta $method
  exit 0
}

if ($Mode -eq 'window') {
  $hwnd = [LPWin]::GetForegroundWindow()
  if ($App -ne '') {
    $found = [IntPtr]::Zero
    $procs = Get-Process | Where-Object { $_.ProcessName -like $App -or $_.MainWindowTitle -like ("*" + $App + "*") }
    foreach ($p in $procs) {
      if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $found = $p.MainWindowHandle; break }
    }
    if ($found -ne [IntPtr]::Zero) { $hwnd = $found }
  }
  if ($hwnd -eq [IntPtr]::Zero) { [Console]::Error.WriteLine('PES-ALC: no foreground window to capture.'); exit 2 }
  try { [LPWin]::SetForegroundWindow($hwnd) | Out-Null } catch {}
  Start-Sleep -Milliseconds 250
  $method = [LPWin]::SaveWindow($hwnd, $OutFile, $true)
  if ($method -eq '') { [Console]::Error.WriteLine('PES-ALC: window capture failed or was blank.'); exit 2 }
  Write-Meta $method
  exit 0
}

# terminal mode
if ($InnerBase64 -eq '' -or $Sentinel -eq '' -or $DoneFile -eq '' -or $OutText -eq '') {
  [Console]::Error.WriteLine('PES-ALC: terminal mode is missing an internal argument.')
  exit 2
}
$ps = (Get-Process -Id $PID).Path
$wt = Get-Command wt.exe -ErrorAction SilentlyContinue | Select-Object -First 1
$usingWT = $null -ne $wt
$proc = $null
$hwnd = [IntPtr]::Zero
try {
  if ($usingWT) {
    $proc = Start-Process -FilePath $wt.Source -ArgumentList @('-w','new','new-tab','--title',('"' + $Title + '"'),'--suppressApplicationTitle',('"' + $ps + '"'),'-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$InnerBase64) -PassThru
  } else {
    $proc = Start-Process -FilePath $ps -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$InnerBase64) -PassThru
  }
  $deadline = (Get-Date).AddMilliseconds($WaitMs)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $Sentinel) { break }
    Start-Sleep -Milliseconds 100
  }
  if (-not (Test-Path -LiteralPath $Sentinel)) {
    [Console]::Error.WriteLine('PES-ALC: the command did not finish inside the wait window. Close the terminal window if it is still open, or raise --wait-ms.')
    exit 3
  }
  Start-Sleep -Milliseconds 450
  for ($i = 0; $i -lt 45 -and $hwnd -eq [IntPtr]::Zero; $i++) {
    if ($Title -ne '') {
      $h = [LPWin]::FindWindow($null, $Title)
      if ($h -ne [IntPtr]::Zero) { $hwnd = $h }
      if ($hwnd -eq [IntPtr]::Zero) {
        $h = [LPWin]::FindByTitle($Title)
        if ($h -ne [IntPtr]::Zero) { $hwnd = $h }
      }
    }
    if ($hwnd -eq [IntPtr]::Zero -and -not $usingWT) {
      try { $proc.Refresh(); if ($proc.MainWindowHandle -ne [IntPtr]::Zero) { $hwnd = $proc.MainWindowHandle } } catch {}
      if ($hwnd -eq [IntPtr]::Zero) {
        $h = [LPWin]::FindByPid([uint32]$proc.Id)
        if ($h -ne [IntPtr]::Zero) { $hwnd = $h }
      }
    }
    if ($hwnd -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 150 }
  }
  if ($hwnd -eq [IntPtr]::Zero) {
    [Console]::Error.WriteLine('PES-ALC: could not find the terminal window. The default terminal host may be unsupported here; use a computer-use tool or the manual handoff.')
    exit 4
  }
  try { [LPWin]::ShowWindow($hwnd, 9) | Out-Null } catch {}
  try { [LPWin]::SetForegroundWindow($hwnd) | Out-Null } catch {}
  Start-Sleep -Milliseconds 300
  $method = [LPWin]::SaveWindow($hwnd, $OutFile, $true)
  if ($method -eq '') {
    [Console]::Error.WriteLine('PES-ALC: window capture was blank or failed. Is this an interactive desktop session?')
    exit 5
  }
  Write-Meta $method
  exit 0
} finally {
  if ($hwnd -eq [IntPtr]::Zero -and $Title -ne '') {
    $h = [LPWin]::FindWindow($null, $Title)
    if ($h -ne [IntPtr]::Zero) { $hwnd = $h }
    if ($hwnd -eq [IntPtr]::Zero) {
      $h = [LPWin]::FindByTitle($Title)
      if ($h -ne [IntPtr]::Zero) { $hwnd = $h }
    }
  }
  if ($usingWT -and $hwnd -ne [IntPtr]::Zero) {
    try { [LPWin]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null } catch {}
  } else {
    Stop-Tree $proc
  }
  try { Remove-Item -LiteralPath $Sentinel -ErrorAction SilentlyContinue } catch {}
  try { Remove-Item -LiteralPath $DoneFile -ErrorAction SilentlyContinue } catch {}
}
