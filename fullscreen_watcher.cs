using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Windows.Automation;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Net.NetworkInformation;
using System.Globalization;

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

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern IntPtr LoadLibrary(string lpFileName);

    // ==========================================
    // NVML (NVIDIA Management Library) P/Invoke
    // ==========================================
    [DllImport("nvml.dll", EntryPoint = "nvmlInit_v2")]
    public static extern int nvmlInit();

    [DllImport("nvml.dll", EntryPoint = "nvmlShutdown")]
    public static extern int nvmlShutdown();

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetCount_v2")]
    public static extern int nvmlDeviceGetCount(out uint deviceCount);

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetHandleByIndex_v2")]
    public static extern int nvmlDeviceGetHandleByIndex(uint index, out IntPtr device);

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetName")]
    public static extern int nvmlDeviceGetName(IntPtr device, StringBuilder name, uint length);

    [StructLayout(LayoutKind.Sequential)]
    public struct nvmlUtilization_t
    {
        public uint gpu;
        public uint memory;
    }

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetUtilizationRates")]
    public static extern int nvmlDeviceGetUtilizationRates(IntPtr device, ref nvmlUtilization_t utilization);

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetTemperature")]
    public static extern int nvmlDeviceGetTemperature(IntPtr device, int sensorType, out uint temp);

    [StructLayout(LayoutKind.Sequential)]
    public struct nvmlMemory_t
    {
        public ulong total;
        public ulong free;
        public ulong used;
    }

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetMemoryInfo")]
    public static extern int nvmlDeviceGetMemoryInfo(IntPtr device, ref nvmlMemory_t memory);

    // ==========================================
    // NtQuerySystemInformation (Process Snapshot)
    // ==========================================
    [DllImport("ntdll.dll")]
    public static extern int NtQuerySystemInformation(int SystemInformationClass, IntPtr SystemInformation, int SystemInformationLength, out int ReturnLength);

    const int SystemProcessInformation = 5;

    [StructLayout(LayoutKind.Sequential)]
    public struct UNICODE_STRING
    {
        public ushort Length;
        public ushort MaximumLength;
        public IntPtr Buffer;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SYSTEM_PROCESS_INFORMATION
    {
        public uint NextEntryOffset;
        public uint NumberOfThreads;
        public long WorkingSetPrivateSize;
        public uint HardFaultCount;
        public uint NumberOfThreadsHighWatermark;
        public ulong CycleTime;
        public long CreateTime;
        public long UserTime;
        public long KernelTime;
        public UNICODE_STRING ImageName;
        public int BasePriority;
        public IntPtr UniqueProcessId;
        public IntPtr InheritedFromUniqueProcessId;
        public uint HandleCount;
        public uint SessionId;
        public UIntPtr UniqueProcessKey;
        public UIntPtr PeakVirtualSize;
        public UIntPtr VirtualSize;
        public uint PageFaultCount;
        public UIntPtr PeakWorkingSetSize;
        public UIntPtr WorkingSetSize;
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
    static volatile bool procsEnabled = false;

    // NVML GPU state
    static bool nvmlLoaded = false;
    static IntPtr nvmlDeviceHandle = IntPtr.Zero;
    static string gpuModelName = "";
    static ulong gpuVramTotalMB = 0;

    static void InitNVML()
    {
        try
        {
            IntPtr hModule = LoadLibrary("nvml.dll");
            if (hModule == IntPtr.Zero)
            {
                nvmlLoaded = false;
                return;
            }

            int r = nvmlInit();
            if (r == 0)
            {
                uint count = 0;
                nvmlDeviceGetCount(out count);
                if (count > 0)
                {
                    nvmlDeviceGetHandleByIndex(0, out nvmlDeviceHandle);
                    StringBuilder sb = new StringBuilder(64);
                    nvmlDeviceGetName(nvmlDeviceHandle, sb, 64);
                    string rawName = sb.ToString();

                    nvmlMemory_t mem = new nvmlMemory_t();
                    if (nvmlDeviceGetMemoryInfo(nvmlDeviceHandle, ref mem) == 0)
                    {
                        gpuVramTotalMB = mem.total / 1024 / 1024;
                        double gb = Math.Round(gpuVramTotalMB / 1024.0);
                        gpuModelName = string.Format("{0} ({1} GB)", rawName, gb);
                    }
                    else
                    {
                        gpuModelName = rawName;
                    }

                    nvmlLoaded = true;
                    Console.WriteLine(string.Format("GPU_STATIC:{0}|{1}", gpuModelName, gpuVramTotalMB));
                    Console.Out.Flush();
                }
            }
        }
        catch
        {
            nvmlLoaded = false;
        }
    }

    static void ReadGpuStats()
    {
        if (!nvmlLoaded || nvmlDeviceHandle == IntPtr.Zero) return;
        try
        {
            nvmlUtilization_t util = new nvmlUtilization_t();
            int rUtil = nvmlDeviceGetUtilizationRates(nvmlDeviceHandle, ref util);

            uint temp = 0;
            int rTemp = nvmlDeviceGetTemperature(nvmlDeviceHandle, 0, out temp);

            nvmlMemory_t mem = new nvmlMemory_t();
            int rMem = nvmlDeviceGetMemoryInfo(nvmlDeviceHandle, ref mem);

            if (rUtil == 0 && rMem == 0)
            {
                uint memUsedMB = (uint)(mem.used / 1024 / 1024);
                uint memTotalMB = (uint)(mem.total / 1024 / 1024);
                Console.WriteLine(string.Format("GPU_STATS:{0}|{1}|{2}|{3}|{4}",
                    util.gpu,
                    rTemp == 0 ? temp.ToString() : "",
                    memUsedMB,
                    memTotalMB,
                    gpuModelName));
                Console.Out.Flush();
            }
        }
        catch { }
    }

    // Native Process List State
    class ProcItem
    {
        public int Pid;
        public int ParentPid;
        public string Name;
        public double Cpu;
        public long MemMB;
    }

    struct ProcTime
    {
        public long TotalTime;
    }

    static Dictionary<int, ProcTime> prevProcTimes = new Dictionary<int, ProcTime>();
    static DateTime prevProcSnapshotTime = DateTime.MinValue;

    static void ReadTopProcesses()
    {
        if (!procsEnabled) return;
        try
        {
            int returnLength = 0;
            int bufferSize = 0x20000;
            IntPtr buffer = Marshal.AllocHGlobal(bufferSize);

            while (NtQuerySystemInformation(SystemProcessInformation, buffer, bufferSize, out returnLength) == -1073741820)
            {
                Marshal.FreeHGlobal(buffer);
                bufferSize = returnLength + 0x4000;
                buffer = Marshal.AllocHGlobal(bufferSize);
            }

            DateTime now = DateTime.UtcNow;
            double elapsedSec = prevProcSnapshotTime == DateTime.MinValue ? 1.0 : (now - prevProcSnapshotTime).TotalSeconds;
            if (elapsedSec <= 0.001) elapsedSec = 1.0;
            int cores = Environment.ProcessorCount;

            int totalProcs = 0;
            int totalThreads = 0;
            List<ProcItem> items = new List<ProcItem>();
            Dictionary<int, ProcTime> nextTimes = new Dictionary<int, ProcTime>();

            IntPtr current = buffer;
            while (current != IntPtr.Zero)
            {
                SYSTEM_PROCESS_INFORMATION info = (SYSTEM_PROCESS_INFORMATION)Marshal.PtrToStructure(current, typeof(SYSTEM_PROCESS_INFORMATION));
                totalProcs++;
                totalThreads += (int)info.NumberOfThreads;

                int pid = info.UniqueProcessId.ToInt32();
                int parentPid = info.InheritedFromUniqueProcessId.ToInt32();
                string name = "System";
                if (info.ImageName.Buffer != IntPtr.Zero && info.ImageName.Length > 0)
                {
                    name = Marshal.PtrToStringUni(info.ImageName.Buffer, info.ImageName.Length / 2);
                }

                long totalCpu = info.KernelTime + info.UserTime;
                nextTimes[pid] = new ProcTime { TotalTime = totalCpu };

                double cpuPct = 0;
                ProcTime pTime;
                if (prevProcTimes.TryGetValue(pid, out pTime))
                {
                    long delta = totalCpu - pTime.TotalTime;
                    if (delta > 0)
                    {
                        double cpuSec = delta / 10000000.0;
                        cpuPct = Math.Round((cpuSec / (elapsedSec * cores)) * 100.0, 1);
                        if (cpuPct > 100.0) cpuPct = 100.0;
                    }
                }

                long memMB = (long)(info.WorkingSetSize.ToUInt64() / (1024 * 1024));

                if (pid > 4 && name != "System Idle Process")
                {
                    items.Add(new ProcItem
                    {
                        Pid = pid,
                        ParentPid = parentPid,
                        Name = name,
                        Cpu = cpuPct,
                        MemMB = memMB
                    });
                }

                if (info.NextEntryOffset == 0) break;
                current = new IntPtr(current.ToInt64() + info.NextEntryOffset);
            }

            prevProcTimes = nextTimes;
            prevProcSnapshotTime = now;
            Marshal.FreeHGlobal(buffer);

            // Sort by CPU & memory score descending
            items.Sort((a, b) =>
            {
                double scoreA = (a.Cpu * 2.0) + (a.MemMB / 50.0);
                double scoreB = (b.Cpu * 2.0) + (b.MemMB / 50.0);
                return scoreB.CompareTo(scoreA);
            });

            StringBuilder sb = new StringBuilder();
            sb.Append("TOP_PROCS:").Append(totalProcs).Append("|").Append(totalThreads).Append("|[");
            int take = Math.Min(20, items.Count);
            for (int i = 0; i < take; i++)
            {
                ProcItem it = items[i];
                sb.Append("{\"pid\":").Append(it.Pid)
                  .Append(",\"parentPid\":").Append(it.ParentPid)
                  .Append(",\"name\":\"").Append(it.Name.Replace("\\", "\\\\").Replace("\"", "\\\""))
                  .Append("\",\"cpu\":").Append(it.Cpu.ToString("F1", CultureInfo.InvariantCulture))
                  .Append(",\"mem\":").Append(it.MemMB)
                  .Append("}");
                if (i < take - 1) sb.Append(",");
            }
            sb.Append("]");
            Console.WriteLine(sb.ToString());
            Console.Out.Flush();
        }
        catch { }
    }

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
        InitNVML();

        bool lastFullscreen = false;
        bool isFirst = true;
        int falseStreak = 0;
        int tickCounter = 0;

        // Monitor stdin for commands: "SET_DISK:<drive>", "TABS_ON", "TABS_OFF", "PROCS_ON", "PROCS_OFF"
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
                    else if (line == "PROCS_ON")
                    {
                        procsEnabled = true;
                        ReadTopProcesses();
                    }
                    else if (line == "PROCS_OFF")
                    {
                        procsEnabled = false;
                        prevProcTimes.Clear();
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
                        if (nvmlLoaded) { try { nvmlShutdown(); } catch { } }
                        Environment.Exit(0);
                    }
                }
                catch
                {
                    if (nvmlLoaded) { try { nvmlShutdown(); } catch { } }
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

            // 4. NVML GPU check (every 2 seconds)
            if (tickCounter % 8 == 0)
            {
                ReadGpuStats();
            }

            // 5. Native Process List snapshot (every 2 seconds, only when flyout is open)
            if (procsEnabled && tickCounter % 8 == 0)
            {
                ReadTopProcesses();
            }

            // 6. Browser tabs check (every 4 seconds in background STA thread, only if flyout open)
            if (tabsEnabled && tickCounter % 16 == 0)
            {
                TriggerBrowserTabsCheck(hDesk);
            }

            tickCounter++;
            Thread.Sleep(250);
        }
    }
}
