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
    public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpfn, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(POINT Point);

    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);

    const uint GA_ROOT = 2;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
        public POINT(int x, int y) { X = x; Y = y; }
    }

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

    static bool IsExcludedClass(string cls)
    {
        return cls == "Progman" || cls == "WorkerW" ||
               cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" ||
               cls == "Windows.UI.Core.CoreWindow" || cls == "TopLevelWindowForOverflowXamlIsland";
    }

    static bool CheckFullscreen(IntPtr hDesk, int primaryW, int primaryH, uint ownPid)
    {
        try
        {
            // 1. Foreground window full-screen check (with 10px boundary tolerance for borderless windows)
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

                    if (!IsExcludedClass(cls))
                    {
                        RECT r;
                        if (GetWindowRect(fg, out r))
                        {
                            if (r.Left <= 10 && r.Top <= 10 && r.Right >= primaryW - 10 && r.Bottom >= primaryH - 10)
                            {
                                return true;
                            }

                            IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                            MONITORINFO mi = new MONITORINFO();
                            mi.cbSize = Marshal.SizeOf(mi);
                            if (GetMonitorInfo(hMon, ref mi))
                            {
                                if (r.Left <= mi.rcMonitor.Left + 10 &&
                                    r.Top <= mi.rcMonitor.Top + 10 &&
                                    r.Right >= mi.rcMonitor.Right - 10 &&
                                    r.Bottom >= mi.rcMonitor.Bottom - 10)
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

            // 2. Visible top-level window covering primary monitor (via EnumDesktopWindows)
            bool foundCovering = false;
            EnumWindowsProc proc = delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

                uint wPid = 0;
                GetWindowThreadProcessId(hWnd, out wPid);
                if (wPid == ownPid && ownPid != 0) return true;

                RECT r;
                if (!GetWindowRect(hWnd, out r)) return true;

                if (r.Left <= 10 && r.Top <= 10 && r.Right >= primaryW - 10 && r.Bottom >= primaryH - 10)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(hWnd, sbClass, 256);
                    string cls = sbClass.ToString();

                    if (IsExcludedClass(cls))
                    {
                        return true;
                    }

                    foundCovering = true;
                    return false;
                }
                return true;
            };

            if (hDesk != IntPtr.Zero)
            {
                EnumDesktopWindows(hDesk, proc, IntPtr.Zero);
            }
            else
            {
                EnumWindows(proc, IntPtr.Zero);
            }

            if (foundCovering) return true;

            // 3. Taskbar Obscuration Check (WindowFromPoint)
            // If the window at taskbar coordinates is covered by an application window (Aside, browser, video player)
            int checkY = primaryH - 15;
            int[] checkXs = new int[] { 100, primaryW / 2, primaryW - 350 };
            foreach (int cx in checkXs)
            {
                IntPtr wAtPt = WindowFromPoint(new POINT(cx, checkY));
                if (wAtPt != IntPtr.Zero)
                {
                    IntPtr root = GetAncestor(wAtPt, GA_ROOT);
                    if (root == IntPtr.Zero) root = wAtPt;

                    uint ptPid = 0;
                    GetWindowThreadProcessId(root, out ptPid);
                    if (ptPid != ownPid && ownPid != 0)
                    {
                        StringBuilder sbCls = new StringBuilder(256);
                        GetClassName(root, sbCls, 256);
                        string cls = sbCls.ToString();

                        if (!IsExcludedClass(cls) && cls != "")
                        {
                            // A non-shell app is covering the taskbar at this coordinate!
                            return true;
                        }
                    }
                }
            }

            // 4. Shell User Notification State
            // QUNS_BUSY (2), QUNS_RUNNING_D3D_FULL_SCREEN (3), QUNS_PRESENTATION_MODE (4)
            int notifState = 0;
            SHQueryUserNotificationState(out notifState);
            if (notifState == 2 || notifState == 3 || notifState == 4 || notifState == 7)
            {
                if (fg != IntPtr.Zero)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(fg, sbClass, 256);
                    string cls = sbClass.ToString();
                    if (!IsExcludedClass(cls))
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
        int falseStreak = 0;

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

            bool rawState = CheckFullscreen(hDesk, primaryW, primaryH, ownPid);
            bool current = lastFullscreen;

            if (rawState)
            {
                // Immediate enter on detected fullscreen
                current = true;
                falseStreak = 0;
            }
            else
            {
                // Debounce exit: require 2 consecutive false ticks (500ms) to prevent flapping
                falseStreak++;
                if (falseStreak >= 2)
                {
                    current = false;
                }
            }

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
