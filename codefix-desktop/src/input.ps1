# Royalman CodeFix: the mouse and keyboard, for the steps the customer allowed. One command per line on stdin, one
# answer per line on stdout ("ok", "ok X Y" or "err ..."). Uses Windows' own SendInput, so nothing extra is installed.
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CfxInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  public static void Init() { SetProcessDPIAware(); }
  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT Mouse(int x, int y, uint data, uint flags) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dx = x; i.u.mi.dy = y; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; return i; }
  // x, y: 0..65535 across the main screen.
  public static void Move(int x, int y) { Send(Mouse(x, y, 0, 0x0001 | 0x8000)); }
  public static void Button(string b, bool down) {
    uint f = b == "right" ? (down ? 0x0008u : 0x0010u) : b == "middle" ? (down ? 0x0020u : 0x0040u) : (down ? 0x0002u : 0x0004u);
    Send(Mouse(0, 0, 0, f));
  }
  public static void Wheel(int clicks, bool horizontal) { Send(Mouse(0, 0, unchecked((uint)(clicks * 120)), horizontal ? 0x01000u : 0x0800u)); }
  public static void Key(ushort vk, bool down, bool ext) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.dwFlags = (down ? 0u : 0x0002u) | (ext ? 0x0001u : 0u); Send(i);
  }
  public static void Text(string s) {
    foreach (char c in s) {
      if (c == '\r') continue;
      if (c == '\n') { Key(0x0D, true, false); Key(0x0D, false, false); continue; }
      INPUT d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = 0x0004; Send(d);
      INPUT u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = 0x0004 | 0x0002; Send(u);
      System.Threading.Thread.Sleep(4);
    }
  }
  public static string Pos() { POINT p; GetCursorPos(out p); return p.X + " " + p.Y; }
  public static string Size() { return GetSystemMetrics(0) + " " + GetSystemMetrics(1); }
}
"@
[CfxInput]::Init()
[Console]::Out.WriteLine("ready " + [CfxInput]::Size())
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $p = $line.Split(" ")
  try {
    switch ($p[0]) {
      "move" { [CfxInput]::Move([int]$p[1], [int]$p[2]); $out = "ok" }
      "btn" { [CfxInput]::Button($p[1], $p[2] -eq "down"); $out = "ok" }
      "wheel" { [CfxInput]::Wheel([int]$p[1], $p[2] -eq "h"); $out = "ok" }
      "key" { [CfxInput]::Key([uint16]$p[1], $p[2] -eq "down", $p[3] -eq "1"); $out = "ok" }
      "text" { [CfxInput]::Text([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))); $out = "ok" }
      "pos" { $out = "ok " + [CfxInput]::Pos() }
      "size" { $out = "ok " + [CfxInput]::Size() }
      default { $out = "err unknown command" }
    }
  } catch { $out = "err " + ($_.Exception.Message -replace "[\r\n]", " ") }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
