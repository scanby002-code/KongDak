using System;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;

class FullscreenWatcher
{
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("shell32.dll")]
    public static extern int SHQueryUserNotificationState(out int pquns);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    public struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    const uint MONITOR_DEFAULTTONEAREST = 2;
    const int SM_CXSCREEN = 0;
    const int SM_CYSCREEN = 1;

    static bool CheckFullscreen(int primaryW, int primaryH, uint ownPid)
    {
        try
        {
            // 1. Foreground window check
            IntPtr fg = GetForegroundWindow();
            if (fg != IntPtr.Zero)
            {
                uint fgPid = 0;
                GetWindowThreadProcessId(fg, out fgPid);
                if (fgPid != ownPid && ownPid != 0)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(fg, sbClass, 256);
                    string cls = sbClass.ToString();

                    if (cls != "Progman" && cls != "WorkerW" && 
                        cls != "Shell_TrayWnd" && cls != "Shell_SecondaryTrayWnd" && 
                        cls != "Windows.UI.Core.CoreWindow")
                    {
                        RECT r;
                        if (GetWindowRect(fg, out r))
                        {
                            if (r.Left <= 0 && r.Top <= 0 && r.Right >= primaryW && r.Bottom >= primaryH)
                            {
                                return true;
                            }

                            IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                            MONITORINFO mi = new MONITORINFO();
                            mi.cbSize = Marshal.SizeOf(mi);
                            if (GetMonitorInfo(hMon, ref mi))
                            {
                                if (r.Left <= mi.rcMonitor.Left &&
                                    r.Top <= mi.rcMonitor.Top &&
                                    r.Right >= mi.rcMonitor.Right &&
                                    r.Bottom >= mi.rcMonitor.Bottom)
                                {
                                    if (mi.rcMonitor.Left == 0 && mi.rcMonitor.Top == 0)
                                    {
                                        return true;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 2. Visible top-level window covering primary monitor
            bool foundCovering = false;
            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

                uint wPid = 0;
                GetWindowThreadProcessId(hWnd, out wPid);
                if (wPid == ownPid && ownPid != 0) return true;

                RECT r;
                if (!GetWindowRect(hWnd, out r)) return true;

                if (r.Left <= 0 && r.Top <= 0 && r.Right >= primaryW && r.Bottom >= primaryH)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(hWnd, sbClass, 256);
                    string cls = sbClass.ToString();

                    if (cls == "Progman" || cls == "WorkerW" || 
                        cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" || 
                        cls == "Windows.UI.Core.CoreWindow")
                    {
                        return true;
                    }

                    foundCovering = true;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (foundCovering) return true;

            // 3. Shell User Notification State
            int notifState = 0;
            SHQueryUserNotificationState(out notifState);
            if (notifState == 2 || notifState == 3 || notifState == 4 || notifState == 7)
            {
                if (fg != IntPtr.Zero)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(fg, sbClass, 256);
                    string cls = sbClass.ToString();
                    if (cls != "Progman" && cls != "WorkerW" && cls != "Shell_TrayWnd" && cls != "Shell_SecondaryTrayWnd")
                    {
                        return true;
                    }
                }
                else
                {
                    return true;
                }
            }
        }
        catch { }

        return false;
    }

    static void Main(string[] args)
    {
        uint ownPid = 0;
        if (args.Length > 0)
        {
            uint.TryParse(args[0], out ownPid);
        }

        IntPtr hDesk = OpenInputDesktop(0, false, 0x1FF);
        if (hDesk != IntPtr.Zero)
        {
            SetThreadDesktop(hDesk);
        }

        bool lastFullscreen = false;
        bool isFirst = true;

        // Monitor stdin close to cleanly exit when parent process dies
        new Thread(delegate()
        {
            try
            {
                while (Console.In.Peek() != -1)
                {
                    Thread.Sleep(1000);
                }
            }
            catch { }
            Environment.Exit(0);
        })
        { IsBackground = true }.Start();

        while (true)
        {
            int primaryW = GetSystemMetrics(SM_CXSCREEN);
            int primaryH = GetSystemMetrics(SM_CYSCREEN);

            bool current = CheckFullscreen(primaryW, primaryH, ownPid);

            if (isFirst || current != lastFullscreen)
            {
                lastFullscreen = current;
                isFirst = false;
                Console.WriteLine(current ? "FULLSCREEN:1" : "FULLSCREEN:0");
                Console.Out.Flush();
            }

            Thread.Sleep(250);
        }
    }
}
