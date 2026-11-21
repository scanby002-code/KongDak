using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Windows.Automation;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Net.NetworkInformation;

class FullscreenWatcher
{
    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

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
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    public static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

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
               cls == "Windows.UI.Core.CoreWindow" || cls == "TopLevelWindowForOverflowXamlIsland" ||
               cls == "CEF-OSC-WIDGET";
    }

    static string monitoredDrive = "C:";
    static PerformanceCounter pcRead = null;
    static PerformanceCounter pcWrite = null;

    static void SetupDiskCounters(string drive)
    {
        try
        {
            if (string.IsNullOrEmpty(drive)) drive = "C:";
            drive = drive.TrimEnd('\\', '/').ToUpper();
            if (drive.Length == 1) drive += ":";

            monitoredDrive = drive;
            if (pcRead != null) pcRead.Dispose();
            if (pcWrite != null) pcWrite.Dispose();

            pcRead = new PerformanceCounter("LogicalDisk", "Disk Read Bytes/sec", monitoredDrive);
            pcWrite = new PerformanceCounter("LogicalDisk", "Disk Write Bytes/sec", monitoredDrive);
            pcRead.NextValue();
            pcWrite.NextValue();
        }
        catch { }
    }

    static void ReadDiskSpeed()
    {
        try
        {
            if (pcRead == null || pcWrite == null)
            {
                SetupDiskCounters(monitoredDrive);
            }
            if (pcRead != null && pcWrite != null)
            {
                float r = pcRead.NextValue();
                float w = pcWrite.NextValue();
                Console.WriteLine(string.Format("DISK_SPEED:{0}|{1:F0}|{2:F0}", monitoredDrive, r, w));
                Console.Out.Flush();
            }
        }
        catch { }
    }

    static volatile bool tabsEnabled = false;

    static void ReadNetworkBytes()
    {
        try
        {
            long totalRx = 0;
            long totalTx = 0;
            NetworkInterface[] interfaces = NetworkInterface.GetAllNetworkInterfaces();
            foreach (NetworkInterface ni in interfaces)
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                    ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;

                string desc = (ni.Name + " " + ni.Description).ToLowerInvariant();
                if (desc.Contains("virtual") || desc.Contains("vmware") || desc.Contains("vbox") ||
                    desc.Contains("hyper-v") || desc.Contains("vethernet") || desc.Contains("pseudo") ||
                    desc.Contains("wsl") || desc.Contains("tap") || desc.Contains("vpn"))
                {
                    continue;
                }

                try
                {
                    IPv4InterfaceStatistics stats = ni.GetIPv4Statistics();
                    if (stats != null)
                    {
                        totalRx += stats.BytesReceived;
                        totalTx += stats.BytesSent;
                    }
                }
                catch { }
            }

            Console.WriteLine(string.Format("NET_BYTES:{0}|{1}", totalRx, totalTx));
            Console.Out.Flush();
        }
        catch { }
    }

    static int lastTrayLeft = 0;
    static void CheckTrayPosition()
    {
        try
        {
            IntPtr hTray = FindWindow("Shell_TrayWnd", null);
            if (hTray != IntPtr.Zero)
            {
                IntPtr hNotify = FindWindowEx(hTray, IntPtr.Zero, "TrayNotifyWnd", null);
                if (hNotify != IntPtr.Zero)
                {
                    RECT rNotify;
                    if (GetWindowRect(hNotify, out rNotify))
                    {
                        if (rNotify.Left > 100 && rNotify.Left != lastTrayLeft)
                        {
                            lastTrayLeft = rNotify.Left;
                            Console.WriteLine(string.Format("TRAY_LEFT:{0}", rNotify.Left));
                            Console.Out.Flush();
                        }
                    }
                }
            }
        }
        catch { }
    }

    static DateTime lastTabCheck = DateTime.MinValue;
    static bool isTabChecking = false;

    static void TriggerBrowserTabsCheck(IntPtr hDesk)
    {
        if (isTabChecking) return;
        if ((DateTime.Now - lastTabCheck).TotalSeconds < 3.5) return;
        lastTabCheck = DateTime.Now;

        Thread t = new Thread(delegate()
        {
            isTabChecking = true;
            try
            {
                CheckBrowserTabs(hDesk);
            }
            catch { }
            finally
            {
                isTabChecking = false;
            }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.IsBackground = true;
        t.Start();
    }

    static void CheckBrowserTabs(IntPtr hDesk)
    {
        try
        {
            List<IntPtr> browserWindows = new List<IntPtr>();
            EnumWindowsProc proc = delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                string className = cls.ToString();
                if (className == "Chrome_WidgetWin_1")
                {
                    StringBuilder tit = new StringBuilder(256);
                    GetWindowText(hWnd, tit, 256);
                    string title = tit.ToString();
                    if (!string.IsNullOrEmpty(title) && title != "PulseDock")
                    {
                        browserWindows.Add(hWnd);
                    }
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

            List<string> tabsFound = new List<string>();
            foreach (var hwnd in browserWindows)
            {
                try
                {
                    AutomationElement root = AutomationElement.FromHandle(hwnd);
                    if (root == null) continue;

                    Condition cond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem);
                    AutomationElementCollection tabElements = root.FindAll(TreeScope.Descendants, cond);
                    for (int i = 0; i < tabElements.Count; i++)
                    {
                        var t = tabElements[i];
                        string clsName = t.Current.ClassName;
                        if (clsName == "Tab" || clsName == "TabItem" || string.IsNullOrEmpty(clsName))
                        {
                            string tabName = t.Current.Name;
                            if (!string.IsNullOrEmpty(tabName) && !tabsFound.Contains(tabName))
                            {
                                tabsFound.Add(tabName);
                            }
                        }
                    }
                }
                catch { }
            }

            if (tabsFound.Count > 0)
            {
                StringBuilder sb = new StringBuilder();
                sb.Append("BROWSER_TABS:[");
                for (int i = 0; i < tabsFound.Count; i++)
                {
                    StringBuilder safe = new StringBuilder();
                    foreach (char c in tabsFound[i])
                    {
                        if (c == '\\') safe.Append("\\\\");
                        else if (c == '\"') safe.Append("\\\"");
                        else if (c == '\r' || c == '\n' || c == '\t') safe.Append(" ");
                        else if (c < 32) { /* skip control chars */ }
                        else safe.Append(c);
                    }
                    sb.Append("\"").Append(safe.ToString()).Append("\"");
                    if (i < tabsFound.Count - 1) sb.Append(",");
                }
                sb.Append("]");
                Console.WriteLine(sb.ToString());
                Console.Out.Flush();
            }
        }
        catch { }
    }

    static bool CheckFullscreen(IntPtr hDesk, int primaryW, int primaryH, uint ownPid)
    {
        try
        {
            // 1. Foreground window full-screen check
            // An active video player, game, or browser in fullscreen is always the foreground window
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
                            // Window must strictly cover the monitor vertically and horizontally
                            if (r.Left <= 5 && r.Top <= 5 && r.Right >= primaryW - 5 && r.Bottom >= primaryH - 5)
                            {
                                return true;
                            }

                            IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                            MONITORINFO mi = new MONITORINFO();
                            mi.cbSize = Marshal.SizeOf(mi);
                            if (GetMonitorInfo(hMon, ref mi))
                            {
                                if (r.Left <= mi.rcMonitor.Left + 5 &&
                                    r.Top <= mi.rcMonitor.Top + 5 &&
                                    r.Right >= mi.rcMonitor.Right - 5 &&
                                    r.Bottom >= mi.rcMonitor.Bottom - 5)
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

            // 2. Shell User Notification State
            // QUNS_BUSY (2), QUNS_RUNNING_D3D_FULL_SCREEN (3), QUNS_PRESENTATION_MODE (4)
            // NEVER check QUNS_APP (7) because 7 occurs during normal app launches!
            int notifState = 0;
            SHQueryUserNotificationState(out notifState);
            if (notifState == 2 || notifState == 3 || notifState == 4)
            {
                if (fg != IntPtr.Zero)
                {
                    StringBuilder sbClass = new StringBuilder(256);
                    GetClassName(fg, sbClass, 256);
                    string cls = sbClass.ToString();
                    if (!IsExcludedClass(cls))
                    {
                        // Verify foreground window covers full screen height
                        RECT r;
                        if (GetWindowRect(fg, out r))
                        {
                            if (r.Bottom >= primaryH - 5)
                            {
                                return true;
                            }
                        }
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
        try
        {
            Console.OutputEncoding = new System.Text.UTF8Encoding(false);
            Console.InputEncoding = new System.Text.UTF8Encoding(false);
        }
        catch { }

        try { SetProcessDPIAware(); } catch { }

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

        SetupDiskCounters("C:");

        bool lastFullscreen = false;
        bool isFirst = true;
        int falseStreak = 0;
        int tickCounter = 0;

        // Monitor stdin for commands: "SET_DISK:<drive>" or process exit
        new Thread(delegate()
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    line = line.Trim();
                    if (line.StartsWith("SET_DISK:"))
                    {
                        string d = line.Substring("SET_DISK:".Length).Trim();
                        SetupDiskCounters(d);
                    }
                    else if (line == "TABS_ON")
                    {
                        tabsEnabled = true;
                    }
                    else if (line == "TABS_OFF")
                    {
                        tabsEnabled = false;
                    }
                }
            }
            catch { }
        })
        { IsBackground = true }.Start();

        while (true)
        {
            if (ownPid > 0 && tickCounter % 8 == 0)
            {
                try
                {
                    Process parent = Process.GetProcessById((int)ownPid);
                    if (parent == null || parent.HasExited)
                    {
                        Environment.Exit(0);
                    }
                }
                catch
                {
                    Environment.Exit(0);
                }
            }

            int primaryW = GetSystemMetrics(SM_CXSCREEN);
            int primaryH = GetSystemMetrics(SM_CYSCREEN);

            // 1. Fullscreen check
            bool rawState = CheckFullscreen(hDesk, primaryW, primaryH, ownPid);
            bool current = lastFullscreen;

            if (rawState)
            {
                current = true;
                falseStreak = 0;
            }
            else
            {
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

            // 2. Dynamic Tray Position check (every 500ms)
            if (tickCounter % 2 == 0)
            {
                CheckTrayPosition();
            }

            // 3. Disk speed & Network bytes check (every 1 second)
            if (tickCounter % 4 == 0)
            {
                ReadDiskSpeed();
                ReadNetworkBytes();
            }

            // 4. Browser tabs check (every 4 seconds in background STA thread, only if flyout open)
            if (tabsEnabled && tickCounter % 16 == 0)
            {
                TriggerBrowserTabsCheck(hDesk);
            }

            tickCounter++;
            Thread.Sleep(250);
        }
    }
}
