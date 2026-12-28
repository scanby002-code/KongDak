using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Windows.Automation;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Net.NetworkInformation;
using System.Globalization;
using System.Device.Location;
using Microsoft.Win32;

class FullscreenWatcher
{
    static readonly object stdoutLock = new object();
    static StreamWriter utf8Stdout = null;

    static int geoLocateBusy = 0;
    static long lastNetChangeEmitTicks = 0;

    static void TriggerWindowsGeoLocate()
    {
        if (Interlocked.CompareExchange(ref geoLocateBusy, 1, 0) != 0) return;
        Thread t = new Thread(delegate()
        {
            GeoCoordinateWatcher watcher = null;
            try
            {
                string testGeoMode = Environment.GetEnvironmentVariable("PULSEDOCK_TEST_WIN_GEO");
                if (string.Equals(testGeoMode, "disabled", StringComparison.OrdinalIgnoreCase))
                {
                    WriteStdoutLine("WIN_GEO:fail|disabled");
                    return;
                }
                ManualResetEvent doneEvt = new ManualResetEvent(false);
                double outLat = double.NaN;
                double outLon = double.NaN;
                double outAcc = -1;
                bool ok = false;
                bool isDisabled = false;
                watcher = new GeoCoordinateWatcher(GeoPositionAccuracy.Default);
                watcher.StatusChanged += delegate(object sender, GeoPositionStatusChangedEventArgs e)
                {
                    if (e.Status == GeoPositionStatus.Disabled)
                    {
                        isDisabled = true;
                        try { doneEvt.Set(); } catch { }
                    }
                    else if (e.Status == GeoPositionStatus.Ready)
                    {
                        try
                        {
                            var coord = watcher.Position.Location;
                            if (!coord.IsUnknown && !double.IsNaN(coord.Latitude) && !double.IsNaN(coord.Longitude))
                            {
                                outLat = coord.Latitude;
                                outLon = coord.Longitude;
                                outAcc = (!double.IsNaN(coord.HorizontalAccuracy) && !double.IsInfinity(coord.HorizontalAccuracy) && coord.HorizontalAccuracy >= 0)
                                    ? Math.Round(coord.HorizontalAccuracy) : -1;
                                ok = true;
                                doneEvt.Set();
                            }
                        }
                        catch { }
                    }
                };
                watcher.PositionChanged += delegate(object sender, GeoPositionChangedEventArgs<GeoCoordinate> e)
                {
                    try
                    {
                        var coord = e.Position.Location;
                        if (!coord.IsUnknown && !double.IsNaN(coord.Latitude) && !double.IsNaN(coord.Longitude))
                        {
                            outLat = coord.Latitude;
                            outLon = coord.Longitude;
                            outAcc = (!double.IsNaN(coord.HorizontalAccuracy) && !double.IsInfinity(coord.HorizontalAccuracy) && coord.HorizontalAccuracy >= 0)
                                ? Math.Round(coord.HorizontalAccuracy) : -1;
                            ok = true;
                            doneEvt.Set();
                        }
                    }
                    catch { }
                };
                if (watcher.TryStart(false, TimeSpan.FromMilliseconds(1500)))
                {
                    if (!ok && !isDisabled)
                    {
                        var coord = watcher.Position.Location;
                        if (!coord.IsUnknown && !double.IsNaN(coord.Latitude) && !double.IsNaN(coord.Longitude))
                        {
                            outLat = coord.Latitude;
                            outLon = coord.Longitude;
                            outAcc = (!double.IsNaN(coord.HorizontalAccuracy) && !double.IsInfinity(coord.HorizontalAccuracy) && coord.HorizontalAccuracy >= 0)
                                ? Math.Round(coord.HorizontalAccuracy) : -1;
                            ok = true;
                        }
                    }
                    if (!ok && !isDisabled)
                    {
                        doneEvt.WaitOne(2500);
                    }
                }
                if (watcher.Permission == GeoPositionPermission.Denied || watcher.Status == GeoPositionStatus.Disabled)
                {
                    isDisabled = true;
                }
                if (ok)
                {
                    WriteStdoutLine(string.Format(CultureInfo.InvariantCulture, "WIN_GEO:ok|{0:F5}|{1:F5}|{2:F0}", outLat, outLon, outAcc));
                }
                else
                {
                    WriteStdoutLine(isDisabled ? "WIN_GEO:fail|disabled" : "WIN_GEO:fail|unavailable");
                }
            }
            catch
            {
                WriteStdoutLine("WIN_GEO:fail|unavailable");
            }
            finally
            {
                if (watcher != null)
                {
                    try { watcher.Stop(); } catch { }
                    try { watcher.Dispose(); } catch { }
                }
                Interlocked.Exchange(ref geoLocateBusy, 0);
            }
        });
        t.IsBackground = true;
        t.Start();
    }

    static void WriteStdoutLine(string line)
    {
        if (line == null) return;
        lock (stdoutLock)
        {
            try
            {
                if (utf8Stdout == null)
                {
                    utf8Stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
                }
                utf8Stdout.WriteLine(line);
            }
            catch { }
        }
    }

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
    public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

    public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [DllImport("user32.dll")]
    public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

    [DllImport("user32.dll")]
    static extern IntPtr GetTopWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool AllowSetForegroundWindow(uint dwProcessId);

    const uint GW_HWNDNEXT = 2;
    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOMOVE = 0x0002;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_NOOWNERZORDER = 0x0200;

    [DllImport("user32.dll")]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    public static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern IntPtr LoadLibrary(string lpFileName);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr LoadLibraryExW(string lpLibFileName, IntPtr hFile, uint dwFlags);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    public static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll")]
    public static extern uint GetLogicalDrives();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    public static extern uint GetDriveTypeW(string lpRootPathName);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool GetVolumeInformationW(
        string lpRootPathName,
        StringBuilder lpVolumeNameBuffer, int nVolumeNameSize,
        out uint lpVolumeSerialNumber, out uint lpMaximumComponentLength,
        out uint lpFileSystemFlags,
        StringBuilder lpFileSystemNameBuffer, int nFileSystemNameSize);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode,
        IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [StructLayout(LayoutKind.Sequential)]
    public struct STORAGE_DEVICE_NUMBER
    {
        public uint DeviceType;
        public uint DeviceNumber;
        public uint PartitionNumber;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode,
        IntPtr lpInBuffer, uint nInBufferSize,
        out STORAGE_DEVICE_NUMBER lpOutBuffer, uint nOutBufferSize,
        out uint lpBytesReturned, IntPtr lpOverlapped);

    [StructLayout(LayoutKind.Sequential)]
    public struct STORAGE_PROPERTY_QUERY
    {
        public uint PropertyId;
        public uint QueryType;
        public byte AdditionalParameters;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DEVICE_SEEK_PENALTY_DESCRIPTOR
    {
        public uint Version;
        public uint Size;
        public byte IncursSeekPenalty;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode,
        ref STORAGE_PROPERTY_QUERY lpInBuffer, uint nInBufferSize,
        out DEVICE_SEEK_PENALTY_DESCRIPTOR lpOutBuffer, uint nOutBufferSize,
        out uint lpBytesReturned, IntPtr lpOverlapped);

    [StructLayout(LayoutKind.Sequential)]
    public struct DEV_BROADCAST_HDR
    {
        public uint dbch_size;
        public uint dbch_devicetype;
        public uint dbch_reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DEV_BROADCAST_VOLUME
    {
        public uint dbcv_size;
        public uint dbcv_devicetype;
        public uint dbcv_reserved;
        public uint dbcv_unitmask;
        public ushort dbcv_flags;
    }

    const uint FILE_SHARE_READ = 0x00000001;
    const uint FILE_SHARE_WRITE = 0x00000002;
    const uint OPEN_EXISTING = 3;
    const uint IOCTL_STORAGE_GET_DEVICE_NUMBER = 0x002D1080;
    const uint IOCTL_STORAGE_QUERY_PROPERTY = 0x002D1400;
    const uint StorageDeviceSeekPenaltyProperty = 7;
    const uint PropertyStandardQuery = 0;
    const uint FILE_DEVICE_DISK = 0x00000007;
    const uint WM_DEVICECHANGE = 0x0219;
    const int DBT_DEVICEARRIVAL = 0x8000;
    const int DBT_DEVICEREMOVECOMPLETE = 0x8004;
    const uint DBT_DEVTYP_VOLUME = 0x00000002;

    // ==========================================
    // Phase 1 Prototype: Native Taskbar Strip Win32 P/Invokes
    // ==========================================
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PAINTSTRUCT
    {
        public IntPtr hdc;
        public int fErase;
        public RECT rcPaint;
        public int fRestore;
        public int fIncUpdate;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)]
        public byte[] rgbReserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    public delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    const int VK_LBUTTON = 0x01;
    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct WNDCLASSEXW
    {
        public uint cbSize;
        public uint style;
        public WndProcDelegate lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern ushort RegisterClassExW(ref WNDCLASSEXW lpwcx);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateWindowExW(
        uint dwExStyle, string lpClassName, string lpWindowName, uint dwStyle,
        int x, int y, int nWidth, int nHeight,
        IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DestroyWindow(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    public static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr DispatchMessageW(ref MSG lpMsg);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern void PostQuitMessage(int nExitCode);

    [DllImport("user32.dll")]
    public static extern IntPtr BeginPaint(IntPtr hWnd, out PAINTSTRUCT lpPaint);

    [DllImport("user32.dll")]
    public static extern bool EndPaint(IntPtr hWnd, ref PAINTSTRUCT lpPaint);

    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

    const uint MONITOR_DEFAULTTOPRIMARY = 0x00000001;

    [StructLayout(LayoutKind.Sequential)]
    public struct APPBARDATA
    {
        public uint cbSize;
        public IntPtr hWnd;
        public uint uCallbackMessage;
        public uint uEdge;
        public RECT rc;
        public IntPtr lParam;
    }

    [DllImport("shell32.dll", SetLastError = true)]
    public static extern IntPtr SHAppBarMessage(uint dwMessage, ref APPBARDATA pData);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct SHELLEXECUTEINFO
    {
        public int cbSize;
        public uint fMask;
        public IntPtr hwnd;
        public string lpVerb;
        public string lpFile;
        public string lpParameters;
        public string lpDirectory;
        public int nShow;
        public IntPtr hInstApp;
        public IntPtr lpIDList;
        public string lpClass;
        public IntPtr hkeyClass;
        public uint dwHotKey;
        public IntPtr hIconOrMonitor;
        public IntPtr hProcess;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool ShellExecuteExW(ref SHELLEXECUTEINFO lpExecInfo);

    const uint SEE_MASK_NOCLOSEPROCESS = 0x00000040;
    const uint SEE_MASK_NOASYNC = 0x00000100;
    const uint SEE_MASK_FLAG_NO_UI = 0x00000400;
    const int SW_SHOWNORMAL = 1;
    const int ERROR_CANCELLED_WIN32 = 1223;
    const string FIXED_UPDATE_SETUP_ARGS = "--updated /S --force-run";
    static int updateSetupInFlight = 0;

    const uint ABM_NEW = 0x00000000;
    const uint ABM_REMOVE = 0x00000001;
    const uint ABM_QUERYPOS = 0x00000002;
    const uint ABM_SETPOS = 0x00000003;
    const uint ABM_WINDOWPOSCHANGED = 0x00000009;
    const uint ABE_LEFT = 0;
    const uint ABE_RIGHT = 2;
    const uint WM_APP_APPBAR_CB = 0x8006;
    const uint WM_WINDOWPOSCHANGED = 0x0047;
    const int ABN_POSCHANGED = 1;
    const int ABN_FULLSCREENAPP = 2;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SystemParametersInfoW(uint uiAction, uint uiParam, out RECT pvParam, uint fWinIni);

    const uint SPI_GETWORKAREA = 0x0030;
    const uint WS_EX_TOPMOST = 0x00000008;
    const uint WS_EX_TOOLWINDOW = 0x00000080;
    const uint WS_EX_NOACTIVATE = 0x08000000;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool InvalidateRect(IntPtr hWnd, IntPtr lpRect, bool bErase);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeoutW(
        IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam,
        uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeoutStr(
        IntPtr hWnd, uint Msg, IntPtr wParam, string lParam,
        uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int MapWindowPoints(IntPtr hWndFrom, IntPtr hWndTo, ref POINT lpPoints, uint cPoints);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern IntPtr SetCapture(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ReleaseCapture();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern uint RegisterWindowMessageW(string lpString);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool RegisterShellHookWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DeregisterShellHookWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetTimer(IntPtr hWnd, IntPtr nIDEvent, uint uElapse, IntPtr lpTimerFunc);

    [DllImport("user32.dll")]
    public static extern bool KillTimer(IntPtr hWnd, IntPtr uIDEvent);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr LoadCursorW(IntPtr hInstance, IntPtr lpCursorName);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr GetModuleHandleW(string lpModuleName);

    [DllImport("user32.dll")]
    public static extern int FillRect(IntPtr hDC, ref RECT lprc, IntPtr hbr);

    [DllImport("user32.dll")]
    public static extern int FrameRect(IntPtr hDC, ref RECT lprc, IntPtr hbr);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int DrawTextW(IntPtr hdc, string lpchText, int cchText, ref RECT lprc, uint format);

    [DllImport("gdi32.dll")]
    public static extern IntPtr CreateSolidBrush(int color);

    [DllImport("gdi32.dll")]
    public static extern bool DeleteObject(IntPtr hObject);

    [DllImport("gdi32.dll")]
    public static extern int SetTextColor(IntPtr hdc, int color);

    [DllImport("gdi32.dll")]
    public static extern int SetBkMode(IntPtr hdc, int mode);

    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateFontW(
        int cHeight, int cWidth, int cEscapement, int cOrientation, int cWeight,
        uint bItalic, uint bUnderline, uint bStrikeOut, uint iCharSet,
        uint iOutPrecision, uint iClipPrecision, uint iQuality, uint iPitchAndFamily, string pszFaceName);

    [DllImport("gdi32.dll")]
    public static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);

    [StructLayout(LayoutKind.Sequential)]
    public struct SIZE
    {
        public int cx;
        public int cy;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    public static extern bool GetTextExtentPoint32W(IntPtr hdc, string lpString, int cbString, out SIZE lpSize);

    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetTextFaceW(IntPtr hdc, int c, StringBuilder lpName);

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BLENDFUNCTION
    {
        public byte BlendOp;
        public byte BlendFlags;
        public byte SourceConstantAlpha;
        public byte AlphaFormat;
    }

    [DllImport("gdi32.dll")]
    public static extern IntPtr CreateCompatibleDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    public static extern bool DeleteDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    public static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFOHEADER pbmi, uint iUsage, out IntPtr ppvBits, IntPtr hSection, uint dwOffset);

    [DllImport("msimg32.dll")]
    public static extern bool AlphaBlend(
        IntPtr hdcDest, int xoriginDest, int yoriginDest, int wDest, int hDest,
        IntPtr hdcSrc, int xoriginSrc, int yoriginSrc, int wSrc, int hSrc, BLENDFUNCTION ftn);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UpdateLayeredWindow(
        IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
        IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, uint dwFlags);

    const uint ULW_ALPHA = 0x00000002;

    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const uint SYNCHRONIZE = 0x00100000;
    const uint LOAD_LIBRARY_SEARCH_SYSTEM32 = 0x00000800;
    const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x00000008;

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

    [DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetFanSpeed")]
    public static extern int nvmlDeviceGetFanSpeed(IntPtr device, out uint speed);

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
    const int STATUS_INFO_LENGTH_MISMATCH = unchecked((int)0xC0000004);
    const int STATUS_BUFFER_TOO_SMALL = unchecked((int)0xC0000023);
    static IntPtr procBuf = IntPtr.Zero;
    static int procBufSize = 0;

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

    static long dockHwndValue = 0;
    static DateTime raiseWindowStart = DateTime.MinValue;
    static int raiseCount = 0;
    static DateTime raisePausedUntil = DateTime.MinValue;

    static string GetExeNameByPid(uint pid)
    {
        if (pid == 0) return "";
        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return "";
        try
        {
            StringBuilder sb = new StringBuilder(520);
            int len = sb.Capacity;
            if (!QueryFullProcessImageNameW(h, 0, sb, ref len)) return "";
            return Path.GetFileName(sb.ToString()).ToLowerInvariant();
        }
        finally
        {
            CloseHandle(h);
        }
    }

    static bool IsShellProcess(string exe)
    {
        return exe == "explorer.exe" || exe == "startmenuexperiencehost.exe" ||
               exe == "searchhost.exe" || exe == "searchapp.exe" ||
               exe == "shellexperiencehost.exe" || exe == "shellhost.exe" ||
               exe == "textinputhost.exe";
    }

    static IntPtr fsCacheHwnd = IntPtr.Zero;
    static string fsCacheExe = "";

    static string GetForegroundExeCached(IntPtr fg, uint fgPid)
    {
        if (fg != fsCacheHwnd)
        {
            fsCacheHwnd = fg;
            fsCacheExe = GetExeNameByPid(fgPid);
        }
        return fsCacheExe;
    }

    static bool IsTaskbarSurfaceClass(string cls)
    {
        return cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" ||
               cls == "NotifyIconOverflowWindow" || cls == "TopLevelWindowForOverflowXamlIsland" ||
               cls == "XamlExplorerHostIslandWindow";
    }

    static void EnsureDockOnTop()
    {
        if (DateTime.UtcNow < raisePausedUntil) return;
        IntPtr dock = new IntPtr(Interlocked.Read(ref dockHwndValue));
        if (dock == IntPtr.Zero || !IsWindowVisible(dock)) return;
        RECT rDock;
        if (!GetWindowRect(dock, out rDock) || (rDock.Right - rDock.Left) < 30) return;

        // Walk visible top-level Z-order from topmost down to `dock` on this desktop.
        // Only raise if an intersecting taskbar/tray surface precedes `dock` AND `dock` itself is in this Z-order.
        IntPtr cur = GetTopWindow(IntPtr.Zero);
        string occludingClass = null;
        int guard = 0;
        while (cur != IntPtr.Zero && guard < 256)
        {
            guard++;
            if (cur == dock)
            {
                if (occludingClass != null)
                {
                    DateTime nowR = DateTime.UtcNow;
                    if ((nowR - raiseWindowStart).TotalSeconds > 2)
                    {
                        raiseWindowStart = nowR;
                        raiseCount = 0;
                    }
                    if (++raiseCount > 3)
                    {
                        raisePausedUntil = nowR.AddSeconds(5);
                        return;
                    }
                    SetWindowPos(dock, HWND_TOPMOST, 0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
                    WriteStdoutLine("DOCK_RAISED:" + occludingClass);
                }
                return;
            }
            if (occludingClass == null && IsWindowVisible(cur))
            {
                StringBuilder cls = new StringBuilder(256);
                GetClassName(cur, cls, 256);
                string c = cls.ToString();
                if (IsTaskbarSurfaceClass(c))
                {
                    RECT rSurf;
                    if (GetWindowRect(cur, out rSurf))
                    {
                        bool intersects = !(rSurf.Right <= rDock.Left || rSurf.Left >= rDock.Right ||
                                            rSurf.Bottom <= rDock.Top || rSurf.Top >= rDock.Bottom);
                        if (intersects)
                        {
                            occludingClass = c;
                        }
                    }
                }
            }
            cur = GetWindow(cur, GW_HWNDNEXT);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PDH_FMT_COUNTERVALUE
    {
        public uint CStatus;
        public double doubleValue;
    }

    const uint PDH_FMT_DOUBLE = 0x00000200;
    const uint PDH_CSTATUS_VALID_DATA = 0x00000000;
    const uint PDH_CSTATUS_NEW_DATA = 0x00000001;

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    static extern uint PdhOpenQuery(string szDataSource, IntPtr dwUserData, out IntPtr phQuery);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    static extern uint PdhAddEnglishCounterW(IntPtr hQuery, string szFullCounterPath, IntPtr dwUserData, out IntPtr phCounter);

    [DllImport("pdh.dll")]
    static extern uint PdhCollectQueryData(IntPtr hQuery);

    [DllImport("pdh.dll")]
    static extern uint PdhGetFormattedCounterValue(IntPtr hCounter, uint dwFormat, out uint lpdwType, out PDH_FMT_COUNTERVALUE pValue);

    [DllImport("pdh.dll")]
    static extern uint PdhCloseQuery(IntPtr hQuery);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    static extern uint PdhGetFormattedCounterArrayW(IntPtr hCounter, uint dwFormat, ref uint lpdwBufferSize, ref uint lpdwItemCount, IntPtr ItemBuffer);

    [StructLayout(LayoutKind.Sequential)]
    struct PDH_FMT_COUNTERVALUE_ITEM_W
    {
        public IntPtr szName;
        public PDH_FMT_COUNTERVALUE FmtValue;
    }

    static string monitoredDrive = "C:";
    static IntPtr pdhQuery = IntPtr.Zero;
    static IntPtr pdhCounterRead = IntPtr.Zero;
    static IntPtr pdhCounterWrite = IntPtr.Zero;
    static bool pdhPrimed = false;
    static int pdhBackoffSec = 10;
    static DateTime pdhNextRetryUtc = DateTime.MinValue;
    static bool pdhNoInstanceActive = false;

    static void ClosePdhDiskQuery()
    {
        if (pdhQuery != IntPtr.Zero)
        {
            try { PdhCloseQuery(pdhQuery); } catch { }
            pdhQuery = IntPtr.Zero;
        }
        pdhCounterRead = IntPtr.Zero;
        pdhCounterWrite = IntPtr.Zero;
        pdhPrimed = false;
    }

    static void HandlePdhMissingInstance(string stage, uint status)
    {
        ClosePdhDiskQuery();
        int curBackoff = pdhBackoffSec;
        pdhNextRetryUtc = DateTime.UtcNow.AddSeconds(curBackoff);
        pdhBackoffSec = Math.Min(60, pdhBackoffSec * 2);
        if (!pdhNoInstanceActive)
        {
            pdhNoInstanceActive = true;
            StripLog(string.Format("DISK_PDH_MISSING:drive={0}|stage={1}|err=0x{2:X}|retryIn={3}s", monitoredDrive, stage, status, curBackoff));
        }
        else
        {
            StripLog(string.Format("DISK_PDH_RETRY_DEFER:drive={0}|stage={1}|err=0x{2:X}|nextRetryIn={3}s", monitoredDrive, stage, status, curBackoff));
        }
        WriteStdoutLine(string.Format("DISK_SPEED:{0}|-1|-1", monitoredDrive));
    }

    static void SetupDiskCounters(string drive)
    {
        if (string.IsNullOrEmpty(drive)) drive = "C:";
        drive = drive.TrimEnd('\\', '/').ToUpper();
        if (drive.Length == 1) drive += ":";

        if (!string.Equals(monitoredDrive, drive, StringComparison.OrdinalIgnoreCase))
        {
            pdhBackoffSec = 10;
            pdhNextRetryUtc = DateTime.MinValue;
            pdhNoInstanceActive = false;
        }
        monitoredDrive = drive;
        ClosePdhDiskQuery();

        uint rc = PdhOpenQuery(null, IntPtr.Zero, out pdhQuery);
        if (rc != 0 || pdhQuery == IntPtr.Zero)
        {
            HandlePdhMissingInstance("OpenQuery", rc);
            return;
        }

        string readPath = string.Format("\\LogicalDisk({0})\\Disk Read Bytes/sec", monitoredDrive);
        string writePath = string.Format("\\LogicalDisk({0})\\Disk Write Bytes/sec", monitoredDrive);
        rc = PdhAddEnglishCounterW(pdhQuery, readPath, IntPtr.Zero, out pdhCounterRead);
        if (rc != 0 || pdhCounterRead == IntPtr.Zero)
        {
            HandlePdhMissingInstance("AddRead", rc);
            return;
        }

        rc = PdhAddEnglishCounterW(pdhQuery, writePath, IntPtr.Zero, out pdhCounterWrite);
        if (rc != 0 || pdhCounterWrite == IntPtr.Zero)
        {
            HandlePdhMissingInstance("AddWrite", rc);
            return;
        }

        // First collect captures baseline; discard values until next interval
        rc = PdhCollectQueryData(pdhQuery);
        if (rc != 0)
        {
            HandlePdhMissingInstance("PrimeCollect", rc);
            return;
        }

        pdhPrimed = true;
        pdhBackoffSec = 10;
        pdhNextRetryUtc = DateTime.MinValue;
        if (pdhNoInstanceActive)
        {
            pdhNoInstanceActive = false;
            StripLog("DISK_PDH_RECOVERED:drive=" + monitoredDrive);
        }
    }

    static void ReadDiskSpeed()
    {
        DateTime now = DateTime.UtcNow;
        if (pdhQuery == IntPtr.Zero)
        {
            if (pdhNextRetryUtc != DateTime.MinValue && now < pdhNextRetryUtc)
            {
                return;
            }
            SetupDiskCounters(monitoredDrive);
            return;
        }

        uint rc = PdhCollectQueryData(pdhQuery);
        if (rc != 0)
        {
            HandlePdhMissingInstance("Collect", rc);
            return;
        }
        if (!pdhPrimed)
        {
            pdhPrimed = true;
            return;
        }

        uint cTypeR, cTypeW;
        PDH_FMT_COUNTERVALUE valR, valW;
        uint rcR = PdhGetFormattedCounterValue(pdhCounterRead, PDH_FMT_DOUBLE, out cTypeR, out valR);
        uint rcW = PdhGetFormattedCounterValue(pdhCounterWrite, PDH_FMT_DOUBLE, out cTypeW, out valW);
        bool okR = (rcR == 0) && (valR.CStatus == PDH_CSTATUS_VALID_DATA || valR.CStatus == PDH_CSTATUS_NEW_DATA);
        bool okW = (rcW == 0) && (valW.CStatus == PDH_CSTATUS_VALID_DATA || valW.CStatus == PDH_CSTATUS_NEW_DATA);

        if (!okR || !okW)
        {
            uint errStat = (rcR != 0) ? rcR : (rcW != 0) ? rcW : (!okR ? valR.CStatus : valW.CStatus);
            HandlePdhMissingInstance("Format", errStat);
            return;
        }

        pdhBackoffSec = 10;
        if (pdhNoInstanceActive)
        {
            pdhNoInstanceActive = false;
            StripLog("DISK_PDH_RECOVERED:drive=" + monitoredDrive);
        }
        double r = Math.Max(0.0, valR.doubleValue);
        double w = Math.Max(0.0, valW.doubleValue);
        WriteStdoutLine(string.Format(CultureInfo.InvariantCulture, "DISK_SPEED:{0}|{1:F0}|{2:F0}", monitoredDrive, r, w));
    }

    static volatile bool tabsScanRequested = false;
    static volatile bool procsEnabled = false;
    static volatile bool procsKick = false;
    static volatile bool procsResetRequested = false;
    static volatile bool diskEnabled = false;
    static volatile int diskPollTicks = 4; // 4=1000ms (flyout), 8=2000ms (strip only)
    static volatile string pendingDisk = null;
    static uint lastDriveMask = 0;
    static readonly string[] runKeyTargetNames = new string[] { "KongDak", "PulseDock", "wStat", "wStats", "electron.app.PulseDock", "electron.app.KongDak" };

    static bool ValidateElevatedSetupPayload(string payload, string tempDirOverride, out long hwndVal, out string resolvedPath, out string reason)
    {
        hwndVal = 0;
        resolvedPath = "";
        reason = "invalid";

        if (string.IsNullOrEmpty(payload))
        {
            reason = "empty";
            return false;
        }
        foreach (char c in payload)
        {
            if (c < 0x20 || c == '"' || c == '<' || c == '>' || c == '*' || c == '?' || c == '/')
            {
                reason = "disallowed_char";
                return false;
            }
        }
        string[] parts = payload.Split('|');
        if (parts.Length != 2)
        {
            reason = "bad_field_count";
            return false;
        }
        string hwndPart = parts[0];
        if (hwndPart.Length == 0 || hwndPart.Trim() != hwndPart || !long.TryParse(hwndPart, NumberStyles.Integer, CultureInfo.InvariantCulture, out hwndVal) || hwndVal < 0)
        {
            reason = "bad_hwnd";
            return false;
        }
        string rawPath = parts[1];
        if (rawPath.Length == 0 || rawPath.Trim() != rawPath)
        {
            reason = "bad_path";
            return false;
        }
        if (rawPath.StartsWith(@"\\", StringComparison.Ordinal) || rawPath.Contains(".."))
        {
            reason = "bad_path_prefix_or_traversal";
            return false;
        }
        if (rawPath.Length < 4 || !char.IsLetter(rawPath[0]) || rawPath[1] != ':' || rawPath[2] != '\\')
        {
            reason = "not_rooted";
            return false;
        }
        if (rawPath.IndexOf(':', 2) >= 0)
        {
            reason = "ads_disallowed";
            return false;
        }
        string fullPath;
        string tempRoot;
        try
        {
            fullPath = Path.GetFullPath(rawPath);
            tempRoot = Path.GetFullPath(string.IsNullOrEmpty(tempDirOverride) ? Path.GetTempPath() : tempDirOverride).TrimEnd('\\');
        }
        catch
        {
            reason = "path_parse_error";
            return false;
        }
        if (!string.Equals(rawPath, fullPath, StringComparison.OrdinalIgnoreCase))
        {
            reason = "non_canonical_path";
            return false;
        }
        string parentDir = (Path.GetDirectoryName(fullPath) ?? "").TrimEnd('\\');
        if (!string.Equals(parentDir, tempRoot, StringComparison.OrdinalIgnoreCase))
        {
            reason = "not_in_temp";
            return false;
        }
        string fileName = Path.GetFileName(fullPath);
        const string prefix = "KongDak-Setup-";
        const string suffix = ".exe";
        if (fileName.Length <= prefix.Length + suffix.Length ||
            !fileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !fileName.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
        {
            reason = "disallowed_name";
            return false;
        }
        string mid = fileName.Substring(prefix.Length, fileName.Length - prefix.Length - suffix.Length);
        foreach (char c in mid)
        {
            bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
            if (!ok)
            {
                reason = "disallowed_name_char";
                return false;
            }
        }
        resolvedPath = fullPath;
        reason = "ok";
        return true;
    }

    static void RunElevatedUpdateSetup(string payload)
    {
        long hwndVal;
        string fullPath;
        string reason;
        if (!ValidateElevatedSetupPayload(payload, null, out hwndVal, out fullPath, out reason))
        {
            WriteStdoutLine("UPDATE_SETUP_RESULT:rejected|" + reason);
            return;
        }
        try
        {
            if (!File.Exists(fullPath))
            {
                WriteStdoutLine("UPDATE_SETUP_RESULT:error|2");
                return;
            }
            FileAttributes attrs = File.GetAttributes(fullPath);
            if ((attrs & FileAttributes.Directory) != 0 || (attrs & FileAttributes.ReparsePoint) != 0)
            {
                WriteStdoutLine("UPDATE_SETUP_RESULT:rejected|reparse_or_dir");
                return;
            }
        }
        catch
        {
            WriteStdoutLine("UPDATE_SETUP_RESULT:error|5");
            return;
        }
        if (Interlocked.CompareExchange(ref updateSetupInFlight, 1, 0) != 0)
        {
            WriteStdoutLine("UPDATE_SETUP_RESULT:error|170");
            return;
        }
        Thread staThread = new Thread(delegate ()
        {
            try
            {
                IntPtr owner = IntPtr.Zero;
                if (hwndVal > 0)
                {
                    IntPtr candidate = new IntPtr(hwndVal);
                    try { if (IsWindow(candidate)) owner = candidate; } catch { }
                }
                SHELLEXECUTEINFO sei = new SHELLEXECUTEINFO();
                sei.cbSize = Marshal.SizeOf(typeof(SHELLEXECUTEINFO));
                sei.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
                sei.hwnd = owner;
                sei.lpVerb = "runas";
                sei.lpFile = fullPath;
                sei.lpParameters = FIXED_UPDATE_SETUP_ARGS;
                sei.lpDirectory = Path.GetDirectoryName(fullPath);
                sei.nShow = SW_SHOWNORMAL;

                bool ok = ShellExecuteExW(ref sei);
                if (ok)
                {
                    if (sei.hProcess != IntPtr.Zero)
                    {
                        try { CloseHandle(sei.hProcess); } catch { }
                    }
                    WriteStdoutLine("UPDATE_SETUP_RESULT:ok|0");
                }
                else
                {
                    int err = Marshal.GetLastWin32Error();
                    if (err == ERROR_CANCELLED_WIN32)
                    {
                        WriteStdoutLine("UPDATE_SETUP_RESULT:cancelled|1223");
                    }
                    else
                    {
                        WriteStdoutLine("UPDATE_SETUP_RESULT:error|" + err.ToString(CultureInfo.InvariantCulture));
                    }
                }
            }
            catch
            {
                WriteStdoutLine("UPDATE_SETUP_RESULT:error|-1");
            }
            finally
            {
                Interlocked.Exchange(ref updateSetupInFlight, 0);
            }
        });
        staThread.IsBackground = true;
        staThread.SetApartmentState(ApartmentState.STA);
        staThread.Start();
    }

    static int RunUpdateValidateSelfTest()
    {
        string tmp = Path.GetTempPath().TrimEnd('\\');
        string[] tests = new string[]
        {
            // label | payload | expectedOk
            "valid|" + "12345|" + tmp + "\\KongDak-Setup-1.2.6.exe|1",
            "valid_hwnd0|" + "0|" + tmp + "\\KongDak-Setup-1.2.6-beta.1.exe|1",
            "reject_empty||0",
            "reject_extra_arg|" + "123|" + tmp + "\\KongDak-Setup-1.2.6.exe|--evil|0",
            "reject_space_arg|" + "123|" + tmp + "\\KongDak-Setup-1.2.6.exe /C calc|0",
            "reject_quote|" + "123|\"" + tmp + "\\KongDak-Setup-1.2.6.exe\"|0",
            "reject_relative|" + "123|KongDak-Setup-1.2.6.exe|0",
            "reject_traversal|" + "123|" + tmp + "\\..\\KongDak-Setup-1.2.6.exe|0",
            "reject_subdir|" + "123|" + tmp + "\\sub\\KongDak-Setup-1.2.6.exe|0",
            "reject_other_dir|" + "123|C:\\Windows\\System32\\KongDak-Setup-1.2.6.exe|0",
            "reject_unc|" + "123|\\\\server\\share\\KongDak-Setup-1.2.6.exe|0",
            "reject_wrong_name|" + "123|" + tmp + "\\cmd.exe|0",
            "reject_portable_name|" + "123|" + tmp + "\\KongDak-Portable-1.2.6.exe|0",
            "reject_non_exe|" + "123|" + tmp + "\\KongDak-Setup-1.2.6.bat|0",
            "reject_ads|" + "123|" + tmp + "\\KongDak-Setup-1.2.6.exe:stream|0",
            "reject_slash|" + "123|" + tmp.Replace('\\', '/') + "/KongDak-Setup-1.2.6.exe|0",
            "reject_bad_hwnd|" + "abc|" + tmp + "\\KongDak-Setup-1.2.6.exe|0",
            "reject_neg_hwnd|" + "-1|" + tmp + "\\KongDak-Setup-1.2.6.exe|0"
        };
        int passed = 0;
        foreach (string t in tests)
        {
            int p1 = t.IndexOf('|');
            int lastP = t.LastIndexOf('|');
            string label = t.Substring(0, p1);
            string payload = t.Substring(p1 + 1, lastP - p1 - 1);
            bool expOk = t.Substring(lastP + 1) == "1";
            long hw;
            string rp;
            string reason;
            bool actualOk = ValidateElevatedSetupPayload(payload, tmp, out hw, out rp, out reason);
            if (actualOk != expOk)
            {
                Console.WriteLine("FAIL " + label + " actual=" + actualOk + " reason=" + reason);
                return 1;
            }
            Console.WriteLine("PASS " + label + " (" + reason + ")");
            passed++;
        }
        Console.WriteLine("UPDATE_VALIDATE_TESTS: PASS (" + passed + "/" + tests.Length + ")");
        return 0;
    }

    static string ParseRunKeyExecutablePath(string rawVal)
    {
        string s = (rawVal ?? "").Trim();
        if (s.Length == 0) return "";
        if (s.StartsWith("\""))
        {
            int endQuote = s.IndexOf('"', 1);
            return (endQuote > 1 ? s.Substring(1, endQuote - 1) : s.Substring(1)).Trim();
        }
        int exeIdx = s.ToLowerInvariant().IndexOf(".exe");
        if (exeIdx >= 0)
        {
            return s.Substring(0, exeIdx + 4).Trim();
        }
        string[] parts = s.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 ? parts[0].Trim() : "";
    }

    static void ReadRunKeyExeVersionInfo(string rawVal, out string ver, out string prod)
    {
        ver = "";
        prod = "";
        try
        {
            string exePath = ParseRunKeyExecutablePath(rawVal);
            if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return;
            FileVersionInfo fvi = FileVersionInfo.GetVersionInfo(exePath);
            if (fvi == null) return;
            string rawVer = !string.IsNullOrEmpty(fvi.FileVersion) ? fvi.FileVersion : (fvi.ProductVersion ?? "");
            string rawProd = fvi.ProductName ?? "";
            ver = rawVer.Replace("|", " ").Replace("\r", "").Replace("\n", "").Trim();
            prod = rawProd.Replace("|", " ").Replace("\r", "").Replace("\n", "").Trim();
        }
        catch
        {
            ver = "";
            prod = "";
        }
    }

    static void CleanRunRegistryKeys(bool keepElectronEntry)
    {
        try
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
            {
                if (key == null) return;
                string[] names = key.GetValueNames();
                foreach (string name in names)
                {
                    bool isTarget = false;
                    for (int i = 0; i < runKeyTargetNames.Length; i++)
                    {
                        if (string.Equals(name, runKeyTargetNames[i], StringComparison.OrdinalIgnoreCase))
                        {
                            isTarget = true;
                            break;
                        }
                    }
                    if (!isTarget) continue;
                    if (keepElectronEntry && (
                        string.Equals(name, "electron.app.PulseDock", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(name, "electron.app.KongDak", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(name, "KongDak", StringComparison.OrdinalIgnoreCase)))
                    {
                        continue;
                    }
                    try { key.DeleteValue(name, false); } catch { }
                }
            }
        }
        catch { }
    }

    static bool IsPhysicalDiskVolume(char letter)
    {
        IntPtr hVol = IntPtr.Zero;
        try
        {
            string volPath = @"\\.\" + letter + ":";
            hVol = CreateFileW(volPath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
            if (hVol == IntPtr.Zero || hVol.ToInt64() == -1L) return false;
            STORAGE_DEVICE_NUMBER sdn;
            uint bytesRet = 0;
            bool ok = DeviceIoControl(hVol, IOCTL_STORAGE_GET_DEVICE_NUMBER,
                IntPtr.Zero, 0, out sdn, (uint)Marshal.SizeOf(typeof(STORAGE_DEVICE_NUMBER)), out bytesRet, IntPtr.Zero);
            // Real fixed/removable disks report FILE_DEVICE_DISK (7) with a valid partition;
            // cloud virtual filesystems (e.g. Google Drive) report FILE_DEVICE_FILE_SYSTEM (8) or fail IOCTL.
            return ok && sdn.DeviceType == FILE_DEVICE_DISK && sdn.PartitionNumber != 0xFFFFFFFFu;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (hVol != IntPtr.Zero && hVol.ToInt64() != -1L)
            {
                try { CloseHandle(hVol); } catch { }
            }
        }
    }

    static readonly string[] cachedDriveEntries = new string[26];
    static readonly object excludedDrivesLock = new object();
    static HashSet<char> excludedDriveLetters = new HashSet<char>();
    static readonly object diskKindLock = new object();
    static readonly string[] diskKindCache = new string[26];
    static readonly int[] diskKindEpoch = new int[26];
    static readonly bool[] diskKindInFlight = new bool[26];
    static readonly Dictionary<char, string> testDiskKindOverrides = new Dictionary<char, string>();
    static readonly Dictionary<char, int> testDiskKindDelays = new Dictionary<char, int>();

    static void UpdateExcludedDriveLetters(string raw)
    {
        HashSet<char> next = new HashSet<char>();
        if (!string.IsNullOrEmpty(raw))
        {
            foreach (string part in raw.Split(new char[] { ',', '|', ';' }, StringSplitOptions.RemoveEmptyEntries))
            {
                string t = part.Trim().ToUpperInvariant();
                if (t.Length > 0 && t[0] >= 'A' && t[0] <= 'Z')
                {
                    next.Add(t[0]);
                }
            }
        }
        lock (excludedDrivesLock)
        {
            excludedDriveLetters = next;
        }
        lock (diskKindLock)
        {
            foreach (char ch in next)
            {
                int idx = ch - 'A';
                if (idx >= 0 && idx < 26)
                {
                    diskKindCache[idx] = null;
                    diskKindEpoch[idx]++;
                }
            }
        }
    }

    static bool IsDriveExcludedLetter(char letter)
    {
        char up = char.ToUpperInvariant(letter);
        lock (excludedDrivesLock)
        {
            return excludedDriveLetters.Contains(up);
        }
    }

    static char NormalizeDriveLetterChar(string mount)
    {
        if (string.IsNullOrEmpty(mount)) return 'C';
        string t = mount.Trim().ToUpperInvariant();
        if (t.Length > 0 && t[0] >= 'A' && t[0] <= 'Z') return t[0];
        return 'C';
    }

    static void InvalidateDiskKindLetter(char letter)
    {
        char up = char.ToUpperInvariant(letter);
        if (up < 'A' || up > 'Z') return;
        int idx = up - 'A';
        lock (diskKindLock)
        {
            diskKindCache[idx] = null;
            diskKindEpoch[idx]++;
        }
    }

    static void InvalidateDiskKindByMask(uint unitMask, bool onlyRemovableOrUnknownWhenZero)
    {
        lock (diskKindLock)
        {
            for (int i = 0; i < 26; i++)
            {
                bool hit = (unitMask != 0)
                    ? ((unitMask & (1u << i)) != 0)
                    : (!onlyRemovableOrUnknownWhenZero || cachedDriveEntries[i] == null || cachedDriveEntries[i].EndsWith(":2", StringComparison.Ordinal));
                if (hit)
                {
                    diskKindCache[i] = null;
                    diskKindEpoch[i]++;
                }
            }
        }
    }

    static string GetDiskKindBadgeCached(string mount)
    {
        char up = NormalizeDriveLetterChar(mount);
        if (IsDriveExcludedLetter(up)) return "D";
        lock (diskKindLock)
        {
            return diskKindCache[up - 'A'] ?? "D";
        }
    }

    static string QueryDriveSeekPenaltyBadge(char letter)
    {
        char up = char.ToUpperInvariant(letter);
        if (up < 'A' || up > 'Z') return "D";
        if (IsDriveExcludedLetter(up)) return "D";

        if (stripTestEnabled)
        {
            string ovKind = null;
            int ovDelay = 0;
            lock (diskKindLock)
            {
                testDiskKindOverrides.TryGetValue(up, out ovKind);
                testDiskKindDelays.TryGetValue(up, out ovDelay);
            }
            if (ovDelay > 0)
            {
                Thread.Sleep(ovDelay);
            }
            if (!string.IsNullOrEmpty(ovKind))
            {
                if (string.Equals(ovKind, "FAIL", StringComparison.OrdinalIgnoreCase)) return "D";
                return (ovKind == "S" || ovKind == "H" || ovKind == "D") ? ovKind : "D";
            }
        }

        IntPtr hVol = IntPtr.Zero;
        try
        {
            string volPath = @"\\.\" + up + ":";
            hVol = CreateFileW(volPath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
            if (hVol == IntPtr.Zero || hVol.ToInt64() == -1L) return "D";

            STORAGE_PROPERTY_QUERY query = new STORAGE_PROPERTY_QUERY
            {
                PropertyId = StorageDeviceSeekPenaltyProperty,
                QueryType = PropertyStandardQuery,
                AdditionalParameters = 0
            };
            DEVICE_SEEK_PENALTY_DESCRIPTOR desc;
            uint bytesRet = 0;
            bool ok = DeviceIoControl(
                hVol,
                IOCTL_STORAGE_QUERY_PROPERTY,
                ref query,
                (uint)Marshal.SizeOf(typeof(STORAGE_PROPERTY_QUERY)),
                out desc,
                (uint)Marshal.SizeOf(typeof(DEVICE_SEEK_PENALTY_DESCRIPTOR)),
                out bytesRet,
                IntPtr.Zero);
            if (!ok || bytesRet < 9 || desc.Size < 9)
            {
                return "D";
            }
            if (desc.IncursSeekPenalty == 0) return "S";
            if (desc.IncursSeekPenalty == 1) return "H";
            return "H";
        }
        catch
        {
            return "D";
        }
        finally
        {
            if (hVol != IntPtr.Zero && hVol.ToInt64() != -1L)
            {
                try { CloseHandle(hVol); } catch { }
            }
        }
    }

    static void EnsureDiskKindQueried(string mount, bool forceRequery)
    {
        char up = NormalizeDriveLetterChar(mount);
        if (up < 'A' || up > 'Z') return;
        if (IsDriveExcludedLetter(up)) return;
        int idx = up - 'A';
        int capturedEpoch;
        lock (diskKindLock)
        {
            if (forceRequery)
            {
                diskKindCache[idx] = null;
                diskKindEpoch[idx]++;
            }
            else if (diskKindCache[idx] != null)
            {
                return;
            }
            if (diskKindInFlight[idx]) return;
            diskKindInFlight[idx] = true;
            capturedEpoch = diskKindEpoch[idx];
        }

        ThreadPool.QueueUserWorkItem(delegate(object state)
        {
            string res = "D";
            try
            {
                res = QueryDriveSeekPenaltyBadge(up);
                if (stripTestEnabled || stripTraceEnabled)
                {
                    StripLog("DISK_KIND_QUERY:drive=" + up + "|res=" + res);
                }
            }
            catch
            {
                res = "D";
            }
            bool epochChangedWhileBusy = false;
            lock (diskKindLock)
            {
                if (diskKindEpoch[idx] == capturedEpoch && !IsDriveExcludedLetter(up))
                {
                    diskKindCache[idx] = res;
                }
                else
                {
                    epochChangedWhileBusy = true;
                }
                diskKindInFlight[idx] = false;
            }
            if (epochChangedWhileBusy)
            {
                StripDiskSnapshot curSnap = stripDiskSnap;
                if (curSnap != null && NormalizeDriveLetterChar(curSnap.Mount) == up && !IsDriveExcludedLetter(up))
                {
                    EnsureDiskKindQueried(up + ":", false);
                }
                return;
            }
            stripForceFullRedraw = true;
            if (stripEnabled && stripHostHwnd != IntPtr.Zero)
            {
                PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
            }
        });
    }

    static bool IsAllowedLocalFilesystem(string root)
    {
        try
        {
            uint serial, maxComp, flags;
            StringBuilder fsName = new StringBuilder(64);
            if (!GetVolumeInformationW(root, null, 0, out serial, out maxComp, out flags, fsName, fsName.Capacity))
            {
                return false;
            }
            string fs = fsName.ToString().Trim().ToUpperInvariant();
            return fs == "NTFS" || fs == "EXFAT" || fs == "FAT32" || fs == "REFS";
        }
        catch
        {
            return false;
        }
    }

    static void EmitDrivesIfChanged(bool force)
    {
        try
        {
            uint prevMask = lastDriveMask;
            uint mask = GetLogicalDrives();
            if (!force && mask == prevMask) return;
            lastDriveMask = mask;
            List<string> parts = new List<string>();
            for (int i = 2; i < 26; i++) // C(2) .. Z(25)
            {
                bool prevPresent = (prevMask & (1u << i)) != 0;
                bool nowPresent = (mask & (1u << i)) != 0;
                if (!nowPresent)
                {
                    cachedDriveEntries[i] = null;
                    if (prevPresent) InvalidateDiskKindLetter((char)('A' + i));
                    continue;
                }
                if (!prevPresent && prevMask != 0)
                {
                    InvalidateDiskKindLetter((char)('A' + i));
                }
                char letter = (char)('A' + i);
                if (IsDriveExcludedLetter(letter))
                {
                    cachedDriveEntries[i] = null;
                    InvalidateDiskKindLetter(letter);
                    continue;
                }
                string root = letter + ":\\";
                uint dtype = GetDriveTypeW(root);
                if (dtype == 2 || dtype == 3) // DRIVE_REMOVABLE / DRIVE_FIXED only (exclude Network=4, CDRom=5, Ram=6, Unknown=0)
                {
                    if (IsPhysicalDiskVolume(letter) && IsAllowedLocalFilesystem(root))
                    {
                        string tok = string.Format("{0}:{1}", letter, dtype);
                        cachedDriveEntries[i] = tok;
                        parts.Add(tok);
                    }
                    else
                    {
                        cachedDriveEntries[i] = null;
                    }
                }
                else
                {
                    cachedDriveEntries[i] = null;
                }
            }
            WriteStdoutLine("DRIVES:" + string.Join("|", parts.ToArray()));
            StripDiskSnapshot curSnap = stripDiskSnap;
            string activeMount = (curSnap != null && !string.IsNullOrEmpty(curSnap.Mount)) ? curSnap.Mount : monitoredDrive;
            if (!string.IsNullOrEmpty(activeMount))
            {
                EnsureDiskKindQueried(activeMount, false);
            }
        }
        catch { }
    }

    // NVML GPU state
    static bool nvmlLoaded = false;
    static IntPtr nvmlDeviceHandle = IntPtr.Zero;
    static string gpuModelName = "";
    static ulong gpuVramTotalMB = 0;

    static void InitNVML()
    {
        try
        {
            IntPtr hModule = LoadLibraryExW("nvml.dll", IntPtr.Zero, LOAD_LIBRARY_SEARCH_SYSTEM32);
            if (hModule == IntPtr.Zero)
            {
                string pf = Environment.GetEnvironmentVariable("ProgramW6432")
                            ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
                string p = Path.Combine(pf, @"NVIDIA Corporation\NVSMI\nvml.dll");
                if (File.Exists(p))
                {
                    hModule = LoadLibraryExW(p, IntPtr.Zero, LOAD_WITH_ALTERED_SEARCH_PATH);
                }
            }
            if (hModule == IntPtr.Zero)
            {
                nvmlLoaded = false;
                return;
            }

            int r = nvmlInit();
            if (r == 0)
            {
                uint count = 0;
                if (nvmlDeviceGetCount(out count) != 0 || count == 0)
                {
                    nvmlLoaded = false;
                    return;
                }
                if (nvmlDeviceGetHandleByIndex(0, out nvmlDeviceHandle) != 0 || nvmlDeviceHandle == IntPtr.Zero)
                {
                    nvmlDeviceHandle = IntPtr.Zero;
                    nvmlLoaded = false;
                    return;
                }
                StringBuilder sb = new StringBuilder(64);
                string rawName = "NVIDIA GPU";
                if (nvmlDeviceGetName(nvmlDeviceHandle, sb, 64) == 0 && sb.Length > 0)
                {
                    rawName = sb.ToString();
                }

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
                WriteStdoutLine(string.Format("GPU_STATIC:{0}|{1}", gpuModelName, gpuVramTotalMB));
            }
        }
        catch
        {
            nvmlLoaded = false;
        }
    }

    [DllImport("psapi.dll", SetLastError = true)]
    public static extern bool GetPerformanceInfo(out PERFORMANCE_INFORMATION pPerformanceInformation, uint cb);

    [StructLayout(LayoutKind.Sequential)]
    public struct PERFORMANCE_INFORMATION
    {
        public uint cb;
        public UIntPtr CommitTotal;
        public UIntPtr CommitLimit;
        public UIntPtr CommitPeak;
        public UIntPtr PhysicalTotal;
        public UIntPtr PhysicalAvailable;
        public UIntPtr SystemCache;
        public UIntPtr KernelTotal;
        public UIntPtr KernelPaged;
        public UIntPtr KernelNonpaged;
        public UIntPtr PageSize;
        public uint HandleCount;
        public uint ProcessCount;
        public uint ThreadCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESSOR_POWER_INFORMATION
    {
        public uint Number;
        public uint MaxMhz;
        public uint CurrentMhz;
        public uint MhzLimit;
        public uint MaxIdleState;
        public uint CurrentIdleState;
    }

    [DllImport("powrprof.dll", SetLastError = false)]
    static extern int CallNtPowerInformation(int InformationLevel, IntPtr InputBuffer, uint InputBufferLength, IntPtr OutputBuffer, uint OutputBufferLength);

    [DllImport("user32.dll")]
    static extern IntPtr GetParent(IntPtr hWnd);

    static IntPtr cpuPdhQuery = IntPtr.Zero;
    static IntPtr cpuPdhPerfCounter = IntPtr.Zero;
    static bool cpuPdhInitTried = false;
    static bool cpuPdhPrimed = false;
    static int baseCpuMhz = 0;
    static int lastEmittedCpuMhz = -1;

    static void InitCpuClockReaders()
    {
        if (cpuPdhInitTried) return;
        cpuPdhInitTried = true;
        try
        {
            int sz = Marshal.SizeOf(typeof(PROCESSOR_POWER_INFORMATION));
            int n = Math.Max(1, Environment.ProcessorCount);
            IntPtr buf = Marshal.AllocHGlobal(sz * n);
            try
            {
                if (CallNtPowerInformation(11, IntPtr.Zero, 0, buf, (uint)(sz * n)) == 0)
                {
                    PROCESSOR_POWER_INFORMATION info = (PROCESSOR_POWER_INFORMATION)Marshal.PtrToStructure(buf, typeof(PROCESSOR_POWER_INFORMATION));
                    if (info.MaxMhz > 0) baseCpuMhz = (int)info.MaxMhz;
                }
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        catch { }

        try
        {
            uint rc = PdhOpenQuery(null, IntPtr.Zero, out cpuPdhQuery);
            if (rc == 0 && cpuPdhQuery != IntPtr.Zero)
            {
                rc = PdhAddEnglishCounterW(cpuPdhQuery, @"\Processor Information(_Total)\% Processor Performance", IntPtr.Zero, out cpuPdhPerfCounter);
                if (rc == 0 && cpuPdhPerfCounter != IntPtr.Zero)
                {
                    PdhCollectQueryData(cpuPdhQuery);
                    cpuPdhPrimed = true;
                }
            }
        }
        catch { }
    }

    static void ReadCpuClockMhz()
    {
        try
        {
            InitCpuClockReaders();
            int mhz = 0;
            if (cpuPdhPrimed && cpuPdhQuery != IntPtr.Zero && cpuPdhPerfCounter != IntPtr.Zero && baseCpuMhz > 0)
            {
                if (PdhCollectQueryData(cpuPdhQuery) == 0)
                {
                    uint cType;
                    PDH_FMT_COUNTERVALUE val;
                    if (PdhGetFormattedCounterValue(cpuPdhPerfCounter, PDH_FMT_DOUBLE, out cType, out val) == 0 && val.doubleValue > 1.0)
                    {
                        mhz = (int)Math.Round(baseCpuMhz * (val.doubleValue / 100.0));
                    }
                }
            }
            if (mhz <= 0)
            {
                int sz = Marshal.SizeOf(typeof(PROCESSOR_POWER_INFORMATION));
                int n = Math.Max(1, Environment.ProcessorCount);
                IntPtr buf = Marshal.AllocHGlobal(sz * n);
                try
                {
                    if (CallNtPowerInformation(11, IntPtr.Zero, 0, buf, (uint)(sz * n)) == 0)
                    {
                        PROCESSOR_POWER_INFORMATION info = (PROCESSOR_POWER_INFORMATION)Marshal.PtrToStructure(buf, typeof(PROCESSOR_POWER_INFORMATION));
                        mhz = (int)(info.CurrentMhz > 0 ? info.CurrentMhz : info.MaxMhz);
                    }
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
            if (mhz > 0 && (lastEmittedCpuMhz < 0 || Math.Abs(mhz - lastEmittedCpuMhz) >= 15))
            {
                lastEmittedCpuMhz = mhz;
                WriteStdoutLine("CPU_MHZ:" + mhz.ToString(CultureInfo.InvariantCulture));
            }
        }
        catch { }
    }

    static long lastNonPagedPoolMB = -1;

    static void ReadNonPagedPool()
    {
        try
        {
            PERFORMANCE_INFORMATION pi = new PERFORMANCE_INFORMATION();
            pi.cb = (uint)Marshal.SizeOf(typeof(PERFORMANCE_INFORMATION));
            if (GetPerformanceInfo(out pi, pi.cb))
            {
                ulong nppBytes = pi.KernelNonpaged.ToUInt64() * pi.PageSize.ToUInt64();
                long nppMB = (long)(nppBytes / (1024UL * 1024UL));
                if (nppMB != lastNonPagedPoolMB)
                {
                    lastNonPagedPoolMB = nppMB;
                    WriteStdoutLine("NPP_MB:" + nppMB.ToString(CultureInfo.InvariantCulture));
                }
            }
        }
        catch { }
    }

    // AMD ADL GPU temperature state (dynamic LoadLibrary, zero external process/driver)
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate IntPtr AdlMallocDelegate(int size);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Main_Control_Create_Delegate(AdlMallocDelegate callback, int enumConnectedAdapters, out IntPtr context);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Main_Control_Destroy_Delegate(IntPtr context);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Adapter_NumberOfAdapters_Get_Delegate(IntPtr context, out int numAdapters);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Adapter_AdapterInfo_Get_Delegate(IntPtr context, IntPtr info, int inputSize);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Adapter_Active_Get_Delegate(IntPtr context, int adapterIndex, out int status);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_OverdriveN_Temperature_Get_Delegate(IntPtr context, int adapterIndex, int tempType, out int temperature);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Overdrive5_Temperature_Get_Delegate(IntPtr context, int adapterIndex, int thermalControllerIndex, ref ADLTemperature temp);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_OverdriveN_FanControl_Get_Delegate(IntPtr context, int adapterIndex, out ADLODNFanControl lpOdFanControl);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_Overdrive5_FanSpeed_Get_Delegate(IntPtr context, int adapterIndex, int thermalControllerIndex, ref ADLFanSpeedValue lpFanSpeedValue);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL2_New_QueryPMLogData_Get_Delegate(IntPtr context, int adapterIndex, IntPtr dataOutput);

    // ADLPMLogDataOutput = int size + ADLSingleSensorData{int supported; int value;}[256] = 2052 bytes
    const int ADL_PMLOG_SIZE = 4 + 256 * 8;
    const int PMLOG_TEMPERATURE_EDGE = 8;
    const int PMLOG_FAN_PERCENTAGE = 15;
    const int PMLOG_TEMPERATURE_GFX = 28;
    const int KMTQAITYPE_ADAPTERPERFDATA = 62;

    static int PickPmLogSensor(IntPtr buf, int id, int min, int max)
    {
        if (buf == IntPtr.Zero || id < 0 || id >= 256) return -1;
        int off = 4 + id * 8;
        if (Marshal.ReadInt32(buf, off) == 0) return -1;
        int v = Marshal.ReadInt32(buf, off + 4);
        return (v >= min && v <= max) ? v : -1;
    }

    static void ParsePmLogTempAndFan(IntPtr buf, out int tempC, out int fanPct)
    {
        tempC = PickPmLogSensor(buf, PMLOG_TEMPERATURE_EDGE, 1, 150);
        if (tempC < 0) tempC = PickPmLogSensor(buf, PMLOG_TEMPERATURE_GFX, 1, 150);
        fanPct = PickPmLogSensor(buf, PMLOG_FAN_PERCENTAGE, 0, 100);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    struct ADLAdapterInfo
    {
        public int iSize;
        public int iAdapterIndex;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strUDID;
        public int iBusNumber;
        public int iDeviceNumber;
        public int iFunctionNumber;
        public int iVendorID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strAdapterName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strDisplayName;
        public int iPresent;
        public int iExist;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strDriverPath;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strDriverPathExt;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
        public string strPNPString;
        public int iOSDisplayIndex;
    }

    static readonly int ADL_ADAPTER_INFO_SIZE = Marshal.SizeOf(typeof(ADLAdapterInfo));
    static readonly int ADL_OFFSET_ADAPTER_INDEX = Marshal.OffsetOf(typeof(ADLAdapterInfo), "iAdapterIndex").ToInt32();
    static readonly int ADL_OFFSET_VENDOR_ID = Marshal.OffsetOf(typeof(ADLAdapterInfo), "iVendorID").ToInt32();
    delegate bool AdlActiveCheckDelegate(int adapterIndex);

    static int SelectAmdAdapterFromBuffer(IntPtr buf, int numAdapters, AdlActiveCheckDelegate isActiveFn)
    {
        if (buf == IntPtr.Zero || numAdapters <= 0) return -1;
        if (ADL_ADAPTER_INFO_SIZE != 1572 || ADL_OFFSET_ADAPTER_INDEX != 4 || ADL_OFFSET_VENDOR_ID != 276)
        {
            WriteStdoutLine(string.Format("ADL_INIT:stage=layout_assert|code=-1|size={0}|offIdx={1}|offVid={2}",
                ADL_ADAPTER_INFO_SIZE, ADL_OFFSET_ADAPTER_INDEX, ADL_OFFSET_VENDOR_ID));
            return -1;
        }
        int stride = ADL_ADAPTER_INFO_SIZE;
        int offIdx = ADL_OFFSET_ADAPTER_INDEX;
        int offVid = ADL_OFFSET_VENDOR_ID;
        for (int i = 0; i < numAdapters; i++)
        {
            IntPtr itemPtr = new IntPtr(buf.ToInt64() + (long)i * stride);
            int idx = Marshal.ReadInt32(itemPtr, offIdx);
            int vendorId = Marshal.ReadInt32(itemPtr, offVid);
            if (vendorId != 1002 && vendorId != 0x1002) continue;
            if (isActiveFn != null && !isActiveFn(idx)) continue;
            return idx;
        }
        return -1;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ADLTemperature
    {
        public int iSize;
        public int iTemperature;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ADLODNFanControl
    {
        public int iMode;
        public int iFanControlMode;
        public int iCurrentFanSpeedMode;
        public int iCurrentFanSpeed;
        public int iTargetFanSpeed;
        public int iTargetTemperature;
        public int iMinPerformanceClock;
        public int iMinFanLimit;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ADLFanSpeedValue
    {
        public int iSize;
        public int iSpeedType;
        public int iFanSpeed;
        public int iFlags;
    }

    static readonly AdlMallocDelegate adlMallocCallback = delegate(int size)
    {
        return Marshal.AllocHGlobal(size);
    };
    static IntPtr adlModule = IntPtr.Zero;
    static IntPtr adlContext = IntPtr.Zero;
    static int adlAdapterIndex = -1;
    static bool adlLoaded = false;
    static ADL2_OverdriveN_Temperature_Get_Delegate adl2OdNTempGet = null;
    static ADL2_Overdrive5_Temperature_Get_Delegate adl2Od5TempGet = null;
    static ADL2_OverdriveN_FanControl_Get_Delegate adl2OdNFanGet = null;
    static ADL2_Overdrive5_FanSpeed_Get_Delegate adl2Od5FanGet = null;
    static ADL2_New_QueryPMLogData_Get_Delegate adl2PmLogGet = null;
    static IntPtr adlPmLogBuf = IntPtr.Zero;
    static readonly byte[] adlPmLogZeros = new byte[ADL_PMLOG_SIZE];
    static string lastGpuTempSrcLogged = null;

    // ADL1 fallback delegates (without context)
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Main_Control_Create_Delegate(AdlMallocDelegate callback, int enumConnectedAdapters);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Adapter_NumberOfAdapters_Get_Delegate(out int numAdapters);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Adapter_AdapterInfo_Get_Delegate(IntPtr info, int inputSize);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Adapter_Active_Get_Delegate(int adapterIndex, out int status);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Overdrive5_Temperature_Get_Delegate(int adapterIndex, int thermalControllerIndex, ref ADLTemperature temp);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int ADL_Overdrive5_FanSpeed_Get_Delegate(int adapterIndex, int thermalControllerIndex, ref ADLFanSpeedValue lpFanSpeedValue);
    static bool adlIsV1 = false;
    static ADL_Overdrive5_Temperature_Get_Delegate adl1Od5TempGet = null;
    static ADL_Overdrive5_FanSpeed_Get_Delegate adl1Od5FanGet = null;

    // DXGI + PDH fallback for AMD / Intel / non-NVML GPUs
    [DllImport("dxgi.dll")]
    static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr ppFactory);

    [DllImport("gdi32.dll")]
    static extern int D3DKMTOpenAdapterFromLuid(ref D3DKMT_OPENADAPTERFROMLUID pData);
    [DllImport("gdi32.dll")]
    static extern int D3DKMTQueryAdapterInfo(ref D3DKMT_QUERYADAPTERINFO pData);
    [DllImport("gdi32.dll")]
    static extern int D3DKMTCloseAdapter(ref D3DKMT_CLOSEADAPTER pData);

    [StructLayout(LayoutKind.Sequential)]
    struct DXGI_LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct D3DKMT_OPENADAPTERFROMLUID
    {
        public DXGI_LUID AdapterLuid;
        public uint hAdapter;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct D3DKMT_CLOSEADAPTER
    {
        public uint hAdapter;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct D3DKMT_QUERYADAPTERINFO
    {
        public uint hAdapter;
        public int Type;
        public IntPtr pData;
        public uint DataSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct D3DKMT_ADAPTER_PERFDATA
    {
        public uint PhysicalAdapterIndex;
        public ulong MemoryFrequency;
        public ulong MaxMemoryFrequency;
        public ulong MaxMemoryFrequencyOC;
        public ulong MemoryBandwidth;
        public ulong PCIEBandwidth;
        public uint FanRPM;
        public uint Power;
        public uint Temperature;
        public byte PowerStateOverride;
    }

    static uint d3dkmtAdapterHandle = 0;
    static IntPtr d3dkmtPerfDataBuf = IntPtr.Zero;
    static readonly int D3DKMT_PERFDATA_SIZE = Marshal.SizeOf(typeof(D3DKMT_ADAPTER_PERFDATA));
    static readonly byte[] d3dkmtPerfZeros = new byte[Marshal.SizeOf(typeof(D3DKMT_ADAPTER_PERFDATA))];

    static void InitD3DKMT(DXGI_LUID luid)
    {
        try
        {
            D3DKMT_OPENADAPTERFROMLUID openArg = new D3DKMT_OPENADAPTERFROMLUID();
            openArg.AdapterLuid = luid;
            openArg.hAdapter = 0;
            if (D3DKMTOpenAdapterFromLuid(ref openArg) == 0 && openArg.hAdapter != 0)
            {
                d3dkmtAdapterHandle = openArg.hAdapter;
            }
        }
        catch { d3dkmtAdapterHandle = 0; }
    }

    static void CleanupGpuHandles()
    {
        try
        {
            if (d3dkmtAdapterHandle != 0)
            {
                D3DKMT_CLOSEADAPTER cls = new D3DKMT_CLOSEADAPTER();
                cls.hAdapter = d3dkmtAdapterHandle;
                d3dkmtAdapterHandle = 0;
                D3DKMTCloseAdapter(ref cls);
            }
        }
        catch { d3dkmtAdapterHandle = 0; }
        if (d3dkmtPerfDataBuf != IntPtr.Zero)
        {
            try { Marshal.FreeHGlobal(d3dkmtPerfDataBuf); } catch { }
            d3dkmtPerfDataBuf = IntPtr.Zero;
        }
        if (adlPmLogBuf != IntPtr.Zero)
        {
            try { Marshal.FreeHGlobal(adlPmLogBuf); } catch { }
            adlPmLogBuf = IntPtr.Zero;
        }
    }

    static int ReadD3DKMTGpuTemp(out int statusCode)
    {
        statusCode = -999;
        if (d3dkmtAdapterHandle == 0) return -1;
        try
        {
            if (d3dkmtPerfDataBuf == IntPtr.Zero)
            {
                d3dkmtPerfDataBuf = Marshal.AllocHGlobal(D3DKMT_PERFDATA_SIZE);
            }
            Marshal.Copy(d3dkmtPerfZeros, 0, d3dkmtPerfDataBuf, D3DKMT_PERFDATA_SIZE);
            D3DKMT_QUERYADAPTERINFO q = new D3DKMT_QUERYADAPTERINFO();
            q.hAdapter = d3dkmtAdapterHandle;
            q.Type = KMTQAITYPE_ADAPTERPERFDATA;
            q.pData = d3dkmtPerfDataBuf;
            q.DataSize = (uint)D3DKMT_PERFDATA_SIZE;
            int rc = D3DKMTQueryAdapterInfo(ref q);
            statusCode = rc;
            if (rc != 0) return -1;
            D3DKMT_ADAPTER_PERFDATA perf = (D3DKMT_ADAPTER_PERFDATA)Marshal.PtrToStructure(d3dkmtPerfDataBuf, typeof(D3DKMT_ADAPTER_PERFDATA));
            int deg = (int)(perf.Temperature / 10u);
            return (deg >= 1 && deg <= 150) ? deg : -1;
        }
        catch
        {
            statusCode = -2;
            return -1;
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DXGI_ADAPTER_DESC1
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string Description;
        public uint VendorId;
        public uint DeviceId;
        public uint SubSysId;
        public uint Revision;
        public UIntPtr DedicatedVideoMemory;
        public UIntPtr DedicatedSystemMemory;
        public UIntPtr SharedSystemMemory;
        public DXGI_LUID AdapterLuid;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct DXGI_QUERY_VIDEO_MEMORY_INFO
    {
        public ulong Budget;
        public ulong CurrentUsage;
        public ulong AvailableForReservation;
        public ulong CurrentReservation;
    }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate uint ComReleaseDelegate(IntPtr pThis);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int ComQueryInterfaceDelegate(IntPtr pThis, ref Guid riid, out IntPtr ppv);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int DxgiEnumAdapters1Delegate(IntPtr pFactory, uint adapter, out IntPtr ppAdapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int DxgiGetDesc1Delegate(IntPtr pAdapter, out DXGI_ADAPTER_DESC1 pDesc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int DxgiQueryVideoMemoryInfoDelegate(IntPtr pAdapter3, uint nodeIndex, uint memorySegmentGroup, out DXGI_QUERY_VIDEO_MEMORY_INFO pInfo);

    static bool dxgiLoaded = false;
    static bool dxgiIsIntegratedOnly = false;
    static IntPtr dxgiAdapter3Ptr = IntPtr.Zero;
    static string dxgiAdapterLuidTag = "";
    static IntPtr gpuPdhQuery = IntPtr.Zero;
    static IntPtr gpuPdhCounter = IntPtr.Zero;
    static IntPtr gpuMemPdhCounter = IntPtr.Zero;
    static bool gpuPdhPrimed = false;
    static readonly bool forceDxgiGpuTest = (Environment.GetEnvironmentVariable("PULSEDOCK_TEST_FORCE_DXGI_GPU") == "1");

    static void ReleaseComPtr(ref IntPtr ptr)
    {
        if (ptr != IntPtr.Zero)
        {
            try
            {
                IntPtr vtbl = Marshal.ReadIntPtr(ptr);
                var rel = (ComReleaseDelegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, 2 * IntPtr.Size), typeof(ComReleaseDelegate));
                rel(ptr);
            }
            catch { }
            ptr = IntPtr.Zero;
        }
    }

    static void InitDXGIAndGpuPdh()
    {
        try
        {
            Guid iidFactory1 = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
            Guid iidAdapter3 = new Guid("645967A4-1392-4310-A798-8053CE3E93FD");
            IntPtr factoryPtr = IntPtr.Zero;
            if (CreateDXGIFactory1(ref iidFactory1, out factoryPtr) != 0 || factoryPtr == IntPtr.Zero) return;

            IntPtr bestAdapter = IntPtr.Zero;
            DXGI_ADAPTER_DESC1 bestDesc = new DXGI_ADAPTER_DESC1();
            bool hasBest = false;
            ulong bestScore = 0;

            try
            {
                IntPtr fVtbl = Marshal.ReadIntPtr(factoryPtr);
                var enumFn = (DxgiEnumAdapters1Delegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(fVtbl, 12 * IntPtr.Size), typeof(DxgiEnumAdapters1Delegate));
                for (uint i = 0; i < 16; i++)
                {
                    IntPtr adPtr = IntPtr.Zero;
                    if (enumFn(factoryPtr, i, out adPtr) != 0 || adPtr == IntPtr.Zero) break;
                    DXGI_ADAPTER_DESC1 d;
                    IntPtr aVtbl = Marshal.ReadIntPtr(adPtr);
                    var descFn = (DxgiGetDesc1Delegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(aVtbl, 10 * IntPtr.Size), typeof(DxgiGetDesc1Delegate));
                    if (descFn(adPtr, out d) == 0)
                    {
                        bool isSoftware = ((d.Flags & 2u) != 0) || d.VendorId == 0x1414;
                        if (!isSoftware && !string.IsNullOrEmpty(d.Description))
                        {
                            ulong vram = d.DedicatedVideoMemory.ToUInt64();
                            ulong shared = d.SharedSystemMemory.ToUInt64();
                            // Prefer discrete / high dedicated VRAM GPU, fallback to iGPU shared memory
                            ulong score = (vram > 0) ? (vram + 1024UL * 1024UL * 1024UL * 1024UL) : shared;
                            if (!hasBest || score > bestScore)
                            {
                                ReleaseComPtr(ref bestAdapter);
                                bestAdapter = adPtr;
                                bestDesc = d;
                                bestScore = score;
                                hasBest = true;
                                continue;
                            }
                        }
                    }
                    ReleaseComPtr(ref adPtr);
                }
            }
            finally
            {
                ReleaseComPtr(ref factoryPtr);
            }

            if (hasBest && bestAdapter != IntPtr.Zero)
            {
                string rawName = (bestDesc.Description ?? "GPU").Trim();
                ulong totalVramBytes = bestDesc.DedicatedVideoMemory.ToUInt64();
                dxgiIsIntegratedOnly = (totalVramBytes == 0);
                if (dxgiIsIntegratedOnly)
                {
                    totalVramBytes = bestDesc.SharedSystemMemory.ToUInt64();
                }
                gpuVramTotalMB = totalVramBytes / (1024UL * 1024UL);
                if (gpuVramTotalMB >= 512)
                {
                    double gb = Math.Round(gpuVramTotalMB / 1024.0, 1);
                    string gbTxt = (Math.Abs(gb - Math.Round(gb)) < 0.05) ? Math.Round(gb).ToString(CultureInfo.InvariantCulture) : gb.ToString("0.0", CultureInfo.InvariantCulture);
                    gpuModelName = string.Format("{0} ({1} GB)", rawName, gbTxt);
                }
                else
                {
                    gpuModelName = rawName;
                }
                dxgiAdapterLuidTag = string.Format(CultureInfo.InvariantCulture, "luid_0x{0:X8}_0x{1:X8}", (uint)bestDesc.AdapterLuid.HighPart, bestDesc.AdapterLuid.LowPart);

                IntPtr aVtbl = Marshal.ReadIntPtr(bestAdapter);
                var qiFn = (ComQueryInterfaceDelegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(aVtbl, 0), typeof(ComQueryInterfaceDelegate));
                IntPtr p3 = IntPtr.Zero;
                if (qiFn(bestAdapter, ref iidAdapter3, out p3) == 0 && p3 != IntPtr.Zero)
                {
                    dxgiAdapter3Ptr = p3;
                }
                ReleaseComPtr(ref bestAdapter);
                dxgiLoaded = true;
                InitD3DKMT(bestDesc.AdapterLuid);
                WriteStdoutLine(string.Format("GPU_STATIC:{0}|{1}", gpuModelName, gpuVramTotalMB));
            }
        }
        catch
        {
            dxgiLoaded = false;
        }

        try
        {
            uint rc = PdhOpenQuery(null, IntPtr.Zero, out gpuPdhQuery);
            if (rc == 0 && gpuPdhQuery != IntPtr.Zero)
            {
                rc = PdhAddEnglishCounterW(gpuPdhQuery, @"\GPU Engine(*engtype_3D)\Utilization Percentage", IntPtr.Zero, out gpuPdhCounter);
                if (rc != 0 || gpuPdhCounter == IntPtr.Zero)
                {
                    rc = PdhAddEnglishCounterW(gpuPdhQuery, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out gpuPdhCounter);
                }
                string memCounterPath = dxgiIsIntegratedOnly
                    ? @"\GPU Adapter Memory(*)\Shared Usage"
                    : @"\GPU Adapter Memory(*)\Dedicated Usage";
                uint memRc = PdhAddEnglishCounterW(gpuPdhQuery, memCounterPath, IntPtr.Zero, out gpuMemPdhCounter);
                if ((memRc != 0 || gpuMemPdhCounter == IntPtr.Zero) && !dxgiIsIntegratedOnly)
                {
                    PdhAddEnglishCounterW(gpuPdhQuery, @"\GPU Adapter Memory(*)\Shared Usage", IntPtr.Zero, out gpuMemPdhCounter);
                }
                if ((rc == 0 && gpuPdhCounter != IntPtr.Zero) || gpuMemPdhCounter != IntPtr.Zero)
                {
                    if (PdhCollectQueryData(gpuPdhQuery) == 0) gpuPdhPrimed = true;
                }
            }
        }
        catch { }
    }

    static ulong ReadPdhGpuVramUsedMB()
    {
        if (gpuPdhQuery == IntPtr.Zero || gpuMemPdhCounter == IntPtr.Zero) return 0;
        try
        {
            if (gpuPdhCounter == IntPtr.Zero && PdhCollectQueryData(gpuPdhQuery) != 0) return 0;
            uint bufSize = 0, itemCount = 0;
            PdhGetFormattedCounterArrayW(gpuMemPdhCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, IntPtr.Zero);
            if (bufSize == 0 || itemCount == 0) return 0;

            IntPtr buf = Marshal.AllocHGlobal((int)bufSize);
            try
            {
                if (PdhGetFormattedCounterArrayW(gpuMemPdhCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, buf) != 0) return 0;

                int itemStride = Marshal.SizeOf(typeof(PDH_FMT_COUNTERVALUE_ITEM_W));
                double maxAll = 0.0, matchedVal = 0.0;
                bool matchedAdapter = false;
                for (uint i = 0; i < itemCount; i++)
                {
                    IntPtr ptr = new IntPtr(buf.ToInt64() + (long)i * itemStride);
                    PDH_FMT_COUNTERVALUE_ITEM_W item = (PDH_FMT_COUNTERVALUE_ITEM_W)Marshal.PtrToStructure(ptr, typeof(PDH_FMT_COUNTERVALUE_ITEM_W));
                    if (item.FmtValue.CStatus != PDH_CSTATUS_VALID_DATA && item.FmtValue.CStatus != PDH_CSTATUS_NEW_DATA) continue;
                    double v = item.FmtValue.doubleValue;
                    if (double.IsNaN(v) || double.IsInfinity(v) || v < 0) continue;
                    if (v > maxAll) maxAll = v;
                    if (!string.IsNullOrEmpty(dxgiAdapterLuidTag) && item.szName != IntPtr.Zero)
                    {
                        string iName = Marshal.PtrToStringUni(item.szName) ?? "";
                        if (iName.IndexOf(dxgiAdapterLuidTag, StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            matchedAdapter = true;
                            if (v > matchedVal) matchedVal = v;
                        }
                    }
                }
                double bytesUsed = matchedAdapter ? matchedVal : maxAll;
                return (ulong)(bytesUsed / (1024.0 * 1024.0));
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }
        }
        catch { return 0; }
    }

    static int ReadPdhGpuUsagePct()
    {
        if (gpuPdhQuery == IntPtr.Zero || gpuPdhCounter == IntPtr.Zero) return 0;
        try
        {
            if (PdhCollectQueryData(gpuPdhQuery) != 0) return 0;
            if (!gpuPdhPrimed) { gpuPdhPrimed = true; return 0; }

            uint bufSize = 0, itemCount = 0;
            uint rc = PdhGetFormattedCounterArrayW(gpuPdhCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, IntPtr.Zero);
            if (bufSize == 0 || itemCount == 0) return 0;

            IntPtr buf = Marshal.AllocHGlobal((int)bufSize);
            try
            {
                rc = PdhGetFormattedCounterArrayW(gpuPdhCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, buf);
                if (rc != 0) return 0;

                int itemStride = Marshal.SizeOf(typeof(PDH_FMT_COUNTERVALUE_ITEM_W));
                double sumAdapter = 0.0, sumAll = 0.0;
                bool matchedAdapter = false;
                for (uint i = 0; i < itemCount; i++)
                {
                    IntPtr ptr = new IntPtr(buf.ToInt64() + (long)i * itemStride);
                    PDH_FMT_COUNTERVALUE_ITEM_W item = (PDH_FMT_COUNTERVALUE_ITEM_W)Marshal.PtrToStructure(ptr, typeof(PDH_FMT_COUNTERVALUE_ITEM_W));
                    if (item.FmtValue.CStatus != PDH_CSTATUS_VALID_DATA && item.FmtValue.CStatus != PDH_CSTATUS_NEW_DATA) continue;
                    double v = item.FmtValue.doubleValue;
                    if (double.IsNaN(v) || double.IsInfinity(v) || v < 0) continue;
                    sumAll += v;
                    if (!string.IsNullOrEmpty(dxgiAdapterLuidTag) && item.szName != IntPtr.Zero)
                    {
                        string iName = Marshal.PtrToStringUni(item.szName) ?? "";
                        if (iName.IndexOf(dxgiAdapterLuidTag, StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            matchedAdapter = true;
                            sumAdapter += v;
                        }
                    }
                }
                double finalPct = matchedAdapter ? sumAdapter : sumAll;
                return (int)Math.Max(0, Math.Min(100, Math.Round(finalPct)));
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }
        }
        catch { return 0; }
    }

    static void InitADL()
    {
        try
        {
            adlModule = LoadLibraryExW("atiadlxx.dll", IntPtr.Zero, LOAD_LIBRARY_SEARCH_SYSTEM32);
            if (adlModule == IntPtr.Zero) adlModule = LoadLibrary("atiadlxx.dll");
            if (adlModule == IntPtr.Zero)
            {
                WriteStdoutLine("ADL_INIT:stage=load_dll|code=" + Marshal.GetLastWin32Error());
                return;
            }

            if (ADL_ADAPTER_INFO_SIZE != 1572 || ADL_OFFSET_ADAPTER_INDEX != 4 || ADL_OFFSET_VENDOR_ID != 276)
            {
                WriteStdoutLine(string.Format("ADL_INIT:stage=layout_assert|code=-1|size={0}|offIdx={1}|offVid={2}",
                    ADL_ADAPTER_INFO_SIZE, ADL_OFFSET_ADAPTER_INDEX, ADL_OFFSET_VENDOR_ID));
                return;
            }

            IntPtr pCreate = GetProcAddress(adlModule, "ADL2_Main_Control_Create");
            IntPtr pNumAdapters = GetProcAddress(adlModule, "ADL2_Adapter_NumberOfAdapters_Get");
            IntPtr pAdapterInfo = GetProcAddress(adlModule, "ADL2_Adapter_AdapterInfo_Get");
            IntPtr pAdapterActive = GetProcAddress(adlModule, "ADL2_Adapter_Active_Get");
            IntPtr pOdNTemp = GetProcAddress(adlModule, "ADL2_OverdriveN_Temperature_Get");
            IntPtr pOd5Temp = GetProcAddress(adlModule, "ADL2_Overdrive5_Temperature_Get");
            IntPtr pOdNFan = GetProcAddress(adlModule, "ADL2_OverdriveN_FanControl_Get");
            IntPtr pOd5Fan = GetProcAddress(adlModule, "ADL2_Overdrive5_FanSpeed_Get");
            IntPtr pPmLog = GetProcAddress(adlModule, "ADL2_New_QueryPMLogData_Get");

            if (pCreate == IntPtr.Zero || pNumAdapters == IntPtr.Zero || pAdapterInfo == IntPtr.Zero || (pPmLog == IntPtr.Zero && pOdNTemp == IntPtr.Zero && pOd5Temp == IntPtr.Zero))
            {
                WriteStdoutLine("ADL_INIT:stage=adl2_getproc|code=0");
                // ADL1 fallback (ADL_Main_Control_Create without context)
                IntPtr p1Create = GetProcAddress(adlModule, "ADL_Main_Control_Create");
                IntPtr p1Num = GetProcAddress(adlModule, "ADL_Adapter_NumberOfAdapters_Get");
                IntPtr p1Info = GetProcAddress(adlModule, "ADL_Adapter_AdapterInfo_Get");
                IntPtr p1Act = GetProcAddress(adlModule, "ADL_Adapter_Active_Get");
                IntPtr p1Temp = GetProcAddress(adlModule, "ADL_Overdrive5_Temperature_Get");
                IntPtr p1Fan = GetProcAddress(adlModule, "ADL_Overdrive5_FanSpeed_Get");
                if (p1Create == IntPtr.Zero || p1Num == IntPtr.Zero || p1Info == IntPtr.Zero || p1Temp == IntPtr.Zero)
                {
                    WriteStdoutLine("ADL_INIT:stage=adl1_getproc|code=0");
                    return;
                }

                var c1 = (ADL_Main_Control_Create_Delegate)Marshal.GetDelegateForFunctionPointer(p1Create, typeof(ADL_Main_Control_Create_Delegate));
                int rcCreate1 = c1(adlMallocCallback, 1);
                if (rcCreate1 != 0)
                {
                    WriteStdoutLine("ADL_INIT:stage=adl1_create|code=" + rcCreate1);
                    return;
                }

                var n1 = (ADL_Adapter_NumberOfAdapters_Get_Delegate)Marshal.GetDelegateForFunctionPointer(p1Num, typeof(ADL_Adapter_NumberOfAdapters_Get_Delegate));
                int nAd = 0;
                int rcNum1 = n1(out nAd);
                if (rcNum1 != 0 || nAd <= 0)
                {
                    WriteStdoutLine("ADL_INIT:stage=adl1_num_adapters|code=" + rcNum1 + "|n=" + nAd);
                    return;
                }

                int aSize = ADL_ADAPTER_INFO_SIZE;
                int totalBytes1 = aSize * nAd;
                IntPtr b1 = Marshal.AllocHGlobal(totalBytes1);
                try
                {
                    var i1 = (ADL_Adapter_AdapterInfo_Get_Delegate)Marshal.GetDelegateForFunctionPointer(p1Info, typeof(ADL_Adapter_AdapterInfo_Get_Delegate));
                    int rcInfo1 = i1(b1, totalBytes1);
                    if (rcInfo1 != 0)
                    {
                        WriteStdoutLine("ADL_INIT:stage=adl1_adapter_info|code=" + rcInfo1 + "|size=" + totalBytes1);
                        return;
                    }
                    ADL_Adapter_Active_Get_Delegate a1 = p1Act != IntPtr.Zero
                        ? (ADL_Adapter_Active_Get_Delegate)Marshal.GetDelegateForFunctionPointer(p1Act, typeof(ADL_Adapter_Active_Get_Delegate))
                        : null;
                    adlAdapterIndex = SelectAmdAdapterFromBuffer(b1, nAd, a1 == null ? (AdlActiveCheckDelegate)null : delegate(int idx)
                    {
                        int st = 0;
                        return a1(idx, out st) == 0 && st != 0;
                    });
                }
                finally { Marshal.FreeHGlobal(b1); }

                if (adlAdapterIndex < 0)
                {
                    WriteStdoutLine("ADL_INIT:stage=adl1_select_adapter|code=-1|n=" + nAd);
                    return;
                }
                adl1Od5TempGet = (ADL_Overdrive5_Temperature_Get_Delegate)Marshal.GetDelegateForFunctionPointer(p1Temp, typeof(ADL_Overdrive5_Temperature_Get_Delegate));
                if (p1Fan != IntPtr.Zero)
                    adl1Od5FanGet = (ADL_Overdrive5_FanSpeed_Get_Delegate)Marshal.GetDelegateForFunctionPointer(p1Fan, typeof(ADL_Overdrive5_FanSpeed_Get_Delegate));
                adlIsV1 = true;
                adlLoaded = true;
                WriteStdoutLine("ADL_INIT:stage=adl1_ok|code=0|idx=" + adlAdapterIndex + "|size=" + aSize);
                return;
            }

            var createFn = (ADL2_Main_Control_Create_Delegate)Marshal.GetDelegateForFunctionPointer(pCreate, typeof(ADL2_Main_Control_Create_Delegate));
            int rcCreate2 = createFn(adlMallocCallback, 1, out adlContext);
            if (rcCreate2 != 0 || adlContext == IntPtr.Zero)
            {
                WriteStdoutLine("ADL_INIT:stage=adl2_create|code=" + rcCreate2);
                return;
            }

            var numFn = (ADL2_Adapter_NumberOfAdapters_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pNumAdapters, typeof(ADL2_Adapter_NumberOfAdapters_Get_Delegate));
            int numAdapters = 0;
            int rcNum2 = numFn(adlContext, out numAdapters);
            if (rcNum2 != 0 || numAdapters <= 0)
            {
                WriteStdoutLine("ADL_INIT:stage=adl2_num_adapters|code=" + rcNum2 + "|n=" + numAdapters);
                return;
            }

            int adapterInfoSize = ADL_ADAPTER_INFO_SIZE;
            int totalBytes2 = adapterInfoSize * numAdapters;
            IntPtr buf = Marshal.AllocHGlobal(totalBytes2);
            try
            {
                var infoFn = (ADL2_Adapter_AdapterInfo_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pAdapterInfo, typeof(ADL2_Adapter_AdapterInfo_Get_Delegate));
                int rcInfo2 = infoFn(adlContext, buf, totalBytes2);
                if (rcInfo2 != 0)
                {
                    WriteStdoutLine("ADL_INIT:stage=adl2_adapter_info|code=" + rcInfo2 + "|size=" + totalBytes2);
                    return;
                }

                ADL2_Adapter_Active_Get_Delegate activeFn = pAdapterActive != IntPtr.Zero
                    ? (ADL2_Adapter_Active_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pAdapterActive, typeof(ADL2_Adapter_Active_Get_Delegate))
                    : null;

                adlAdapterIndex = SelectAmdAdapterFromBuffer(buf, numAdapters, activeFn == null ? (AdlActiveCheckDelegate)null : delegate(int idx)
                {
                    int active = 0;
                    return activeFn(adlContext, idx, out active) == 0 && active != 0;
                });
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }

            if (adlAdapterIndex < 0)
            {
                WriteStdoutLine("ADL_INIT:stage=adl2_select_adapter|code=-1|n=" + numAdapters);
                return;
            }
            if (pOdNTemp != IntPtr.Zero)
                adl2OdNTempGet = (ADL2_OverdriveN_Temperature_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pOdNTemp, typeof(ADL2_OverdriveN_Temperature_Get_Delegate));
            if (pOd5Temp != IntPtr.Zero)
                adl2Od5TempGet = (ADL2_Overdrive5_Temperature_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pOd5Temp, typeof(ADL2_Overdrive5_Temperature_Get_Delegate));
            if (pOdNFan != IntPtr.Zero)
                adl2OdNFanGet = (ADL2_OverdriveN_FanControl_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pOdNFan, typeof(ADL2_OverdriveN_FanControl_Get_Delegate));
            if (pOd5Fan != IntPtr.Zero)
                adl2Od5FanGet = (ADL2_Overdrive5_FanSpeed_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pOd5Fan, typeof(ADL2_Overdrive5_FanSpeed_Get_Delegate));
            if (pPmLog != IntPtr.Zero)
            {
                adl2PmLogGet = (ADL2_New_QueryPMLogData_Get_Delegate)Marshal.GetDelegateForFunctionPointer(pPmLog, typeof(ADL2_New_QueryPMLogData_Get_Delegate));
                if (adlPmLogBuf == IntPtr.Zero) adlPmLogBuf = Marshal.AllocHGlobal(ADL_PMLOG_SIZE);
            }
            adlLoaded = (adl2PmLogGet != null || adl2OdNTempGet != null || adl2Od5TempGet != null || adl2OdNFanGet != null || adl2Od5FanGet != null);
            if (!adlLoaded)
            {
                WriteStdoutLine("ADL_INIT:stage=adl2_od_procs|code=-1");
                return;
            }
            WriteStdoutLine("ADL_INIT:stage=adl2_ok|code=0|idx=" + adlAdapterIndex + "|size=" + adapterInfoSize);
        }
        catch (Exception ex)
        {
            adlLoaded = false;
            WriteStdoutLine("ADL_INIT:stage=exception|code=" + ex.HResult + "|type=" + ex.GetType().Name);
        }
    }

    static int ReadAmdGpuFan()
    {
        if (!adlLoaded || adlAdapterIndex < 0) return -1;
        try
        {
            if (adlIsV1 && adl1Od5FanGet != null)
            {
                ADLFanSpeedValue fs1 = new ADLFanSpeedValue();
                fs1.iSize = Marshal.SizeOf(typeof(ADLFanSpeedValue));
                fs1.iSpeedType = 1;
                if (adl1Od5FanGet(adlAdapterIndex, 0, ref fs1) == 0 && fs1.iFanSpeed >= 0 && fs1.iFanSpeed <= 100)
                {
                    return fs1.iFanSpeed;
                }
                return -1;
            }
            if (adlContext == IntPtr.Zero) return -1;
            if (adl2Od5FanGet != null)
            {
                ADLFanSpeedValue fs = new ADLFanSpeedValue();
                fs.iSize = Marshal.SizeOf(typeof(ADLFanSpeedValue));
                fs.iSpeedType = 1; // ADL_DL_FANCTRL_SPEED_TYPE_PERCENT
                if (adl2Od5FanGet(adlContext, adlAdapterIndex, 0, ref fs) == 0 && fs.iFanSpeed >= 0 && fs.iFanSpeed <= 100)
                {
                    return fs.iFanSpeed;
                }
            }
            if (adl2OdNFanGet != null)
            {
                ADLODNFanControl fc;
                if (adl2OdNFanGet(adlContext, adlAdapterIndex, out fc) == 0 && fc.iCurrentFanSpeedMode == 1 && fc.iCurrentFanSpeed >= 0 && fc.iCurrentFanSpeed <= 100)
                {
                    return fc.iCurrentFanSpeed;
                }
            }
        }
        catch { }
        return -1;
    }

    static string FmtTempSrcRc(bool called, int rc)
    {
        return called ? rc.ToString(CultureInfo.InvariantCulture) : "na";
    }

    static void ReadFallbackGpuTempAndFan(out int outTemp, out int outFan)
    {
        outTemp = -1;
        outFan = -1;
        string src = "none";
        bool pmlogCalled = false, odnCalled = false, od5Called = false, d3dkmtCalled = false;
        int pmlogRc = 0, odnRc = 0, od5Rc = 0, d3dkmtRc = 0;

        if (adlLoaded && adlAdapterIndex >= 0)
        {
            if (adlIsV1)
            {
                if (adl1Od5TempGet != null)
                {
                    od5Called = true;
                    try
                    {
                        ADLTemperature t1 = new ADLTemperature();
                        t1.iSize = Marshal.SizeOf(typeof(ADLTemperature));
                        od5Rc = adl1Od5TempGet(adlAdapterIndex, 0, ref t1);
                        if (od5Rc == 0 && t1.iTemperature > 0)
                        {
                            int deg = t1.iTemperature / 1000;
                            if (deg >= 1 && deg <= 150)
                            {
                                outTemp = deg;
                                src = "adl1";
                            }
                        }
                    }
                    catch { od5Rc = -2; }
                }
                outFan = ReadAmdGpuFan();
            }
            else if (adlContext != IntPtr.Zero)
            {
                int pmFan = -1;
                // 1. Overdrive8 PMLog
                if (adl2PmLogGet != null)
                {
                    pmlogCalled = true;
                    try
                    {
                        if (adlPmLogBuf == IntPtr.Zero) adlPmLogBuf = Marshal.AllocHGlobal(ADL_PMLOG_SIZE);
                        Marshal.Copy(adlPmLogZeros, 0, adlPmLogBuf, ADL_PMLOG_SIZE);
                        pmlogRc = adl2PmLogGet(adlContext, adlAdapterIndex, adlPmLogBuf);
                        if (pmlogRc == 0)
                        {
                            int pmTemp;
                            ParsePmLogTempAndFan(adlPmLogBuf, out pmTemp, out pmFan);
                            if (pmTemp >= 1 && pmTemp <= 150)
                            {
                                outTemp = pmTemp;
                                src = "pmlog";
                            }
                        }
                    }
                    catch { pmlogRc = -2; }
                }

                // 2. OverdriveN fallback (0.001 C)
                if (outTemp < 0 && adl2OdNTempGet != null)
                {
                    odnCalled = true;
                    try
                    {
                        int milliC = 0;
                        odnRc = adl2OdNTempGet(adlContext, adlAdapterIndex, 1, out milliC);
                        if (odnRc == 0 && milliC > 0)
                        {
                            int deg = milliC / 1000;
                            if (deg >= 1 && deg <= 150)
                            {
                                outTemp = deg;
                                src = "odn";
                            }
                        }
                    }
                    catch { odnRc = -2; }
                }

                // 3. Overdrive5 fallback (0.001 C)
                if (outTemp < 0 && adl2Od5TempGet != null)
                {
                    od5Called = true;
                    try
                    {
                        ADLTemperature t = new ADLTemperature();
                        t.iSize = Marshal.SizeOf(typeof(ADLTemperature));
                        od5Rc = adl2Od5TempGet(adlContext, adlAdapterIndex, 0, ref t);
                        if (od5Rc == 0 && t.iTemperature > 0)
                        {
                            int deg = t.iTemperature / 1000;
                            if (deg >= 1 && deg <= 150)
                            {
                                outTemp = deg;
                                src = "od5";
                            }
                        }
                    }
                    catch { od5Rc = -2; }
                }

                outFan = (pmFan >= 0) ? pmFan : ReadAmdGpuFan();
            }
        }

        // 4. Universal Windows D3DKMT fallback
        if (outTemp < 0 && d3dkmtAdapterHandle != 0)
        {
            d3dkmtCalled = true;
            int dkTemp = ReadD3DKMTGpuTemp(out d3dkmtRc);
            if (dkTemp >= 1 && dkTemp <= 150)
            {
                outTemp = dkTemp;
                src = "d3dkmt";
            }
        }

        if (lastGpuTempSrcLogged == null || !string.Equals(lastGpuTempSrcLogged, src, StringComparison.Ordinal))
        {
            lastGpuTempSrcLogged = src;
            WriteStdoutLine(string.Format(CultureInfo.InvariantCulture,
                "GPU_TEMP_SRC:src={0}|temp={1}|fan={2}|pmlog={3}|odn={4}|od5={5}|d3dkmt={6}",
                src, outTemp, outFan,
                FmtTempSrcRc(pmlogCalled, pmlogRc),
                FmtTempSrcRc(odnCalled, odnRc),
                FmtTempSrcRc(od5Called, od5Rc),
                FmtTempSrcRc(d3dkmtCalled, d3dkmtRc)));
        }
    }

    static void ReadGpuStats()
    {
        if (!forceDxgiGpuTest && nvmlLoaded && nvmlDeviceHandle != IntPtr.Zero)
        {
            try
            {
                nvmlUtilization_t util = new nvmlUtilization_t();
                int rUtil = nvmlDeviceGetUtilizationRates(nvmlDeviceHandle, ref util);

                uint temp = 0;
                int rTemp = nvmlDeviceGetTemperature(nvmlDeviceHandle, 0, out temp);

                uint fan = 0;
                int rFan = nvmlDeviceGetFanSpeed(nvmlDeviceHandle, out fan);

                nvmlMemory_t mem = new nvmlMemory_t();
                int rMem = nvmlDeviceGetMemoryInfo(nvmlDeviceHandle, ref mem);

                if (rUtil == 0 && rMem == 0)
                {
                    uint memUsedMB = (uint)(mem.used / 1024 / 1024);
                    uint memTotalMB = (uint)(mem.total / 1024 / 1024);
                    WriteStdoutLine(string.Format("GPU_STATS:{0}|{1}|{2}|{3}|{4}|{5}",
                        util.gpu,
                        rTemp == 0 ? temp.ToString() : "-1",
                        memUsedMB,
                        memTotalMB,
                        gpuModelName,
                        rFan == 0 ? fan.ToString() : "-1"));
                }
            }
            catch { }
        }
        else if (dxgiLoaded)
        {
            int utilPct = ReadPdhGpuUsagePct();
            ulong memUsedMB = ReadPdhGpuVramUsedMB();
            if (memUsedMB == 0 && dxgiAdapter3Ptr != IntPtr.Zero)
            {
                try
                {
                    IntPtr vtbl = Marshal.ReadIntPtr(dxgiAdapter3Ptr);
                    var qFn = (DxgiQueryVideoMemoryInfoDelegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, 14 * IntPtr.Size), typeof(DxgiQueryVideoMemoryInfoDelegate));
                    DXGI_QUERY_VIDEO_MEMORY_INFO mi;
                    if (qFn(dxgiAdapter3Ptr, 0, 0, out mi) == 0)
                    {
                        memUsedMB = mi.CurrentUsage / (1024UL * 1024UL);
                    }
                }
                catch { }
            }
            int fbTemp;
            int fbFan;
            ReadFallbackGpuTempAndFan(out fbTemp, out fbFan);
            WriteStdoutLine(string.Format(CultureInfo.InvariantCulture, "GPU_STATS:{0}|{1}|{2}|{3}|{4}|{5}",
                utilPct,
                fbTemp,
                memUsedMB,
                gpuVramTotalMB,
                gpuModelName,
                fbFan));
        }
        else if (adlLoaded || d3dkmtAdapterHandle != 0)
        {
            int fbTemp;
            int fbFan;
            ReadFallbackGpuTempAndFan(out fbTemp, out fbFan);
            WriteStdoutLine(string.Format(CultureInfo.InvariantCulture, "GPU_TEMP:{0}|{1}", fbTemp, fbFan));
        }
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

    static bool QueryProcessSnapshot(out int validLength)
    {
        validLength = 0;
        if (procBuf == IntPtr.Zero)
        {
            procBufSize = 0x80000;
            procBuf = Marshal.AllocHGlobal(procBufSize);
        }
        for (int attempt = 0; attempt < 5; attempt++)
        {
            int ret;
            int status = NtQuerySystemInformation(SystemProcessInformation, procBuf, procBufSize, out ret);
            if (status >= 0)
            {
                validLength = (ret > 0 && ret <= procBufSize) ? ret : procBufSize;
                return true;
            }
            if (status != STATUS_INFO_LENGTH_MISMATCH && status != STATUS_BUFFER_TOO_SMALL)
            {
                return false;
            }
            int newSize = Math.Max(procBufSize * 2, ret + 0x10000);
            if (newSize <= 0 || newSize > 0x4000000) return false;
            IntPtr nb = Marshal.AllocHGlobal(newSize);
            Marshal.FreeHGlobal(procBuf);
            procBuf = nb;
            procBufSize = newSize;
        }
        return false;
    }

    static void ReadTopProcesses()
    {
        if (!procsEnabled) return;
        try
        {
            int validLength;
            if (!QueryProcessSnapshot(out validLength)) return;

            DateTime now = DateTime.UtcNow;
            double elapsedSec = prevProcSnapshotTime == DateTime.MinValue ? 1.0 : (now - prevProcSnapshotTime).TotalSeconds;
            if (elapsedSec <= 0.001) elapsedSec = 1.0;
            int cores = Environment.ProcessorCount;

            int totalProcs = 0;
            int totalThreads = 0;
            List<ProcItem> items = new List<ProcItem>();
            Dictionary<int, ProcTime> nextTimes = new Dictionary<int, ProcTime>();

            long baseAddr = procBuf.ToInt64();
            long endAddr = baseAddr + validLength;
            int structSize = Marshal.SizeOf(typeof(SYSTEM_PROCESS_INFORMATION));
            long offset = 0;

            while (true)
            {
                long cur = baseAddr + offset;
                if (cur < baseAddr || cur + structSize > endAddr) break;

                SYSTEM_PROCESS_INFORMATION info = (SYSTEM_PROCESS_INFORMATION)Marshal.PtrToStructure(new IntPtr(cur), typeof(SYSTEM_PROCESS_INFORMATION));
                totalProcs++;
                totalThreads += (int)info.NumberOfThreads;

                long rawPid = info.UniqueProcessId.ToInt64();
                long rawParentPid = info.InheritedFromUniqueProcessId.ToInt64();
                int pid = (rawPid >= 0 && rawPid <= int.MaxValue) ? (int)rawPid : 0;
                int parentPid = (rawParentPid >= 0 && rawParentPid <= int.MaxValue) ? (int)rawParentPid : 0;

                string name = "System";
                long nameAddr = info.ImageName.Buffer.ToInt64();
                if (nameAddr != 0 && info.ImageName.Length > 0 &&
                    nameAddr >= baseAddr && nameAddr + info.ImageName.Length <= endAddr)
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
                offset += info.NextEntryOffset;
            }

            prevProcTimes = nextTimes;
            prevProcSnapshotTime = now;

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
            WriteStdoutLine(sb.ToString());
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

            WriteStdoutLine(string.Format("NET_BYTES:{0}|{1}", totalRx, totalTx));
        }
        catch { }
    }

    static int lastTrayLeft = 0;
    static void CheckTrayPosition()
    {
        try
        {
            IntPtr targetMon;
        IntPtr hTray = FindTargetTrayWindow(out targetMon);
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
                            WriteStdoutLine(string.Format("TRAY_LEFT:{0}", rNotify.Left));
                        }
                    }
                }
            }
        }
        catch { }
    }

    static DateTime lastTabCheck = DateTime.MinValue;
    static volatile bool isTabChecking = false;

    static bool IsRealBrowserWindow(IntPtr hWnd)
    {
        uint pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        string exe = GetExeNameByPid(pid);
        return exe == "chrome.exe" || exe == "msedge.exe" || exe == "whale.exe";
    }

    static void TriggerBrowserTabsCheck(IntPtr hDesk)
    {
        if (isTabChecking) return;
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
                if (className == "Chrome_WidgetWin_1" && IsRealBrowserWindow(hWnd))
                {
                    StringBuilder tit = new StringBuilder(256);
                    GetWindowText(hWnd, tit, 256);
                    string title = tit.ToString();
                    if (!string.IsNullOrEmpty(title) && title != "PulseDock" && title != "KongDak")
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
                WriteStdoutLine(sb.ToString());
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
                if (IsShellProcess(GetForegroundExeCached(fg, fgPid)))
                {
                    return false;
                }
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
                            IntPtr targetMon = GetTargetMonitorHandle();
                            IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                            MONITORINFO mi = new MONITORINFO();
                            mi.cbSize = Marshal.SizeOf(mi);
                            if (GetMonitorInfo(hMon, ref mi))
                            {
                                bool onTargetMon = (targetMon != IntPtr.Zero) ? (hMon == targetMon) : (mi.rcMonitor.Left == 0 && mi.rcMonitor.Top == 0);
                                if (onTargetMon &&
                                    r.Left <= mi.rcMonitor.Left + 5 &&
                                    r.Top <= mi.rcMonitor.Top + 5 &&
                                    r.Right >= mi.rcMonitor.Right - 5 &&
                                    r.Bottom >= mi.rcMonitor.Bottom - 5)
                                {
                                    return true;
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
                            IntPtr targetMon = GetTargetMonitorHandle();
                            IntPtr hMon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                            MONITORINFO mi = new MONITORINFO();
                            mi.cbSize = Marshal.SizeOf(mi);
                            if (GetMonitorInfo(hMon, ref mi))
                            {
                                bool onTargetMon = (targetMon != IntPtr.Zero) ? (hMon == targetMon) : (mi.rcMonitor.Left == 0 && mi.rcMonitor.Top == 0);
                                if (onTargetMon && r.Bottom >= mi.rcMonitor.Bottom - 5)
                                {
                                    return true;
                                }
                            }
                        }
                    }
                }
                else
                {
                    if (stripTargetMonitorIndex == 0)
                    {
                        return true;
                    }
                }
            }
        }
        catch { }

        return false;
    }

    // ==========================================
    // Phase 1 Prototype: Native Taskbar Child Strip
    // ==========================================
    const uint WS_CHILD = 0x40000000;
    const uint WS_VISIBLE = 0x10000000;
    const uint WS_CLIPSIBLINGS = 0x04000000;
    const uint WS_POPUP = 0x80000000;
    const uint WS_EX_LAYERED = 0x00080000;
    const uint LWA_ALPHA = 0x00000002;
    const uint CS_HREDRAW = 0x0002;
    const uint CS_VREDRAW = 0x0001;
    const uint WM_DESTROY = 0x0002;
    const uint WM_PAINT = 0x000F;
    const uint WM_CLOSE = 0x0010;
    const uint WM_ERASEBKGND = 0x0014;
    const uint WM_SETTINGCHANGE = 0x001A;
    const uint WM_MOUSEACTIVATE = 0x0021;
    const uint WM_TIMER = 0x0113;
    const uint WM_MOUSEMOVE = 0x0200;
    const uint WM_LBUTTONDOWN = 0x0201;
    const uint WM_LBUTTONUP = 0x0202;
    const uint WM_RBUTTONUP = 0x0205;
    const uint WM_CAPTURECHANGED = 0x0215;
    const int MA_NOACTIVATE = 3;
    const uint WM_APP_STRIP_ON = 0x8001;
    const uint WM_APP_STRIP_OFF = 0x8002;
    const uint WM_APP_STRIP_TEXT = 0x8003;
    const uint WM_APP_STRIP_FS = 0x8004;
    const uint WM_APP_STRIP_FREEZE = 0x8005;
    const uint WM_APP_SLIDE_PEEK = 0x8007;
    const int HSHELL_WINDOWCREATED = 1;
    const int HSHELL_WINDOWDESTROYED = 2;
    const int HSHELL_REDRAW = 6;
    const int HSHELL_WINDOWREPLACED = 13;
    const uint WM_NULL = 0x0000;
    const uint SMTO_ABORTIFHUNG = 0x0002;
    const int SW_HIDE = 0;
    const int SW_SHOWNOACTIVATE = 4;
    const uint SWP_SHOWWINDOW = 0x0040;
    const uint DT_LEFT = 0x00000000;
    const uint DT_VCENTER = 0x00000004;
    const uint DT_SINGLELINE = 0x00000020;
    const uint DT_NOPREFIX = 0x00000800;
    const uint DT_END_ELLIPSIS = 0x00008000;
    const uint ERROR_CLASS_ALREADY_EXISTS = 1410;
    static readonly IntPtr TIMER_TRAY_CHECK = new IntPtr(1);
    static readonly IntPtr TIMER_NET_ANIM = new IntPtr(2);
    static readonly IntPtr TIMER_SLIDE_HOVER = new IntPtr(3);
    static readonly IntPtr TIMER_SLIDE_ANIM = new IntPtr(4);
    static readonly IntPtr TIMER_POWER_RESUME = new IntPtr(5);
    const uint WM_POWERBROADCAST = 0x0218;
    static readonly IntPtr PBT_APMRESUMESUSPEND = new IntPtr(0x0007);
    static readonly IntPtr PBT_APMRESUMEAUTOMATIC = new IntPtr(0x0012);
    const int SLIDE_HIDDEN = 0;
    const int SLIDE_ANIM_IN = 1;
    const int SLIDE_SHOWN = 2;
    const int SLIDE_ANIM_OUT = 3;
    static readonly IntPtr IDC_HAND = new IntPtr(32649);
    static uint parentPid = 0;

    static readonly object stripLock = new object();
    static IntPtr stripDesktop = IntPtr.Zero;
    static Thread stripThread = null;
    static ManualResetEvent stripHostReady = new ManualResetEvent(false);
    static IntPtr stripHostHwnd = IntPtr.Zero;
    static IntPtr stripHwnd = IntPtr.Zero;
    static IntPtr stripTrayHwnd = IntPtr.Zero;
    static bool stripIsPopupMode = false;
    static bool stripIsNarrowTrayMode = false;
    static bool stripIsDesktopCardMode = false;
    static bool stripPaintCardBg = false;
    static string stripCurrentTrayEdge = "";
    static DateTime stripMissingTraySinceUtc = DateTime.MinValue;
    static readonly bool testSlideOpen = (Environment.GetEnvironmentVariable("PULSEDOCK_TEST_SLIDE_OPEN") == "1");
    static readonly bool testNetWave = (Environment.GetEnvironmentVariable("PULSEDOCK_TEST_NET_WAVE") == "1");
    static int slideState = SLIDE_HIDDEN;
    static int slideHiddenX = 0;
    static int slideShownX = 0;
    static int slideCurX = 0;
    static int slideY = 0;
    static int slideStartX = 0;
    static int slideTargetX = 0;
    static DateTime slideAnimStartUtc = DateTime.MinValue;
    static DateTime slideEdgeDwellStartUtc = DateTime.MinValue;
    static DateTime slideLeaveStartUtc = DateTime.MinValue;
    static DateTime slidePeekUntilUtc = DateTime.MinValue;
    static bool slideHoverTimerRunning = false;
    static bool slideAnimTimerRunning = false;
    static RECT slideMonitorRc = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
    static RECT slideWorkAreaRc = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1040 };
    static volatile bool stripPopupOpen = false;
    static DateTime lastPopupOpenUtc = DateTime.MinValue;
    static bool sidePointerDown = false;
    static bool sideDragging = false;
    static POINT sideDragStartCursor;
    static int sideDragStartWinX = 0;
    static int sideDragStartWinY = 0;
    static long sideDragLastEmitTickMs = 0;
    static long popupHwndValue = 0;
    static bool slideHiddenNotified = false;
    static string sidePressedBtnTag = "";

    const int NET_RING_CAP = 24;
    static readonly double[] netRxRing = new double[NET_RING_CAP];
    static readonly double[] netTxRing = new double[NET_RING_CAP];
    static int netRingHead = 0;
    static int netRingCount = 0;
    static long stripNetRxBps = 0;
    static long stripNetTxBps = 0;
    static DateTime lastNetSamplePushUtc = DateTime.MinValue;
    static int stripNetSampleGen = 0;
    static int ParsePositiveIntEnv(string name, int fallback)
    {
        try
        {
            string v = Environment.GetEnvironmentVariable(name);
            int parsed;
            if (!string.IsNullOrEmpty(v) && int.TryParse(v.Trim(), out parsed) && parsed > 0) return parsed;
        }
        catch { }
        return fallback;
    }
    static readonly string simEdgeRaw = (Environment.GetEnvironmentVariable("PULSEDOCK_SIMULATE_EDGE") ?? Environment.GetEnvironmentVariable("PULSEDOCK_TEST_TRAY_EDGE") ?? "").Trim().ToLowerInvariant();
    static readonly string testTrayEdge = (simEdgeRaw == "top" || simEdgeRaw == "bottom" || simEdgeRaw == "left" || simEdgeRaw == "right") ? simEdgeRaw : "";
    static readonly int simTrayWOverride = ParsePositiveIntEnv("PULSEDOCK_SIMULATE_TRAY_W", 0);
    static readonly int simTrayHOverride = ParsePositiveIntEnv("PULSEDOCK_SIMULATE_TRAY_H", 0);
    static readonly bool simTrayBgEnabled = (Environment.GetEnvironmentVariable("PULSEDOCK_SIMULATE_BG") == "1");
    static IntPtr appBarRegisteredHwnd = IntPtr.Zero;
    static bool appBarRegistered = false;
    static uint wmTaskbarCreated = 0;
    static volatile bool stripEnabled = false;
    static volatile bool stripFullscreen = false;
    static volatile bool stripLightTheme = false;
    static volatile string stripSideBgMode = "dark";
    static volatile bool stripSidePinned = false;
    static volatile string stripSideAlignY = "middle";
    static volatile int stripSideOpacity = 95;
    static volatile int stripSideOffsetYDip = -1;
    static bool sideSliderDragging = false;
    static System.Drawing.Rectangle sideOpacityHitRect = System.Drawing.Rectangle.Empty;
    static System.Drawing.Rectangle sideOpacityTrackRect = System.Drawing.Rectangle.Empty;
    static System.Drawing.Rectangle sideOpacityIcoRect = System.Drawing.Rectangle.Empty;
    static System.Drawing.Rectangle sideOpacityValRect = System.Drawing.Rectangle.Empty;
    static System.Drawing.Rectangle sidePinHitRect = System.Drawing.Rectangle.Empty;
    static System.Drawing.Rectangle sideReturnHitRect = System.Drawing.Rectangle.Empty;
    static readonly bool stripTestEnabled = (Environment.GetEnvironmentVariable("PULSEDOCK_STRIP_TEST") == "1");
    static volatile int stripTestMaxWOverride = 0;
    static volatile int stripTestLightOverride = -1; // [TEST-ONLY HOOK] -1=registry, 0=dark, 1=light
    static volatile string stripText = "CPU --%  RAM --%  GPU --%  \u25BC0K \u25B20K";
    static volatile int stripCpuVal = -1;
    static volatile int stripGpuVal = -1;
    static volatile int stripGpuTempVal = -1;
    static volatile int stripCpuMhzVal = -1;

    static string FormatCpuGhzCompact(int mhz)
    {
        if (mhz <= 0) return "";
        return (mhz / 1000.0).ToString("0.0", CultureInfo.InvariantCulture) + "G";
    }
    static volatile int stripRamVal = -1;
    static volatile int stripRamUsedMB = -1;
    static volatile int stripRamTotMB = -1;
    static string FormatRamGbCompact(int mb)
    {
        if (mb <= 0) return "";
        double gb = mb / 1024.0;
        if (gb >= 99.95) return Math.Round(gb).ToString("0", CultureInfo.InvariantCulture) + "G";
        return gb.ToString("0.0", CultureInfo.InvariantCulture) + "G";
    }
    static volatile string stripRxStr = "0 B/s";
    static volatile string stripTxStr = "0 B/s";
    static volatile string stripTempStr = "";
    static volatile string stripWeatherIconKind = "cloudy";
    static volatile string stripWeatherCondStr = "\uD750\uB9BC";
    static volatile string stripThemeName = "cyber-neon";
    static volatile string stripPositionMode = "auto";
    static volatile bool stripModCpu = true;
    static volatile bool stripModGpu = true;
    static volatile bool stripModRam = true;
    static volatile bool stripModNet = true;
    static volatile bool stripModWeather = true;
    static volatile bool stripModDisk = false;
    static readonly object stripOrderLock = new object();
    static List<string> stripModuleOrder = new List<string>(new string[] { "cpu", "gpu", "ram", "net", "weather" });
    static string stripActiveOrderKey = "cpu,gpu,ram,net,weather";
    static string stripPrevLoggedOrder = "";
    class StripDiskSnapshot
    {
        public string Mount = "C:";
        public int TotGB = 0;
        public int UsedGB = 0;
        public bool Ok = false;
        public long ReadBps = -1;
        public long WriteBps = -1;
    }
    static volatile StripDiskSnapshot stripDiskSnap = new StripDiskSnapshot();
    static volatile string stripDiskDisplayMode = "gb";
    static volatile bool stripHasStructuredData = false;
    static volatile bool stripLayoutDirty = false;
    static string stripSizeMode = "normal";
    static string stripStyleMode = "default";
    static volatile int stripTargetMonitorIndex = 0;
    // Size the taskbar strip fell back to when the configured size does not fit (null = configured size is used)
    static volatile string stripAutoSize = null;
    static readonly Dictionary<string, int> stripWorstWidthMemo = new Dictionary<string, int>(StringComparer.Ordinal);
    static volatile int cachedUiaRightObstacleX = int.MaxValue;
    static IntPtr lastUiaTrayHwnd = IntPtr.Zero;
    static IntPtr uiaTargetTrayHwnd = IntPtr.Zero;
    static RECT uiaTargetTrayRc = new RECT();
    static volatile int uiaTargetTrayW = 0;
    static volatile int uiaMinAllowedX = 0;
    static readonly object uiaLock = new object();
    static readonly AutoResetEvent uiaWakeEvent = new AutoResetEvent(false);
    static volatile bool uiaWorkerStarted = false;
    static volatile bool uiaStopRequested = false;
    // Real extent of the taskbar icons, read by the UIA worker (tray-local px, -1 = not known yet)
    static int cachedIconL = -1;
    static int cachedIconR = -1;
    static IntPtr cachedIconTrayHwnd = IntPtr.Zero;
    static int cachedIconTrayW = 0;
    static int cachedIconAl = -1;
    static int uiaTargetAl = -1;
    static long iconShrinkSinceMs = 0;          // worker thread only
    static volatile bool uiaIconEvent = false;
    static volatile bool iconLabelsShown = false;
    static long lastIconRedrawWakeMs = 0;
    static uint wmShellHook = 0;
    static bool shellHookRegistered = false;
    static DateTime iconWaitSinceUtc = DateTime.MinValue;
    static bool stripAwaitingIcons = false;
    static bool stripNoRoom = false;
    static bool stripNoRoomShown = false;
    static string stripDeferredReason = null;
    static int stripHungConsecutiveCount = 0;
    static long stripWatchdogGraceUntilTicks = 0;
    static string stripCacheSize = "";
    static int stripCompactTier = 0;
    static int stripFixedW = 260;
    static int stripLastMeasuredW = 0;
    static int stripLastMaxW = 0;
    static int stripLastWorstW = 0;
    static int stripLastAnchorX = 0;
    static int stripLastGapPx = 0;
    static string stripLayoutKey = "";
    static int stripHeldW = 0;
    class SlotWidthState
    {
        public int ReservedW;
        public DateTime UnderSinceUtc;
        public int UnderPeakW;
        public string ContextKey;
        public DateTime LastIncreaseUtc;
    }
    static readonly Dictionary<string, SlotWidthState> slotWidthStates = new Dictionary<string, SlotWidthState>(StringComparer.Ordinal);
    static int lastStripX = -1, lastStripY = -1, lastStripW = -1, lastStripH = -1;
    static int stripTimerTick = 0;
    static string lastRaisedTopClass = null;
    static bool stripErrorActive = false;
    static string lastStripErrorMsg = null;
    static DateTime lastStripErrorTime = DateTime.MinValue;
    static readonly ConcurrentQueue<string> stripLogQueue = new ConcurrentQueue<string>();
    static readonly AutoResetEvent stripLogEvent = new AutoResetEvent(false);
    static readonly object stripLogStartLock = new object();
    static Thread stripLogThread = null;
    static volatile bool stripLogStopping = false;
    class StripSlotLayout
    {
        public string Kind; // "cpu" | "gpu" | "ram" | "net" | "weather" | "disk"
        public int X;
        public int Y;
        public int Width;
        public int RowH;
    }

    // Cached GDI+ 32-bit DIB surface & drawing resources (zero per-frame alloc)
    static IntPtr stripDibMemDc = IntPtr.Zero;
    static IntPtr stripDibHBitmap = IntPtr.Zero;
    static IntPtr stripDibOldBitmap = IntPtr.Zero;
    static IntPtr stripDibBits = IntPtr.Zero;
    static System.Drawing.Bitmap stripDibBitmap = null;
    static System.Drawing.Graphics stripDibGraphics = null;
    static int stripDibW = 0, stripDibH = 0;

    static double stripCacheScale = 0;
    static bool stripCacheLight = false;
    static string stripCacheTheme = "cyber-neon";
    static bool stripThemeResourcesValid = false;
    static System.Drawing.Font stripFontLabel = null;
    static System.Drawing.Font stripFontVal = null;
    static System.Drawing.Font stripFontNet = null;
    static System.Drawing.Font stripFontBadge = null;
    static System.Drawing.Font stripFontBigLabel = null;
    static System.Drawing.Font stripFontBigVal = null;
    static System.Drawing.Font stripFontBigAux = null;
    static System.Drawing.StringFormat stripFmt = null;
    static System.Drawing.StringFormat stripNarrowFmt = null;

    static System.Drawing.SolidBrush stripClearBrush = null;
    static System.Drawing.SolidBrush stripBrushLabel = null;
    static System.Drawing.SolidBrush stripBrushVal = null;
    static System.Drawing.SolidBrush stripBrushModCpu = null;
    static System.Drawing.SolidBrush stripBrushModGpu = null;
    static System.Drawing.SolidBrush stripBrushModRam = null;
    static System.Drawing.SolidBrush stripBrushModDisk = null;
    static System.Drawing.SolidBrush stripBrushWarnOrange = null;
    static System.Drawing.SolidBrush stripBrushCritRed = null;
    static System.Drawing.SolidBrush stripBrushNetDownArrow = null;
    static System.Drawing.SolidBrush stripBrushNetDownVal = null;
    static System.Drawing.SolidBrush stripBrushNetUpArrow = null;
    static System.Drawing.SolidBrush stripBrushNetUpVal = null;
    static System.Drawing.SolidBrush stripBrushWeatherCond = null;
    static System.Drawing.SolidBrush stripBrushWeatherTemp = null;
    static System.Drawing.SolidBrush stripBrushNetGlow = null;
    static System.Drawing.SolidBrush stripBrushNetCore = null;

    static System.Drawing.Pen stripPenCpu = null;
    static System.Drawing.Pen stripPenGpu = null;
    static System.Drawing.Pen stripPenRam = null;
    static System.Drawing.Pen stripPenDisk = null;
    static System.Drawing.Pen stripPenNetDown = null;
    static System.Drawing.Pen stripPenNetUp = null;
    static System.Drawing.SolidBrush stripBrushNetDownFill = null;
    static System.Drawing.SolidBrush stripBrushNetUpFill = null;
    static System.Drawing.SolidBrush stripBrushNetSparkBg = null;
    static System.Drawing.Pen stripPenNetSparkBase = null;
    static System.Drawing.Bitmap stripTrackCpuBmp = null;
    static System.Drawing.Bitmap stripTrackGpuBmp = null;
    static System.Drawing.Bitmap stripTrackRamBmp = null;
    static System.Drawing.Bitmap stripTrackDiskBmp = null;
    static string stripCacheDiskBadge = "D";
    static System.Drawing.Bitmap stripWeatherSunnyBmp = null;
    static System.Drawing.Bitmap stripWeatherClearNightBmp = null;
    static System.Drawing.Bitmap stripWeatherPartlyBmp = null;
    static System.Drawing.Bitmap stripWeatherPartlyNightBmp = null;
    static System.Drawing.Bitmap stripWeatherRainBmp = null;
    static System.Drawing.Bitmap stripWeatherThunderBmp = null;
    static System.Drawing.Bitmap stripWeatherFogBmp = null;
    static System.Drawing.Bitmap stripWeatherSnowBmp = null;
    static System.Drawing.Bitmap stripWeatherCloudyBmp = null;

    static int stripRingBoxSize = 24;
    static int stripNetDotSize = 10;
    static int stripWeatherIconSize = 18;
    static int stripInnerGap = 5;
    static int stripOuterPad = 8;
    static float stripDiskRLabelW = 0f;
    static float stripDiskWGapW = 0f;
    static float stripDiskWLabelW = 0f;
    static float stripDiskValBoxW = 0f;
    static float stripDiskSpeedFixedW = 0f;
    static double stripCurrentScale = 1.0;
    static int stripPrevLoggedUniform = -1;
    static int stripPrevLoggedRamSub = -1;
    static int stripPrevLoggedDiskIo = -1;
    static bool lastBuildAppliedUniform = false;
    static bool stripAllowRamSub = false;
    static bool stripAllowDiskIo = false;
    static bool stripAllowDiskFree = false;
    static int stripPrevLoggedDiskFree = -1;
    static int[] stripBigValPctRightExt = null; // [0]:1-digit%, [1]:2-digit%, [2]:3-digit%, [3]:--%
    static int[] stripBigLblDigitLeftPad = null; // [0..9] for '0'..'9'
    static int stripBigLblMinusLeftPad = 0;
    static int stripBigLblPlusLeftPad = 0;

    static List<StripSlotLayout> stripSlots = new List<StripSlotLayout>();
    static string prevCpuSig = null;
    static string prevGpuSig = null;
    static string prevRamSig = null;
    static string prevNetSig = null;
    static string prevWeatherSig = null;
    static string prevDiskSig = null;
    static bool stripForceFullRedraw = true;
    static readonly bool stripTraceEnabled = (Environment.GetEnvironmentVariable("PULSEDOCK_STRIP_TRACE") == "1");
    static Dictionary<string, int> prevTraceReservedW = new Dictionary<string, int>(StringComparer.Ordinal);
    static string lastTraceSnapshot = "";
    // [TEST-ONLY HOOK] PULSEDOCK_STRIP_DUMP=<dir>: 시험용 비트맵 덤프(평소 동작 무영향)
    static readonly string stripDumpDir = Environment.GetEnvironmentVariable("PULSEDOCK_STRIP_DUMP");
    static int stripDumpCount = 0;

    static void DumpStripBmpIfEnabled(int w, string tag)
    {
        if (string.IsNullOrEmpty(stripDumpDir) || stripDumpCount >= 20 || stripDibBitmap == null) return;
        try
        {
            Directory.CreateDirectory(stripDumpDir);
            string fname = string.Format(CultureInfo.InvariantCulture, "strip_{0:HHmmss_fff}_mW{1}_{2}.bmp", DateTime.Now, w, tag);
            stripDibBitmap.Save(Path.Combine(stripDumpDir, fname), System.Drawing.Imaging.ImageFormat.Bmp);
            stripDumpCount++;
        }
        catch { }
    }
    static bool stripFirstDataLogged = false;
    static int lastUlwErr = 0;
    static volatile bool stripPendingNetActive = false;
    static bool stripNetActiveTarget = false;
    static float stripNetAnimT = 0f;
    static float stripNetAnimStartT = 0f;
    static DateTime stripNetAnimStartUtc = DateTime.MinValue;
    static bool stripNetAnimRunning = false;
    static System.Drawing.Color stripNetColor = System.Drawing.Color.FromArgb(16, 185, 129);
    static System.Drawing.Color stripNetDownColor = System.Drawing.Color.FromArgb(56, 189, 248);
    static System.Drawing.Color stripNetUpColor = System.Drawing.Color.FromArgb(248, 113, 113);

    static WndProcDelegate stripHostWndProcDelegate;
    static WndProcDelegate stripChildWndProcDelegate;

    static void EnsureStripLogThreadStarted()
    {
        lock (stripLogStartLock)
        {
            if (stripLogThread == null)
            {
                stripLogStopping = false;
                stripLogThread = new Thread(delegate()
                {
                    while (!stripLogStopping || !stripLogQueue.IsEmpty)
                    {
                        string msg;
                        while (stripLogQueue.TryDequeue(out msg))
                        {
                            try
                            {
                                WriteStdoutLine(msg);
                            }
                            catch { }
                        }
                        if (stripLogStopping) break;
                        stripLogEvent.WaitOne(1000);
                    }
                });
                stripLogThread.IsBackground = true;
                stripLogThread.Start();
            }
        }
    }

    static void StripLog(string line)
    {
        if (string.IsNullOrEmpty(line)) return;
        EnsureStripLogThreadStarted();
        while (stripLogQueue.Count >= 200)
        {
            string dropped;
            if (!stripLogQueue.TryDequeue(out dropped)) break;
        }
        stripLogQueue.Enqueue(line);
        stripLogEvent.Set();
    }

    static void LogStripError(string errLine)
    {
        DateTime now = DateTime.UtcNow;
        if (!stripErrorActive || errLine != lastStripErrorMsg || (now - lastStripErrorTime).TotalSeconds >= 30.0)
        {
            stripErrorActive = true;
            lastStripErrorMsg = errLine;
            lastStripErrorTime = now;
            StripLog(errLine);
        }
    }

    static void ClearStripError()
    {
        if (stripErrorActive)
        {
            stripErrorActive = false;
            lastStripErrorMsg = null;
            StripLog("STRIP_RECOVERED");
        }
    }

    static void DisposeStripDib()
    {
        if (stripDibGraphics != null) { try { stripDibGraphics.Dispose(); } catch { } stripDibGraphics = null; }
        if (stripDibBitmap != null) { try { stripDibBitmap.Dispose(); } catch { } stripDibBitmap = null; }
        if (stripDibMemDc != IntPtr.Zero && stripDibOldBitmap != IntPtr.Zero)
        {
            SelectObject(stripDibMemDc, stripDibOldBitmap);
            stripDibOldBitmap = IntPtr.Zero;
        }
        if (stripDibHBitmap != IntPtr.Zero) { DeleteObject(stripDibHBitmap); stripDibHBitmap = IntPtr.Zero; }
        if (stripDibMemDc != IntPtr.Zero) { DeleteDC(stripDibMemDc); stripDibMemDc = IntPtr.Zero; }
        stripDibBits = IntPtr.Zero;
        stripDibW = 0;
        stripDibH = 0;
    }

    static void DisposeStripThemeResources()
    {
        if (stripFontLabel != null) { stripFontLabel.Dispose(); stripFontLabel = null; }
        if (stripFontVal != null) { stripFontVal.Dispose(); stripFontVal = null; }
        if (stripFontNet != null) { stripFontNet.Dispose(); stripFontNet = null; }
        if (stripFontBadge != null) { stripFontBadge.Dispose(); stripFontBadge = null; }
        if (stripFontBigLabel != null) { stripFontBigLabel.Dispose(); stripFontBigLabel = null; }
        if (stripFontBigVal != null) { stripFontBigVal.Dispose(); stripFontBigVal = null; }
        if (stripFontBigAux != null) { stripFontBigAux.Dispose(); stripFontBigAux = null; }
        if (stripFmt != null) { stripFmt.Dispose(); stripFmt = null; }
        if (stripNarrowFmt != null) { stripNarrowFmt.Dispose(); stripNarrowFmt = null; }
        if (stripClearBrush != null) { stripClearBrush.Dispose(); stripClearBrush = null; }
        if (stripBrushLabel != null) { stripBrushLabel.Dispose(); stripBrushLabel = null; }
        if (stripBrushVal != null) { stripBrushVal.Dispose(); stripBrushVal = null; }
        if (stripBrushModCpu != null) { stripBrushModCpu.Dispose(); stripBrushModCpu = null; }
        if (stripBrushModGpu != null) { stripBrushModGpu.Dispose(); stripBrushModGpu = null; }
        if (stripBrushModRam != null) { stripBrushModRam.Dispose(); stripBrushModRam = null; }
        if (stripBrushModDisk != null) { stripBrushModDisk.Dispose(); stripBrushModDisk = null; }
        if (stripBrushWarnOrange != null) { stripBrushWarnOrange.Dispose(); stripBrushWarnOrange = null; }
        if (stripBrushCritRed != null) { stripBrushCritRed.Dispose(); stripBrushCritRed = null; }
        if (stripBrushNetDownArrow != null) { stripBrushNetDownArrow.Dispose(); stripBrushNetDownArrow = null; }
        if (stripBrushNetDownVal != null) { stripBrushNetDownVal.Dispose(); stripBrushNetDownVal = null; }
        if (stripBrushNetUpArrow != null) { stripBrushNetUpArrow.Dispose(); stripBrushNetUpArrow = null; }
        if (stripBrushNetUpVal != null) { stripBrushNetUpVal.Dispose(); stripBrushNetUpVal = null; }
        if (stripBrushWeatherCond != null) { stripBrushWeatherCond.Dispose(); stripBrushWeatherCond = null; }
        if (stripBrushWeatherTemp != null) { stripBrushWeatherTemp.Dispose(); stripBrushWeatherTemp = null; }
        if (stripBrushNetGlow != null) { stripBrushNetGlow.Dispose(); stripBrushNetGlow = null; }
        if (stripBrushNetCore != null) { stripBrushNetCore.Dispose(); stripBrushNetCore = null; }
        if (stripPenCpu != null) { stripPenCpu.Dispose(); stripPenCpu = null; }
        if (stripPenGpu != null) { stripPenGpu.Dispose(); stripPenGpu = null; }
        if (stripPenRam != null) { stripPenRam.Dispose(); stripPenRam = null; }
        if (stripPenDisk != null) { stripPenDisk.Dispose(); stripPenDisk = null; }
        if (stripPenNetDown != null) { stripPenNetDown.Dispose(); stripPenNetDown = null; }
        if (stripPenNetUp != null) { stripPenNetUp.Dispose(); stripPenNetUp = null; }
        if (stripBrushNetDownFill != null) { stripBrushNetDownFill.Dispose(); stripBrushNetDownFill = null; }
        if (stripBrushNetUpFill != null) { stripBrushNetUpFill.Dispose(); stripBrushNetUpFill = null; }
        if (stripBrushNetSparkBg != null) { stripBrushNetSparkBg.Dispose(); stripBrushNetSparkBg = null; }
        if (stripPenNetSparkBase != null) { stripPenNetSparkBase.Dispose(); stripPenNetSparkBase = null; }
        if (stripTrackCpuBmp != null) { stripTrackCpuBmp.Dispose(); stripTrackCpuBmp = null; }
        if (stripTrackGpuBmp != null) { stripTrackGpuBmp.Dispose(); stripTrackGpuBmp = null; }
        if (stripTrackRamBmp != null) { stripTrackRamBmp.Dispose(); stripTrackRamBmp = null; }
        if (stripTrackDiskBmp != null) { stripTrackDiskBmp.Dispose(); stripTrackDiskBmp = null; }
        if (stripWeatherSunnyBmp != null) { stripWeatherSunnyBmp.Dispose(); stripWeatherSunnyBmp = null; }
        if (stripWeatherClearNightBmp != null) { stripWeatherClearNightBmp.Dispose(); stripWeatherClearNightBmp = null; }
        if (stripWeatherPartlyBmp != null) { stripWeatherPartlyBmp.Dispose(); stripWeatherPartlyBmp = null; }
        if (stripWeatherPartlyNightBmp != null) { stripWeatherPartlyNightBmp.Dispose(); stripWeatherPartlyNightBmp = null; }
        if (stripWeatherRainBmp != null) { stripWeatherRainBmp.Dispose(); stripWeatherRainBmp = null; }
        if (stripWeatherThunderBmp != null) { stripWeatherThunderBmp.Dispose(); stripWeatherThunderBmp = null; }
        if (stripWeatherFogBmp != null) { stripWeatherFogBmp.Dispose(); stripWeatherFogBmp = null; }
        if (stripWeatherSnowBmp != null) { stripWeatherSnowBmp.Dispose(); stripWeatherSnowBmp = null; }
        if (stripWeatherCloudyBmp != null) { stripWeatherCloudyBmp.Dispose(); stripWeatherCloudyBmp = null; }
        stripDiskRLabelW = 0f;
        stripDiskWGapW = 0f;
        stripDiskWLabelW = 0f;
        stripDiskValBoxW = 0f;
        stripDiskSpeedFixedW = 0f;
        stripBigValPctRightExt = null;
        stripBigLblDigitLeftPad = null;
        stripBigLblMinusLeftPad = 0;
        stripBigLblPlusLeftPad = 0;
        stripThemeResourcesValid = false;
    }

    static void DisposeStripGdi()
    {
        DisposeStripThemeResources();
        DisposeStripDib();
    }

    static bool ReadSystemUsesLightTheme()
    {
        if (stripTestEnabled && stripTestLightOverride >= 0) return stripTestLightOverride == 1;
        try
        {
            object v = Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "SystemUsesLightTheme", 0);
            if (v != null)
            {
                return Convert.ToInt32(v) == 1;
            }
        }
        catch { }
        return false;
    }

    static void RefreshStripTheme(bool logChange)
    {
        bool newLight = ReadSystemUsesLightTheme();
        if (newLight != stripLightTheme)
        {
            stripLightTheme = newLight;
            stripThemeResourcesValid = false;
            stripForceFullRedraw = true;
            if (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd) && !stripFullscreen)
            {
                RenderStripAndPresent(true, lastStripX, lastStripY, lastStripW, lastStripH);
            }
            WriteStdoutLine("TRAY_THEME:light=" + (newLight ? "1" : "0"));
            if (logChange)
            {
                StripLog("STRIP_THEME:light=" + (newLight ? "1" : "0"));
            }
        }
    }

    static void ResolveStripGaugeColors(string theme, bool light,
        out System.Drawing.Color cpuCol, out System.Drawing.Color gpuCol,
        out System.Drawing.Color ramCol, out System.Drawing.Color netCol,
        out System.Drawing.Color diskCol)
    {
        string t = (theme ?? "cyber-neon").ToLowerInvariant();
        if (t == "sapphire")
        {
            cpuCol = light ? System.Drawing.Color.FromArgb(29, 78, 216) : System.Drawing.Color.FromArgb(59, 130, 246);
            gpuCol = light ? System.Drawing.Color.FromArgb(2, 132, 199) : System.Drawing.Color.FromArgb(56, 189, 248);
            ramCol = light ? System.Drawing.Color.FromArgb(37, 99, 235) : System.Drawing.Color.FromArgb(96, 165, 250);
            netCol = light ? System.Drawing.Color.FromArgb(13, 148, 136) : System.Drawing.Color.FromArgb(6, 182, 212);
            diskCol = light ? System.Drawing.Color.FromArgb(67, 56, 202) : System.Drawing.Color.FromArgb(129, 140, 248);
        }
        else if (t == "emerald")
        {
            cpuCol = light ? System.Drawing.Color.FromArgb(4, 120, 87) : System.Drawing.Color.FromArgb(16, 185, 129);
            gpuCol = light ? System.Drawing.Color.FromArgb(15, 118, 110) : System.Drawing.Color.FromArgb(5, 150, 105);
            ramCol = light ? System.Drawing.Color.FromArgb(5, 150, 105) : System.Drawing.Color.FromArgb(52, 211, 153);
            netCol = light ? System.Drawing.Color.FromArgb(2, 132, 199) : System.Drawing.Color.FromArgb(45, 212, 191);
            diskCol = light ? System.Drawing.Color.FromArgb(109, 40, 217) : System.Drawing.Color.FromArgb(139, 92, 246);
        }
        else if (t == "stealth-dark")
        {
            cpuCol = light ? System.Drawing.Color.FromArgb(180, 83, 9) : System.Drawing.Color.FromArgb(245, 158, 11);
            gpuCol = light ? System.Drawing.Color.FromArgb(194, 65, 12) : System.Drawing.Color.FromArgb(217, 119, 6);
            ramCol = light ? System.Drawing.Color.FromArgb(51, 65, 85) : System.Drawing.Color.FromArgb(229, 231, 235);
            netCol = light ? System.Drawing.Color.FromArgb(4, 120, 87) : System.Drawing.Color.FromArgb(16, 185, 129);
            diskCol = light ? System.Drawing.Color.FromArgb(91, 33, 182) : System.Drawing.Color.FromArgb(167, 139, 250);
        }
        else
        {
            cpuCol = light ? System.Drawing.Color.FromArgb(2, 132, 199) : System.Drawing.Color.FromArgb(0, 242, 254);
            gpuCol = light ? System.Drawing.Color.FromArgb(124, 58, 237) : System.Drawing.Color.FromArgb(168, 85, 247);
            ramCol = light ? System.Drawing.Color.FromArgb(219, 39, 119) : System.Drawing.Color.FromArgb(248, 87, 166);
            netCol = light ? System.Drawing.Color.FromArgb(5, 150, 105) : System.Drawing.Color.FromArgb(16, 185, 129);
            diskCol = light ? System.Drawing.Color.FromArgb(79, 70, 229) : System.Drawing.Color.FromArgb(99, 102, 241);
        }
    }

    static System.Drawing.Bitmap CreateRingTrackBitmap(int boxSize, double scale, bool lightTheme, string badgeChar)
    {
        // Matches index.html ring-svg (22x22 inside 24x24 container, cx=11, cy=11, r=8) & style.css stroke-width: 2.8
        System.Drawing.Bitmap bmp = new System.Drawing.Bitmap(boxSize, boxSize, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.Clear(System.Drawing.Color.Transparent);

            float cx = boxSize / 2.0f;
            float cy = boxSize / 2.0f;
            float r = (float)(8.0 * scale);
            float d = r * 2.0f;
            System.Drawing.Color trackCol = lightTheme
                ? System.Drawing.Color.FromArgb(38, 15, 23, 42)
                : System.Drawing.Color.FromArgb(28, 255, 255, 255);
            using (System.Drawing.Pen trackPen = new System.Drawing.Pen(trackCol, (float)(2.8 * scale)))
            {
                g.DrawEllipse(trackPen, cx - r, cy - r, d, d);
            }

            System.Drawing.Color badgeCol = lightTheme
                ? System.Drawing.Color.FromArgb(255, 15, 23, 42)
                : System.Drawing.Color.FromArgb(255, 255, 255, 255);
            using (System.Drawing.SolidBrush badgeBrush = new System.Drawing.SolidBrush(badgeCol))
            using (System.Drawing.StringFormat sf = new System.Drawing.StringFormat())
            {
                sf.Alignment = System.Drawing.StringAlignment.Center;
                sf.LineAlignment = System.Drawing.StringAlignment.Center;
                g.DrawString(badgeChar, stripFontBadge, badgeBrush, new System.Drawing.RectangleF(0, 0.5f, boxSize, boxSize), sf);
            }
        }
        return bmp;
    }

    static System.Drawing.Bitmap GetWeatherStripBitmap(string kind)
    {
        if (kind == "sunny") return stripWeatherSunnyBmp;
        if (kind == "clear-night") return stripWeatherClearNightBmp;
        if (kind == "partly") return stripWeatherPartlyBmp;
        if (kind == "partly-night") return stripWeatherPartlyNightBmp;
        if (kind == "rain") return stripWeatherRainBmp;
        if (kind == "thunder") return stripWeatherThunderBmp;
        if (kind == "fog") return stripWeatherFogBmp;
        if (kind == "snow") return stripWeatherSnowBmp;
        return stripWeatherCloudyBmp;
    }

    static System.Drawing.Bitmap CreateWeatherSvgBitmap(string kind, int iconSize, bool lightTheme)
    {
        // Exact vector geometry from index.html & app.js weather-svg (viewBox="0 0 24 24", stroke-width="2")
        System.Drawing.Bitmap bmp = new System.Drawing.Bitmap(iconSize, iconSize, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            g.Clear(System.Drawing.Color.Transparent);

            float s = iconSize / 24.0f;
            g.ScaleTransform(s, s);

            if (kind == "sunny")
            {
                System.Drawing.Color strokeCol = lightTheme ? System.Drawing.Color.FromArgb(217, 119, 6) : System.Drawing.Color.FromArgb(245, 158, 11);
                using (System.Drawing.Pen p = new System.Drawing.Pen(strokeCol, 2.0f))
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    g.DrawEllipse(p, 8.0f, 8.0f, 8.0f, 8.0f);
                    g.DrawLine(p, 12.0f, 2.0f, 12.0f, 4.0f);
                    g.DrawLine(p, 12.0f, 20.0f, 12.0f, 22.0f);
                    g.DrawLine(p, 4.93f, 4.93f, 6.34f, 6.34f);
                    g.DrawLine(p, 17.66f, 17.66f, 19.07f, 19.07f);
                    g.DrawLine(p, 2.0f, 12.0f, 4.0f, 12.0f);
                    g.DrawLine(p, 20.0f, 12.0f, 22.0f, 12.0f);
                    g.DrawLine(p, 6.34f, 17.66f, 4.93f, 19.07f);
                    g.DrawLine(p, 19.07f, 4.93f, 17.66f, 6.34f);
                }
            }
            else if (kind == "clear-night")
            {
                System.Drawing.Color strokeCol = lightTheme ? System.Drawing.Color.FromArgb(79, 70, 229) : System.Drawing.Color.FromArgb(165, 180, 252);
                System.Drawing.Color fillCol = lightTheme ? System.Drawing.Color.FromArgb(56, 79, 70, 229) : System.Drawing.Color.FromArgb(64, 165, 180, 252);
                using (System.Drawing.Pen p = new System.Drawing.Pen(strokeCol, 2.0f))
                using (System.Drawing.SolidBrush fb = new System.Drawing.SolidBrush(fillCol))
                using (System.Drawing.SolidBrush sb = new System.Drawing.SolidBrush(strokeCol))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddArc(3.5f, 3.5f, 17.0f, 17.0f, 15.0f, 250.0f);
                    path.AddArc(10.3f, -0.7f, 14.4f, 14.4f, -154.5f, -134.9f);
                    path.CloseFigure();
                    g.FillPath(fb, path);
                    g.DrawPath(p, path);
                    g.FillEllipse(sb, 16.4f, 4.6f, 2.2f, 2.2f);
                }
            }
            else if (kind == "partly")
            {
                System.Drawing.Color sunCol = lightTheme ? System.Drawing.Color.FromArgb(217, 119, 6) : System.Drawing.Color.FromArgb(245, 158, 11);
                System.Drawing.Color cloudStroke = lightTheme ? System.Drawing.Color.FromArgb(37, 99, 235) : System.Drawing.Color.FromArgb(147, 197, 253);
                System.Drawing.Color cloudFill = lightTheme ? System.Drawing.Color.FromArgb(215, 239, 246, 255) : System.Drawing.Color.FromArgb(205, 30, 58, 138);
                using (System.Drawing.Pen sp = new System.Drawing.Pen(sunCol, 1.9f))
                {
                    sp.StartCap = sp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    g.DrawArc(sp, 4.5f, 5.2f, 6.4f, 6.4f, 135.0f, 225.0f);
                    g.DrawLine(sp, 7.7f, 2.2f, 7.7f, 3.5f);
                    g.DrawLine(sp, 2.2f, 8.4f, 3.3f, 8.4f);
                    g.DrawLine(sp, 3.8f, 4.3f, 4.8f, 5.3f);
                }
                using (System.Drawing.Pen cp = new System.Drawing.Pen(cloudStroke, 2.0f))
                using (System.Drawing.SolidBrush fb = new System.Drawing.SolidBrush(cloudFill))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    cp.StartCap = cp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    cp.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddLine(18.0f, 20.0f, 10.2f, 20.0f);
                    path.AddArc(4.2f, 8.0f, 12.0f, 12.0f, 90.0f, 250.0f);
                    path.AddLine(16.2f, 12.2f, 18.0f, 12.2f);
                    path.AddArc(14.1f, 12.2f, 7.8f, 7.8f, -90.0f, 180.0f);
                    path.CloseFigure();
                    g.FillPath(fb, path);
                    g.DrawPath(cp, path);
                }
            }
            else if (kind == "partly-night")
            {
                System.Drawing.Color moonCol = lightTheme ? System.Drawing.Color.FromArgb(79, 70, 229) : System.Drawing.Color.FromArgb(165, 180, 252);
                System.Drawing.Color cloudStroke = lightTheme ? System.Drawing.Color.FromArgb(37, 99, 235) : System.Drawing.Color.FromArgb(147, 197, 253);
                System.Drawing.Color cloudFill = lightTheme ? System.Drawing.Color.FromArgb(215, 239, 246, 255) : System.Drawing.Color.FromArgb(205, 30, 58, 138);
                using (System.Drawing.Pen mp = new System.Drawing.Pen(moonCol, 1.9f))
                using (System.Drawing.Drawing2D.GraphicsPath mPath = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    mp.StartCap = mp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    mPath.AddArc(3.2f, 2.8f, 9.2f, 9.2f, 110.0f, 175.0f);
                    mPath.AddArc(7.2f, 1.4f, 7.8f, 7.8f, -150.0f, -115.0f);
                    g.DrawPath(mp, mPath);
                }
                using (System.Drawing.Pen cp = new System.Drawing.Pen(cloudStroke, 2.0f))
                using (System.Drawing.SolidBrush fb = new System.Drawing.SolidBrush(cloudFill))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    cp.StartCap = cp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    cp.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddLine(18.0f, 20.0f, 10.2f, 20.0f);
                    path.AddArc(4.2f, 8.0f, 12.0f, 12.0f, 90.0f, 250.0f);
                    path.AddLine(16.2f, 12.2f, 18.0f, 12.2f);
                    path.AddArc(14.1f, 12.2f, 7.8f, 7.8f, -90.0f, 180.0f);
                    path.CloseFigure();
                    g.FillPath(fb, path);
                    g.DrawPath(cp, path);
                }
            }
            else if (kind == "rain")
            {
                System.Drawing.Color strokeCol = lightTheme ? System.Drawing.Color.FromArgb(2, 132, 199) : System.Drawing.Color.FromArgb(56, 189, 248);
                using (System.Drawing.Pen p = new System.Drawing.Pen(strokeCol, 2.0f))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    // M4 14.899 A7 7 0 1 1 15.71 8 H17.5 A4.5 4.5 0 0 1 20 16.242
                    path.AddArc(2.0f, 3.0f, 14.0f, 14.0f, 135.58f, 207.82f);
                    path.AddLine(15.71f, 8.0f, 17.5f, 8.0f);
                    path.AddArc(13.0f, 8.0f, 9.0f, 9.0f, -90.0f, 146.25f);
                    g.DrawPath(p, path);
                    g.DrawLine(p, 8.0f, 19.0f, 8.0f, 21.0f);
                    g.DrawLine(p, 12.0f, 17.0f, 12.0f, 19.0f);
                    g.DrawLine(p, 16.0f, 19.0f, 16.0f, 21.0f);
                }
            }
            else if (kind == "thunder")
            {
                System.Drawing.Color cloudCol = lightTheme ? System.Drawing.Color.FromArgb(59, 130, 246) : System.Drawing.Color.FromArgb(147, 197, 253);
                System.Drawing.Color boltCol = lightTheme ? System.Drawing.Color.FromArgb(217, 119, 6) : System.Drawing.Color.FromArgb(250, 204, 21);
                using (System.Drawing.Pen cp = new System.Drawing.Pen(cloudCol, 2.0f))
                using (System.Drawing.Pen bp = new System.Drawing.Pen(boltCol, 2.2f))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    cp.StartCap = cp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    cp.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddArc(2.0f, 3.0f, 14.0f, 14.0f, 135.58f, 207.82f);
                    path.AddLine(15.71f, 8.0f, 17.5f, 8.0f);
                    path.AddArc(13.0f, 8.0f, 9.0f, 9.0f, -90.0f, 146.25f);
                    g.DrawPath(cp, path);

                    bp.StartCap = bp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    bp.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    System.Drawing.PointF[] bolt = new System.Drawing.PointF[]
                    {
                        new System.Drawing.PointF(13.0f, 11.5f),
                        new System.Drawing.PointF(9.3f, 16.8f),
                        new System.Drawing.PointF(13.3f, 16.8f),
                        new System.Drawing.PointF(10.8f, 22.0f)
                    };
                    g.DrawLines(bp, bolt);
                }
            }
            else if (kind == "fog")
            {
                System.Drawing.Color fogCol = lightTheme ? System.Drawing.Color.FromArgb(100, 116, 139) : System.Drawing.Color.FromArgb(148, 163, 184);
                using (System.Drawing.Pen p = new System.Drawing.Pen(fogCol, 2.0f))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddArc(2.0f, 3.0f, 14.0f, 14.0f, 140.0f, 203.0f);
                    path.AddLine(15.71f, 8.0f, 17.5f, 8.0f);
                    path.AddArc(13.0f, 8.0f, 9.0f, 9.0f, -90.0f, 130.0f);
                    g.DrawPath(p, path);
                    g.DrawLine(p, 4.0f, 16.5f, 20.0f, 16.5f);
                    g.DrawLine(p, 6.0f, 20.2f, 18.0f, 20.2f);
                }
            }
            else if (kind == "snow")
            {
                System.Drawing.Color snowCol = lightTheme ? System.Drawing.Color.FromArgb(2, 132, 199) : System.Drawing.Color.FromArgb(186, 230, 253);
                using (System.Drawing.Pen p = new System.Drawing.Pen(snowCol, 2.0f))
                using (System.Drawing.SolidBrush sb = new System.Drawing.SolidBrush(snowCol))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    path.AddArc(2.0f, 3.0f, 14.0f, 14.0f, 135.58f, 207.82f);
                    path.AddLine(15.71f, 8.0f, 17.5f, 8.0f);
                    path.AddArc(13.0f, 8.0f, 9.0f, 9.0f, -90.0f, 146.25f);
                    g.DrawPath(p, path);
                    g.FillEllipse(sb, 7.0f, 18.5f, 2.2f, 2.2f);
                    g.FillEllipse(sb, 11.0f, 16.8f, 2.2f, 2.2f);
                    g.FillEllipse(sb, 15.0f, 18.5f, 2.2f, 2.2f);
                }
            }
            else // cloudy (default weather-svg from index.html & app.js)
            {
                System.Drawing.Color strokeCol = lightTheme ? System.Drawing.Color.FromArgb(37, 99, 235) : System.Drawing.Color.FromArgb(147, 197, 253);
                System.Drawing.Color fillCol = lightTheme ? System.Drawing.Color.FromArgb(52, 37, 99, 235) : System.Drawing.Color.FromArgb(58, 147, 197, 253);
                using (System.Drawing.Pen p = new System.Drawing.Pen(strokeCol, 2.0f))
                using (System.Drawing.SolidBrush fb = new System.Drawing.SolidBrush(fillCol))
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    p.StartCap = p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    // M17.5 19 H9 A7 7 0 1 1 15.71 10 H17.5 A4.5 4.5 0 1 1 17.5 19 Z
                    path.AddLine(17.5f, 19.0f, 9.0f, 19.0f);
                    path.AddArc(2.0f, 5.0f, 14.0f, 14.0f, 90.0f, 253.40f);
                    path.AddLine(15.71f, 10.0f, 17.5f, 10.0f);
                    path.AddArc(13.0f, 10.0f, 9.0f, 9.0f, -90.0f, 180.0f);
                    path.CloseFigure();
                    g.FillPath(fb, path);
                    g.DrawPath(p, path);
                }
            }
        }
        return bmp;
    }

    static float stripNetArrowW = 10f;

    static bool GetEffectiveStripLightTheme()
    {
        if (IsDesktopVerticalMode())
        {
            if (string.Equals(stripSideBgMode, "light", StringComparison.OrdinalIgnoreCase)) return true;
            if (string.Equals(stripSideBgMode, "dark", StringComparison.OrdinalIgnoreCase)) return false;
            return stripLightTheme;
        }
        return stripLightTheme;
    }

    static string NormalizeStripSize(string v)
    {
        return (v == "compact" || v == "large") ? v : "normal";
    }

    static string GetEffectiveStripSize()
    {
        string configured = NormalizeStripSize(stripSizeMode);
        if (stripIsDesktopCardMode) return configured;
        // The narrow left/right taskbar has a fixed width, so large text would only be clipped there
        if (stripIsNarrowTrayMode) return configured == "large" ? "normal" : configured;
        return stripAutoSize ?? configured;
    }

    static double GetStripVisualScale(double baseScale)
    {
        string size = GetEffectiveStripSize();
        if (size == "compact") return baseScale * 0.85;
        if (size == "large") return baseScale * 1.16;
        return baseScale;
    }

    // Worst-case tier 0 width of the strip at the given size (fullContent = with RAM usage, disk rate and
    // disk free space). Memoized so an auto-shrunk strip
    // does not rebuild its fonts and bitmaps on every metrics tick.
    static int GetWorstCaseWidthForSize(string size, double scale, List<string> orderList, string orderKey, bool fullContent)
    {
        StripDiskSnapshot ds = stripDiskSnap;
        string key = string.Format(CultureInfo.InvariantCulture, "{0}|{1:0.000}|{2}|{3}|{4}{5}{6}{7}{8}{9}|{10}|{11}|{12}|{13}|{14}|{15}|{16}",
            size, scale, orderKey, stripStyleMode,
            stripModCpu ? 1 : 0, stripModGpu ? 1 : 0, stripModRam ? 1 : 0, stripModNet ? 1 : 0, stripModWeather ? 1 : 0, stripModDisk ? 1 : 0,
            stripCpuMhzVal > 0 ? 1 : 0, stripGpuTempVal >= 100 ? 2 : (stripGpuTempVal >= 0 ? 1 : 0),
            stripDiskDisplayMode, ds.Mount, ds.Ok ? 1 : 0, ds.TotGB,
            fullContent ? FormatRamGbCompact(stripRamTotMB > 0 ? stripRamTotMB : stripRamUsedMB) + "+" + (stripRamUsedMB > 0 ? 1 : 0) : "base");
        bool textOnly = string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        bool withRam = fullContent && stripModRam && stripRamUsedMB > 0;
        bool withDiskIo = fullContent && stripModDisk && !textOnly;
        bool withDiskFree = fullContent && stripModDisk && textOnly;
        int width;
        if (stripWorstWidthMemo.TryGetValue(key, out width)) return width;

        string prevAuto = stripAutoSize;
        stripAutoSize = size;
        List<StripSlotLayout> probeSlots;
        width = BuildWorstCaseTemplate(0, scale, orderList, false, withRam, withDiskIo, withDiskFree, out probeSlots);
        stripAutoSize = prevAuto;

        if (stripWorstWidthMemo.Count >= 64) stripWorstWidthMemo.Clear();
        stripWorstWidthMemo[key] = width;
        return width;
    }

    static void EnsureStripThemeResources(double scale)
    {
        double vScale = GetStripVisualScale(scale);
        string effSize = GetEffectiveStripSize();
        string themeNow = stripThemeName ?? "cyber-neon";
        bool effectiveLight = GetEffectiveStripLightTheme();
        if (stripThemeResourcesValid && Math.Abs(stripCacheScale - vScale) < 0.01 &&
            string.Equals(stripCacheSize, effSize, StringComparison.Ordinal) &&
            stripCacheLight == effectiveLight && string.Equals(stripCacheTheme, themeNow, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }
        DisposeStripThemeResources();
        stripCacheScale = vScale;
        stripCacheSize = effSize;
        stripCacheLight = effectiveLight;
        stripCacheTheme = themeNow;
        stripForceFullRedraw = true;

        stripRingBoxSize = Math.Max(18, (int)Math.Round(24.0 * vScale));
        stripNetDotSize = Math.Max(9, (int)Math.Round(10.0 * vScale));
        stripWeatherIconSize = Math.Max(12, (int)Math.Round(18.0 * vScale));
        stripInnerGap = Math.Max(2, (int)Math.Round(4.0 * vScale));
        stripOuterPad = Math.Max(3, (int)Math.Round(4.0 * vScale));

        double labelPx = 8.2 * vScale;
        double netPx = 9.5 * vScale;
        double auxPx = 9.6 * vScale;
        if (effSize == "large")
        {
            // Secondary text (clock, temperature, usage, network rate) grows more than the main numbers
            labelPx = 10.4 * scale;
            netPx = 12.5 * scale;
            auxPx = 13.0 * scale;
        }
        else if (effSize == "normal" && !stripIsNarrowTrayMode && !stripIsDesktopCardMode)
        {
            // At 100% display scaling the secondary text would fall below 10px and become hard to read
            labelPx = Math.Max(labelPx, 10.0);
            netPx = Math.Max(netPx, 11.0);
            auxPx = Math.Max(auxPx, 11.0);
        }

        stripFontLabel = new System.Drawing.Font("Segoe UI", (float)labelPx, System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        stripFontVal = new System.Drawing.Font("Segoe UI", (float)(11.0 * vScale), System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        stripFontNet = new System.Drawing.Font("Segoe UI", (float)netPx, System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        stripFontBadge = new System.Drawing.Font("Segoe UI", (float)(8.0 * vScale), System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        stripFontBigLabel = new System.Drawing.Font("Segoe UI", (float)(13.4 * vScale), System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        stripFontBigVal = new System.Drawing.Font("Segoe UI", (float)(13.4 * vScale), System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel);
        System.Drawing.FontStyle auxFontStyle = (scale < 1.25) ? System.Drawing.FontStyle.Bold : System.Drawing.FontStyle.Regular;
        stripFontBigAux = new System.Drawing.Font("Segoe UI", (float)auxPx, auxFontStyle, System.Drawing.GraphicsUnit.Pixel);
        stripFmt = new System.Drawing.StringFormat(System.Drawing.StringFormat.GenericTypographic);
        stripFmt.FormatFlags |= System.Drawing.StringFormatFlags.NoWrap | System.Drawing.StringFormatFlags.MeasureTrailingSpaces;
        stripFmt.Trimming = System.Drawing.StringTrimming.None;
        if (stripNarrowFmt != null) stripNarrowFmt.Dispose();
        stripNarrowFmt = new System.Drawing.StringFormat(System.Drawing.StringFormat.GenericTypographic);
        stripNarrowFmt.FormatFlags |= System.Drawing.StringFormatFlags.NoWrap;
        stripNarrowFmt.Trimming = System.Drawing.StringTrimming.Character;

        using (System.Drawing.Bitmap sb = new System.Drawing.Bitmap(4, 4, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
        using (System.Drawing.Graphics sg = System.Drawing.Graphics.FromImage(sb))
        {
            sg.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            stripNetArrowW = MeasureGdiPlusWidth(sg, stripFontNet, "\u2193 ");
            stripDiskRLabelW = MeasureGdiPlusWidth(sg, stripFontLabel, "R ");
            stripDiskWGapW = MeasureGdiPlusWidth(sg, stripFontLabel, " ");
            stripDiskWLabelW = MeasureGdiPlusWidth(sg, stripFontLabel, "W ");
            string[] maxSamples = new string[] { "999M", "999K", "999B", "9.9M", "9.9K" };
            float maxValW = 0f;
            foreach (string ms in maxSamples)
            {
                float mw = MeasureGdiPlusWidth(sg, stripFontLabel, ms);
                if (mw > maxValW) maxValW = mw;
            }
            stripDiskValBoxW = maxValW;
            stripDiskSpeedFixedW = stripDiskRLabelW + stripDiskValBoxW + stripDiskWGapW + stripDiskWLabelW + stripDiskValBoxW;
        }

        int glyphOriginX = 8;
        int probeW = Math.Max(96, (int)Math.Ceiling(stripFontBigVal.Height * 4.5) + glyphOriginX * 2);
        int probeH = Math.Max(36, (int)Math.Ceiling(stripFontBigVal.Height * 1.4) + 8);
        using (System.Drawing.Bitmap gb = new System.Drawing.Bitmap(probeW, probeH, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
        using (System.Drawing.Graphics gg = System.Drawing.Graphics.FromImage(gb))
        using (System.Drawing.SolidBrush tb = new System.Drawing.SolidBrush(System.Drawing.Color.White))
        {
            gg.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            int lRel, rRel;
            stripBigValPctRightExt = new int[4];
            string[] pctSamples = new string[] { "0%", "88%", "100%", "--%" };
            for (int pi = 0; pi < pctSamples.Length; pi++)
            {
                MeasureGlyphHorizontalBounds(gg, gb, stripFontBigVal, tb, pctSamples[pi], glyphOriginX, out lRel, out rRel);
                stripBigValPctRightExt[pi] = rRel;
            }
            stripBigLblDigitLeftPad = new int[10];
            for (int di = 0; di < 10; di++)
            {
                MeasureGlyphHorizontalBounds(gg, gb, stripFontBigAux, tb, ((char)('0' + di)).ToString(), glyphOriginX, out lRel, out rRel);
                stripBigLblDigitLeftPad[di] = Math.Max(0, lRel);
            }
            MeasureGlyphHorizontalBounds(gg, gb, stripFontBigAux, tb, "-", glyphOriginX, out lRel, out rRel);
            stripBigLblMinusLeftPad = Math.Max(0, lRel);
            MeasureGlyphHorizontalBounds(gg, gb, stripFontBigAux, tb, "+", glyphOriginX, out lRel, out rRel);
            stripBigLblPlusLeftPad = Math.Max(0, lRel);
        }

        bool lt = effectiveLight;
        System.Drawing.Color cCpu, cGpu, cRam, cNet, cDisk;
        ResolveStripGaugeColors(themeNow, lt, out cCpu, out cGpu, out cRam, out cNet, out cDisk);

        stripClearBrush = new System.Drawing.SolidBrush(lt
            ? System.Drawing.Color.FromArgb(1, 255, 255, 255)
            : System.Drawing.Color.FromArgb(1, 0, 0, 0));

        stripBrushLabel = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(51, 65, 85) : System.Drawing.Color.FromArgb(148, 163, 184));
        stripBrushVal = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(15, 23, 42) : System.Drawing.Color.FromArgb(255, 255, 255));
        stripBrushModCpu = new System.Drawing.SolidBrush(cCpu);
        stripBrushModGpu = new System.Drawing.SolidBrush(cGpu);
        stripBrushModRam = new System.Drawing.SolidBrush(cRam);
        stripBrushModDisk = new System.Drawing.SolidBrush(cDisk);
        stripBrushWarnOrange = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(194, 90, 0) : System.Drawing.Color.FromArgb(245, 158, 11));
        stripBrushCritRed = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(220, 38, 38) : System.Drawing.Color.FromArgb(239, 68, 68));
        // iStat-style Vivid Blue (Download) & Vivid Red (Upload)
        System.Drawing.Color netDownCol = lt
            ? System.Drawing.Color.FromArgb(29, 78, 216)    // #1D4ED8
            : System.Drawing.Color.FromArgb(56, 189, 248);  // #38BDF8
        System.Drawing.Color netUpCol = lt
            ? System.Drawing.Color.FromArgb(220, 38, 38)    // #DC2626
            : System.Drawing.Color.FromArgb(248, 113, 113); // #F87171
        stripNetDownColor = netDownCol;
        stripNetUpColor = netUpCol;
        stripBrushNetDownArrow = new System.Drawing.SolidBrush(netDownCol);
        stripBrushNetDownVal = new System.Drawing.SolidBrush(netDownCol);
        stripBrushNetUpArrow = new System.Drawing.SolidBrush(netUpCol);
        stripBrushNetUpVal = new System.Drawing.SolidBrush(netUpCol);
        float sparkWDown = Math.Max(1.2f, (float)(1.3 * vScale));
        float sparkWUp = Math.Max(1.1f, (float)(1.25 * vScale));
        stripPenNetDown = new System.Drawing.Pen(netDownCol, sparkWDown);
        stripPenNetUp = new System.Drawing.Pen(netUpCol, sparkWUp);
        stripPenNetDown.StartCap = stripPenNetDown.EndCap = System.Drawing.Drawing2D.LineCap.Round;
        stripPenNetUp.StartCap = stripPenNetUp.EndCap = System.Drawing.Drawing2D.LineCap.Round;
        stripPenNetDown.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
        stripPenNetUp.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
        stripBrushNetDownFill = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(lt ? 42 : 48, netDownCol.R, netDownCol.G, netDownCol.B));
        stripBrushNetUpFill = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(lt ? 28 : 34, netUpCol.R, netUpCol.G, netUpCol.B));
        stripBrushNetSparkBg = new System.Drawing.SolidBrush(System.Drawing.Color.Transparent);
        stripPenNetSparkBase = new System.Drawing.Pen(lt ? System.Drawing.Color.FromArgb(30, 15, 23, 42) : System.Drawing.Color.FromArgb(26, 255, 255, 255), 1.0f);
        stripBrushWeatherCond = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(30, 41, 59) : System.Drawing.Color.FromArgb(203, 213, 225));
        stripBrushWeatherTemp = new System.Drawing.SolidBrush(lt ? System.Drawing.Color.FromArgb(29, 78, 216) : System.Drawing.Color.FromArgb(147, 197, 253));
        stripNetColor = cNet;
        stripBrushNetGlow = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(80, cNet.R, cNet.G, cNet.B));
        stripBrushNetCore = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(179, cNet.R, cNet.G, cNet.B));

        float penW = (float)(2.8 * scale);
        stripPenCpu = new System.Drawing.Pen(cCpu, penW);
        stripPenGpu = new System.Drawing.Pen(cGpu, penW);
        stripPenRam = new System.Drawing.Pen(cRam, penW);
        stripPenDisk = new System.Drawing.Pen(cDisk, penW);
        stripPenCpu.StartCap = stripPenCpu.EndCap = System.Drawing.Drawing2D.LineCap.Round;
        stripPenGpu.StartCap = stripPenGpu.EndCap = System.Drawing.Drawing2D.LineCap.Round;
        stripPenRam.StartCap = stripPenRam.EndCap = System.Drawing.Drawing2D.LineCap.Round;
        stripPenDisk.StartCap = stripPenDisk.EndCap = System.Drawing.Drawing2D.LineCap.Round;

        stripTrackCpuBmp = CreateRingTrackBitmap(stripRingBoxSize, vScale, lt, "C");
        stripTrackGpuBmp = CreateRingTrackBitmap(stripRingBoxSize, vScale, lt, "G");
        stripTrackRamBmp = CreateRingTrackBitmap(stripRingBoxSize, vScale, lt, "M");
        StripDiskSnapshot ds = stripDiskSnap;
        string dkChar = GetDiskKindBadgeCached(ds.Mount);
        stripCacheDiskBadge = dkChar;
        stripTrackDiskBmp = CreateRingTrackBitmap(stripRingBoxSize, vScale, lt, dkChar);

        stripWeatherSunnyBmp = CreateWeatherSvgBitmap("sunny", stripWeatherIconSize, lt);
        stripWeatherClearNightBmp = CreateWeatherSvgBitmap("clear-night", stripWeatherIconSize, lt);
        stripWeatherPartlyBmp = CreateWeatherSvgBitmap("partly", stripWeatherIconSize, lt);
        stripWeatherPartlyNightBmp = CreateWeatherSvgBitmap("partly-night", stripWeatherIconSize, lt);
        stripWeatherRainBmp = CreateWeatherSvgBitmap("rain", stripWeatherIconSize, lt);
        stripWeatherThunderBmp = CreateWeatherSvgBitmap("thunder", stripWeatherIconSize, lt);
        stripWeatherFogBmp = CreateWeatherSvgBitmap("fog", stripWeatherIconSize, lt);
        stripWeatherSnowBmp = CreateWeatherSvgBitmap("snow", stripWeatherIconSize, lt);
        stripWeatherCloudyBmp = CreateWeatherSvgBitmap("cloudy", stripWeatherIconSize, lt);

        stripThemeResourcesValid = true;
    }

    static bool EnsureStripDibSurface(int w, int h)
    {
        if (w <= 0 || h <= 0) return false;
        if (stripDibBitmap != null && stripDibW == w && stripDibH == h) return true;
        DisposeStripDib();

        BITMAPINFOHEADER bmi = new BITMAPINFOHEADER();
        bmi.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        bmi.biWidth = w;
        bmi.biHeight = -h;
        bmi.biPlanes = 1;
        bmi.biBitCount = 32;
        bmi.biCompression = 0;

        IntPtr bits;
        IntPtr hBmp = CreateDIBSection(IntPtr.Zero, ref bmi, 0, out bits, IntPtr.Zero, 0);
        if (hBmp == IntPtr.Zero || bits == IntPtr.Zero) return false;

        IntPtr memDc = CreateCompatibleDC(IntPtr.Zero);
        if (memDc == IntPtr.Zero)
        {
            DeleteObject(hBmp);
            return false;
        }
        IntPtr oldBmp = SelectObject(memDc, hBmp);
        System.Drawing.Bitmap bmp = new System.Drawing.Bitmap(w, h, w * 4, System.Drawing.Imaging.PixelFormat.Format32bppPArgb, bits);
        System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(bmp);
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
        g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;

        stripDibMemDc = memDc;
        stripDibHBitmap = hBmp;
        stripDibOldBitmap = oldBmp;
        stripDibBits = bits;
        stripDibBitmap = bmp;
        stripDibGraphics = g;
        stripDibW = w;
        stripDibH = h;
        stripForceFullRedraw = true;
        return true;
    }

    static float MeasureGdiPlusWidth(System.Drawing.Graphics g, System.Drawing.Font font, string text)
    {
        if (g == null || font == null || string.IsNullOrEmpty(text)) return 0f;
        return g.MeasureString(text, font, 1000, stripFmt).Width;
    }

    static void MeasureGlyphHorizontalBounds(System.Drawing.Graphics g, System.Drawing.Bitmap bmp, System.Drawing.Font font, System.Drawing.Brush brush, string text, int originX, out int leftRelX, out int rightRelX)
    {
        leftRelX = 0;
        rightRelX = 0;
        if (g == null || bmp == null || font == null || string.IsNullOrEmpty(text)) return;
        g.Clear(System.Drawing.Color.Transparent);
        g.DrawString(text, font, brush, (float)originX, 4.0f, stripFmt);
        int minX = bmp.Width;
        int maxX = -1;
        for (int x = 0; x < bmp.Width; x++)
        {
            for (int y = 0; y < bmp.Height; y++)
            {
                if (bmp.GetPixel(x, y).A >= 15)
                {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    break;
                }
            }
        }
        if (maxX >= minX)
        {
            leftRelX = minX - originX;
            rightRelX = maxX - originX;
        }
    }

    static int GetTextOnlyAuxVisualGapPx(double scale)
    {
        return Math.Max(3, (int)Math.Round(2.2 * scale, MidpointRounding.AwayFromZero));
    }

    static int GetTextOnlyAuxWideGapPx(double scale)
    {
        int minGap = GetTextOnlyAuxVisualGapPx(scale);
        return Math.Max(minGap, (int)Math.Round(4.0 * scale, MidpointRounding.AwayFromZero));
    }

    static int GetCachedBigValPctRightExt(string valStr)
    {
        if (stripBigValPctRightExt != null && stripBigValPctRightExt.Length >= 4 && !string.IsNullOrEmpty(valStr))
        {
            if (valStr == "--%") return stripBigValPctRightExt[3];
            if (valStr.Length <= 2) return stripBigValPctRightExt[0];
            if (valStr.Length == 3) return stripBigValPctRightExt[1];
            return stripBigValPctRightExt[2];
        }
        return 0;
    }

    static float GetFontBaselineOffsetPx(System.Drawing.Font font)
    {
        if (font == null) return 0f;
        var ff = font.FontFamily;
        float em = ff.GetEmHeight(font.Style);
        if (em <= 0f) return 0f;
        return font.Size * ff.GetCellAscent(font.Style) / em;
    }

    static string FormatDiskFreeCompact(int totGB, int usedGB)
    {
        int freeGB = Math.Max(0, totGB - usedGB);
        if (freeGB >= 1000)
        {
            double tb = freeGB / 1000.0;
            return "+" + tb.ToString("0.0", CultureInfo.InvariantCulture) + "T";
        }
        return "+" + freeGB.ToString(CultureInfo.InvariantCulture) + "G";
    }

    static bool ShouldShowDiskFreeAux(bool allowDiskFree, StripDiskSnapshot ds = null)
    {
        StripDiskSnapshot snap = ds ?? stripDiskSnap;
        return allowDiskFree
            && string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal)
            && string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal)
            && snap.Ok
            && snap.TotGB > 0;
    }

    static int GetCachedBigLabelLeftPad(char firstChar)
    {
        if (stripBigLblDigitLeftPad != null && firstChar >= '0' && firstChar <= '9')
        {
            return stripBigLblDigitLeftPad[firstChar - '0'];
        }
        if (firstChar == '-') return stripBigLblMinusLeftPad;
        if (firstChar == '+') return stripBigLblPlusLeftPad;
        return 0;
    }

    static float ComputeTextOnlyAuxX(System.Drawing.Graphics g, float vx, string valStr, string auxTxt, double scale, bool useLeftPad, bool useWideGap, float slotRightEdge)
    {
        float vxInt = (float)Math.Round(vx);
        int rightExt = GetCachedBigValPctRightExt(valStr);
        int leftPad = (useLeftPad && !string.IsNullOrEmpty(auxTxt)) ? GetCachedBigLabelLeftPad(auxTxt[0]) : 0;
        int minGap = GetTextOnlyAuxVisualGapPx(scale);
        int gapPx = useWideGap ? GetTextOnlyAuxWideGapPx(scale) : minGap;
        if (useWideGap && g != null && slotRightEdge > 0f && !string.IsNullOrEmpty(auxTxt))
        {
            int auxSpan = (int)Math.Ceiling(MeasureGdiPlusWidth(g, stripFontBigAux, auxTxt));
            int baseX = (int)vxInt + rightExt + 1 - leftPad;
            if (baseX + gapPx + auxSpan > slotRightEdge)
            {
                int maxFitGap = (int)Math.Floor(slotRightEdge) - baseX - auxSpan;
                gapPx = Math.Max(minGap, Math.Min(gapPx, maxFitGap));
            }
        }
        return vxInt + rightExt + 1 + gapPx - leftPad;
    }

    static float MeasureTextOnlyGaugeWidth(System.Drawing.Graphics mg, string lbl, string valSample, string auxSample, double scale, bool useLeftPad)
    {
        float lblW = MeasureGdiPlusWidth(mg, stripFontBigLabel, lbl + " ");
        float vx = (float)Math.Round(lblW);
        if (string.IsNullOrEmpty(auxSample))
        {
            return vx + MeasureGdiPlusWidth(mg, stripFontBigVal, valSample);
        }
        float auxX = ComputeTextOnlyAuxX(mg, vx, valSample, auxSample, scale, useLeftPad, true, 0f);
        return auxX + MeasureGdiPlusWidth(mg, stripFontBigAux, auxSample);
    }

    static List<string> GetStripOrderSnapshot(out string orderKey)
    {
        lock (stripOrderLock)
        {
            orderKey = stripActiveOrderKey ?? "";
            return new List<string>(stripModuleOrder);
        }
    }

    static int RoundUpQuant(int width, int quant)
    {
        if (quant <= 1) return width;
        return ((width + quant - 1) / quant) * quant;
    }

    static string GetFormattedDiskDisplayLine(bool withDrivePrefix, StripDiskSnapshot ds = null)
    {
        StripDiskSnapshot snap = ds ?? stripDiskSnap;
        string driveChar = (!string.IsNullOrEmpty(snap.Mount)) ? snap.Mount.Substring(0, 1).ToUpperInvariant() : "C";
        if (string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal))
        {
            if (snap.Ok && snap.TotGB > 0)
            {
                int pct = Math.Min(100, Math.Max(0, (int)Math.Round(snap.UsedGB * 100.0 / snap.TotGB)));
                return withDrivePrefix ? (driveChar + ": " + pct + "%") : (pct + "%");
            }
            return withDrivePrefix ? (driveChar + ": --") : "--%";
        }
        return (snap.Ok && snap.TotGB > 0)
            ? ((withDrivePrefix ? (driveChar + ": ") : "") + snap.UsedGB.ToString(CultureInfo.InvariantCulture) + "/" + snap.TotGB.ToString(CultureInfo.InvariantCulture) + "G")
            : (withDrivePrefix ? (driveChar + ": --") : "--/--G");
    }

    static string BuildWorstDiskGbSample(int totGb, string driveChar)
    {
        string pfx = (string.IsNullOrEmpty(driveChar) ? "C" : driveChar) + ": ";
        if (totGb <= 0) return pfx + "999/999G";
        string d = new string('8', totGb.ToString(CultureInfo.InvariantCulture).Length);
        return pfx + d + "/" + d + "G";
    }

    static bool TryMeasureSlotRawWidth(System.Drawing.Graphics mg, string kind, int tier, double scale, bool dynamic, bool allowRamSub, bool allowDiskIo, bool allowDiskFree, out int rawWidth)
    {
        rawWidth = 0;
        bool isTextOnly = string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        int inner = (tier >= 2) ? Math.Max(2, (int)Math.Round(3.0 * scale)) : stripInnerGap;
        bool shortLbl = (tier >= 3);
        bool includeUpload = (tier < 4);
        bool includeWeather = (tier < 2);
        int textExtra = dynamic
            ? Math.Max(1, (int)Math.Round(1.0 * scale))
            : Math.Max(2, (int)Math.Round(2.0 * scale));
        int quant = Math.Max(2, (int)Math.Round(2.0 * scale));

        if (kind == "cpu" && stripModCpu)
        {
            string lbl = shortLbl ? "C" : "CPU";
            bool hasClk = (stripCpuMhzVal > 0);
            if (isTextOnly)
            {
                string clkSample = hasClk ? "8.8G" : "";
                float cw = MeasureTextOnlyGaugeWidth(mg, lbl, "100%", clkSample, scale, false);
                rawWidth = RoundUpQuant((int)Math.Ceiling(cw) + textExtra, quant);
                return true;
            }
            string lblLine = (hasClk && tier <= 1) ? (lbl + " 8.8G") : (hasClk && !shortLbl ? (lbl + " 8.8G") : lbl);
            int txtW = (int)Math.Ceiling(Math.Max(MeasureGdiPlusWidth(mg, stripFontLabel, lblLine), MeasureGdiPlusWidth(mg, stripFontVal, "100%"))) + textExtra;
            rawWidth = RoundUpQuant(stripRingBoxSize + inner + txtW, quant);
            return true;
        }
        if (kind == "gpu" && stripModGpu)
        {
            string lbl = shortLbl ? "G" : "GPU";
            int gTemp = stripGpuTempVal;
            string sampleVal = (gTemp >= 100) ? "888\u00B0C" : ((gTemp >= 0) ? "88\u00B0C" : "");
            if (isTextOnly)
            {
                float gw = MeasureTextOnlyGaugeWidth(mg, lbl, "100%", sampleVal, scale, false);
                rawWidth = RoundUpQuant((int)Math.Ceiling(gw) + textExtra, quant);
                return true;
            }
            string lblLine = (!string.IsNullOrEmpty(sampleVal)) ? (lbl + " " + sampleVal) : lbl;
            float valW = MeasureGdiPlusWidth(mg, stripFontVal, "100%");
            int txtW = (int)Math.Ceiling(Math.Max(MeasureGdiPlusWidth(mg, stripFontLabel, lblLine), valW)) + textExtra;
            rawWidth = RoundUpQuant(stripRingBoxSize + inner + txtW, quant);
            return true;
        }
        if (kind == "ram" && stripModRam)
        {
            string lbl = shortLbl ? "R" : "RAM";
            bool useRamSub = allowRamSub && (tier <= 1) && (stripRamUsedMB > 0);
            string ramSample = useRamSub
                ? FormatRamGbCompact(stripRamTotMB > 0 ? stripRamTotMB : stripRamUsedMB)
                : "";
            if (isTextOnly)
            {
                float rw = MeasureTextOnlyGaugeWidth(mg, lbl, "100%", ramSample, scale, false);
                rawWidth = RoundUpQuant((int)Math.Ceiling(rw) + textExtra, quant);
                return true;
            }
            string lblLine = (!string.IsNullOrEmpty(ramSample) && tier <= 1) ? (lbl + " " + ramSample) : lbl;
            int txtW = (int)Math.Ceiling(Math.Max(MeasureGdiPlusWidth(mg, stripFontLabel, lblLine), MeasureGdiPlusWidth(mg, stripFontVal, "100%"))) + textExtra;
            rawWidth = RoundUpQuant(stripRingBoxSize + inner + txtW, quant);
            return true;
        }
        if (kind == "net" && stripModNet)
        {
            float baseW = MeasureGdiPlusWidth(mg, stripFontNet, "\u2193 999.9K");
            float netW = baseW;
            if (dynamic)
            {
                string rxTxt = "\u2193 " + FormatIStatNetRate(stripNetRxBps, stripRxStr);
                string txTxt = "\u2191 " + FormatIStatNetRate(stripNetTxBps, stripTxStr);
                float curW = Math.Max(MeasureGdiPlusWidth(mg, stripFontNet, rxTxt), includeUpload ? MeasureGdiPlusWidth(mg, stripFontNet, txTxt) : 0f);
                netW = Math.Max(baseW, curW);
            }
            int txtW = (int)Math.Ceiling(netW) + textExtra;
            rawWidth = RoundUpQuant(stripNetDotSize + inner + txtW, quant);
            return true;
        }
        if (kind == "weather" && stripModWeather && includeWeather)
        {
            float condW;
            string tempSample;
            if (dynamic)
            {
                string cond = stripWeatherCondStr ?? "\uD750\uB9BC";
                condW = MeasureGdiPlusWidth(mg, stripFontLabel, cond);
                tempSample = string.IsNullOrEmpty(stripTempStr) ? "--\u00B0C" : stripTempStr;
            }
            else
            {
                condW = Math.Max(MeasureGdiPlusWidth(mg, stripFontLabel, "Cloudy"), MeasureGdiPlusWidth(mg, stripFontLabel, "\uAD6C\uB984\uB9CE\uC74C"));
                tempSample = "-99\u00B0C";
            }
            int txtW = (int)Math.Ceiling(Math.Max(condW, MeasureGdiPlusWidth(mg, stripFontVal, tempSample))) + textExtra;
            rawWidth = RoundUpQuant(stripWeatherIconSize + inner + txtW, quant);
            return true;
        }
        if (kind == "disk" && stripModDisk)
        {
            StripDiskSnapshot ds = stripDiskSnap;
            string driveChar = (!string.IsNullOrEmpty(ds.Mount)) ? ds.Mount.Substring(0, 1).ToUpperInvariant() : "C";
            bool isPct = string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal);
            if (isTextOnly)
            {
                string disp = GetFormattedDiskDisplayLine(true, ds);
                float mw;
                if (ShouldShowDiskFreeAux(allowDiskFree, ds))
                {
                    string freeSample = (MeasureGdiPlusWidth(mg, stripFontBigAux, "+999G") >= MeasureGdiPlusWidth(mg, stripFontBigAux, "+99.9T"))
                        ? "+999G"
                        : "+99.9T";
                    mw = MeasureTextOnlyGaugeWidth(mg, driveChar + ":", "100%", freeSample, scale, true);
                }
                else
                {
                    string sample = isPct ? "C: 100%" : "C: 9999/9999G";
                    if (dynamic)
                    {
                        mw = MeasureGdiPlusWidth(mg, stripFontBigVal, disp);
                        if (isPct) mw = Math.Max(mw, MeasureGdiPlusWidth(mg, stripFontBigVal, sample));
                    }
                    else
                    {
                        mw = MeasureGdiPlusWidth(mg, stripFontBigVal, sample);
                    }
                }
                rawWidth = RoundUpQuant((int)Math.Ceiling(mw) + textExtra, quant);
                return true;
            }
            float line1W;
            float line2W;
            if (tier >= 2)
            {
                line1W = 0f;
                line2W = Math.Max(MeasureGdiPlusWidth(mg, stripFontVal, "C: 100%"), MeasureGdiPlusWidth(mg, stripFontVal, driveChar + ": 100%"));
                if (dynamic)
                {
                    string actualCap = GetFormattedDiskDisplayLine(true, ds);
                    line2W = Math.Max(line2W, MeasureGdiPlusWidth(mg, stripFontVal, actualCap));
                }
            }
            else
            {
                bool useDiskIo = allowDiskIo && (tier == 0);
                if (useDiskIo)
                {
                    line1W = stripDiskSpeedFixedW;
                }
                else
                {
                    line1W = Math.Max(
                        MeasureGdiPlusWidth(mg, stripFontLabel, "999M"),
                        MeasureGdiPlusWidth(mg, stripFontLabel, "8.8M"));
                }
                if (isPct)
                {
                    string capLine = GetFormattedDiskDisplayLine(true, ds);
                    line2W = Math.Max(MeasureGdiPlusWidth(mg, stripFontVal, capLine), MeasureGdiPlusWidth(mg, stripFontVal, driveChar + ": 100%"));
                }
                else
                {
                    string capLine = GetFormattedDiskDisplayLine(true, ds);
                    string gbSample = BuildWorstDiskGbSample(ds.TotGB, driveChar);
                    line2W = Math.Max(MeasureGdiPlusWidth(mg, stripFontVal, capLine), MeasureGdiPlusWidth(mg, stripFontVal, gbSample));
                }
            }
            int txtW = (int)Math.Ceiling(Math.Max(line1W, line2W)) + Math.Max(1, (int)Math.Round(1.0 * scale));
            rawWidth = RoundUpQuant(stripRingBoxSize + inner + txtW, quant);
            return true;
        }
        return false;
    }

    static int ResolveSlotReservedWidth(string kind, int neededW, int tier, double scale, DateTime nowUtc, bool allowUniform, bool allowRamSub, bool allowDiskIo, bool allowDiskFree)
    {
        int gpuTempTier = (stripGpuTempVal >= 100) ? 2 : ((stripGpuTempVal >= 0) ? 1 : 0);
        int cpuClkOn = (stripCpuMhzVal > 0) ? 1 : 0;
        bool useRamSub = allowRamSub && (tier <= 1) && (stripRamUsedMB > 0);
        string ramCtx = useRamSub ? ("1:" + FormatRamGbCompact(stripRamTotMB > 0 ? stripRamTotMB : stripRamUsedMB)) : "0";
        bool isPctDisk = string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal);
        StripDiskSnapshot ds = stripDiskSnap;
        int diskTotDigits = (!isPctDisk && ds.Ok && ds.TotGB > 0) ? ds.TotGB.ToString(CultureInfo.InvariantCulture).Length : 0;
        bool useDiskIoCtx = allowDiskIo && (tier == 0) && stripModDisk && !string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        bool useDiskFreeCtx = ShouldShowDiskFreeAux(allowDiskFree, ds);
        string diskCtx = ((ds.Mount ?? "C:").Trim().ToUpperInvariant()) + ":" + diskTotDigits.ToString(CultureInfo.InvariantCulture) + ":" + (useDiskIoCtx ? 1 : 0) + ":" + (useDiskFreeCtx ? 1 : 0);
        string ctxKey = string.Format(CultureInfo.InvariantCulture, "{0}|{1:0.00}|{2}|{3}|{4}|{5}|{6}|{7}|{8}|{9}|{10}|{11}",
            tier,
            scale,
            stripStyleMode ?? "default",
            GetEffectiveStripSize(),
            stripDiskDisplayMode ?? "gb",
            gpuTempTier,
            cpuClkOn,
            ramCtx,
            allowUniform ? 1 : 0,
            diskCtx,
            stripTargetMonitorIndex,
            stripActiveOrderKey ?? "");
        if (kind == "weather" && !string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal))
        {
            // A new weather word gets its own width, so the slot can also become narrower again
            ctxKey += "|" + (stripWeatherCondStr ?? "");
        }
        SlotWidthState st;
        if (!slotWidthStates.TryGetValue(kind, out st))
        {
            st = new SlotWidthState();
            slotWidthStates[kind] = st;
        }
        if (st.ReservedW <= 0 || !string.Equals(st.ContextKey, ctxKey, StringComparison.Ordinal))
        {
            // Layout/module/style/monitor config changed: allow clean recalculation (grow or shrink)
            st.ReservedW = neededW;
            st.ContextKey = ctxKey;
            st.UnderSinceUtc = DateTime.MinValue;
            st.UnderPeakW = 0;
            st.LastIncreaseUtc = DateTime.MinValue;
        }
        else if (neededW > st.ReservedW)
        {
            // Upward ratchet only during normal metric updates (prevents SetWindowPos churn)
            st.ReservedW = neededW;
            st.UnderSinceUtc = DateTime.MinValue;
            st.UnderPeakW = 0;
            st.LastIncreaseUtc = nowUtc;
        }
        return st.ReservedW;
    }

    static int BuildTemplateFromOrder(int tier, double scale, List<string> order, bool worstCase, bool commitSlotState, bool allowUniform, bool allowRamSub, bool allowDiskIo, bool allowDiskFree, out List<StripSlotLayout> slots)
    {
        EnsureStripThemeResources(scale);
        double vScale = GetStripVisualScale(scale);
        int gap = (tier >= 2) ? Math.Max(2, (int)Math.Round(3.5 * vScale)) : Math.Max(3, (int)Math.Round(5.5 * vScale));
        DateTime nowUtc = DateTime.UtcNow;

        List<string> activeKinds = new List<string>();
        List<int> rawWidths = new List<int>();
        List<int> widths = new List<int>();
        using (System.Drawing.Bitmap scratch = new System.Drawing.Bitmap(4, 4, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
        using (System.Drawing.Graphics mg = System.Drawing.Graphics.FromImage(scratch))
        {
            mg.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            foreach (string rawKind in order)
            {
                string kind = rawKind.ToLowerInvariant();
                int sw;
                if (TryMeasureSlotRawWidth(mg, kind, tier, vScale, !worstCase, allowRamSub, allowDiskIo, allowDiskFree, out sw))
                {
                    activeKinds.Add(kind);
                    rawWidths.Add(sw);
                    widths.Add(sw);
                }
            }
        }

        bool isTextOnly = string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        bool useDiskIoNow = allowDiskIo && (tier == 0) && !isTextOnly && stripModDisk;
        bool diskLongException = useDiskIoNow || !string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal);
        bool appliedUniform = false;
        if (allowUniform && !isTextOnly && tier <= 1)
        {
            int maxGaugeW = 0;
            int gaugeCount = 0;
            for (int i = 0; i < activeKinds.Count; i++)
            {
                string k = activeKinds[i];
                if (k == "cpu" || k == "gpu" || k == "ram")
                {
                    gaugeCount++;
                    if (rawWidths[i] > maxGaugeW) maxGaugeW = rawWidths[i];
                }
                else if (k == "disk")
                {
                    gaugeCount++;
                    if (!diskLongException && rawWidths[i] > maxGaugeW)
                    {
                        maxGaugeW = rawWidths[i];
                    }
                }
            }
            if (gaugeCount > 0 && maxGaugeW > 0)
            {
                for (int i = 0; i < activeKinds.Count; i++)
                {
                    string k = activeKinds[i];
                    if (k == "cpu" || k == "gpu" || k == "ram")
                    {
                        widths[i] = maxGaugeW;
                        rawWidths[i] = maxGaugeW;
                    }
                    else if (k == "disk")
                    {
                        int dW = diskLongException ? Math.Max(rawWidths[i], maxGaugeW) : maxGaugeW;
                        widths[i] = dW;
                        rawWidths[i] = dW;
                    }
                }
                appliedUniform = true;
            }
        }
        lastBuildAppliedUniform = appliedUniform;

        if (commitSlotState)
        {
            for (int i = 0; i < activeKinds.Count; i++)
            {
                widths[i] = ResolveSlotReservedWidth(activeKinds[i], rawWidths[i], tier, vScale, nowUtc, appliedUniform, allowRamSub, useDiskIoNow, allowDiskFree);
            }
        }

        if (commitSlotState && stripTraceEnabled)
        {
            StringBuilder ts = new StringBuilder();
            StringBuilder ch = new StringBuilder();
            for (int i = 0; i < activeKinds.Count; i++)
            {
                string k = activeKinds[i];
                int rw = rawWidths[i];
                int resW = widths[i];
                if (i > 0) ts.Append(",");
                ts.Append(k).Append(":").Append(rw).Append("/").Append(resW);
                int prevW;
                if (prevTraceReservedW.TryGetValue(k, out prevW) && prevW != resW)
                {
                    if (ch.Length > 0) ch.Append(",");
                    ch.Append(k).Append(":").Append(prevW).Append("->").Append(resW).Append(resW > prevW ? "(inc)" : "(dec)");
                }
                prevTraceReservedW[k] = resW;
            }
            lastTraceSnapshot = "changed=[" + (ch.Length > 0 ? ch.ToString() : "init") + "]|uniform=" + (appliedUniform ? 1 : 0) + "|ramsub=" + ((allowRamSub && tier <= 1 && stripRamUsedMB > 0) ? 1 : 0) + "|diskio=" + (useDiskIoNow ? 1 : 0) + "|slots=[" + ts.ToString() + "]";
        }

        slots = new List<StripSlotLayout>(activeKinds.Count);
        if (activeKinds.Count == 0)
        {
            return (int)Math.Round(120.0 * scale);
        }

        int sumW = 0;
        for (int i = 0; i < widths.Count; i++) sumW += widths[i];
        int totalW = sumW + (widths.Count - 1) * gap + stripOuterPad * 2;

        // Place slots from right (tray edge) toward left so right-aligned slots stay anchored
        StripSlotLayout[] arranged = new StripSlotLayout[activeKinds.Count];
        int rightCursor = totalW - stripOuterPad;
        for (int i = activeKinds.Count - 1; i >= 0; i--)
        {
            int sx = rightCursor - widths[i];
            arranged[i] = new StripSlotLayout { Kind = activeKinds[i], X = sx, Width = widths[i] };
            rightCursor = sx - gap;
        }
        slots.AddRange(arranged);
        return totalW;
    }

    static int BuildWorstCaseTemplate(int tier, double scale, List<string> order, bool allowUniform, bool allowRamSub, bool allowDiskIo, bool allowDiskFree, out List<StripSlotLayout> slots)
    {
        return BuildTemplateFromOrder(tier, scale, order, true, false, allowUniform, allowRamSub, allowDiskIo, allowDiskFree, out slots);
    }

    static bool SlotsLayoutEquals(List<StripSlotLayout> a, List<StripSlotLayout> b)
    {
        if (a == null || b == null || a.Count != b.Count) return false;
        for (int i = 0; i < a.Count; i++)
        {
            if (a[i].X != b[i].X || a[i].Y != b[i].Y || a[i].Width != b[i].Width || a[i].RowH != b[i].RowH || !string.Equals(a[i].Kind, b[i].Kind, StringComparison.Ordinal))
            {
                return false;
            }
        }
        return true;
    }

    static void ReadTaskbarAlignmentAndWidgets(out int taskbarAl, out int taskbarDa)
    {
        taskbarAl = 1;
        taskbarDa = 0;
        try
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced", false))
            {
                if (key != null)
                {
                    object al = key.GetValue("TaskbarAl");
                    if (al != null) taskbarAl = Convert.ToInt32(al);
                    object da = key.GetValue("TaskbarDa");
                    if (da != null) taskbarDa = Convert.ToInt32(da);
                }
            }
        }
        catch { }
    }

    static string NormalizeStripPosMode(string raw)
    {
        string p = (raw ?? "").Trim().ToLowerInvariant();
        if (p == "left" || p == "right" || p == "desktop-left" || p == "desktop-right") return p;
        return "auto";
    }

    static bool IsDesktopVerticalMode()
    {
        string p = stripPositionMode ?? "auto";
        return string.Equals(p, "desktop-left", StringComparison.OrdinalIgnoreCase)
            || string.Equals(p, "desktop-right", StringComparison.OrdinalIgnoreCase);
    }

    static string ResolveEffectiveStripPosition(int taskbarAl)
    {
        if (string.Equals(stripPositionMode, "desktop-left", StringComparison.OrdinalIgnoreCase)) return "desktop-left";
        if (string.Equals(stripPositionMode, "desktop-right", StringComparison.OrdinalIgnoreCase)) return "desktop-right";
        if (string.Equals(stripPositionMode, "left", StringComparison.OrdinalIgnoreCase)) return "left";
        if (string.Equals(stripPositionMode, "right", StringComparison.OrdinalIgnoreCase)) return "right";
        // auto: TaskbarAl==1 (center Start) -> left, TaskbarAl==0 (left Start) -> right
        return (taskbarAl == 0) ? "right" : "left";
    }

    static int BuildVerticalSlots(double scale, double vScale, int fixedRowWidth, int maxTotalH, out int cardW, out int cardH, out string orderKey, out List<StripSlotLayout> vertSlots)
    {
        orderKey = "";
        List<string> orderList = GetStripOrderSnapshot(out orderKey);
        DateTime nowUtc = DateTime.UtcNow;

        List<string> activeKinds = new List<string>();
        List<int> rawWidths = new List<int>();
        using (System.Drawing.Bitmap scratch = new System.Drawing.Bitmap(4, 4, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
        using (System.Drawing.Graphics mg = System.Drawing.Graphics.FromImage(scratch))
        {
            mg.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            foreach (string rawKind in orderList)
            {
                string kind = rawKind.ToLowerInvariant();
                int sw;
                if (TryMeasureSlotRawWidth(mg, kind, 0, vScale, false, true, true, false, out sw))
                {
                    sw = ResolveSlotReservedWidth(kind, sw, 0, vScale, nowUtc, false, true, true, false);
                    activeKinds.Add(kind);
                    rawWidths.Add(sw);
                }
            }
        }

        if (activeKinds.Count == 0)
        {
            activeKinds.Add("cpu");
            rawWidths.Add((int)Math.Round(100.0 * vScale));
        }

        int maxSlotW = 0;
        for (int i = 0; i < rawWidths.Count; i++)
        {
            if (rawWidths[i] > maxSlotW) maxSlotW = rawWidths[i];
        }
        int quant = Math.Max(4, (int)Math.Round(4.0 * scale));
        int padX = Math.Max(6, (int)Math.Round(10.0 * vScale));
        int padY = Math.Max(6, (int)Math.Round(10.0 * vScale));
        int twoLineH = stripFontLabel.Height + Math.Max(1, (int)Math.Round(2.0 * vScale)) + stripFontVal.Height;
        int rowH = Math.Max(stripRingBoxSize + (int)Math.Round(10.0 * vScale), twoLineH + (int)Math.Round(10.0 * vScale));
        int rowGap = Math.Max(4, (int)Math.Round(6.0 * vScale));

        if (fixedRowWidth > 0)
        {
            cardW = fixedRowWidth;
            padX = Math.Max(4, Math.Min(padX, (cardW - 40) / 8));
        }
        else
        {
            cardW = RoundUpQuant(padX * 2 + maxSlotW, quant);
        }
        int slotW = Math.Max(32, cardW - padX * 2);

        cardH = padY * 2 + activeKinds.Count * rowH + Math.Max(0, activeKinds.Count - 1) * rowGap;
        if (maxTotalH > 0 && cardH > maxTotalH)
        {
            cardH = maxTotalH;
            rowH = Math.Max(22, (cardH - padY * 2 - Math.Max(0, activeKinds.Count - 1) * 2) / activeKinds.Count);
            rowGap = 2;
        }

        vertSlots = new List<StripSlotLayout>(activeKinds.Count);
        int curY = padY;
        for (int i = 0; i < activeKinds.Count; i++)
        {
            vertSlots.Add(new StripSlotLayout
            {
                Kind = activeKinds[i],
                X = padX,
                Y = curY,
                Width = slotW,
                RowH = rowH
            });
            curY += rowH + rowGap;
        }
        return activeKinds.Count;
    }

    static void UnregisterAppBar()
    {
        IntPtr target = appBarRegisteredHwnd;
        if (appBarRegistered && target != IntPtr.Zero)
        {
            appBarRegistered = false;
            appBarRegisteredHwnd = IntPtr.Zero;
            try
            {
                APPBARDATA abd = new APPBARDATA();
                abd.cbSize = (uint)Marshal.SizeOf(typeof(APPBARDATA));
                abd.hWnd = target;
                SHAppBarMessage(ABM_REMOVE, ref abd);
                StripLog(string.Format("APPBAR_REMOVED:hwnd=0x{0:X}", target.ToInt64()));
            }
            catch { }
        }
    }

    static double GetPrimaryDpiScale()
    {
        try
        {
            using (var dg = System.Drawing.Graphics.FromHwnd(IntPtr.Zero))
            {
                return Math.Max(1.0, Math.Min(3.0, dg.DpiY / 96.0));
            }
        }
        catch { }
        return 1.0;
    }

    class OrderedMonitorEntry
    {
        public IntPtr Handle;
        public RECT MonitorRc;
        public RECT WorkRc;
        public bool IsPrimary;
    }

    static List<OrderedMonitorEntry> GetOrderedMonitors()
    {
        var list = new List<OrderedMonitorEntry>();
        try
        {
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr data)
            {
                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                if (GetMonitorInfo(hMon, ref mi))
                {
                    list.Add(new OrderedMonitorEntry
                    {
                        Handle = hMon,
                        MonitorRc = mi.rcMonitor,
                        WorkRc = mi.rcWork,
                        IsPrimary = ((mi.dwFlags & 1) != 0)
                    });
                }
                return true;
            }, IntPtr.Zero);
            list.Sort((a, b) =>
            {
                int ap = a.IsPrimary ? 0 : 1;
                int bp = b.IsPrimary ? 0 : 1;
                if (ap != bp) return ap.CompareTo(bp);
                int cx = a.MonitorRc.Left.CompareTo(b.MonitorRc.Left);
                return (cx != 0) ? cx : a.MonitorRc.Top.CompareTo(b.MonitorRc.Top);
            });
        }
        catch { }
        return list;
    }

    static IntPtr GetTargetMonitorHandle()
    {
        var mons = GetOrderedMonitors();
        if (mons.Count == 0) return IntPtr.Zero;
        int idx = stripTargetMonitorIndex;
        if (idx < 0 || idx >= mons.Count) idx = 0;
        return mons[idx].Handle;
    }

    static IntPtr FindTargetTrayWindow(out IntPtr targetMon)
    {
        targetMon = GetTargetMonitorHandle();
        var mons = GetOrderedMonitors();
        int idx = stripTargetMonitorIndex;
        if (idx <= 0 || idx >= mons.Count || mons.Count <= 1)
        {
            return FindWindow("Shell_TrayWnd", null);
        }
        IntPtr secondaryTray = IntPtr.Zero;
        IntPtr wantedMon = targetMon;
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hWnd)) return true;
            StringBuilder cs = new StringBuilder(64);
            GetClassName(hWnd, cs, 64);
            if (string.Equals(cs.ToString(), "Shell_SecondaryTrayWnd", StringComparison.OrdinalIgnoreCase))
            {
                IntPtr hMon = MonitorFromWindow(hWnd, MONITOR_DEFAULTTONEAREST);
                if (hMon == wantedMon)
                {
                    secondaryTray = hWnd;
                    return false;
                }
            }
            return true;
        }, IntPtr.Zero);
        if (secondaryTray != IntPtr.Zero) return secondaryTray;
        return FindWindow("Shell_TrayWnd", null);
    }

    static bool ComputeDesktopVerticalRect(IntPtr hTray, out int x, out int y, out int w, out int h)
    {
        RECT monRc = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
        RECT waRc = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1040 };
        IntPtr hMon = GetTargetMonitorHandle();
        if (hMon == IntPtr.Zero) hMon = MonitorFromWindow(hTray != IntPtr.Zero ? hTray : stripHostHwnd, MONITOR_DEFAULTTOPRIMARY);
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (hMon != IntPtr.Zero && GetMonitorInfo(hMon, ref mi))
        {
            monRc = mi.rcMonitor;
            waRc = mi.rcWork;
        }
        int waW = Math.Max(320, waRc.Right - waRc.Left);
        int waH = Math.Max(240, waRc.Bottom - waRc.Top);

        double dpiScale = GetPrimaryDpiScale();
        stripCurrentScale = dpiScale;
        stripIsNarrowTrayMode = false;
        stripIsDesktopCardMode = true;
        EnsureStripThemeResources(dpiScale);
        double vScale = GetStripVisualScale(dpiScale);

        string cardSize = GetEffectiveStripSize();
        double baseCardDip = (cardSize == "compact") ? 140.0 : ((cardSize == "large") ? 186.0 : 148.0);
        w = Math.Min(Math.Max(100, waW - 120), (int)Math.Round(baseCardDip * dpiScale));

        string orderKey;
        List<string> orderList = GetStripOrderSnapshot(out orderKey);
        List<string> activeKinds = new List<string>();
        foreach (string rawKind in orderList)
        {
            string k = rawKind.ToLowerInvariant();
            if ((k == "cpu" && stripModCpu) || (k == "gpu" && stripModGpu) || (k == "ram" && stripModRam) ||
                (k == "net" && stripModNet) || (k == "weather" && stripModWeather) || (k == "disk" && stripModDisk))
            {
                activeKinds.Add(k);
            }
        }
        if (activeKinds.Count == 0) activeKinds.Add("cpu");

        int padX = Math.Max(8, (int)Math.Round(10.0 * vScale));
        int headerRow1H = Math.Max(18, (int)Math.Round(20.0 * vScale));
        int headerRowGap = Math.Max(2, (int)Math.Round(3.0 * vScale));
        int sliderRowH = Math.Max(14, (int)Math.Round(16.0 * vScale));
        int headerH = headerRow1H + headerRowGap + sliderRowH;
        int headerGap = Math.Max(4, (int)Math.Round(5.0 * vScale));
        int padTop = Math.Max(8, (int)Math.Round(8.0 * vScale));
        int padBot = Math.Max(10, (int)Math.Round(12.0 * vScale));
        int rowGap = Math.Max(5, (int)Math.Round(6.0 * vScale));
        int uniformRowH = Math.Max(40, (int)Math.Round(50.0 * vScale));

        int totalContentH = padTop + headerH + headerGap + padBot + Math.Max(0, activeKinds.Count - 1) * rowGap;
        List<int> rowHeights = new List<int>(activeKinds.Count);
        foreach (string k in activeKinds)
        {
            int rh = uniformRowH;
            rowHeights.Add(rh);
            totalContentH += rh;
        }
        int topProtect = Math.Max(44, (int)Math.Round(56.0 * dpiScale));
        int botProtect = Math.Max(8, (int)Math.Round(12.0 * dpiScale));
        int maxCardH = Math.Max(180, waH - Math.Max(topProtect + botProtect, (int)Math.Round(24.0 * dpiScale)));
        if (totalContentH > maxCardH)
        {
            rowGap = 4;
            double availRows = Math.Max(1, maxCardH - (padTop + headerH + headerGap + padBot) - Math.Max(0, activeKinds.Count - 1) * rowGap);
            double curRows = Math.Max(1, totalContentH - (padTop + headerH + headerGap + padBot) - Math.Max(0, activeKinds.Count - 1) * rowGap);
            double shrink = availRows / curRows;
            totalContentH = padTop + headerH + headerGap + padBot + Math.Max(0, activeKinds.Count - 1) * rowGap;
            for (int i = 0; i < rowHeights.Count; i++)
            {
                rowHeights[i] = Math.Max(28, (int)Math.Floor(rowHeights[i] * shrink));
                totalContentH += rowHeights[i];
            }
        }
        h = totalContentH;
        slideMonitorRc = monRc;
        slideWorkAreaRc = waRc;

        int minTopY = Math.Max(waRc.Top, monRc.Top) + topProtect;
        int maxBotY = Math.Max(minTopY, waRc.Bottom - h - botProtect);
        if (sideDragging)
        {
            y = Math.Max(minTopY, Math.Min(maxBotY, slideY));
        }
        else if (stripSideOffsetYDip >= 0)
        {
            int targetY = waRc.Top + (int)Math.Round(stripSideOffsetYDip * dpiScale);
            y = Math.Max(minTopY, Math.Min(maxBotY, targetY));
        }
        else if (string.Equals(stripSideAlignY, "top", StringComparison.OrdinalIgnoreCase))
        {
            y = minTopY;
        }
        else if (string.Equals(stripSideAlignY, "bottom", StringComparison.OrdinalIgnoreCase))
        {
            y = maxBotY;
        }
        else
        {
            y = Math.Max(minTopY, Math.Min(maxBotY, waRc.Top + Math.Max(8, (waH - h) / 2)));
        }

        int btnH = Math.Max(16, (int)Math.Round(18.0 * vScale));
        int btnY = padTop + Math.Max(0, (headerRow1H - btnH) / 2);
        int btnGap = Math.Max(3, (int)Math.Round(3.0 * vScale));
        int retW = Math.Max(16, (int)Math.Round(18.0 * vScale));
        int pinW = Math.Max(16, (int)Math.Round(18.0 * vScale));
        int curRightX = w - padX;
        sideReturnHitRect = new System.Drawing.Rectangle(curRightX - retW, btnY, retW, btnH);
        curRightX -= retW + btnGap;
        sidePinHitRect = new System.Drawing.Rectangle(curRightX - pinW, btnY, pinW, btnH);

        int sliderY = padTop + headerRow1H + headerRowGap;
        sideOpacityHitRect = new System.Drawing.Rectangle(padX - 2, Math.Max(padTop + headerRow1H, sliderY - 2), Math.Max(40, w - padX * 2 + 4), sliderRowH + 4);
        int icoSize = Math.Max(9, (int)Math.Round(10.0 * vScale));
        int valW = Math.Max(28, (int)Math.Round(34.0 * vScale));
        int trackGap = Math.Max(5, (int)Math.Round(6.0 * vScale));
        sideOpacityIcoRect = new System.Drawing.Rectangle(padX, sliderY + (sliderRowH - icoSize) / 2, icoSize, icoSize);
        sideOpacityValRect = new System.Drawing.Rectangle(w - padX - valW, sliderY, valW, sliderRowH);
        int trackX = padX + icoSize + trackGap;
        int trackW = Math.Max(24, (w - padX - valW - trackGap) - trackX);
        sideOpacityTrackRect = new System.Drawing.Rectangle(trackX, sliderY, trackW, sliderRowH);

        bool isLeft = string.Equals(stripPositionMode, "desktop-left", StringComparison.OrdinalIgnoreCase);
        int edgeMargin = isLeft
            ? Math.Max(8, (int)Math.Round(10.0 * dpiScale))
            : Math.Max(16, (int)Math.Round(22.0 * dpiScale));
        slideShownX = isLeft ? (monRc.Left + edgeMargin) : (monRc.Right - w - edgeMargin);
        slideHiddenX = isLeft ? (monRc.Left - w - edgeMargin) : (monRc.Right + edgeMargin);

        if (!sideDragging)
        {
            slideY = y;
            if (testSlideOpen || stripSidePinned)
            {
                slideState = SLIDE_SHOWN;
                slideCurX = slideShownX;
            }
            else if (slideState == SLIDE_HIDDEN)
            {
                slideCurX = slideHiddenX;
            }
            else if (slideState == SLIDE_SHOWN && !slideAnimTimerRunning)
            {
                slideCurX = slideShownX;
            }
        }
        else
        {
            y = slideY;
        }
        x = slideCurX;

        List<StripSlotLayout> vertSlots = new List<StripSlotLayout>(activeKinds.Count);
        int curY = padTop + headerH + headerGap;
        int slotW = Math.Max(40, w - padX * 2);
        for (int i = 0; i < activeKinds.Count; i++)
        {
            vertSlots.Add(new StripSlotLayout
            {
                Kind = activeKinds[i],
                X = padX,
                Y = curY,
                Width = slotW,
                RowH = rowHeights[i]
            });
            curY += rowHeights[i] + rowGap;
        }

        string layoutKey = string.Format("desktop_slide|{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}|{9}|{10}|{11}|{12}",
            monRc.Right - monRc.Left, monRc.Bottom - monRc.Top, GetEffectiveStripLightTheme() ? 1 : 0, orderKey, stripPositionMode, stripSizeMode, stripGpuTempVal >= 0 ? 1 : 0, stripSideAlignY, stripSidePinned ? 1 : 0, stripSideOpacity, stripSideOffsetYDip, stripCpuMhzVal > 0 ? 1 : 0, stripRamUsedMB > 0 ? 1 : 0);

        bool structuralChange = (layoutKey != stripLayoutKey) || stripLayoutDirty || stripHeldW <= 0 || !stripIsPopupMode;
        bool slotsChanged = !SlotsLayoutEquals(stripSlots, vertSlots);
        if (structuralChange || slotsChanged || w != stripHeldW || h != lastStripH)
        {
            stripLayoutDirty = false;
            stripLayoutKey = layoutKey;
            stripCompactTier = 0;
            stripHeldW = w;
            stripFixedW = w;
            stripLastMeasuredW = w;
            stripLastWorstW = w;
            stripLastMaxW = w;
            stripSlots = vertSlots;
            stripForceFullRedraw = true;
            if (!string.Equals(orderKey, stripPrevLoggedOrder, StringComparison.Ordinal))
            {
                stripPrevLoggedOrder = orderKey;
                StripLog("STRIP_ORDER:" + orderKey);
            }
        }

        stripLastAnchorX = slideShownX;
        stripLastGapPx = edgeMargin;
        return true;
    }

    static bool ComputeVerticalTrayRect(IntPtr hTray, RECT wa, int trayW, int trayH, string detectedEdge, out int x, out int y, out int w, out int h)
    {
        int maxWidthCap = Math.Max(58, trayW - 4);
        w = Math.Min(92, maxWidthCap);
        double vTrayScale = Math.Max(0.72, Math.Min(1.22, (w - 4) / 70.0));
        stripCurrentScale = vTrayScale;
        stripIsNarrowTrayMode = true;
        stripIsDesktopCardMode = false;
        EnsureStripThemeResources(vTrayScale);
        double vScale = GetStripVisualScale(vTrayScale);

        int maxAvailH = Math.Max(120, trayH - 12);
        int notifyTop = trayH - (int)Math.Round(180.0 * vTrayScale);
        int rebarBottom = (int)Math.Round(60.0 * vTrayScale);

        if (string.IsNullOrEmpty(testTrayEdge) && hTray != IntPtr.Zero)
        {
            IntPtr hNotify = FindWindowEx(hTray, IntPtr.Zero, "TrayNotifyWnd", null);
            if (hNotify != IntPtr.Zero)
            {
                RECT rNotify;
                if (GetWindowRect(hNotify, out rNotify))
                {
                    POINT pt = new POINT { X = rNotify.Left, Y = rNotify.Top };
                    MapWindowPoints(IntPtr.Zero, hTray, ref pt, 1);
                    if (pt.Y > 60 && pt.Y <= trayH) notifyTop = pt.Y;
                }
            }
            IntPtr hRebar = FindWindowEx(hTray, IntPtr.Zero, "ReBarWindow32", null);
            if (hRebar != IntPtr.Zero && IsWindowVisible(hRebar))
            {
                RECT rRebar;
                if (GetWindowRect(hRebar, out rRebar))
                {
                    POINT ptR = new POINT { X = rRebar.Left, Y = rRebar.Bottom };
                    MapWindowPoints(IntPtr.Zero, hTray, ref ptR, 1);
                    if (ptR.Y > 0 && ptR.Y < notifyTop - 60) rebarBottom = ptR.Y + 6;
                }
            }
            maxAvailH = Math.Max(120, notifyTop - rebarBottom - 6);
        }

        string orderKey;
        List<string> orderList = GetStripOrderSnapshot(out orderKey);
        List<string> activeKinds = new List<string>();
        foreach (string rawKind in orderList)
        {
            string k = rawKind.ToLowerInvariant();
            if ((k == "cpu" && stripModCpu) || (k == "gpu" && stripModGpu) || (k == "ram" && stripModRam) ||
                (k == "net" && stripModNet) || (k == "weather" && stripModWeather) || (k == "disk" && stripModDisk))
            {
                activeKinds.Add(k);
            }
        }
        if (activeKinds.Count == 0) activeKinds.Add("cpu");

        int padY = Math.Max(4, (int)Math.Round(6.0 * vScale));
        int rowGap = Math.Max(4, (int)Math.Round(5.0 * vScale));
        int twoLineBase = stripFontLabel.Height + stripFontVal.Height + Math.Max(6, (int)Math.Round(8.0 * vScale));
        int totalNeeded = padY * 2 + Math.Max(0, activeKinds.Count - 1) * rowGap;
        List<int> rowHeights = new List<int>(activeKinds.Count);
        foreach (string k in activeKinds)
        {
            int rh = twoLineBase;
            if (k == "gpu" && stripGpuTempVal >= 0) rh += stripFontLabel.Height + 2;
            else if (k == "net") rh = stripFontNet.Height * 2 + Math.Max(12, (int)Math.Round(15.0 * vScale)) + Math.Max(8, (int)Math.Round(10.0 * vScale));
            else if (k == "disk") rh += stripFontLabel.Height + Math.Max(4, (int)Math.Round(4.0 * vScale));
            else if (k == "weather") rh = stripWeatherIconSize + stripFontVal.Height + stripFontLabel.Height + Math.Max(8, (int)Math.Round(10.0 * vScale));
            rowHeights.Add(rh);
            totalNeeded += rh;
        }
        if (totalNeeded > maxAvailH)
        {
            rowGap = 2;
            double shrink = (double)(maxAvailH - padY * 2 - Math.Max(0, activeKinds.Count - 1) * rowGap) / Math.Max(1, totalNeeded - padY * 2 - Math.Max(0, activeKinds.Count - 1) * rowGap);
            totalNeeded = padY * 2 + Math.Max(0, activeKinds.Count - 1) * rowGap;
            for (int i = 0; i < rowHeights.Count; i++)
            {
                rowHeights[i] = Math.Max(24, (int)Math.Floor(rowHeights[i] * shrink));
                totalNeeded += rowHeights[i];
            }
        }
        h = totalNeeded;

        List<StripSlotLayout> vertSlots = new List<StripSlotLayout>(activeKinds.Count);
        int curY = padY;
        int slotW = Math.Max(32, w - 4);
        for (int i = 0; i < activeKinds.Count; i++)
        {
            vertSlots.Add(new StripSlotLayout
            {
                Kind = activeKinds[i],
                X = 2,
                Y = curY,
                Width = slotW,
                RowH = rowHeights[i]
            });
            curY += rowHeights[i] + rowGap;
        }

        string layoutKey = string.Format("vtray_narrow|{0}|{1}|{2}|{3}|{4}|{5}|{6}",
            trayW, trayH, stripLightTheme ? 1 : 0, orderKey, detectedEdge, stripSizeMode, stripGpuTempVal >= 0 ? 1 : 0);
        bool structuralChange = (layoutKey != stripLayoutKey) || stripLayoutDirty || stripHeldW <= 0;
        bool slotsChanged = !SlotsLayoutEquals(stripSlots, vertSlots);
        if (structuralChange || slotsChanged || w != stripHeldW)
        {
            stripLayoutDirty = false;
            stripLayoutKey = layoutKey;
            stripCompactTier = 0;
            stripHeldW = w;
            stripFixedW = w;
            stripLastMeasuredW = w;
            stripLastWorstW = w;
            stripLastMaxW = w;
            stripSlots = vertSlots;
            stripForceFullRedraw = true;
            if (!string.Equals(orderKey, stripPrevLoggedOrder, StringComparison.Ordinal))
            {
                stripPrevLoggedOrder = orderKey;
                StripLog("STRIP_ORDER:" + orderKey);
            }
        }

        if (testTrayEdge == "left")
        {
            x = wa.Left + 2;
            y = Math.Max(wa.Top + 8, wa.Bottom - h - (int)Math.Round(180.0 * vTrayScale));
        }
        else if (testTrayEdge == "right")
        {
            x = Math.Max(wa.Left + 2, wa.Right - w - 2);
            y = Math.Max(wa.Top + 8, wa.Bottom - h - (int)Math.Round(180.0 * vTrayScale));
        }
        else
        {
            x = 2;
            y = Math.Max(rebarBottom, Math.Min(trayH - h - 4, notifyTop - h - 4));
        }
        stripLastAnchorX = notifyTop;
        stripLastGapPx = Math.Max(0, notifyTop - (y + h));
        return true;
    }

    static bool TryGetTaskListScreenRect(IntPtr hTray, out RECT taskRc)
    {
        taskRc = new RECT();
        try
        {
            IntPtr hRebar = FindWindowEx(hTray, IntPtr.Zero, "ReBarWindow32", null);
            if (hRebar != IntPtr.Zero)
            {
                IntPtr hSw = FindWindowEx(hRebar, IntPtr.Zero, "MSTaskSwWClass", null);
                if (hSw != IntPtr.Zero)
                {
                    IntPtr hList = FindWindowEx(hSw, IntPtr.Zero, "MSTaskListWClass", null);
                    IntPtr target = (hList != IntPtr.Zero) ? hList : hSw;
                    if (GetWindowRect(target, out taskRc) && taskRc.Right > taskRc.Left) return true;
                }
            }
            IntPtr hDirect = FindWindowEx(hTray, IntPtr.Zero, "MSTaskListWClass", null);
            if (hDirect != IntPtr.Zero && GetWindowRect(hDirect, out taskRc) && taskRc.Right > taskRc.Left) return true;
        }
        catch { }
        return false;
    }

    // True for the buttons that belong to the icon side of the taskbar (Start, Search, Task view, Widgets, apps)
    static bool IsTaskbarIconButton(bool isButton, string cls, string aid, double left, double right, int trayW, int taskbarAl)
    {
        if (!isButton || right <= left) return false;
        if (cls.StartsWith("SystemTray.", StringComparison.OrdinalIgnoreCase)) return false;
        if (aid.IndexOf("Widgets", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            // Next to the tray (left-aligned icons) or alone on the far left (centered icons) it is not part of the row
            return taskbarAl == 0 && (left + right) * 0.5 < trayW * 0.5;
        }
        if (aid.StartsWith("Appid:", StringComparison.OrdinalIgnoreCase) ||
            cls.IndexOf("TaskListButton", StringComparison.OrdinalIgnoreCase) >= 0 ||
            aid == "StartButton" || aid == "SearchButton" || aid == "TaskViewButton" ||
            aid.IndexOf("Overflow", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            return true;
        }
        return taskbarAl == 0 && right < trayW * 0.68;
    }

    // Moves the published icon extent toward a new reading. Growing toward the strip applies at once,
    // freed room only after it stayed free for a second. Returns true when the published value changed.
    static bool StepIconExtent(ref int curL, ref int curR, int newL, int newR, ref long shrinkSinceMs, long nowMs)
    {
        if (newL == curL && newR == curR)
        {
            shrinkSinceMs = 0;
            return false;
        }
        bool encroaches = curR < 0 || newR > curR || newL < curL;
        if (!encroaches)
        {
            if (shrinkSinceMs == 0) shrinkSinceMs = nowMs;
            if (nowMs - shrinkSinceMs < 1000) return false;
        }
        curL = newL;
        curR = newR;
        shrinkSinceMs = 0;
        return true;
    }

    static int ScanTaskbarUiaObstacleWithCache(IntPtr hTray, RECT trayRc, int trayW, int minAllowedX, int taskbarAl, out int iconL, out int iconR)
    {
        iconL = -1;
        iconR = -1;
        int uiaBest = int.MaxValue;
        bool labels = false;
        try
        {
            RECT taskListRc;
            bool hasTaskListRc = TryGetTaskListScreenRect(hTray, out taskListRc);
            AutomationElement trayEl = AutomationElement.FromHandle(hTray);
            if (trayEl != null)
            {
                Condition widgetCond = new OrCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Pane),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Custom)
                );
                CacheRequest cr = new CacheRequest();
                cr.TreeScope = TreeScope.Element;
                cr.Add(AutomationElement.IsOffscreenProperty);
                cr.Add(AutomationElement.BoundingRectangleProperty);
                cr.Add(AutomationElement.ControlTypeProperty);
                cr.Add(AutomationElement.ClassNameProperty);
                cr.Add(AutomationElement.AutomationIdProperty);
                using (cr.Activate())
                {
                    AutomationElementCollection items = trayEl.FindAll(TreeScope.Descendants, widgetCond);
                    foreach (AutomationElement el in items)
                    {
                        try
                        {
                            if (el.Cached.IsOffscreen) continue;
                            System.Windows.Rect br = el.Cached.BoundingRectangle;
                            if (br.IsEmpty || br.Width <= 4 || br.Height <= 4) continue;
                            if (br.Width >= trayW * 0.35) continue;
                            string iconCls = el.Cached.ClassName ?? "";
                            string iconAid = el.Cached.AutomationId ?? "";
                            if (IsTaskbarIconButton(el.Cached.ControlType == ControlType.Button, iconCls, iconAid, br.Left - trayRc.Left, br.Right - trayRc.Left, trayW, taskbarAl))
                            {
                                int il = (int)Math.Floor(br.Left - trayRc.Left);
                                int ir = (int)Math.Ceiling(br.Right - trayRc.Left);
                                if (iconL < 0 || il < iconL) iconL = Math.Max(0, il);
                                if (ir > iconR) iconR = ir;
                                if (iconAid.StartsWith("Appid:", StringComparison.OrdinalIgnoreCase) && br.Width > br.Height * 1.6) labels = true;
                                continue;
                            }
                            if (hasTaskListRc)
                            {
                                double cx = (br.Left + br.Right) * 0.5;
                                if (cx >= taskListRc.Left && cx <= taskListRc.Right) continue;
                            }
                            string cls = el.Cached.ClassName ?? "";
                            string aid = el.Cached.AutomationId ?? "";
                            if (string.Equals(cls, "PulseDockStrip", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(cls, "Start", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(cls, "ReBarWindow32", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(cls, "MSTaskSwWClass", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(cls, "MSTaskListWClass", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(cls, "ToolbarWindow32", StringComparison.OrdinalIgnoreCase) ||
                                cls.IndexOf("TaskList", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                aid.StartsWith("Appid:", StringComparison.OrdinalIgnoreCase) ||
                                aid.IndexOf("TaskbarFrame", StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                continue;
                            }
                            int localL = (int)Math.Floor(br.Left - trayRc.Left);
                            if (localL > minAllowedX && localL < uiaBest)
                            {
                                uiaBest = localL;
                            }
                        }
                        catch { }
                    }
                }
            }
        }
        catch { }
        if (iconR >= 0) iconLabelsShown = labels;
        return uiaBest;
    }

    // Asks the UIA worker to look at the icons again (window opened or closed)
    static void WakeIconScan()
    {
        uiaIconEvent = true;
        uiaWakeEvent.Set();
    }

    static void PublishIconExtent(IntPtr hTray, int trayW, int taskbarAl, int iconL, int iconR)
    {
        if (iconR < 0) return; // nothing readable (e.g. auto-hidden taskbar): keep the last reading
        bool changed;
        lock (uiaLock)
        {
            if (cachedIconTrayHwnd != hTray || cachedIconTrayW != trayW || cachedIconAl != taskbarAl)
            {
                cachedIconTrayHwnd = hTray;
                cachedIconTrayW = trayW;
                cachedIconAl = taskbarAl;
                cachedIconL = -1;
                cachedIconR = -1;
                iconShrinkSinceMs = 0;
            }
            changed = StepIconExtent(ref cachedIconL, ref cachedIconR, iconL, iconR, ref iconShrinkSinceMs, DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond);
        }
        if (changed && stripHostHwnd != IntPtr.Zero)
        {
            PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
        }
    }

    static void EnsureUiaWorkerStarted()
    {
        if (uiaWorkerStarted) return;
        uiaWorkerStarted = true;
        Thread t = new Thread(delegate()
        {
            int settleScans = 0;
            DateTime lastScanUtc = DateTime.MinValue;
            while (!uiaStopRequested)
            {
                try
                {
                    IntPtr hTray;
                    RECT trayRc;
                    int trayW, minX, al;
                    lock (uiaLock)
                    {
                        hTray = uiaTargetTrayHwnd;
                        trayRc = uiaTargetTrayRc;
                        trayW = uiaTargetTrayW;
                        minX = uiaMinAllowedX;
                        al = uiaTargetAl;
                    }
                    if (hTray != IntPtr.Zero && trayW > 0 && IsWindow(hTray))
                    {
                        int iconL, iconR;
                        int nextBest = ScanTaskbarUiaObstacleWithCache(hTray, trayRc, trayW, minX, al, out iconL, out iconR);
                        PublishIconExtent(hTray, trayW, al, iconL, iconR);
                        if (nextBest != cachedUiaRightObstacleX)
                        {
                            cachedUiaRightObstacleX = nextBest;
                            stripLayoutDirty = true;
                            if (stripHostHwnd != IntPtr.Zero)
                            {
                                PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                            }
                        }
                    }
                }
                catch { }
                lastScanUtc = DateTime.UtcNow;
                int waitMs = 45000;
                if (settleScans > 0) waitMs = 600;
                if (iconShrinkSinceMs > 0) waitMs = Math.Min(waitMs, 1010);
                bool woken = uiaWakeEvent.WaitOne(waitMs);
                if (uiaIconEvent)
                {
                    // Coalesce a burst of window events, then follow the taskbar's own icon animation
                    int sinceScanMs = (int)Math.Min(500, Math.Max(0, (DateTime.UtcNow - lastScanUtc).TotalMilliseconds));
                    Thread.Sleep(Math.Max(150, 500 - sinceScanMs));
                    uiaIconEvent = false;
                    settleScans = 2;
                }
                else if (!woken && settleScans > 0)
                {
                    settleScans--;
                }
            }
        });
        t.IsBackground = true;
        t.Priority = ThreadPriority.BelowNormal;
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
    }

    static int DetectRightTaskbarObstacleX(IntPtr hTray, RECT trayRc, int trayW, int initialAnchorX, int taskbarAl)
    {
        int rightObstacleL = initialAnchorX;
        int minAllowedX = (int)(trayW * 0.68);

        // 1) Fast Win32 EnumChildWindows scan (in-process/user32 only, 0ms)
        try
        {
            EnumChildWindows(hTray, delegate(IntPtr ch, IntPtr lParam)
            {
                if (ch == stripHwnd || !IsWindowVisible(ch)) return true;
                StringBuilder cs = new StringBuilder(128);
                GetClassName(ch, cs, 128);
                string cls = cs.ToString();
                if (string.Equals(cls, "Start", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "ReBarWindow32", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "MSTaskSwWClass", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "MSTaskListWClass", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "ToolbarWindow32", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "TrayDummySearchControl", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(cls, "PulseDockStrip", StringComparison.OrdinalIgnoreCase) ||
                    cls.IndexOf("DesktopWindowContentBridge", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    cls.IndexOf("CoreWindow", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
                IntPtr parentHwnd = GetParent(ch);
                if (parentHwnd != IntPtr.Zero && parentHwnd != hTray)
                {
                    StringBuilder pCs = new StringBuilder(64);
                    GetClassName(parentHwnd, pCs, 64);
                    string pCls = pCs.ToString();
                    if (string.Equals(pCls, "ReBarWindow32", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(pCls, "MSTaskSwWClass", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(pCls, "MSTaskListWClass", StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
                RECT cr;
                if (GetWindowRect(ch, out cr))
                {
                    int cw = cr.Right - cr.Left;
                    int chH = cr.Bottom - cr.Top;
                    if (cw > 4 && chH > 4 && cw < (int)(trayW * 0.45))
                    {
                        POINT pt = new POINT { X = cr.Left, Y = cr.Top };
                        MapWindowPoints(IntPtr.Zero, hTray, ref pt, 1);
                        if (pt.X > minAllowedX && pt.X < rightObstacleL)
                        {
                            rightObstacleL = pt.X;
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);
        }
        catch { }

        // 2) Zero UIA COM calls on UI thread: read volatile cache updated by background MTA thread
        bool trayChanged = (lastUiaTrayHwnd != hTray);
        if (trayChanged)
        {
            lastUiaTrayHwnd = hTray;
            cachedUiaRightObstacleX = int.MaxValue;
        }
        bool targetChanged;
        lock (uiaLock)
        {
            targetChanged = uiaTargetTrayW != trayW || uiaTargetAl != taskbarAl || uiaTargetTrayRc.Left != trayRc.Left;
            uiaTargetTrayHwnd = hTray;
            uiaTargetTrayRc = trayRc;
            uiaTargetTrayW = trayW;
            uiaMinAllowedX = minAllowedX;
            uiaTargetAl = taskbarAl;
        }
        EnsureUiaWorkerStarted();
        if (trayChanged || targetChanged)
        {
            uiaWakeEvent.Set();
        }
        int uiaX = cachedUiaRightObstacleX;
        if (uiaX > minAllowedX && uiaX < rightObstacleL)
        {
            rightObstacleL = uiaX;
        }
        return rightObstacleL;
    }

    static string DetectTrayEdge(IntPtr hTray, int trayW, int trayH)
    {
        if (testTrayEdge == "top" || testTrayEdge == "left" || testTrayEdge == "right" || testTrayEdge == "bottom")
        {
            return testTrayEdge;
        }
        RECT rTray, wa;
        if (hTray != IntPtr.Zero && GetWindowRect(hTray, out rTray) && SystemParametersInfoW(SPI_GETWORKAREA, 0, out wa, 0))
        {
            if (trayW < trayH)
            {
                int trayMidX = (rTray.Left + rTray.Right) / 2;
                int waMidX = (wa.Left + wa.Right) / 2;
                return (trayMidX < waMidX) ? "left" : "right";
            }
            int trayMidY = (rTray.Top + rTray.Bottom) / 2;
            int waMidY = (wa.Top + wa.Bottom) / 2;
            return (trayMidY < waMidY) ? "top" : "bottom";
        }
        return (trayW < trayH) ? "left" : "bottom";
    }

    // Free room for the strip on the main Windows 11 taskbar, given the real icon extent (tray-local px).
    // iconR < 0 means the icons could not be read; legacyGuardX is what the hidden classic task list reports,
    // which can end hundreds of pixels before the last icon, so it is only used as a lower bound.
    // Returns true when lo..hi is certain (the strip must stay inside or not be shown at all).
    static bool ResolveStripRoom(int taskbarAl, string wantedSide, int iconL, int iconR, int legacyGuardX, int centeredLeftX, int anchorX, int rightMargin, out string side, out int lo, out int hi)
    {
        side = string.Equals(wantedSide, "left", StringComparison.OrdinalIgnoreCase) ? "left" : "right";
        hi = anchorX - rightMargin;
        if (iconR < 0)
        {
            if (taskbarAl == 0) side = "right";
            lo = (side == "left") ? centeredLeftX : legacyGuardX;
            return false;
        }
        if (side == "left" && taskbarAl != 0)
        {
            lo = centeredLeftX;
            hi = Math.Min(hi, iconL - 8);
        }
        else
        {
            lo = iconR + 8;
        }
        return true;
    }

    static int PlaceStripInRoom(string side, int lo, int hi, int w)
    {
        return (side == "left") ? lo : Math.Max(lo, hi - w);
    }

    static bool ComputeStripRect(IntPtr hTray, out int x, out int y, out int w, out int h, out string detectedEdge)
    {
        x = 0; y = 2; w = 260; h = 40;
        detectedEdge = "bottom";
        RECT rcTray;
        if (!GetClientRect(hTray, out rcTray)) return false;
        int trayW = rcTray.Right - rcTray.Left;
        int trayH = rcTray.Bottom - rcTray.Top;
        if (trayW <= 16 || trayH <= 16) return false;

        RECT wa;
        if (!SystemParametersInfoW(SPI_GETWORKAREA, 0, out wa, 0))
        {
            wa = new RECT { Left = 0, Top = 0, Right = Math.Max(1920, trayW), Bottom = 1040 };
        }
        RECT rTrayScreen;
        if (!GetWindowRect(hTray, out rTrayScreen))
        {
            rTrayScreen = new RECT { Left = 0, Top = wa.Bottom, Right = trayW, Bottom = wa.Bottom + trayH };
        }

        double baseScale = Math.Max(1.0, (trayW >= trayH ? trayH : Math.Min(trayH, 72)) / 48.0);
        if (testTrayEdge == "left" || testTrayEdge == "right")
        {
            trayW = (simTrayWOverride > 0) ? Math.Max(62, simTrayWOverride) : Math.Max(62, (int)Math.Round(64.0 * baseScale));
            trayH = Math.Max(400, (wa.Bottom - wa.Top));
        }
        else if ((testTrayEdge == "top" || testTrayEdge == "bottom") && simTrayHOverride > 0)
        {
            trayH = Math.Max(32, simTrayHOverride);
        }

        detectedEdge = DetectTrayEdge(hTray, trayW, trayH);
        if (!string.Equals(stripCurrentTrayEdge, detectedEdge, StringComparison.Ordinal))
        {
            stripCurrentTrayEdge = detectedEdge;
            WriteStdoutLine("TRAY_EDGE:" + detectedEdge);
        }

        if (detectedEdge == "left" || detectedEdge == "right")
        {
            return ComputeVerticalTrayRect(hTray, wa, trayW, trayH, detectedEdge, out x, out y, out w, out h);
        }

        stripIsNarrowTrayMode = false;
        stripIsDesktopCardMode = false;
        stripNoRoom = false;
        stripAwaitingIcons = false;

        double scale = Math.Max(1.0, trayH / 48.0);
        stripCurrentScale = scale;
        h = Math.Max(20, trayH - 4);
        y = (testTrayEdge == "top") ? 2 : 2;

        EnsureStripThemeResources(scale);

        int rightMargin = Math.Max(2, (int)Math.Round(2.0 * scale));
        int minW = Math.Max(48, (int)Math.Round(48.0 * scale));
        int anchorX = Math.Max(minW + 16, trayW - (int)Math.Round(180.0 * scale));
        IntPtr hNotify = FindWindowEx(hTray, IntPtr.Zero, "TrayNotifyWnd", null);
        if (hNotify != IntPtr.Zero)
        {
            RECT rNotify;
            if (GetWindowRect(hNotify, out rNotify))
            {
                POINT pt = new POINT { X = rNotify.Left, Y = rNotify.Top };
                MapWindowPoints(IntPtr.Zero, hTray, ref pt, 1);
                if (pt.X > 60 && pt.X <= trayW)
                {
                    anchorX = pt.X;
                }
            }
        }
        int taskbarAlNow, taskbarDaNow;
        ReadTaskbarAlignmentAndWidgets(out taskbarAlNow, out taskbarDaNow);
        anchorX = DetectRightTaskbarObstacleX(hTray, rTrayScreen, trayW, anchorX, taskbarAlNow);

        int maxW = Math.Max(minW, (int)Math.Floor(trayW * 0.35));
        int rebarGuardX = 4;
        IntPtr hRebar = FindWindowEx(hTray, IntPtr.Zero, "ReBarWindow32", null);
        if (hRebar != IntPtr.Zero && IsWindowVisible(hRebar))
        {
            RECT rRebar;
            if (GetWindowRect(hRebar, out rRebar))
            {
                POINT ptRebar = new POINT { X = rRebar.Right, Y = rRebar.Top };
                MapWindowPoints(IntPtr.Zero, hTray, ref ptRebar, 1);
                if (ptRebar.X > 0 && ptRebar.X < anchorX - 60)
                {
                    rebarGuardX = Math.Max(rebarGuardX, ptRebar.X + 8);
                }
            }
        }
        RECT taskListGuardRc;
        if (TryGetTaskListScreenRect(hTray, out taskListGuardRc))
        {
            int tlRight = taskListGuardRc.Right - rTrayScreen.Left;
            if (tlRight > 0 && tlRight < anchorX - 60)
            {
                rebarGuardX = Math.Max(rebarGuardX, tlRight + 8);
            }
        }
        int startRightGuard = 0;
        IntPtr hStartGuard = FindWindowEx(hTray, IntPtr.Zero, "Start", null);
        if (hStartGuard != IntPtr.Zero)
        {
            RECT rStartG;
            if (GetWindowRect(hStartGuard, out rStartG))
            {
                POINT ptStartG = new POINT { X = rStartG.Right, Y = rStartG.Top };
                MapWindowPoints(IntPtr.Zero, hTray, ref ptStartG, 1);
                if (ptStartG.X > 0 && ptStartG.X < trayW / 2)
                {
                    startRightGuard = ptStartG.X;
                    rebarGuardX = Math.Max(rebarGuardX, startRightGuard + 6);
                }
            }
        }
        string effPos = ResolveEffectiveStripPosition(taskbarAlNow);
        if (string.Equals(effPos, "left", StringComparison.OrdinalIgnoreCase) && taskbarAlNow == 0)
        {
            if (rebarGuardX <= 4 && Environment.OSVersion.Version.Build >= 22000)
            {
                rebarGuardX = (int)Math.Round(160.0 * scale);
            }
        }
        int padLeft = Math.Max(6, (int)Math.Round(6.0 * scale));
        // Centered Start button: left side of taskbar is open; leave room for Widgets if enabled
        int centeredLeftX = ((taskbarDaNow == 1) ? (int)Math.Round(160.0 * scale) : 0) + padLeft;
        bool iconAware = Environment.OSVersion.Version.Build >= 22000 && hTray == FindWindow("Shell_TrayWnd", null);
        SyncShellHook(iconAware && taskbarAlNow == 0);
        bool roomKnown = false;
        string roomSide = effPos;
        int roomLo = 0, roomHi = 0;
        if (iconAware)
        {
            int iconL = -1, iconR = -1;
            lock (uiaLock)
            {
                if (cachedIconTrayHwnd == hTray && cachedIconTrayW == trayW && cachedIconAl == taskbarAlNow)
                {
                    iconL = cachedIconL;
                    iconR = cachedIconR;
                }
            }
            if (iconR < 0)
            {
                // First reading takes a moment: do not show the strip in one place and move it right after
                if (iconWaitSinceUtc == DateTime.MinValue) iconWaitSinceUtc = DateTime.UtcNow;
                stripAwaitingIcons = (taskbarAlNow == 0) && (DateTime.UtcNow - iconWaitSinceUtc).TotalMilliseconds < 2500.0;
            }
            else
            {
                iconWaitSinceUtc = DateTime.MinValue;
            }
            roomKnown = ResolveStripRoom(taskbarAlNow, effPos, iconL, iconR, rebarGuardX, centeredLeftX, anchorX, rightMargin, out roomSide, out roomLo, out roomHi);
        }
        if (roomKnown)
        {
            maxW = Math.Min(maxW, Math.Max(1, roomHi - roomLo));
            if (maxW < minW) minW = maxW;
        }
        else if (rebarGuardX > 4)
        {
            int availGap = anchorX - rebarGuardX - rightMargin;
            if (availGap >= 120)
            {
                maxW = Math.Min(maxW, availGap);
                if (maxW < minW) minW = Math.Max(48, maxW);
            }
        }
        if (stripTestEnabled && stripTestMaxWOverride > 0)
        {
            maxW = Math.Min(maxW, stripTestMaxWOverride);
            if (maxW < minW) minW = Math.Max(48, maxW);
        }

        string orderKey;
        List<string> orderList = GetStripOrderSnapshot(out orderKey);

        // Not enough room: step down large -> normal -> tight -> compact before dropping modules
        string configuredSize = NormalizeStripSize(stripSizeMode);
        string fitSize = configuredSize;
        if (fitSize == "large" && GetWorstCaseWidthForSize("large", scale, orderList, orderKey, false) > maxW) fitSize = "normal";
        if (fitSize == "normal")
        {
            // "tight" = normal without the minimum text size (v1.2.3 metrics), so the larger text
            // never costs anyone a value or pushes them to compact
            if (GetWorstCaseWidthForSize("normal", scale, orderList, orderKey, true) > maxW) fitSize = "tight";
            if (fitSize == "tight" && GetWorstCaseWidthForSize("tight", scale, orderList, orderKey, false) > maxW) fitSize = "compact";
        }
        string nextAutoSize = (fitSize == configuredSize) ? null : fitSize;
        if (!string.Equals(stripAutoSize, nextAutoSize, StringComparison.Ordinal))
        {
            stripAutoSize = nextAutoSize;
            StripLog("STRIP_SIZE:configured=" + configuredSize + "|effective=" + fitSize);
        }
        EnsureStripThemeResources(scale);

        int chosenTier = 4;
        int chosenUniform = 0;
        int chosenRamSub = 0;
        int chosenDiskIo = 0;
        int chosenDiskFree = 0;
        int worstCapW = maxW;
        List<StripSlotLayout> candSlots = new List<StripSlotLayout>();
        int candTotalW = maxW;
        bool isTextOnlyLayout = string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        bool hasRamUsedCfg = stripModRam && (stripRamUsedMB > 0);
        bool canDiskIo = stripModDisk && !isTextOnlyLayout;
        bool canDiskFree = isTextOnlyLayout && stripModDisk && ShouldShowDiskFreeAux(true);
        bool picked = false;
        for (int t = 0; t <= 4 && !picked; t++)
        {
            List<bool[]> combos = new List<bool[]>(); // [tryU, tryR, tryD, tryF]
            if (t == 0)
            {
                if (isTextOnlyLayout)
                {
                    if (hasRamUsedCfg)
                    {
                        if (canDiskFree) combos.Add(new bool[] { false, true, false, true });
                        combos.Add(new bool[] { false, true, false, false });
                    }
                    else if (canDiskFree)
                    {
                        combos.Add(new bool[] { false, false, false, true });
                    }
                    combos.Add(new bool[] { false, false, false, false });
                }
                else
                {
                    bool[] tryDiskIos = canDiskIo ? new bool[] { true, false } : new bool[] { false };
                    foreach (bool tryD in tryDiskIos)
                    {
                        bool[] tryRamSubs = (!tryD && canDiskIo)
                            ? new bool[] { false }
                            : (hasRamUsedCfg ? new bool[] { true, false } : new bool[] { false });
                        bool[] tryUniforms = new bool[] { false }; // every slot is only as wide as its own text
                        foreach (bool tryR in tryRamSubs)
                        {
                            foreach (bool tryU in tryUniforms)
                            {
                                combos.Add(new bool[] { tryU, tryR, tryD, false });
                            }
                        }
                    }
                }
            }
            else if (t == 1)
            {
                bool[] tryRamSubs = hasRamUsedCfg ? new bool[] { true, false } : new bool[] { false };
                bool[] tryUniforms = new bool[] { false };
                foreach (bool tryR in tryRamSubs)
                {
                    foreach (bool tryU in tryUniforms)
                    {
                        combos.Add(new bool[] { tryU, tryR, false, false });
                    }
                }
            }
            else
            {
                combos.Add(new bool[] { false, false, false, false });
            }

            for (int ci = 0; ci < combos.Count; ci++)
            {
                bool tryU = combos[ci][0];
                bool tryR = combos[ci][1];
                bool tryD = combos[ci][2];
                bool tryF = combos[ci][3];
                List<StripSlotLayout> wcSlots;
                int wcW = BuildWorstCaseTemplate(t, scale, orderList, tryU, tryR, tryD, tryF, out wcSlots);
                List<StripSlotLayout> previewSlots;
                int prevW = BuildTemplateFromOrder(t, scale, orderList, false, false, tryU, tryR, tryD, tryF, out previewSlots);
                if ((wcW <= maxW && prevW <= maxW) || (t == 4 && !tryU && !tryR && !tryD && !tryF))
                {
                    chosenTier = t;
                    worstCapW = Math.Min(maxW, Math.Max(minW, wcW));
                    candTotalW = BuildTemplateFromOrder(t, scale, orderList, false, true, tryU, tryR, tryD, tryF, out candSlots);
                    chosenUniform = lastBuildAppliedUniform ? 1 : 0;
                    chosenRamSub = (tryR && t <= 1 && hasRamUsedCfg) ? 1 : 0;
                    chosenDiskIo = (tryD && t == 0 && canDiskIo) ? 1 : 0;
                    chosenDiskFree = (tryF && t == 0 && canDiskFree) ? 1 : 0;
                    picked = true;
                    break;
                }
            }
        }

        int effCapW = (candTotalW > worstCapW && candTotalW <= maxW)
            ? candTotalW
            : ((candTotalW > maxW && worstCapW < maxW) ? maxW : worstCapW);
        int targetW = Math.Max(minW, Math.Min(Math.Min(maxW, effCapW), candTotalW));
        // Even the smallest layout does not fit between the icons and the tray: hide instead of covering icons
        stripNoRoom = roomKnown && candTotalW > roomHi - roomLo;
        int gpuTempLayoutTier = (stripGpuTempVal >= 100) ? 2 : ((stripGpuTempVal >= 0) ? 1 : 0);
        bool isPctLayoutDisk = string.Equals(stripDiskDisplayMode, "percent", StringComparison.Ordinal);
        StripDiskSnapshot dsLayout = stripDiskSnap;
        int diskLayoutTotDigits = (!isPctLayoutDisk && dsLayout.Ok && dsLayout.TotGB > 0) ? dsLayout.TotGB.ToString(CultureInfo.InvariantCulture).Length : 0;
        string diskLayoutCtx = ((dsLayout.Mount ?? "C:").Trim().ToUpperInvariant()) + ":" + diskLayoutTotDigits.ToString(CultureInfo.InvariantCulture) + ":" + chosenDiskIo + ":" + chosenDiskFree;
        string ramTotTag = (chosenRamSub == 1) ? ("1:" + FormatRamGbCompact(stripRamTotMB > 0 ? stripRamTotMB : stripRamUsedMB)) : (stripRamUsedMB > 0 ? "cfg" : "0");

        string layoutKey = string.Format("{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}|{9}|{10}|{11}|{12}|{13}|{14}|{15}",
            trayW, h, maxW, stripLightTheme ? 1 : 0, chosenTier, orderKey, effPos, fitSize, stripStyleMode, stripDiskDisplayMode, (stripCpuMhzVal > 0 ? 1 : 0), gpuTempLayoutTier, ramTotTag, chosenUniform, chosenRamSub, diskLayoutCtx);

        if (chosenUniform != stripPrevLoggedUniform || chosenRamSub != stripPrevLoggedRamSub || chosenDiskIo != stripPrevLoggedDiskIo || chosenDiskFree != stripPrevLoggedDiskFree)
        {
            stripPrevLoggedUniform = chosenUniform;
            stripPrevLoggedRamSub = chosenRamSub;
            stripPrevLoggedDiskIo = chosenDiskIo;
            stripPrevLoggedDiskFree = chosenDiskFree;
            StripLog("STRIP_INFO:uniform=" + chosenUniform + "|ramsub=" + chosenRamSub + "|diskio=" + chosenDiskIo + "|diskfree=" + chosenDiskFree + "|tier=" + chosenTier);
        }

        bool structuralChange = (layoutKey != stripLayoutKey) || stripLayoutDirty || stripHeldW <= 0;
        bool slotsChanged = !SlotsLayoutEquals(stripSlots, candSlots);
        if (structuralChange || slotsChanged || targetW != stripHeldW)
        {
            stripLayoutDirty = false;
            stripLayoutKey = layoutKey;
            stripCompactTier = chosenTier;
            stripAllowRamSub = (chosenRamSub == 1);
            stripAllowDiskIo = (chosenDiskIo == 1);
            stripAllowDiskFree = (chosenDiskFree == 1);
            stripHeldW = targetW;
            stripFixedW = targetW;
            stripLastMeasuredW = targetW;
            stripLastWorstW = worstCapW;
            stripLastMaxW = maxW;
            stripSlots = candSlots;
            stripForceFullRedraw = true;
            if (!string.Equals(orderKey, stripPrevLoggedOrder, StringComparison.Ordinal))
            {
                stripPrevLoggedOrder = orderKey;
                StripLog("STRIP_ORDER:" + orderKey);
            }
        }

        w = stripFixedW;
        if (roomKnown || (iconAware && taskbarAlNow == 0))
        {
            x = PlaceStripInRoom(roomSide, roomLo, roomHi, w);
            stripLastAnchorX = (roomSide == "left") ? x : anchorX;
            stripLastGapPx = (roomSide == "left") ? x - roomLo : anchorX - (x + w);
        }
        else if (string.Equals(effPos, "left", StringComparison.OrdinalIgnoreCase))
        {
            int startRight = 0;
            IntPtr hStart = FindWindowEx(hTray, IntPtr.Zero, "Start", null);
            if (hStart != IntPtr.Zero)
            {
                RECT rStart;
                if (GetWindowRect(hStart, out rStart))
                {
                    POINT ptStart = new POINT { X = rStart.Right, Y = rStart.Top };
                    MapWindowPoints(IntPtr.Zero, hTray, ref ptStart, 1);
                    if (ptStart.X > 0 && ptStart.X < trayW / 2) startRight = ptStart.X;
                }
            }

            int desiredX;
            if (taskbarAlNow == 1)
            {
                desiredX = centeredLeftX;
            }
            else
            {
                // Left-aligned Start button: start after Start + Search/ReBar icons
                desiredX = Math.Max(startRight + padLeft, rebarGuardX);
            }

            int maxAllowedX = Math.Max(padLeft, anchorX - w - rightMargin);
            if (taskbarAlNow == 0 && rebarGuardX > 4 && maxAllowedX >= rebarGuardX)
            {
                x = Math.Max(rebarGuardX, Math.Min(desiredX, maxAllowedX));
            }
            else
            {
                x = Math.Min(desiredX, maxAllowedX);
                if (x < padLeft) x = padLeft;
            }
            stripLastAnchorX = x;
            stripLastGapPx = Math.Max(0, x - rebarGuardX);
        }
        else
        {
            x = Math.Max(rebarGuardX, anchorX - w - rightMargin);
            stripLastAnchorX = anchorX;
            stripLastGapPx = anchorX - (x + w);
        }
        return true;
    }

    // Windows tells this window when an app window opens or closes; needed only next to left-aligned icons
    static void SyncShellHook(bool want)
    {
        if (want == shellHookRegistered || stripHostHwnd == IntPtr.Zero) return;
        try
        {
            if (wmShellHook == 0) wmShellHook = RegisterWindowMessageW("SHELLHOOK");
            if (want) RegisterShellHookWindow(stripHostHwnd);
            else DeregisterShellHookWindow(stripHostHwnd);
        }
        catch { }
        shellHookRegistered = want;
    }

    static void OnShellHook(int code)
    {
        if (!shellHookRegistered || !stripEnabled || stripFullscreen) return;
        if (code == HSHELL_WINDOWCREATED || code == HSHELL_WINDOWDESTROYED || code == HSHELL_WINDOWREPLACED)
        {
            WakeIconScan();
        }
        else if (code == HSHELL_REDRAW && iconLabelsShown)
        {
            // Only taskbars that show window titles change width here
            long nowMs = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond;
            if (nowMs - lastIconRedrawWakeMs < 5000) return;
            lastIconRedrawWakeMs = nowMs;
            WakeIconScan();
        }
    }

    static void EmitStripScreenBounds()
    {
        if (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd))
        {
            RECT sr;
            if (GetWindowRect(stripHwnd, out sr))
            {
                StripLog(string.Format("STRIP_BOUNDS:{0},{1},{2},{3}", sr.Left, sr.Top, sr.Right, sr.Bottom));
            }
        }
    }

    static void DestroyStripWindowOnly()
    {
        UnregisterAppBar();
        if (stripHostHwnd != IntPtr.Zero)
        {
            if (slideAnimTimerRunning)
            {
                try { KillTimer(stripHostHwnd, TIMER_SLIDE_ANIM); } catch { }
                slideAnimTimerRunning = false;
            }
            if (slideHoverTimerRunning)
            {
                try { KillTimer(stripHostHwnd, TIMER_SLIDE_HOVER); } catch { }
                slideHoverTimerRunning = false;
            }
        }
        if (stripHwnd != IntPtr.Zero)
        {
            try { DestroyWindow(stripHwnd); } catch { }
            stripHwnd = IntPtr.Zero;
        }
        stripTrayHwnd = IntPtr.Zero;
        stripIsPopupMode = false;
        stripIsNarrowTrayMode = false;
        stripIsDesktopCardMode = false;
        slideState = SLIDE_HIDDEN;
        stripLayoutKey = "";
        stripHeldW = 0;
        slotWidthStates.Clear();
        lastStripX = lastStripY = lastStripW = lastStripH = -1;
        stripForceFullRedraw = true;
    }

    static System.Drawing.Color GetTextOnlyValueColor(double pct, bool isLight)
    {
        if (pct < 0) return isLight ? System.Drawing.Color.FromArgb(15, 23, 42) : System.Drawing.Color.FromArgb(255, 255, 255);
        if (pct < 60.0)
        {
            return isLight ? System.Drawing.Color.FromArgb(15, 23, 42) : System.Drawing.Color.FromArgb(255, 255, 255);
        }
        if (pct < 80.0)
        {
            double t = (pct - 60.0) / 20.0;
            if (isLight)
            {
                int r = (int)Math.Round(202 + (180 - 202) * t);
                int g = (int)Math.Round(138 + (83 - 138) * t);
                int b = (int)Math.Round(4 + (9 - 4) * t);
                return System.Drawing.Color.FromArgb(r, g, b);
            }
            else
            {
                int r = (int)Math.Round(254 + (250 - 254) * t);
                int g = (int)Math.Round(240 + (204 - 240) * t);
                int b = (int)Math.Round(138 + (21 - 138) * t);
                return System.Drawing.Color.FromArgb(r, g, b);
            }
        }
        if (pct < 90.0)
        {
            return isLight ? System.Drawing.Color.FromArgb(234, 88, 12) : System.Drawing.Color.FromArgb(251, 146, 60);
        }
        return isLight ? System.Drawing.Color.FromArgb(220, 38, 38) : System.Drawing.Color.FromArgb(239, 68, 68);
    }

    static void DrawGaugeChip(System.Drawing.Graphics g, StripSlotLayout slot, int h, double scale,
        System.Drawing.Bitmap trackBmp, System.Drawing.Pen ringPen, string label, int valPct, bool useWarnColor, int tempC)
    {
        int slotY = slot.Y;
        int slotH = (slot.RowH > 0) ? slot.RowH : h;
        string valStr = valPct >= 0 ? (valPct.ToString() + "%") : "--%";
        System.Drawing.SolidBrush valBrush = stripBrushVal;
        if (useWarnColor)
        {
            if (valPct >= 95) valBrush = stripBrushCritRed;
            else if (valPct >= 85) valBrush = stripBrushWarnOrange;
        }

        if (string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal))
        {
            string lblTxt = label + " ";
            float lblW = MeasureGdiPlusWidth(g, stripFontBigLabel, lblTxt);
            float baseLineY = slotY + (slotH - stripFontBigVal.Height) / 2.0f;
            bool ltNow = GetEffectiveStripLightTheme();
            System.Drawing.SolidBrush modBrush = stripBrushLabel;
            if (label == "CPU" || label == "C") modBrush = stripBrushModCpu ?? stripBrushLabel;
            else if (label == "GPU" || label == "G") modBrush = stripBrushModGpu ?? stripBrushLabel;
            else if (label == "RAM" || label == "R") modBrush = stripBrushModRam ?? stripBrushLabel;
            g.DrawString(lblTxt, stripFontBigLabel, modBrush, slot.X, baseLineY, stripFmt);
            float vx = (float)Math.Round(slot.X + lblW);
            using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(valPct, ltNow)))
            {
                g.DrawString(valStr, stripFontBigVal, gradBrush, vx, baseLineY, stripFmt);
            }
            string auxTxt = "";
            System.Drawing.SolidBrush auxBrush = stripBrushLabel;
            if (tempC >= 0)
            {
                auxTxt = tempC.ToString(CultureInfo.InvariantCulture) + "\u00B0C";
                if (tempC >= 82) auxBrush = stripBrushCritRed;
                else if (tempC >= 70) auxBrush = stripBrushWarnOrange;
            }
            else if ((label == "CPU" || label == "C") && stripCpuMhzVal > 0)
            {
                auxTxt = FormatCpuGhzCompact(stripCpuMhzVal);
            }
            else if ((label == "RAM" || label == "R") && stripAllowRamSub && stripCompactTier <= 1 && stripRamUsedMB > 0)
            {
                auxTxt = FormatRamGbCompact(stripRamUsedMB);
            }
            if (!string.IsNullOrEmpty(auxTxt))
            {
                float auxX = ComputeTextOnlyAuxX(g, vx, valStr, auxTxt, scale, true, true, (float)(slot.X + slot.Width));
                float auxY = baseLineY + (GetFontBaselineOffsetPx(stripFontBigVal) - GetFontBaselineOffsetPx(stripFontBigAux));
                g.DrawString(auxTxt, stripFontBigAux, auxBrush, auxX, auxY, stripFmt);
            }
            return;
        }

        int bmpY = slotY + (slotH - stripRingBoxSize) / 2;
        if (trackBmp != null)
        {
            g.DrawImageUnscaled(trackBmp, slot.X, bmpY);
        }

        if (valPct > 0)
        {
            double clamped = Math.Min(100.0, Math.Max(0.0, valPct));
            float sweepDeg = (clamped >= 100.0) ? 360.0f : Math.Max(1.8f, (float)(clamped * 3.6));
            float cx = slot.X + stripRingBoxSize / 2.0f;
            float cy = bmpY + stripRingBoxSize / 2.0f;
            float r = (float)(8.0 * scale);
            float d = r * 2.0f;
            g.DrawArc(ringPen, cx - r, cy - r, d, d, -90.0f, sweepDeg);
        }

        int inner = (stripCompactTier >= 2) ? Math.Max(2, (int)Math.Round(3.0 * scale)) : stripInnerGap;
        float textX = slot.X + stripRingBoxSize + inner;
        float line1H = stripFontLabel.Height;
        float line2H = stripFontVal.Height;
        float gapY = (float)Math.Max(0.0, 1.0 * scale);
        float topY = slotY + (slotH - (line1H + gapY + line2H)) / 2.0f;

        g.DrawString(label, stripFontLabel, stripBrushLabel, textX, topY, stripFmt);
        if (tempC >= 0)
        {
            float lblW = MeasureGdiPlusWidth(g, stripFontLabel, label + " ");
            string tempTxt = tempC.ToString(CultureInfo.InvariantCulture) + "\u00B0C";
            System.Drawing.SolidBrush tempBrush = stripBrushLabel;
            if (tempC >= 85) tempBrush = stripBrushCritRed;
            else if (tempC >= 75) tempBrush = stripBrushWarnOrange;
            g.DrawString(tempTxt, stripFontLabel, tempBrush, textX + lblW, topY, stripFmt);
        }
        else if ((label == "CPU" || label == "C") && stripCompactTier < 3 && stripCpuMhzVal > 0)
        {
            float lblW = MeasureGdiPlusWidth(g, stripFontLabel, label + " ");
            string clkTxt = FormatCpuGhzCompact(stripCpuMhzVal);
            g.DrawString(clkTxt, stripFontLabel, stripBrushLabel, textX + lblW, topY, stripFmt);
        }
        else if ((label == "RAM" || label == "R") && stripAllowRamSub && stripCompactTier <= 1 && stripRamUsedMB > 0)
        {
            float lblW = MeasureGdiPlusWidth(g, stripFontLabel, label + " ");
            string ramTxt = FormatRamGbCompact(stripRamUsedMB);
            g.DrawString(ramTxt, stripFontLabel, stripBrushLabel, textX + lblW, topY, stripFmt);
        }

        float line2Y = topY + line1H + gapY;
        g.DrawString(valStr, stripFontVal, valBrush, textX, line2Y, stripFmt);
    }

    static string FormatIStatNetRate(long bps, string fallbackStr)
    {
        if (bps < 0) return FormatNarrowNetRate(fallbackStr);
        if (bps < 10) return "0B";
        if (bps < 1024) return bps.ToString(CultureInfo.InvariantCulture) + "B";
        double v = bps / 1024.0;
        if (v < 999.5) return (v < 99.95 ? v.ToString("F1", CultureInfo.InvariantCulture) : Math.Round(v).ToString(CultureInfo.InvariantCulture)) + "K";
        v /= 1024.0;
        if (v < 999.5) return (v < 99.95 ? v.ToString("F1", CultureInfo.InvariantCulture) : Math.Round(v).ToString(CultureInfo.InvariantCulture)) + "M";
        v /= 1024.0;
        return (v < 99.95 ? v.ToString("F1", CultureInfo.InvariantCulture) : Math.Round(v).ToString(CultureInfo.InvariantCulture)) + "G";
    }

    static void SeedTestNetWaveIfEnabled()
    {
        if (!testNetWave || netRingCount > 0) return;
        double[] sampleRx = new double[] {
            14000, 32000, 88000, 65000, 180000, 420000, 310000, 95000,
            52000, 128000, 640000, 1450000, 1120000, 480000, 210000, 84000,
            195000, 760000, 1850000, 1240000, 560000, 340000, 92000, 63800
        };
        double[] sampleTx = new double[] {
            6000, 12000, 24000, 19000, 45000, 98000, 62000, 28000,
            15000, 34000, 120000, 290000, 210000, 95000, 54000, 22000,
            48000, 160000, 380000, 250000, 110000, 82000, 31000, 41200
        };
        for (int i = 0; i < NET_RING_CAP; i++)
        {
            netRxRing[i] = sampleRx[i];
            netTxRing[i] = sampleTx[i];
        }
        netRingHead = 0;
        netRingCount = NET_RING_CAP;
        stripNetRxBps = 63800;
        stripNetTxBps = 41200;
        stripRxStr = "62.3 KB/s";
        stripTxStr = "40.2 KB/s";
        stripNetSampleGen++;
    }

    static bool RingHasNonZeroSamples()
    {
        for (int i = 0; i < netRingCount; i++)
        {
            if (netRxRing[i] > 10.0 || netTxRing[i] > 10.0) return true;
        }
        return false;
    }

    static void PushNetSample(long rxBps, long txBps)
    {
        if (testNetWave)
        {
            SeedTestNetWaveIfEnabled();
            if (rxBps <= 10 && txBps <= 10)
            {
                stripNetRxBps = 63800;
                stripNetTxBps = 41200;
                return;
            }
        }
        stripNetRxBps = Math.Max(0L, rxBps);
        stripNetTxBps = Math.Max(0L, txBps);

        DateTime now = DateTime.UtcNow;
        if (lastNetSamplePushUtc != DateTime.MinValue && (now - lastNetSamplePushUtc).TotalMilliseconds < 750.0)
        {
            return;
        }
        lastNetSamplePushUtc = now;

        int writeIdx;
        if (netRingCount < NET_RING_CAP)
        {
            writeIdx = (netRingHead + netRingCount) % NET_RING_CAP;
            netRingCount++;
        }
        else
        {
            writeIdx = netRingHead;
            netRingHead = (netRingHead + 1) % NET_RING_CAP;
        }
        netRxRing[writeIdx] = stripNetRxBps;
        netTxRing[writeIdx] = stripNetTxBps;
        if (stripNetRxBps > 10 || stripNetTxBps > 10 || RingHasNonZeroSamples())
        {
            stripNetSampleGen++;
        }
    }

    static float CalcNetLedIntensity(long bps)
    {
        if (bps <= 512) return 0f;
        return (float)Math.Min(1.0, Math.Max(0.22, Math.Log10(1.0 + bps / 512.0) / 3.4));
    }

    static void DrawMiniLed(System.Drawing.Graphics g, float cx, float cy, System.Drawing.Color col, float intensity, double scale)
    {
        float coreR = (intensity > 0.01f) ? ((2.0f + 0.55f * intensity) * (float)scale) : (1.8f * (float)scale);
        if (intensity > 0.01f)
        {
            float maxGlowR = (3.4f + 3.0f * intensity) * (float)scale;
            int glowPeak = (int)Math.Round(120.0f * intensity);
            const int layers = 4;
            for (int i = layers; i >= 1; i--)
            {
                float frac = i / (float)layers;
                float r = coreR + (maxGlowR - coreR) * frac;
                float falloff = 1.0f - frac * 0.85f;
                int a = Math.Max(4, (int)Math.Round(glowPeak * falloff / layers * 1.55f));
                stripBrushNetGlow.Color = System.Drawing.Color.FromArgb(a, col.R, col.G, col.B);
                g.FillEllipse(stripBrushNetGlow, cx - r, cy - r, r * 2.0f, r * 2.0f);
            }
        }
        int coreAlpha = (intensity > 0.01f) ? Math.Min(255, (int)Math.Round(190.0f + 65.0f * intensity)) : (stripLightTheme ? 95 : 85);
        stripBrushNetCore.Color = System.Drawing.Color.FromArgb(coreAlpha, col.R, col.G, col.B);
        g.FillEllipse(stripBrushNetCore, cx - coreR, cy - coreR, coreR * 2.0f, coreR * 2.0f);
    }

    static void DrawNetSparkline(System.Drawing.Graphics g, float gx, float gy, float gw, float gh, double scale)
    {
        if (gw < 14f || gh < 8f || stripPenNetDown == null || stripPenNetUp == null) return;
        if (testNetWave && netRingCount == 0) SeedTestNetWaveIfEnabled();

        float padTop = 1.5f;
        float padBot = 1.5f;
        float plotH = Math.Max(4.0f, gh - padTop - padBot);
        float baseY = gy + gh - padBot;

        if (stripPenNetSparkBase != null)
        {
            g.DrawLine(stripPenNetSparkBase, gx, baseY, gx + gw, baseY);
        }

        double peakBps = 16.0 * 1024.0;
        for (int i = 0; i < netRingCount; i++)
        {
            if (netRxRing[i] > peakBps) peakBps = netRxRing[i];
            if (netTxRing[i] > peakBps) peakBps = netTxRing[i];
        }
        double logDenom = Math.Log10(1.0 + peakBps / 256.0);
        if (logDenom < 0.001) logDenom = 1.0;

        int n = NET_RING_CAP;
        System.Drawing.PointF[] rxPts = new System.Drawing.PointF[n];
        System.Drawing.PointF[] txPts = new System.Drawing.PointF[n];
        float stepX = gw / Math.Max(1, n - 1);
        int emptyLeading = n - netRingCount;

        for (int i = 0; i < n; i++)
        {
            float px = gx + i * stepX;
            double vRx = 0.0;
            double vTx = 0.0;
            if (i >= emptyLeading && netRingCount > 0)
            {
                int ri = (netRingHead + (i - emptyLeading)) % NET_RING_CAP;
                vRx = netRxRing[ri];
                vTx = netTxRing[ri];
            }
            double nRx = (vRx > 20.0) ? Math.Min(1.0, Math.Max(0.06, Math.Log10(1.0 + vRx / 256.0) / logDenom)) : 0.0;
            double nTx = (vTx > 20.0) ? Math.Min(1.0, Math.Max(0.06, Math.Log10(1.0 + vTx / 256.0) / logDenom)) : 0.0;
            rxPts[i] = new System.Drawing.PointF(px, baseY - (float)(nRx * plotH));
            txPts[i] = new System.Drawing.PointF(px, baseY - (float)(nTx * plotH));
        }

        var prevSmooth = g.SmoothingMode;
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

        System.Drawing.RectangleF gradRc = new System.Drawing.RectangleF(gx, gy, Math.Max(1f, gw), Math.Max(2f, baseY - gy + 1f));
        int topAlphaRx = stripLightTheme ? 76 : 84;
        int topAlphaTx = stripLightTheme ? 48 : 56;

        System.Drawing.PointF[] rxPoly = new System.Drawing.PointF[n + 2];
        for (int i = 0; i < n; i++) rxPoly[i] = rxPts[i];
        rxPoly[n] = new System.Drawing.PointF(gx + gw, baseY);
        rxPoly[n + 1] = new System.Drawing.PointF(gx, baseY);
        using (var rxGrad = new System.Drawing.Drawing2D.LinearGradientBrush(
            gradRc,
            System.Drawing.Color.FromArgb(topAlphaRx, stripNetDownColor.R, stripNetDownColor.G, stripNetDownColor.B),
            System.Drawing.Color.FromArgb(4, stripNetDownColor.R, stripNetDownColor.G, stripNetDownColor.B),
            90f))
        {
            g.FillPolygon(rxGrad, rxPoly);
        }
        g.DrawLines(stripPenNetDown, rxPts);

        System.Drawing.PointF[] txPoly = new System.Drawing.PointF[n + 2];
        for (int i = 0; i < n; i++) txPoly[i] = txPts[i];
        txPoly[n] = new System.Drawing.PointF(gx + gw, baseY);
        txPoly[n + 1] = new System.Drawing.PointF(gx, baseY);
        using (var txGrad = new System.Drawing.Drawing2D.LinearGradientBrush(
            gradRc,
            System.Drawing.Color.FromArgb(topAlphaTx, stripNetUpColor.R, stripNetUpColor.G, stripNetUpColor.B),
            System.Drawing.Color.FromArgb(3, stripNetUpColor.R, stripNetUpColor.G, stripNetUpColor.B),
            90f))
        {
            g.FillPolygon(txGrad, txPoly);
        }
        g.DrawLines(stripPenNetUp, txPts);

        g.SmoothingMode = prevSmooth;
    }

    static void DrawNetChip(System.Drawing.Graphics g, StripSlotLayout slot, int h, double scale)
    {
        if (testNetWave && netRingCount == 0) SeedTestNetWaveIfEnabled();

        int slotY = slot.Y;
        int slotH = (slot.RowH > 0) ? slot.RowH : h;
        float ledCx = slot.X + stripNetDotSize / 2.0f;
        float tRx = CalcNetLedIntensity(stripNetRxBps);
        float tTx = CalcNetLedIntensity(stripNetTxBps);

        int inner = (stripCompactTier >= 2) ? Math.Max(2, (int)Math.Round(3.0 * scale)) : stripInnerGap;
        float textX = slot.X + stripNetDotSize + inner;
        float textW = Math.Max(20.0f, (slot.X + slot.Width) - textX);
        bool includeUpload = (stripCompactTier < 4);

        string rxTxt = "\u2193 " + FormatIStatNetRate(stripNetRxBps, stripRxStr);
        string txTxt = "\u2191 " + FormatIStatNetRate(stripNetTxBps, stripTxStr);

        // Align identically to adjacent 2-line modules (CPU / GPU / RAM / DISK / Weather)
        float line1H = stripFontLabel.Height;
        float line2H = stripFontVal.Height;
        float gapY = (float)Math.Max(0.0, 1.0 * scale);
        float topY = slotY + (slotH - (line1H + gapY + line2H)) / 2.0f;
        float line2Y = topY + line1H + gapY;

        int ringBoxY = slotY + (slotH - stripRingBoxSize) / 2;
        if (includeUpload)
        {
            DrawMiniLed(g, ledCx, ringBoxY + stripRingBoxSize * 0.28f, stripNetDownColor, tRx, scale);
            DrawMiniLed(g, ledCx, ringBoxY + stripRingBoxSize * 0.72f, stripNetUpColor, tTx, scale);

            float y1 = topY + (line1H - stripFontNet.Height) * 0.5f;
            float y2 = line2Y + (line2H - stripFontNet.Height) * 0.5f;
            DrawNarrowClipped(g, stripFontNet, stripBrushNetDownVal, rxTxt, textX, y1, textW, false);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetUpVal, txTxt, textX, y2, textW, false);
        }
        else
        {
            DrawMiniLed(g, ledCx, ringBoxY + stripRingBoxSize * 0.50f, stripNetDownColor, tRx, scale);
            float ySingle = slotY + (slotH - stripFontNet.Height) * 0.5f;
            DrawNarrowClipped(g, stripFontNet, stripBrushNetDownVal, rxTxt, textX, ySingle, textW, false);
        }
    }

    static void DrawWeatherChip(System.Drawing.Graphics g, StripSlotLayout slot, int h, double scale)
    {
        int slotY = slot.Y;
        int slotH = (slot.RowH > 0) ? slot.RowH : h;
        string kind = stripWeatherIconKind ?? "cloudy";
        System.Drawing.Bitmap wBmp = GetWeatherStripBitmap(kind);
        if (wBmp != null)
        {
            int icoY = slotY + (slotH - stripWeatherIconSize) / 2;
            g.DrawImageUnscaled(wBmp, slot.X, icoY);
        }

        int inner = (stripCompactTier >= 2) ? Math.Max(2, (int)Math.Round(3.0 * scale)) : stripInnerGap;
        float textX = slot.X + stripWeatherIconSize + inner;
        float line1H = stripFontLabel.Height;
        float line2H = stripFontVal.Height;
        float gapY = (float)Math.Max(0.0, 1.0 * scale);
        float topY = slotY + (slotH - (line1H + gapY + line2H)) / 2.0f;

        string cond = stripWeatherCondStr ?? "\uD750\uB9BC";
        string temp = string.IsNullOrEmpty(stripTempStr) ? "--\u00B0C" : stripTempStr;
        g.DrawString(cond, stripFontLabel, stripBrushWeatherCond, textX, topY, stripFmt);
        g.DrawString(temp, stripFontVal, stripBrushWeatherTemp, textX, topY + line1H + gapY, stripFmt);
    }

    static string FormatDiskCompactRate(double bytesPerSec)
    {
        if (double.IsNaN(bytesPerSec) || double.IsInfinity(bytesPerSec) || bytesPerSec < 0) return "--";
        if (bytesPerSec < 50.0) return "0B";
        if (bytesPerSec < 999.5) return ((int)Math.Round(bytesPerSec)).ToString(CultureInfo.InvariantCulture) + "B";
        string[] units = new string[] { "B", "K", "M", "G", "T" };
        int i = 1;
        double val = bytesPerSec / 1024.0;
        while (val >= 999.5 && i < units.Length - 1)
        {
            val /= 1024.0;
            i++;
        }
        if (val < 9.95)
        {
            return val.ToString("F1", CultureInfo.InvariantCulture) + units[i];
        }
        int roundedInt = (int)Math.Round(val);
        if (roundedInt >= 1000 && i < units.Length - 1)
        {
            val /= 1024.0;
            i++;
            return val.ToString("F1", CultureInfo.InvariantCulture) + units[i];
        }
        if (roundedInt > 999) roundedInt = 999;
        return roundedInt.ToString(CultureInfo.InvariantCulture) + units[i];
    }

    static System.Drawing.Color GetDiskUsageColor(double pct)
    {
        double p = Math.Max(0.0, Math.Min(100.0, pct));
        int r, g, b;
        if (p <= 60.0)
        {
            r = 139; g = 212; b = 80; // #8BD450
        }
        else if (p <= 80.0)
        {
            double t = (p - 60.0) / 20.0;
            r = (int)Math.Round(139.0 + (255.0 - 139.0) * t, MidpointRounding.AwayFromZero);
            g = (int)Math.Round(212.0 + (159.0 - 212.0) * t, MidpointRounding.AwayFromZero);
            b = (int)Math.Round(80.0 + (26.0 - 80.0) * t, MidpointRounding.AwayFromZero);
        }
        else if (p <= 95.0)
        {
            double t = (p - 80.0) / 15.0;
            r = 255;
            g = (int)Math.Round(159.0 + (59.0 - 159.0) * t, MidpointRounding.AwayFromZero);
            b = (int)Math.Round(26.0 + (48.0 - 26.0) * t, MidpointRounding.AwayFromZero);
        }
        else
        {
            r = 255; g = 59; b = 48; // #FF3B30
        }
        return System.Drawing.Color.FromArgb(255, r, g, b);
    }

    static void DrawDiskChip(System.Drawing.Graphics g, StripSlotLayout slot, int h, double scale)
    {
        int slotY = slot.Y;
        int slotH = (slot.RowH > 0) ? slot.RowH : h;
        StripDiskSnapshot ds = stripDiskSnap;
        string driveChar = (!string.IsNullOrEmpty(ds.Mount)) ? ds.Mount.Substring(0, 1).ToUpperInvariant() : "C";
        double exactPct = (ds.Ok && ds.TotGB > 0)
            ? Math.Min(100.0, Math.Max(0.0, ds.UsedGB * 100.0 / ds.TotGB))
            : -1.0;

        if (string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal))
        {
            string disp = GetFormattedDiskDisplayLine(true, ds);
            float valY = slotY + (slotH - stripFontBigVal.Height) / 2.0f;
            bool ltNow = GetEffectiveStripLightTheme();
            System.Drawing.SolidBrush diskLblBrush = stripBrushModDisk ?? stripBrushLabel;
            float curX = slot.X;
            if (disp.Contains(": "))
            {
                int colonSpace = disp.IndexOf(": ");
                string pfx = disp.Substring(0, colonSpace + 2);
                string rest = disp.Substring(colonSpace + 2);
                g.DrawString(pfx, stripFontBigLabel, diskLblBrush, curX, valY, stripFmt);
                curX = (float)Math.Round(curX + MeasureGdiPlusWidth(g, stripFontBigLabel, pfx));
                using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(exactPct, ltNow)))
                {
                    g.DrawString(rest, stripFontBigVal, gradBrush, curX, valY, stripFmt);
                }
                if (ShouldShowDiskFreeAux(stripAllowDiskFree, ds))
                {
                    string freeTxt = FormatDiskFreeCompact(ds.TotGB, ds.UsedGB);
                    float auxX = ComputeTextOnlyAuxX(g, curX, rest, freeTxt, scale, true, true, (float)(slot.X + slot.Width));
                    float auxY = valY + (GetFontBaselineOffsetPx(stripFontBigVal) - GetFontBaselineOffsetPx(stripFontBigAux));
                    g.DrawString(freeTxt, stripFontBigAux, stripBrushLabel, auxX, auxY, stripFmt);
                }
            }
            else
            {
                using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(exactPct, ltNow)))
                {
                    g.DrawString(disp, stripFontBigVal, gradBrush, curX, valY, stripFmt);
                }
            }
            return;
        }

        string badgeChar = GetDiskKindBadgeCached(ds.Mount);
        if (stripTrackDiskBmp == null || !string.Equals(stripCacheDiskBadge, badgeChar, StringComparison.Ordinal))
        {
            if (stripTrackDiskBmp != null) stripTrackDiskBmp.Dispose();
            stripCacheDiskBadge = badgeChar;
            stripTrackDiskBmp = CreateRingTrackBitmap(stripRingBoxSize, scale, stripLightTheme, badgeChar);
        }

        int bmpY = slotY + (slotH - stripRingBoxSize) / 2;
        if (stripTrackDiskBmp != null)
        {
            g.DrawImageUnscaled(stripTrackDiskBmp, slot.X, bmpY);
        }

        if (exactPct > 0.0 && stripPenDisk != null)
        {
            System.Drawing.Color usageCol = GetDiskUsageColor(exactPct);
            if (stripPenDisk.Color != usageCol) stripPenDisk.Color = usageCol;
            float sweepDeg = (exactPct >= 100.0) ? 360.0f : Math.Max(1.8f, (float)(exactPct * 3.6));
            float cx = slot.X + stripRingBoxSize / 2.0f;
            float cy = bmpY + stripRingBoxSize / 2.0f;
            float r = (float)(8.0 * scale);
            float d = r * 2.0f;
            g.DrawArc(stripPenDisk, cx - r, cy - r, d, d, -90.0f, sweepDeg);
        }

        int inner = (stripCompactTier >= 2) ? Math.Max(2, (int)Math.Round(3.0 * scale)) : stripInnerGap;
        float textX = slot.X + stripRingBoxSize + inner;
        float line1H = stripFontLabel.Height;
        float line2H = stripFontVal.Height;
        float gapY = (float)Math.Max(0.0, 1.0 * scale);

        if (stripCompactTier >= 2)
        {
            string shortCap = GetFormattedDiskDisplayLine(true, ds);
            float topSingle = slotY + (slotH - line2H) / 2.0f;
            g.DrawString(shortCap, stripFontVal, stripBrushVal, textX, topSingle, stripFmt);
            return;
        }

        float topY = slotY + (slotH - (line1H + gapY + line2H)) / 2.0f;
        long drBps = ds.ReadBps;
        long dwBps = ds.WriteBps;
        if (stripCompactTier == 0 && stripAllowDiskIo)
        {
            string capLine = GetFormattedDiskDisplayLine(true, ds);
            string rVal = FormatDiskCompactRate(drBps);
            string wVal = FormatDiskCompactRate(dwBps);
            System.Drawing.SolidBrush rLblBrush = stripBrushNetDownVal ?? stripBrushLabel;
            System.Drawing.SolidBrush wLblBrush = stripBrushNetUpVal ?? stripBrushLabel;

            float rValX = textX + stripDiskRLabelW;
            float wLblX = rValX + stripDiskValBoxW + stripDiskWGapW;
            float wValX = wLblX + stripDiskWLabelW;

            g.DrawString("R", stripFontLabel, rLblBrush, textX, topY, stripFmt);
            g.DrawString(rVal, stripFontLabel, stripBrushLabel, rValX, topY, stripFmt);
            g.DrawString("W", stripFontLabel, wLblBrush, wLblX, topY, stripFmt);
            g.DrawString(wVal, stripFontLabel, stripBrushLabel, wValX, topY, stripFmt);
            g.DrawString(capLine, stripFontVal, stripBrushVal, textX, topY + line1H + gapY, stripFmt);
        }
        else
        {
            string capLine = GetFormattedDiskDisplayLine(true, ds);
            string speedLine;
            if (drBps < 0 && dwBps < 0)
            {
                speedLine = "--";
            }
            else
            {
                long sumBps = (drBps >= 0 ? drBps : 0L) + (dwBps >= 0 ? dwBps : 0L);
                speedLine = FormatDiskCompactRate(sumBps);
            }
            g.DrawString(speedLine, stripFontLabel, stripBrushLabel, textX, topY, stripFmt);
            g.DrawString(capLine, stripFontVal, stripBrushVal, textX, topY + line1H + gapY, stripFmt);
        }
    }

    static string FormatNarrowNetRate(string raw)
    {
        string s = (raw ?? "0 B/s").Trim();
        s = s.Replace(" KB/s", "K").Replace(" MB/s", "M").Replace(" GB/s", "G").Replace(" TB/s", "T").Replace(" B/s", "B");
        s = s.Replace("/s", "").Replace(" ", "");
        return string.IsNullOrEmpty(s) ? "0B" : s;
    }

    static void DrawNarrowClipped(System.Drawing.Graphics g, System.Drawing.Font font, System.Drawing.Brush brush, string text, float x, float y, float w, bool centered)
    {
        float cw = Math.Max(8f, w);
        var prevAlign = stripNarrowFmt.Alignment;
        stripNarrowFmt.Alignment = centered ? System.Drawing.StringAlignment.Center : System.Drawing.StringAlignment.Near;
        var rect = new System.Drawing.RectangleF(x, y, cw, font.Height + 3.0f);
        g.DrawString(text, font, brush, rect, stripNarrowFmt);
        stripNarrowFmt.Alignment = prevAlign;
    }

    static void DrawNarrowCentered(System.Drawing.Graphics g, System.Drawing.Font font, System.Drawing.Brush brush, string text, float cx, float y, float maxW)
    {
        DrawNarrowClipped(g, font, brush, text, cx - maxW / 2.0f, y, maxW, true);
    }

    static void DrawNarrowVerticalSlot(System.Drawing.Graphics g, StripSlotLayout slot, int index, double scale)
    {
        int slotX = slot.X;
        int slotY = slot.Y;
        int slotW = slot.Width;
        int slotH = slot.RowH;
        float cx = slotX + slotW / 2.0f;
        float maxW = Math.Max(20f, slotW - 2.0f);

        if (index > 0)
        {
            System.Drawing.Color sepCol = stripLightTheme
                ? System.Drawing.Color.FromArgb(40, 15, 23, 42)
                : System.Drawing.Color.FromArgb(35, 255, 255, 255);
            using (var sepPen = new System.Drawing.Pen(sepCol, 1.0f))
            {
                g.DrawLine(sepPen, slotX + 6, slotY - 2, slotX + slotW - 6, slotY - 2);
            }
        }

        float l1H = stripFontLabel.Height;
        float l2H = stripFontVal.Height;
        float gapY = (float)Math.Max(1.0, 1.5 * scale);
        float topY = slotY + Math.Max(0f, (slotH - (l1H + gapY + l2H)) / 2.0f);

        if (slot.Kind == "cpu" || slot.Kind == "gpu" || slot.Kind == "ram")
        {
            int valPct = (slot.Kind == "cpu") ? stripCpuVal : (slot.Kind == "gpu" ? stripGpuVal : stripRamVal);
            bool useWarn = (slot.Kind == "cpu" || slot.Kind == "ram");
            System.Drawing.Pen ringPen = (slot.Kind == "cpu") ? stripPenCpu : (slot.Kind == "gpu" ? stripPenGpu : stripPenRam);
            string lbl = (slotW < 64)
                ? (slot.Kind == "cpu" ? "C" : slot.Kind == "gpu" ? "G" : "R")
                : (slot.Kind == "cpu" ? "CPU" : slot.Kind == "gpu" ? "GPU" : "RAM");

            bool hasGpuTemp = (slot.Kind == "gpu" && stripGpuTempVal >= 0);
            float totalH = l1H + gapY + l2H + (hasGpuTemp ? (l1H + 1.0f) : 0f);
            topY = slotY + Math.Max(0f, (slotH - totalH) / 2.0f);

            float icoSize = Math.Max(7.0f, l1H * 0.78f);
            float txtW = MeasureGdiPlusWidth(g, stripFontLabel, lbl);
            float headGap = Math.Max(2.5f, (float)(3.0 * scale));
            float headW = icoSize + headGap + txtW;
            float headX = Math.Max(slotX + 2.0f, cx - headW / 2.0f);
            float icoY = topY + (l1H - icoSize) / 2.0f;
            using (var trackPen = new System.Drawing.Pen(stripLightTheme ? System.Drawing.Color.FromArgb(40, 15, 23, 42) : System.Drawing.Color.FromArgb(45, 255, 255, 255), Math.Max(1.5f, icoSize * 0.22f)))
            {
                g.DrawEllipse(trackPen, headX, icoY, icoSize, icoSize);
            }
            if (valPct > 0 && ringPen != null)
            {
                float swDeg = (valPct >= 100) ? 360f : Math.Max(8f, valPct * 3.6f);
                using (var miniPen = new System.Drawing.Pen(ringPen.Color, Math.Max(1.5f, icoSize * 0.24f)))
                {
                    g.DrawArc(miniPen, headX, icoY, icoSize, icoSize, -90f, swDeg);
                }
            }
            float lblX = headX + icoSize + headGap;
            DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, lbl, lblX, topY, Math.Max(8f, (slotX + slotW - 2.0f) - lblX), false);

            string valStr = valPct >= 0 ? (valPct.ToString() + "%") : "--%";
            System.Drawing.SolidBrush vb = stripBrushVal;
            if (useWarn)
            {
                if (valPct >= 95) vb = stripBrushCritRed;
                else if (valPct >= 85) vb = stripBrushWarnOrange;
            }
            DrawNarrowCentered(g, stripFontVal, vb, valStr, cx, topY + l1H + gapY, maxW);
            if (hasGpuTemp)
            {
                string tStr = stripGpuTempVal.ToString(CultureInfo.InvariantCulture) + "\u00B0C";
                System.Drawing.SolidBrush tb = (stripGpuTempVal >= 85) ? stripBrushCritRed : (stripGpuTempVal >= 75 ? stripBrushWarnOrange : stripBrushLabel);
                DrawNarrowCentered(g, stripFontLabel, tb, tStr, cx, topY + l1H + gapY + l2H + 1.0f, maxW);
            }
        }
        else if (slot.Kind == "net")
        {
            if (testNetWave && netRingCount == 0) SeedTestNetWaveIfEnabled();
            float rowH = stripFontNet.Height;
            float sparkH = Math.Max(10.0f, Math.Min((float)(15.0 * scale), slotH - rowH * 2.0f - gapY * 2.0f - 2.0f));
            float totalH = rowH * 2.0f + gapY + (sparkH >= 10.0f ? (gapY + sparkH) : 0f);
            topY = slotY + Math.Max(0f, (slotH - totalH) / 2.0f);

            string rxRate = FormatIStatNetRate(stripNetRxBps, stripRxStr);
            string txRate = FormatIStatNetRate(stripNetTxBps, stripTxStr);
            float arrowGap = Math.Max(2.5f, (float)(2.8 * scale));
            float arrowDownW = MeasureGdiPlusWidth(g, stripFontNet, "\u2193");
            float rxRateW = MeasureGdiPlusWidth(g, stripFontNet, rxRate);
            float row1W = arrowDownW + arrowGap + rxRateW;
            float row1X = Math.Max(slotX + 2.0f, cx - row1W / 2.0f);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetDownArrow, "\u2193", row1X, topY, arrowDownW + 2.0f, false);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetDownVal, rxRate, row1X + arrowDownW + arrowGap, topY, Math.Max(10f, (slotX + slotW - 2.0f) - (row1X + arrowDownW + arrowGap)), false);

            float row2Y = topY + rowH + gapY;
            float arrowUpW = MeasureGdiPlusWidth(g, stripFontNet, "\u2191");
            float txRateW = MeasureGdiPlusWidth(g, stripFontNet, txRate);
            float row2W = arrowUpW + arrowGap + txRateW;
            float row2X = Math.Max(slotX + 2.0f, cx - row2W / 2.0f);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetUpArrow, "\u2191", row2X, row2Y, arrowUpW + 2.0f, false);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetUpVal, txRate, row2X + arrowUpW + arrowGap, row2Y, Math.Max(10f, (slotX + slotW - 2.0f) - (row2X + arrowUpW + arrowGap)), false);

            if (sparkH >= 10.0f)
            {
                DrawNetSparkline(g, slotX + 2.0f, row2Y + rowH + gapY, Math.Max(18.0f, slotW - 4.0f), sparkH, scale);
            }
        }
        else if (slot.Kind == "disk")
        {
            StripDiskSnapshot ds = stripDiskSnap;
            long drBps = ds.ReadBps;
            long dwBps = ds.WriteBps;
            float totalH = l1H + l1H + l2H + gapY * 2.0f;
            topY = slotY + Math.Max(0f, (slotH - totalH) / 2.0f);

            System.Drawing.SolidBrush rLblBrush = stripBrushNetDownVal ?? stripBrushLabel;
            System.Drawing.SolidBrush wLblBrush = stripBrushNetUpVal ?? stripBrushLabel;

            // Line 1: R 4.2M
            string rVal = FormatDiskCompactRate(drBps);
            string rLine = "R " + rVal;
            float rLblW = MeasureGdiPlusWidth(g, stripFontLabel, "R ");
            float rLineW = MeasureGdiPlusWidth(g, stripFontLabel, rLine);
            float rStartX = Math.Max(slotX + 2.0f, cx - rLineW / 2.0f);
            DrawNarrowClipped(g, stripFontLabel, rLblBrush, "R", rStartX, topY, rLblW + 2.0f, false);
            DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, rVal, rStartX + rLblW, topY, Math.Max(10f, (slotX + slotW - 2.0f) - (rStartX + rLblW)), false);

            // Line 2: W 109K
            string wVal = FormatDiskCompactRate(dwBps);
            string wLine = "W " + wVal;
            float wLblW = MeasureGdiPlusWidth(g, stripFontLabel, "W ");
            float wLineW = MeasureGdiPlusWidth(g, stripFontLabel, wLine);
            float wStartX = Math.Max(slotX + 2.0f, cx - wLineW / 2.0f);
            float line2Y = topY + l1H + gapY;
            DrawNarrowClipped(g, stripFontLabel, wLblBrush, "W", wStartX, line2Y, wLblW + 2.0f, false);
            DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, wVal, wStartX + wLblW, line2Y, Math.Max(10f, (slotX + slotW - 2.0f) - (wStartX + wLblW)), false);

            // Line 3: C: 96% (with small usage ring + 2.5~3px gap)
            string driveChar = (!string.IsNullOrEmpty(ds.Mount)) ? ds.Mount.Substring(0, 1).ToUpperInvariant() : "C";
            double exactPct = (ds.Ok && ds.TotGB > 0) ? Math.Min(100.0, Math.Max(0.0, ds.UsedGB * 100.0 / ds.TotGB)) : -1.0;
            int pct = (exactPct >= 0.0) ? (int)Math.Round(exactPct) : -1;
            string capTxt = (pct >= 0) ? (driveChar + ": " + pct + "%") : (driveChar + ": --");
            float line3Y = topY + (l1H + gapY) * 2.0f;
            float icoSize = Math.Max(7.0f, l2H * 0.68f);
            float capW = MeasureGdiPlusWidth(g, stripFontVal, capTxt);
            float headGap = Math.Max(2.5f, (float)(3.0 * scale));
            if (icoSize + headGap + capW <= maxW - 2.0f)
            {
                float headX = Math.Max(slotX + 2.0f, cx - (icoSize + headGap + capW) / 2.0f);
                float icoY = line3Y + (l2H - icoSize) / 2.0f;
                using (var trackPen = new System.Drawing.Pen(stripLightTheme ? System.Drawing.Color.FromArgb(40, 15, 23, 42) : System.Drawing.Color.FromArgb(45, 255, 255, 255), Math.Max(1.5f, icoSize * 0.22f)))
                {
                    g.DrawEllipse(trackPen, headX, icoY, icoSize, icoSize);
                }
                if (exactPct > 0.0)
                {
                    using (var dPen = new System.Drawing.Pen(GetDiskUsageColor(exactPct), Math.Max(1.5f, icoSize * 0.24f)))
                    {
                        g.DrawArc(dPen, headX, icoY, icoSize, icoSize, -90f, Math.Max(8f, (float)(exactPct * 3.6)));
                    }
                }
                float capX = headX + icoSize + headGap;
                DrawNarrowClipped(g, stripFontVal, stripBrushVal, capTxt, capX, line3Y, Math.Max(10f, (slotX + slotW - 2.0f) - capX), false);
            }
            else
            {
                DrawNarrowCentered(g, stripFontVal, stripBrushVal, capTxt, cx, line3Y, maxW);
            }
        }
        else if (slot.Kind == "weather")
        {
            string kind = stripWeatherIconKind ?? "cloudy";
            System.Drawing.Bitmap wBmp = GetWeatherStripBitmap(kind);
            string cond = stripWeatherCondStr ?? "\uD750\uB9BC";
            string temp = string.IsNullOrEmpty(stripTempStr) ? "--\u00B0C" : stripTempStr;

            // Stacked vertically: Icon centered at top -> 충분한 Y 간격 -> 온도(8°C) -> 상태(비/흐림)
            float icoSize = Math.Max(13.0f, Math.Min(stripWeatherIconSize, (float)(18.0 * scale)));
            float wGapY = Math.Max(3.0f, (float)(3.5 * scale));
            float totalH = (wBmp != null ? icoSize + wGapY : 0f) + l2H + 1.0f + l1H;
            float wTopY = slotY + Math.Max(0f, (slotH - totalH) / 2.0f);
            if (wBmp != null)
            {
                g.DrawImage(wBmp, cx - icoSize / 2.0f, wTopY, icoSize, icoSize);
                wTopY += icoSize + wGapY;
            }
            DrawNarrowCentered(g, stripFontVal, stripBrushWeatherTemp, temp, cx, wTopY, maxW);
            DrawNarrowCentered(g, stripFontLabel, stripBrushWeatherCond, cond, cx, wTopY + l2H + 1.0f, maxW);
        }
    }

    static void DrawDesktopCardSlot(System.Drawing.Graphics g, StripSlotLayout slot, int index, double scale)
    {
        int slotX = slot.X;
        int slotY = slot.Y;
        int slotW = slot.Width;
        int slotH = slot.RowH;

        float iconColW = Math.Max(stripRingBoxSize, stripWeatherIconSize);
        float iconColCx = slotX + iconColW / 2.0f;
        float colGap = Math.Max(6.0f, (float)(7.0 * scale));
        float textX = slotX + iconColW + colGap;
        float textW = Math.Max(24.0f, (slotX + slotW) - textX);

        if (index > 0)
        {
            System.Drawing.Color sepCol = GetEffectiveStripLightTheme()
                ? System.Drawing.Color.FromArgb(32, 15, 23, 42)
                : System.Drawing.Color.FromArgb(30, 255, 255, 255);
            using (var sepPen = new System.Drawing.Pen(sepCol, 1.0f))
            {
                g.DrawLine(sepPen, slotX + 2, slotY - 3, slotX + slotW - 2, slotY - 3);
            }
        }

        if (slot.Kind == "cpu" || slot.Kind == "gpu" || slot.Kind == "ram")
        {
            string lbl = (slot.Kind == "cpu") ? "CPU" : (slot.Kind == "gpu" ? "GPU" : "RAM");
            int valPct = (slot.Kind == "cpu") ? stripCpuVal : (slot.Kind == "gpu" ? stripGpuVal : stripRamVal);
            bool useWarn = (slot.Kind == "cpu" || slot.Kind == "ram");
            System.Drawing.Bitmap trackBmp = (slot.Kind == "cpu") ? stripTrackCpuBmp : (slot.Kind == "gpu" ? stripTrackGpuBmp : stripTrackRamBmp);
            System.Drawing.Pen ringPen = (slot.Kind == "cpu") ? stripPenCpu : (slot.Kind == "gpu" ? stripPenGpu : stripPenRam);
            int tempC = (slot.Kind == "gpu") ? stripGpuTempVal : -1;

            int bmpX = (int)Math.Round(iconColCx - stripRingBoxSize / 2.0f);
            int bmpY = slotY + (slotH - stripRingBoxSize) / 2;
            if (trackBmp != null) g.DrawImageUnscaled(trackBmp, bmpX, bmpY);
            if (valPct > 0 && ringPen != null)
            {
                double clamped = Math.Min(100.0, Math.Max(0.0, valPct));
                float sweepDeg = (clamped >= 100.0) ? 360.0f : Math.Max(1.8f, (float)(clamped * 3.6));
                float rcx = iconColCx;
                float rcy = bmpY + stripRingBoxSize / 2.0f;
                float r = (float)(8.0 * scale);
                g.DrawArc(ringPen, rcx - r, rcy - r, r * 2.0f, r * 2.0f, -90.0f, sweepDeg);
            }

            float line1H = stripFontLabel.Height;
            float line2H = stripFontVal.Height;
            float gapY = (float)Math.Max(1.0, 2.0 * scale);
            float topY = slotY + Math.Max(0f, (slotH - (line1H + gapY + line2H)) / 2.0f);
            bool cardLightNow = GetEffectiveStripLightTheme();
            System.Drawing.SolidBrush modLblBrush = (slot.Kind == "cpu") ? (stripBrushModCpu ?? stripBrushLabel)
                : (slot.Kind == "gpu" ? (stripBrushModGpu ?? stripBrushLabel) : (stripBrushModRam ?? stripBrushLabel));

            DrawNarrowClipped(g, stripFontLabel, modLblBrush, lbl, textX, topY, textW, false);
            float lblW = MeasureGdiPlusWidth(g, stripFontLabel, lbl + " ");
            if (tempC >= 0)
            {
                string tempPart = tempC.ToString(CultureInfo.InvariantCulture) + "\u00B0C";
                System.Drawing.SolidBrush tb = (tempC >= 82) ? stripBrushCritRed : (tempC >= 70 ? stripBrushWarnOrange : stripBrushLabel);
                DrawNarrowClipped(g, stripFontLabel, tb, tempPart, textX + lblW, topY, Math.Max(10f, textW - lblW), false);
            }
            else if (slot.Kind == "cpu" && stripCpuMhzVal > 0)
            {
                string clkPart = FormatCpuGhzCompact(stripCpuMhzVal);
                DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, clkPart, textX + lblW, topY, Math.Max(10f, textW - lblW), false);
            }
            else if (slot.Kind == "ram" && stripRamUsedMB > 0)
            {
                string ramPart = FormatRamGbCompact(stripRamUsedMB);
                DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, ramPart, textX + lblW, topY, Math.Max(10f, textW - lblW), false);
            }

            string valStr = valPct >= 0 ? (valPct.ToString() + "%") : "--%";
            float line2Y = topY + line1H + gapY;
            using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(valPct, cardLightNow)))
            {
                DrawNarrowClipped(g, stripFontVal, gradBrush, valStr, textX, line2Y, textW, false);
            }
        }
        else if (slot.Kind == "net")
        {
            if (testNetWave && netRingCount == 0) SeedTestNetWaveIfEnabled();
            float tRx = CalcNetLedIntensity(stripNetRxBps);
            float tTx = CalcNetLedIntensity(stripNetTxBps);
            int ringBoxY = slotY + (slotH - stripRingBoxSize) / 2;
            DrawMiniLed(g, iconColCx, ringBoxY + stripRingBoxSize * 0.28f, stripNetDownColor, tRx, scale);
            DrawMiniLed(g, iconColCx, ringBoxY + stripRingBoxSize * 0.72f, stripNetUpColor, tTx, scale);

            string rxTxt = "\u2193 " + FormatIStatNetRate(stripNetRxBps, stripRxStr);
            string txTxt = "\u2191 " + FormatIStatNetRate(stripNetTxBps, stripTxStr);
            float lineH = stripFontNet.Height;
            float gapY = Math.Max(2.0f, (float)(2.5 * scale));
            float targetSparkH = (float)Math.Round(20.0 * scale);
            float maxSparkH = Math.Max((float)(14.0 * scale), slotH - lineH - gapY - 2.0f);
            float sparkH = Math.Max((float)(14.0 * scale), Math.Min((float)(22.0 * scale), Math.Min(targetSparkH, maxSparkH)));
            float topY = slotY + Math.Max(0f, (slotH - (lineH + gapY + sparkH)) / 2.0f);

            float rxW = MeasureGdiPlusWidth(g, stripFontNet, rxTxt);
            float txW = MeasureGdiPlusWidth(g, stripFontNet, txTxt);
            float minGap = Math.Max(4.0f, (float)(4.0 * scale));
            float rxClipW = Math.Min(rxW + 2.0f, Math.Max(textW * 0.48f, textW - txW - minGap));
            DrawNarrowClipped(g, stripFontNet, stripBrushNetDownVal, rxTxt, textX, topY, rxClipW, false);
            float txStartX = Math.Max(textX + rxClipW + minGap, textX + textW - txW);
            DrawNarrowClipped(g, stripFontNet, stripBrushNetUpVal, txTxt, txStartX, topY, Math.Max(12f, (textX + textW) - txStartX), false);

            DrawNetSparkline(g, textX, topY + lineH + gapY, textW, sparkH, scale);
        }
        else if (slot.Kind == "disk")
        {
            StripDiskSnapshot ds = stripDiskSnap;
            string badgeChar = GetDiskKindBadgeCached(ds.Mount);
            if (stripTrackDiskBmp == null || !string.Equals(stripCacheDiskBadge, badgeChar, StringComparison.Ordinal))
            {
                if (stripTrackDiskBmp != null) stripTrackDiskBmp.Dispose();
                stripCacheDiskBadge = badgeChar;
                stripTrackDiskBmp = CreateRingTrackBitmap(stripRingBoxSize, scale, GetEffectiveStripLightTheme(), badgeChar);
            }
            int bmpX = (int)Math.Round(iconColCx - stripRingBoxSize / 2.0f);
            int bmpY = slotY + (slotH - stripRingBoxSize) / 2;
            if (stripTrackDiskBmp != null) g.DrawImageUnscaled(stripTrackDiskBmp, bmpX, bmpY);

            double exactPct = (ds.Ok && ds.TotGB > 0) ? Math.Min(100.0, Math.Max(0.0, ds.UsedGB * 100.0 / ds.TotGB)) : -1.0;
            int pct = (exactPct >= 0.0) ? (int)Math.Round(exactPct) : -1;
            if (exactPct > 0.0 && stripPenDisk != null)
            {
                System.Drawing.Color usageCol = GetDiskUsageColor(exactPct);
                if (stripPenDisk.Color != usageCol) stripPenDisk.Color = usageCol;
                float rcx = iconColCx;
                float rcy = bmpY + stripRingBoxSize / 2.0f;
                float r = (float)(8.0 * scale);
                g.DrawArc(stripPenDisk, rcx - r, rcy - r, r * 2.0f, r * 2.0f, -90.0f, (exactPct >= 100.0) ? 360.0f : Math.Max(1.8f, (float)(exactPct * 3.6)));
            }

            float line1H = stripFontLabel.Height;
            float line2H = stripFontVal.Height;
            float gapY = (float)Math.Max(1.0, 2.0 * scale);
            float topY = slotY + Math.Max(0f, (slotH - (line1H + gapY + line2H)) / 2.0f);

            long drBps = ds.ReadBps;
            long dwBps = ds.WriteBps;
            string rVal = FormatDiskCompactRate(drBps);
            string wVal = FormatDiskCompactRate(dwBps);
            System.Drawing.SolidBrush rLblBrush = stripBrushNetDownVal ?? stripBrushLabel;
            System.Drawing.SolidBrush wLblBrush = stripBrushNetUpVal ?? stripBrushLabel;
            float curX = textX;
            float maxX = textX + textW;
            float rLblW = MeasureGdiPlusWidth(g, stripFontLabel, "R ");
            float rValAdv = MeasureGdiPlusWidth(g, stripFontLabel, rVal + " ");
            float wLblW = MeasureGdiPlusWidth(g, stripFontLabel, "W ");
            DrawNarrowClipped(g, stripFontLabel, rLblBrush, "R", curX, topY, Math.Max(8f, maxX - curX), false);
            curX += rLblW;
            if (maxX - curX >= 8f)
            {
                DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, rVal, curX, topY, maxX - curX, false);
                curX += rValAdv;
            }
            if (maxX - curX >= 8f)
            {
                DrawNarrowClipped(g, stripFontLabel, wLblBrush, "W", curX, topY, maxX - curX, false);
                curX += wLblW;
            }
            if (maxX - curX >= 8f)
            {
                DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, wVal, curX, topY, maxX - curX, false);
            }

            string capTxt = GetFormattedDiskDisplayLine(true, ds);
            float line2Y = topY + line1H + gapY;
            bool diskLightNow = GetEffectiveStripLightTheme();
            int colonIdx = capTxt.IndexOf(':');
            if (colonIdx > 0)
            {
                string pfx = capTxt.Substring(0, colonIdx + 1);
                string rest = capTxt.Substring(colonIdx + 1);
                DrawNarrowClipped(g, stripFontVal, stripBrushModDisk ?? stripBrushLabel, pfx, textX, line2Y, textW, false);
                float pfxW = MeasureGdiPlusWidth(g, stripFontVal, pfx);
                using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(exactPct, diskLightNow)))
                {
                    DrawNarrowClipped(g, stripFontVal, gradBrush, rest, textX + pfxW, line2Y, Math.Max(10f, textW - pfxW), false);
                }
            }
            else
            {
                using (var gradBrush = new System.Drawing.SolidBrush(GetTextOnlyValueColor(exactPct, diskLightNow)))
                {
                    DrawNarrowClipped(g, stripFontVal, gradBrush, capTxt, textX, line2Y, textW, false);
                }
            }
        }
        else if (slot.Kind == "weather")
        {
            string kind = stripWeatherIconKind ?? "cloudy";
            System.Drawing.Bitmap wBmp = GetWeatherStripBitmap(kind);
            string cond = stripWeatherCondStr ?? "\uD750\uB9BC";
            string temp = string.IsNullOrEmpty(stripTempStr) ? "--\u00B0C" : stripTempStr;

            int icoX = (int)Math.Round(iconColCx - stripWeatherIconSize / 2.0f);
            int icoY = slotY + (slotH - stripWeatherIconSize) / 2;
            if (wBmp != null) g.DrawImageUnscaled(wBmp, icoX, icoY);

            float line1H = stripFontLabel.Height;
            float line2H = stripFontVal.Height;
            float gapY = (float)Math.Max(1.0, 2.0 * scale);
            float topY = slotY + Math.Max(0f, (slotH - (line1H + gapY + line2H)) / 2.0f);

            DrawNarrowClipped(g, stripFontLabel, stripBrushWeatherCond, cond, textX, topY, textW, false);
            DrawNarrowClipped(g, stripFontVal, stripBrushWeatherTemp, temp, textX, topY + line1H + gapY, textW, false);
        }
    }

    static void FillDesktopWidgetCard(System.Drawing.Graphics g, int w, int h, double scale)
    {
        g.ResetClip();
        bool isDesktopCard = IsDesktopVerticalMode();
        bool cardLight = isDesktopCard ? GetEffectiveStripLightTheme() : stripLightTheme;
        int bgAlpha = isDesktopCard
            ? Math.Max(138, Math.Min(255, (int)Math.Round(255.0 * Math.Max(55, Math.Min(100, stripSideOpacity)) / 100.0)))
            : 255;
        int borderAlpha = isDesktopCard ? Math.Min(255, bgAlpha + 48) : 255;

        System.Drawing.Color cTop, cBot, cBorder, cAccent;
        string tName = (stripThemeName ?? "cyber-neon").ToLowerInvariant();
        if (cardLight)
        {
            if (tName == "sapphire")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 239, 246, 255);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 222, 236, 254);
                cAccent = System.Drawing.Color.FromArgb(255, 37, 99, 235);
            }
            else if (tName == "emerald")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 236, 253, 245);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 214, 248, 232);
                cAccent = System.Drawing.Color.FromArgb(255, 5, 150, 105);
            }
            else if (tName == "stealth-dark")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 248, 250, 252);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 228, 234, 242);
                cAccent = System.Drawing.Color.FromArgb(255, 71, 85, 105);
            }
            else
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 248, 250, 252);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 234, 245, 255);
                cAccent = System.Drawing.Color.FromArgb(255, 2, 132, 199);
            }
            cBorder = System.Drawing.Color.FromArgb(borderAlpha, cAccent.R, cAccent.G, cAccent.B);
        }
        else
        {
            if (tName == "sapphire")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 11, 21, 43);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 8, 15, 34);
                cAccent = System.Drawing.Color.FromArgb(255, 59, 130, 246);
            }
            else if (tName == "emerald")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 7, 26, 21);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 5, 19, 16);
                cAccent = System.Drawing.Color.FromArgb(255, 16, 185, 129);
            }
            else if (tName == "stealth-dark")
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 16, 16, 20);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 10, 10, 14);
                cAccent = System.Drawing.Color.FromArgb(255, 161, 161, 170);
            }
            else
            {
                cTop = System.Drawing.Color.FromArgb(bgAlpha, 15, 23, 42);
                cBot = System.Drawing.Color.FromArgb(bgAlpha, 10, 16, 32);
                cAccent = System.Drawing.Color.FromArgb(255, 56, 189, 248);
            }
            cBorder = System.Drawing.Color.FromArgb(borderAlpha, cAccent.R, cAccent.G, cAccent.B);
        }

        if (simTrayBgEnabled && !isDesktopCard)
        {
            cTop = System.Drawing.Color.FromArgb(255, 18, 18, 22);
            cBot = System.Drawing.Color.FromArgb(255, 18, 18, 22);
            cBorder = System.Drawing.Color.FromArgb(255, 55, 58, 66);
            g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
            using (var grad = new System.Drawing.Drawing2D.LinearGradientBrush(
                new System.Drawing.Rectangle(0, 0, Math.Max(1, w), Math.Max(1, h)), cTop, cBot, 90f))
            {
                g.FillRectangle(grad, 0, 0, w, h);
            }
            g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceOver;
            using (var borderPen = new System.Drawing.Pen(cBorder, 1.0f))
            {
                g.DrawRectangle(borderPen, 0, 0, Math.Max(1, w - 1), Math.Max(1, h - 1));
            }
            return;
        }

        g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
        using (var clearCorner = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(0, 0, 0, 0)))
        {
            g.FillRectangle(clearCorner, 0, 0, w, h);
        }
        g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceOver;

        float r = (float)Math.Max(10.0, 14.0 * scale);
        float bw = w - 2.0f;
        float bh = h - 2.0f;
        if (bw <= 4f || bh <= 4f) return;
        float d = Math.Min(r * 2.0f, Math.Min(bw, bh));
        using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
        {
            path.AddArc(1.0f, 1.0f, d, d, 180f, 90f);
            path.AddArc(1.0f + bw - d, 1.0f, d, d, 270f, 90f);
            path.AddArc(1.0f + bw - d, 1.0f + bh - d, d, d, 0f, 90f);
            path.AddArc(1.0f, 1.0f + bh - d, d, d, 90f, 90f);
            path.CloseFigure();

            var prevSmooth = g.SmoothingMode;
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using (var grad = new System.Drawing.Drawing2D.LinearGradientBrush(
                new System.Drawing.Rectangle(0, 0, Math.Max(1, w), Math.Max(1, h)), cTop, cBot, 90f))
            using (var borderPen = new System.Drawing.Pen(cBorder, 1.0f))
            {
                g.FillPath(grad, path);
                g.DrawPath(borderPen, path);
            }

            if (isDesktopCard && !sidePinHitRect.IsEmpty)
            {
                int padX = Math.Max(8, (int)Math.Round(10.0 * scale));
                float hy = sidePinHitRect.Top + (sidePinHitRect.Height - stripFontLabel.Height) / 2.0f;
                int leftLimit = sidePinHitRect.Left;
                using (var dotBrush = new System.Drawing.SolidBrush(cAccent))
                {
                    float dr = (float)Math.Max(2.5, 3.0 * scale);
                    g.FillEllipse(dotBrush, padX, hy + (stripFontLabel.Height - dr * 2f) / 2f, dr * 2f, dr * 2f);
                    DrawNarrowClipped(g, stripFontLabel, stripBrushLabel, "KONGDAK", padX + dr * 2f + (float)(4.0 * scale), hy, Math.Max(20f, leftLimit - padX - 8f), false);
                }

                System.Drawing.Color neutralFill = System.Drawing.Color.FromArgb(cardLight ? 18 : 24, cardLight ? 15 : 255, cardLight ? 23 : 255, cardLight ? 42 : 255);
                System.Drawing.Color neutralRim = System.Drawing.Color.FromArgb(cardLight ? 52 : 46, cardLight ? 15 : 255, cardLight ? 23 : 255, cardLight ? 42 : 255);
                float prR = (float)Math.Max(4.0, 5.0 * scale);
                float pd = prR * 2f;

                // Row 2: Opacity icon + horizontal slider track + thumb + numeric %
                if (!sideOpacityTrackRect.IsEmpty)
                {
                    if (!sideOpacityIcoRect.IsEmpty)
                    {
                        float ir = Math.Min(sideOpacityIcoRect.Width, sideOpacityIcoRect.Height);
                        float ix = sideOpacityIcoRect.X;
                        float iy = sideOpacityIcoRect.Y;
                        using (var iPen = new System.Drawing.Pen(stripBrushLabel.Color, Math.Max(1.1f, (float)(1.2 * scale))))
                        using (var iBrush = new System.Drawing.SolidBrush(stripBrushLabel.Color))
                        {
                            g.FillPie(iBrush, ix, iy, ir, ir, 90f, 180f);
                            g.DrawEllipse(iPen, ix, iy, ir, ir);
                        }
                    }

                    float trackH = Math.Max(3.5f, (float)(4.0 * scale));
                    float trackY = sideOpacityTrackRect.Y + (sideOpacityTrackRect.Height - trackH) / 2.0f;
                    float trackX = sideOpacityTrackRect.X;
                    float trackW = sideOpacityTrackRect.Width;
                    float tNorm = Math.Max(0f, Math.Min(1f, (stripSideOpacity - 55f) / 45f));
                    float fillW = Math.Max(0f, Math.Min(trackW, trackW * tNorm));
                    System.Drawing.Color trackBgCol = cardLight
                        ? System.Drawing.Color.FromArgb(46, 15, 23, 42)
                        : System.Drawing.Color.FromArgb(48, 255, 255, 255);
                    System.Drawing.Color trackFillCol = System.Drawing.Color.FromArgb(225, cAccent.R, cAccent.G, cAccent.B);
                    float trR = trackH / 2f;

                    using (var tBgBrush = new System.Drawing.SolidBrush(trackBgCol))
                    using (var tFillBrush = new System.Drawing.SolidBrush(trackFillCol))
                    {
                        g.FillRectangle(tBgBrush, trackX + trR, trackY, Math.Max(1f, trackW - trackH), trackH);
                        g.FillEllipse(tBgBrush, trackX, trackY, trackH, trackH);
                        g.FillEllipse(tBgBrush, trackX + trackW - trackH, trackY, trackH, trackH);

                        if (fillW > 1f)
                        {
                            float fw = Math.Max(trackH, fillW);
                            g.FillRectangle(tFillBrush, trackX + trR, trackY, Math.Max(0f, fw - trackH), trackH);
                            g.FillEllipse(tFillBrush, trackX, trackY, trackH, trackH);
                            g.FillEllipse(tFillBrush, trackX + fw - trackH, trackY, trackH, trackH);
                        }
                    }

                    float knobR = Math.Max(4.2f, (float)(5.0 * scale));
                    float knobCx = trackX + fillW;
                    float knobCy = sideOpacityTrackRect.Y + sideOpacityTrackRect.Height / 2.0f;
                    using (var kFill = new System.Drawing.SolidBrush(System.Drawing.Color.White))
                    using (var kRim = new System.Drawing.Pen(cAccent, Math.Max(1.4f, (float)(1.6 * scale))))
                    {
                        g.FillEllipse(kFill, knobCx - knobR, knobCy - knobR, knobR * 2f, knobR * 2f);
                        g.DrawEllipse(kRim, knobCx - knobR, knobCy - knobR, knobR * 2f, knobR * 2f);
                    }

                    if (!sideOpacityValRect.IsEmpty)
                    {
                        string opTxt = stripSideOpacity.ToString(CultureInfo.InvariantCulture) + "%";
                        float vy = sideOpacityValRect.Y + Math.Max(0f, (sideOpacityValRect.Height - stripFontBadge.Height) / 2f);
                        using (var rFmt = new System.Drawing.StringFormat(System.Drawing.StringFormatFlags.NoWrap))
                        {
                            rFmt.Alignment = System.Drawing.StringAlignment.Far;
                            rFmt.Trimming = System.Drawing.StringTrimming.Character;
                            g.DrawString(opTxt, stripFontBadge, stripBrushLabel,
                                new System.Drawing.RectangleF(sideOpacityValRect.X, vy, sideOpacityValRect.Width, sideOpacityValRect.Height), rFmt);
                        }
                    }
                }

                // 2) Vector Pushpin icon inside sidePinHitRect (accented pill when pinned)
                System.Drawing.RectangleF pr = new System.Drawing.RectangleF(sidePinHitRect.X, sidePinHitRect.Y, sidePinHitRect.Width, sidePinHitRect.Height);
                System.Drawing.Color pillFill = stripSidePinned
                    ? System.Drawing.Color.FromArgb(64, cAccent.R, cAccent.G, cAccent.B)
                    : neutralFill;
                System.Drawing.Color pillRim = stripSidePinned
                    ? System.Drawing.Color.FromArgb(200, cAccent.R, cAccent.G, cAccent.B)
                    : neutralRim;
                using (var pfBrush = new System.Drawing.SolidBrush(pillFill))
                using (var prPen = new System.Drawing.Pen(pillRim, 1.0f))
                using (var pillPath = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    pillPath.AddArc(pr.X, pr.Y, pd, pd, 180f, 90f);
                    pillPath.AddArc(pr.Right - pd, pr.Y, pd, pd, 270f, 90f);
                    pillPath.AddArc(pr.Right - pd, pr.Bottom - pd, pd, pd, 0f, 90f);
                    pillPath.AddArc(pr.X, pr.Bottom - pd, pd, pd, 90f, 90f);
                    pillPath.CloseFigure();
                    g.FillPath(pfBrush, pillPath);
                    g.DrawPath(prPen, pillPath);
                }

                System.Drawing.Color pinInk = stripSidePinned ? cAccent : stripBrushLabel.Color;
                float pcx = pr.X + pr.Width / 2f;
                float pcy = pr.Y + pr.Height / 2f;
                float ps = Math.Min(pr.Width, pr.Height) * 0.34f;
                var pinSt = g.Save();
                g.TranslateTransform(pcx, pcy);
                g.RotateTransform(stripSidePinned ? 0f : 35f);
                using (var pPen = new System.Drawing.Pen(pinInk, Math.Max(1.2f, (float)(1.3 * scale))))
                using (var pBrush = new System.Drawing.SolidBrush(pinInk))
                {
                    pPen.StartCap = pPen.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    pPen.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                    g.DrawLine(pPen, -ps * 0.55f, -ps * 0.78f, ps * 0.55f, -ps * 0.78f);
                    if (stripSidePinned)
                    {
                        g.FillRectangle(pBrush, -ps * 0.38f, -ps * 0.78f, ps * 0.76f, ps * 0.86f);
                    }
                    else
                    {
                        g.DrawRectangle(pPen, -ps * 0.38f, -ps * 0.78f, ps * 0.76f, ps * 0.86f);
                    }
                    g.DrawLine(pPen, -ps * 0.68f, ps * 0.14f, ps * 0.68f, ps * 0.14f);
                    g.DrawLine(pPen, 0f, ps * 0.14f, 0f, ps * 0.92f);
                }
                g.Restore(pinSt);

                // 3) Return-to-Taskbar button ("▼")
                if (!sideReturnHitRect.IsEmpty)
                {
                    System.Drawing.RectangleF rr = new System.Drawing.RectangleF(sideReturnHitRect.X, sideReturnHitRect.Y, sideReturnHitRect.Width, sideReturnHitRect.Height);
                    using (var pfBrush = new System.Drawing.SolidBrush(neutralFill))
                    using (var prPen = new System.Drawing.Pen(neutralRim, 1.0f))
                    using (var pillPath = new System.Drawing.Drawing2D.GraphicsPath())
                    {
                        pillPath.AddArc(rr.X, rr.Y, pd, pd, 180f, 90f);
                        pillPath.AddArc(rr.Right - pd, rr.Y, pd, pd, 270f, 90f);
                        pillPath.AddArc(rr.Right - pd, rr.Bottom - pd, pd, pd, 0f, 90f);
                        pillPath.AddArc(rr.X, rr.Bottom - pd, pd, pd, 90f, 90f);
                        pillPath.CloseFigure();
                        g.FillPath(pfBrush, pillPath);
                        g.DrawPath(prPen, pillPath);
                    }
                    float rcx = rr.X + rr.Width / 2f;
                    float rcy = rr.Y + rr.Height / 2f;
                    float rs = Math.Min(rr.Width, rr.Height) * 0.24f;
                    System.Drawing.PointF[] tri = new System.Drawing.PointF[] {
                        new System.Drawing.PointF(rcx - rs, rcy - rs * 0.45f),
                        new System.Drawing.PointF(rcx + rs, rcy - rs * 0.45f),
                        new System.Drawing.PointF(rcx, rcy + rs * 0.75f)
                    };
                    using (var tBrush = new System.Drawing.SolidBrush(stripBrushLabel.Color))
                    {
                        g.FillPolygon(tBrush, tri);
                    }
                }
            }
            g.SmoothingMode = prevSmooth;
        }
    }

    static void RenderStripAndPresent(bool forceAll, int x, int y, int w, int h)
    {
        if (!stripEnabled || stripFullscreen || stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd)) return;
        if (w <= 0 || h <= 0) return;

        double scale = stripCurrentScale > 0 ? stripCurrentScale : Math.Max(1.0, (h + 4) / 48.0);
        EnsureStripThemeResources(scale);
        double vScale = GetStripVisualScale(scale);
        if (!EnsureStripDibSurface(w, h)) return;

        bool doFull = forceAll || stripForceFullRedraw;
        stripForceFullRedraw = false;
        System.Drawing.Graphics g = stripDibGraphics;

        bool shortLbl = (stripCompactTier >= 3);
        string curCpuSig = stripCpuVal.ToString() + "|" + (stripCpuMhzVal > 0 ? FormatCpuGhzCompact(stripCpuMhzVal) : "") + "|" + (shortLbl ? 1 : 0) + "|" + stripStyleMode;
        string curGpuSig = stripGpuVal.ToString() + "|" + stripGpuTempVal.ToString() + "|" + (shortLbl ? 1 : 0) + "|" + stripStyleMode;
        bool showRamSubNow = stripIsDesktopCardMode
            ? (stripRamUsedMB > 0)
            : (stripAllowRamSub && stripCompactTier <= 1 && stripRamUsedMB > 0);
        string ramSubDisp = showRamSubNow ? FormatRamGbCompact(stripRamUsedMB) : "";
        string curRamSig = stripRamVal.ToString() + "|" + ramSubDisp + "|" + (shortLbl ? 1 : 0) + "|" + stripStyleMode;
        string curNetSig = FormatIStatNetRate(stripNetRxBps, stripRxStr) + "|" + FormatIStatNetRate(stripNetTxBps, stripTxStr) + "|" + stripCompactTier + "|" + ((int)Math.Round(CalcNetLedIntensity(stripNetRxBps) * 10.0f)).ToString() + "|" + ((int)Math.Round(CalcNetLedIntensity(stripNetTxBps) * 10.0f)).ToString() + "|" + stripNetSampleGen.ToString();
        string curWthSig = (stripWeatherIconKind ?? "") + "|" + (stripWeatherCondStr ?? "") + "|" + (stripTempStr ?? "");
        StripDiskSnapshot dsSig = stripDiskSnap;
        bool useDiskIoSig = !stripIsDesktopCardMode && !stripIsNarrowTrayMode && stripAllowDiskIo && (stripCompactTier == 0) && !string.Equals(stripStyleMode, "text-only", StringComparison.Ordinal);
        bool useDiskFreeSig = !stripIsDesktopCardMode && !stripIsNarrowTrayMode && ShouldShowDiskFreeAux(stripAllowDiskFree, dsSig);
        string diskFreeSigVal = useDiskFreeSig ? FormatDiskFreeCompact(dsSig.TotGB, dsSig.UsedGB) : "";
        string diskBadgeSig = GetDiskKindBadgeCached(dsSig.Mount);
        string curDiskSig = (dsSig.Mount ?? "C:") + "|" + diskBadgeSig + "|" + (dsSig.Ok ? 1 : 0) + "|" + dsSig.UsedGB + "|" + dsSig.TotGB + "|" +
            FormatDiskCompactRate(dsSig.ReadBps) + "|" + FormatDiskCompactRate(dsSig.WriteBps) + "|" + stripCompactTier + "|" + stripStyleMode + "|" + stripDiskDisplayMode + "|" + (useDiskIoSig ? 1 : 0) + "|" + (useDiskFreeSig ? 1 : 0) + "|" + diskFreeSigVal;

        bool anySlotDirty = doFull;
        if (!anySlotDirty)
        {
            foreach (StripSlotLayout slot in stripSlots)
            {
                if (slot.Kind == "cpu" && curCpuSig != prevCpuSig) { anySlotDirty = true; break; }
                if (slot.Kind == "gpu" && curGpuSig != prevGpuSig) { anySlotDirty = true; break; }
                if (slot.Kind == "ram" && curRamSig != prevRamSig) { anySlotDirty = true; break; }
                if (slot.Kind == "net" && curNetSig != prevNetSig) { anySlotDirty = true; break; }
                if (slot.Kind == "weather" && curWthSig != prevWeatherSig) { anySlotDirty = true; break; }
                if (slot.Kind == "disk" && curDiskSig != prevDiskSig) { anySlotDirty = true; break; }
            }
        }
        if (!anySlotDirty) return;

        if (stripPaintCardBg)
        {
            doFull = true;
            FillDesktopWidgetCard(g, w, h, vScale);
        }
        else if (doFull)
        {
            g.ResetClip();
            g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
            g.FillRectangle(stripClearBrush, 0, 0, w, h);
            g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceOver;
        }

        bool anyDrawn = false;
        int slotIdx = 0;
        foreach (StripSlotLayout slot in stripSlots)
        {
            bool dirty = doFull;
            if (!dirty)
            {
                if (slot.Kind == "cpu") dirty = (curCpuSig != prevCpuSig);
                else if (slot.Kind == "gpu") dirty = (curGpuSig != prevGpuSig);
                else if (slot.Kind == "ram") dirty = (curRamSig != prevRamSig);
                else if (slot.Kind == "net") dirty = (curNetSig != prevNetSig);
                else if (slot.Kind == "weather") dirty = (curWthSig != prevWeatherSig);
                else if (slot.Kind == "disk") dirty = (curDiskSig != prevDiskSig);
            }
            if (!dirty) { slotIdx++; continue; }

            if (!doFull)
            {
                int cy = slot.Y;
                int ch = (slot.RowH > 0) ? (slot.RowH + 2) : h;
                System.Drawing.Rectangle clipRect = new System.Drawing.Rectangle(slot.X, cy, slot.Width + 2, ch);
                g.SetClip(clipRect);
                g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
                g.FillRectangle(stripClearBrush, clipRect);
                g.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceOver;
            }

            if (stripIsDesktopCardMode)
            {
                DrawDesktopCardSlot(g, slot, slotIdx, vScale);
                if (slot.Kind == "cpu") prevCpuSig = curCpuSig;
                else if (slot.Kind == "gpu") prevGpuSig = curGpuSig;
                else if (slot.Kind == "ram") prevRamSig = curRamSig;
                else if (slot.Kind == "net") prevNetSig = curNetSig;
                else if (slot.Kind == "weather") prevWeatherSig = curWthSig;
                else if (slot.Kind == "disk") prevDiskSig = curDiskSig;
            }
            else if (stripIsNarrowTrayMode)
            {
                DrawNarrowVerticalSlot(g, slot, slotIdx, vScale);
                if (slot.Kind == "cpu") prevCpuSig = curCpuSig;
                else if (slot.Kind == "gpu") prevGpuSig = curGpuSig;
                else if (slot.Kind == "ram") prevRamSig = curRamSig;
                else if (slot.Kind == "net") prevNetSig = curNetSig;
                else if (slot.Kind == "weather") prevWeatherSig = curWthSig;
                else if (slot.Kind == "disk") prevDiskSig = curDiskSig;
            }
            else if (slot.Kind == "cpu")
            {
                DrawGaugeChip(g, slot, h, vScale, stripTrackCpuBmp, stripPenCpu, shortLbl ? "C" : "CPU", stripCpuVal, true, -1);
                prevCpuSig = curCpuSig;
            }
            else if (slot.Kind == "gpu")
            {
                DrawGaugeChip(g, slot, h, vScale, stripTrackGpuBmp, stripPenGpu, shortLbl ? "G" : "GPU", stripGpuVal, false, stripGpuTempVal);
                prevGpuSig = curGpuSig;
            }
            else if (slot.Kind == "ram")
            {
                DrawGaugeChip(g, slot, h, vScale, stripTrackRamBmp, stripPenRam, shortLbl ? "R" : "RAM", stripRamVal, true, -1);
                prevRamSig = curRamSig;
            }
            else if (slot.Kind == "net")
            {
                DrawNetChip(g, slot, h, vScale);
                prevNetSig = curNetSig;
            }
            else if (slot.Kind == "weather")
            {
                DrawWeatherChip(g, slot, h, vScale);
                prevWeatherSig = curWthSig;
            }
            else if (slot.Kind == "disk")
            {
                DrawDiskChip(g, slot, h, vScale);
                prevDiskSig = curDiskSig;
            }
            slotIdx++;
            anyDrawn = true;
        }
        g.ResetClip();

        if (anyDrawn || doFull)
        {
            POINT ptDst = new POINT { X = x, Y = y };
            SIZE sz = new SIZE { cx = w, cy = h };
            POINT ptSrc = new POINT { X = 0, Y = 0 };
            BLENDFUNCTION bf = new BLENDFUNCTION
            {
                BlendOp = 0,
                BlendFlags = 0,
                SourceConstantAlpha = 255,
                AlphaFormat = 1
            };
            bool ok = UpdateLayeredWindow(stripHwnd, IntPtr.Zero, ref ptDst, ref sz, stripDibMemDc, ref ptSrc, 0, ref bf, ULW_ALPHA);
            if (!ok)
            {
                int err = Marshal.GetLastWin32Error();
                if (err != lastUlwErr)
                {
                    lastUlwErr = err;
                    StripLog("STRIP_ERROR:UpdateLayeredWindow err=" + err);
                }
            }
        }
    }

    static void CreateOrSyncStrip(string reason)
    {
        if (!stripEnabled) return;
        bool isDesktop = IsDesktopVerticalMode();
        bool hasTestEdge = !isDesktop && (testTrayEdge == "top" || testTrayEdge == "left" || testTrayEdge == "right");
        IntPtr targetMon;
        IntPtr hTray = FindTargetTrayWindow(out targetMon);
        if (!isDesktop && !hasTestEdge && (hTray == IntPtr.Zero || !IsWindow(hTray)))
        {
            DestroyStripWindowOnly();
            if (stripMissingTraySinceUtc == DateTime.MinValue) stripMissingTraySinceUtc = DateTime.UtcNow;
            if ((DateTime.UtcNow - stripMissingTraySinceUtc).TotalSeconds >= 6.0)
            {
                LogStripError("STRIP_ERROR:no_Shell_TrayWnd");
            }
            return;
        }
        stripMissingTraySinceUtc = DateTime.MinValue;

        int x, y, w, h;
        string detectedEdge = isDesktop ? stripPositionMode : "bottom";
        bool rectOk = isDesktop
            ? ComputeDesktopVerticalRect(hTray, out x, out y, out w, out h)
            : ComputeStripRect(hTray, out x, out y, out w, out h, out detectedEdge);
        if (!rectOk)
        {
            LogStripError("STRIP_ERROR:ComputeStripRect_false");
            return;
        }

        ClearStripError();

        if (isDesktop || detectedEdge == "left" || detectedEdge == "right")
        {
            stripNoRoom = false;
            stripAwaitingIcons = false;
            SyncShellHook(false);
        }
        bool noStripYet = (stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd));
        if (noStripYet && stripAwaitingIcons)
        {
            if (stripDeferredReason == null) stripDeferredReason = reason;
            return; // the icon scan posts a refresh, and the 200 ms timer retries
        }
        if (noStripYet && stripDeferredReason != null)
        {
            reason = stripDeferredReason;
            stripDeferredReason = null;
        }
        if (stripNoRoom != stripNoRoomShown)
        {
            stripNoRoomShown = stripNoRoom;
            StripLog("STRIP_ROOM:" + (stripNoRoom ? "0" : "1"));
            if (!noStripYet && !stripFullscreen && !isDesktop)
            {
                if (stripNoRoom)
                {
                    ShowWindow(stripHwnd, SW_HIDE);
                }
                else
                {
                    SetWindowPos(stripHwnd, IntPtr.Zero, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    lastStripX = x; lastStripY = y; lastStripW = w; lastStripH = h;
                    RenderStripAndPresent(true, x, y, w, h);
                    EmitStripScreenBounds();
                }
            }
        }
        if (stripNoRoom && !noStripYet && stripTrayHwnd == hTray) return;

        bool usePopup = isDesktop || hasTestEdge;
        bool wantCardBg = isDesktop || (hasTestEdge && (detectedEdge == "left" || detectedEdge == "right" || detectedEdge == "top"));
        bool wantNarrowTray = stripIsNarrowTrayMode;
        bool wantDesktopCard = isDesktop;
        stripPaintCardBg = wantCardBg;

        bool needRecreate = (stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd) || stripIsPopupMode != usePopup || (!usePopup && stripTrayHwnd != hTray));
        if (appBarRegistered) UnregisterAppBar();
        SyncSlideHoverTimer(isDesktop);
        if (needRecreate)
        {
            DestroyStripWindowOnly();
            stripPaintCardBg = wantCardBg;
            stripIsNarrowTrayMode = wantNarrowTray;
            stripIsDesktopCardMode = wantDesktopCard;
            SyncSlideHoverTimer(isDesktop);
            IntPtr hInst = GetModuleHandleW(null);
            uint exStyle = usePopup ? (WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST) : WS_EX_LAYERED;
            bool startVisible = isDesktop ? ((testSlideOpen || stripSidePinned) && !stripFullscreen) : (!stripFullscreen && !stripNoRoom);
            uint style = usePopup
                ? (WS_POPUP | (startVisible ? WS_VISIBLE : 0u))
                : (WS_CHILD | WS_CLIPSIBLINGS | (startVisible ? WS_VISIBLE : 0u));
            IntPtr hParent = usePopup ? IntPtr.Zero : hTray;
            stripHwnd = CreateWindowExW(exStyle, "PulseDockStrip", "", style, x, y, w, h, hParent, IntPtr.Zero, hInst, IntPtr.Zero);
            if (stripHwnd != IntPtr.Zero)
            {
                stripTrayHwnd = usePopup ? IntPtr.Zero : hTray;
                stripIsPopupMode = usePopup;
                if (isDesktop && (testSlideOpen || stripSidePinned) && !stripFullscreen)
                {
                    slideState = SLIDE_SHOWN;
                    slideCurX = slideShownX;
                    x = slideShownX;
                }
                lastStripX = x; lastStripY = y; lastStripW = w; lastStripH = h;
                if (startVisible)
                {
                    SetWindowPos(stripHwnd, usePopup ? HWND_TOPMOST : IntPtr.Zero, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    RenderStripAndPresent(true, x, y, w, h);
                }
                else if (isDesktop)
                {
                    slideState = SLIDE_HIDDEN;
                    slideCurX = slideHiddenX;
                    RenderStripAndPresent(true, slideHiddenX, y, w, h);
                    ShowWindow(stripHwnd, SW_HIDE);
                }
                int twoLineH = stripFontLabel.Height + Math.Max(0, (int)Math.Round(1.0 * stripCurrentScale)) + stripFontVal.Height;
                StripLog(string.Format("STRIP_{0}:{1}|hwnd=0x{2:X}|tray=0x{3:X}|rect={4},{5},{6},{7}|notifyL={8}|gap={9}|vis={10}|layered=ulw|tier={11}|light={12}|theme={13}|twoLineH={14}/{7}|slots={15}|mW={16}|wcW={17}|maxW={18}|edge={19}",
                    reason == "create" ? "READY" : "RECREATED",
                    reason,
                    stripHwnd.ToInt64(),
                    hParent.ToInt64(),
                    x, y, w, h,
                    stripLastAnchorX,
                    stripLastGapPx,
                    IsWindowVisible(stripHwnd) ? 1 : 0,
                    stripCompactTier,
                    stripLightTheme ? 1 : 0,
                    stripThemeName,
                    twoLineH,
                    stripSlots.Count,
                    stripLastMeasuredW,
                    stripLastWorstW,
                    stripLastMaxW,
                    detectedEdge));
                if (!isDesktop || slideState != SLIDE_HIDDEN) EmitStripScreenBounds();

                if (!usePopup && hTray != IntPtr.Zero)
                {
                    // Log top direct children of Shell_TrayWnd to diagnose sibling z-order / XAML bridges
                    StringBuilder sibSb = new StringBuilder();
                    IntPtr ch = GetTopWindow(hTray);
                    int idx = 0;
                    while (ch != IntPtr.Zero && idx < 8)
                    {
                        StringBuilder cs = new StringBuilder(128);
                        GetClassName(ch, cs, 128);
                        RECT cr;
                        GetWindowRect(ch, out cr);
                        if (idx > 0) sibSb.Append(";");
                        sibSb.Append(cs).Append("@").Append(cr.Left).Append(",").Append(cr.Top).Append(",").Append(cr.Right - cr.Left).Append("x").Append(cr.Bottom - cr.Top)
                             .Append(IsWindowVisible(ch) ? "[V]" : "[H]");
                        ch = GetWindow(ch, GW_HWNDNEXT);
                        idx++;
                    }
                    StripLog("STRIP_SIBLINGS:" + sibSb.ToString());
                }
                if (reason == "create" && startVisible) DumpStripBmpIfEnabled(w, "ready");
            }
            else
            {
                int cwErr = Marshal.GetLastWin32Error();
                LogStripError(string.Format("STRIP_ERROR:CreateWindowExW failed err={0} rect={1},{2},{3},{4} style=0x{5:X} tray=0x{6:X} hInst=0x{7:X}",
                    cwErr, x, y, w, h, style, hParent.ToInt64(), hInst.ToInt64()));
            }
            return;
        }

        if (isDesktop)
        {
            if (slideAnimTimerRunning) return;
            if (sideDragging)
            {
                RenderStripAndPresent(false, slideCurX, slideY, w, h);
                return;
            }
            if ((testSlideOpen || stripSidePinned) && !stripFullscreen && (slideState == SLIDE_HIDDEN || slideState == SLIDE_ANIM_OUT))
            {
                StartSlideIn(stripSidePinned ? "pinned" : "test_hook");
                return;
            }
            bool sizeOrYChanged = (y != lastStripY) || (w != lastStripW) || (h != lastStripH) || stripForceFullRedraw;
            bool xChangedWhileShown = (slideState == SLIDE_SHOWN && x != lastStripX);
            if (sizeOrYChanged || xChangedWhileShown)
            {
                lastStripX = x; lastStripY = y; lastStripW = w; lastStripH = h;
                if (slideState == SLIDE_SHOWN && !stripFullscreen)
                {
                    SetWindowPos(stripHwnd, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE);
                    RenderStripAndPresent(true, x, y, w, h);
                    EmitStripScreenBounds();
                }
                else
                {
                    RenderStripAndPresent(true, x, y, w, h);
                }
            }
            else if (slideState == SLIDE_SHOWN && !stripFullscreen)
            {
                RenderStripAndPresent(false, lastStripX, lastStripY, lastStripW, lastStripH);
            }
            return;
        }

        bool moved = (x != lastStripX) || (y != lastStripY) || (w != lastStripW) || (h != lastStripH);
        IntPtr topChild = (!usePopup && hTray != IntPtr.Zero) ? GetTopWindow(hTray) : IntPtr.Zero;
        bool occludedChild = !usePopup && !stripFullscreen && topChild != stripHwnd;
        if (moved || occludedChild)
        {
            uint flags = SWP_NOACTIVATE | (moved ? 0u : (SWP_NOMOVE | SWP_NOSIZE));
            SetWindowPos(stripHwnd, usePopup ? HWND_TOPMOST : IntPtr.Zero, x, y, w, h, flags);
            if (occludedChild && topChild != IntPtr.Zero)
            {
                StringBuilder topCls = new StringBuilder(128);
                GetClassName(topChild, topCls, 128);
                string tc = topCls.ToString();
                if (tc != lastRaisedTopClass)
                {
                    lastRaisedTopClass = tc;
                    StripLog("STRIP_RAISED_CHILD:top=" + tc);
                }
            }
            if (moved)
            {
                bool widthChanged = (w != lastStripW) || (h != lastStripH);
                lastStripX = x; lastStripY = y; lastStripW = w; lastStripH = h;
                RenderStripAndPresent(true, x, y, w, h);
                EmitStripScreenBounds();
                if (widthChanged)
                {
                    StripLog(string.Format("STRIP_GAP:{0}|rect={1},{2},{3},{4}|notifyL={5}|gap={6}|mW={7}|wcW={8}",
                        reason, x, y, w, h, stripLastAnchorX, stripLastGapPx, stripLastMeasuredW, stripLastWorstW));
                    if (stripTraceEnabled && !string.IsNullOrEmpty(lastTraceSnapshot))
                    {
                        StripLog("STRIP_TRACE:" + reason + "|" + lastTraceSnapshot);
                    }
                    DumpStripBmpIfEnabled(w, reason);
                }
            }
            else if (!stripFullscreen)
            {
                RenderStripAndPresent(true, lastStripX, lastStripY, lastStripW, lastStripH);
            }
        }
    }

    static void SyncSlideHoverTimer(bool isDesktop)
    {
        if (stripHostHwnd == IntPtr.Zero) return;
        bool want = isDesktop && stripEnabled;
        if (want && !slideHoverTimerRunning)
        {
            SetTimer(stripHostHwnd, TIMER_SLIDE_HOVER, 40, IntPtr.Zero);
            slideHoverTimerRunning = true;
        }
        else if (!want && slideHoverTimerRunning)
        {
            KillTimer(stripHostHwnd, TIMER_SLIDE_HOVER);
            slideHoverTimerRunning = false;
            if (slideAnimTimerRunning)
            {
                KillTimer(stripHostHwnd, TIMER_SLIDE_ANIM);
                slideAnimTimerRunning = false;
            }
        }
    }

    static void StartSlideIn(string tag)
    {
        if (!stripEnabled || !IsDesktopVerticalMode() || stripFullscreen || stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd)) return;
        slideStartX = (slideState == SLIDE_HIDDEN) ? slideHiddenX : slideCurX;
        slideTargetX = slideShownX;
        slideCurX = slideStartX;
        slideState = SLIDE_ANIM_IN;
        slideHiddenNotified = false;
        slideAnimStartUtc = DateTime.UtcNow;
        slideLeaveStartUtc = DateTime.MinValue;
        SetWindowPos(stripHwnd, HWND_TOPMOST, slideCurX, slideY, lastStripW, lastStripH, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        RenderStripAndPresent(true, slideCurX, slideY, lastStripW, lastStripH);
        if (stripHostHwnd != IntPtr.Zero && !slideAnimTimerRunning)
        {
            SetTimer(stripHostHwnd, TIMER_SLIDE_ANIM, 16, IntPtr.Zero);
            slideAnimTimerRunning = true;
        }
        StripLog("SLIDE_IN:start|" + tag);
    }

    static void StartSlideOut(string tag)
    {
        if (!slideHiddenNotified)
        {
            slideHiddenNotified = true;
            WriteStdoutLine("SLIDE_STATE:hidden");
        }
        if (stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd))
        {
            slideState = SLIDE_HIDDEN;
            return;
        }
        slideStartX = slideCurX;
        slideTargetX = slideHiddenX;
        slideState = SLIDE_ANIM_OUT;
        slideAnimStartUtc = DateTime.UtcNow;
        slideEdgeDwellStartUtc = DateTime.MinValue;
        if (stripHostHwnd != IntPtr.Zero && !slideAnimTimerRunning)
        {
            SetTimer(stripHostHwnd, TIMER_SLIDE_ANIM, 16, IntPtr.Zero);
            slideAnimTimerRunning = true;
        }
        StripLog("SLIDE_OUT:start|" + tag);
    }

    static void HideSlideImmediately()
    {
        if (slideState != SLIDE_HIDDEN && !slideHiddenNotified)
        {
            slideHiddenNotified = true;
            WriteStdoutLine("SLIDE_STATE:hidden");
        }
        if (stripHostHwnd != IntPtr.Zero && slideAnimTimerRunning)
        {
            KillTimer(stripHostHwnd, TIMER_SLIDE_ANIM);
            slideAnimTimerRunning = false;
        }
        slideEdgeDwellStartUtc = DateTime.MinValue;
        slideLeaveStartUtc = DateTime.MinValue;
        slidePeekUntilUtc = DateTime.MinValue;
        slideState = SLIDE_HIDDEN;
        slideCurX = slideHiddenX;
        if (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd))
        {
            ShowWindow(stripHwnd, SW_HIDE);
        }
    }

    static void MoveTaskbarWin10(string edge)
    {
        try
        {
            if (Environment.OSVersion.Version.Build >= 22000 || Environment.OSVersion.Version.Build <= 0)
            {
                return;
            }
            byte edgeVal;
            if (edge == "left") edgeVal = 0;
            else if (edge == "top") edgeVal = 1;
            else if (edge == "right") edgeVal = 2;
            else if (edge == "bottom") edgeVal = 3;
            else return;

            bool updated = false;
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3", true))
            {
                if (key != null)
                {
                    byte[] settings = key.GetValue("Settings") as byte[];
                    if (settings != null && settings.Length >= 40)
                    {
                        settings[12] = edgeVal;
                        key.SetValue("Settings", settings, RegistryValueKind.Binary);
                        key.Flush();
                        updated = true;
                    }
                }
            }
            if (!updated) return;

            foreach (Process p in Process.GetProcessesByName("explorer"))
            {
                try { p.Kill(); } catch { }
            }
            Thread.Sleep(500);
            string explorerPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
            if (File.Exists(explorerPath))
            {
                Process.Start(new ProcessStartInfo(explorerPath) { UseShellExecute = false });
            }
        }
        catch { }
    }

    static int ComputeOpacityFromSliderX(int cx)
    {
        if (sideOpacityTrackRect.IsEmpty || sideOpacityTrackRect.Width <= 0) return stripSideOpacity;
        double t = (double)(cx - sideOpacityTrackRect.Left) / (double)sideOpacityTrackRect.Width;
        t = Math.Max(0.0, Math.Min(1.0, t));
        int op = (int)Math.Round(55.0 + t * 45.0);
        return Math.Max(55, Math.Min(100, op));
    }

    static IntPtr StripChildWndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        switch (msg)
        {
            case WM_ERASEBKGND:
                return new IntPtr(1);
            case WM_MOUSEACTIVATE:
                return new IntPtr(MA_NOACTIVATE);
            case WM_APP_APPBAR_CB:
                return IntPtr.Zero;
            case WM_DESTROY:
                if (hWnd == appBarRegisteredHwnd)
                {
                    UnregisterAppBar();
                }
                return IntPtr.Zero;
            case WM_LBUTTONDOWN:
            {
                int cx = (short)(lParam.ToInt32() & 0xFFFF);
                int cy = (short)((lParam.ToInt32() >> 16) & 0xFFFF);
                if (IsDesktopVerticalMode())
                {
                    if (!sideOpacityHitRect.IsEmpty && sideOpacityHitRect.Contains(cx, cy))
                    {
                        sideSliderDragging = true;
                        sidePointerDown = false;
                        sideDragging = false;
                        sidePressedBtnTag = "";
                        SetCapture(hWnd);
                        int nextOp = ComputeOpacityFromSliderX(cx);
                        if (nextOp != stripSideOpacity)
                        {
                            stripSideOpacity = nextOp;
                            stripForceFullRedraw = true;
                            RenderStripAndPresent(true, slideCurX, slideY, lastStripW, lastStripH);
                        }
                        return IntPtr.Zero;
                    }
                    if (!sidePinHitRect.IsEmpty && sidePinHitRect.Contains(cx, cy)) sidePressedBtnTag = "pin";
                    else if (!sideReturnHitRect.IsEmpty && sideReturnHitRect.Contains(cx, cy)) sidePressedBtnTag = "return";
                    else sidePressedBtnTag = "";

                    if (string.IsNullOrEmpty(sidePressedBtnTag))
                    {
                        POINT pt;
                        GetCursorPos(out pt);
                        sidePointerDown = true;
                        sideDragging = false;
                        sideDragLastEmitTickMs = 0;
                        sideDragStartCursor = pt;
                        sideDragStartWinX = slideCurX;
                        sideDragStartWinY = slideY;
                        SetCapture(hWnd);
                    }
                    return IntPtr.Zero;
                }
                break;
            }
            case WM_MOUSEMOVE:
            {
                if (sideSliderDragging && IsDesktopVerticalMode())
                {
                    int cx = (short)(lParam.ToInt32() & 0xFFFF);
                    int nextOp = ComputeOpacityFromSliderX(cx);
                    if (nextOp != stripSideOpacity)
                    {
                        stripSideOpacity = nextOp;
                        stripForceFullRedraw = true;
                        RenderStripAndPresent(true, slideCurX, slideY, lastStripW, lastStripH);
                    }
                    return IntPtr.Zero;
                }
                if (sidePointerDown && IsDesktopVerticalMode())
                {
                    POINT pt;
                    GetCursorPos(out pt);
                    int dx = pt.X - sideDragStartCursor.X;
                    int dy = pt.Y - sideDragStartCursor.Y;
                    if (!sideDragging && (Math.Abs(dx) >= 4 || Math.Abs(dy) >= 4))
                    {
                        sideDragging = true;
                    }
                    if (sideDragging)
                    {
                        double dpiScale = GetPrimaryDpiScale();
                        int topProtect = Math.Max(44, (int)Math.Round(56.0 * dpiScale));
                        int botProtect = Math.Max(8, (int)Math.Round(12.0 * dpiScale));
                        int minTopY = Math.Max(slideWorkAreaRc.Top, slideMonitorRc.Top) + topProtect;
                        int maxBotY = Math.Max(minTopY, slideWorkAreaRc.Bottom - lastStripH - botProtect);
                        int nextY = Math.Max(minTopY, Math.Min(maxBotY, sideDragStartWinY + dy));

                        int rawX = sideDragStartWinX + dx;
                        int monMidX = (slideMonitorRc.Left + slideMonitorRc.Right) / 2;
                        bool snapLeft = (rawX + lastStripW / 2) < monMidX;
                        int edgeMargin = snapLeft
                            ? Math.Max(8, (int)Math.Round(10.0 * dpiScale))
                            : Math.Max(16, (int)Math.Round(22.0 * dpiScale));
                        int nextX = snapLeft ? (slideMonitorRc.Left + edgeMargin) : (slideMonitorRc.Right - lastStripW - edgeMargin);
                        slideCurX = nextX;
                        slideY = nextY;
                        lastStripX = slideCurX;
                        lastStripY = slideY;
                        SetWindowPos(stripHwnd, HWND_TOPMOST, slideCurX, slideY, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE);
                        long nowTickMs = (Stopwatch.GetTimestamp() * 1000L) / Stopwatch.Frequency;
                        if (sideDragLastEmitTickMs == 0 || (nowTickMs - sideDragLastEmitTickMs) >= 16)
                        {
                            sideDragLastEmitTickMs = nowTickMs;
                            string dragPos = snapLeft ? "desktop-left" : "desktop-right";
                            WriteStdoutLine(string.Format("SIDE_DRAG_MOVE:{0}|{1}|{2}|{3}|{4}",
                                slideCurX, slideY, lastStripW, lastStripH, dragPos));
                        }
                    }
                    return IntPtr.Zero;
                }
                break;
            }
            case WM_CAPTURECHANGED:
            {
                if (sideSliderDragging)
                {
                    sideSliderDragging = false;
                    WriteStdoutLine("SIDE_OPACITY:" + stripSideOpacity);
                }
                sidePointerDown = false;
                sideDragging = false;
                break;
            }
            case WM_LBUTTONUP:
            {
                int cx = (short)(lParam.ToInt32() & 0xFFFF);
                int cy = (short)((lParam.ToInt32() >> 16) & 0xFFFF);
                if (IsDesktopVerticalMode())
                {
                    if (sideSliderDragging)
                    {
                        sideSliderDragging = false;
                        try { ReleaseCapture(); } catch { }
                        int finalOp = ComputeOpacityFromSliderX(cx);
                        stripSideOpacity = finalOp;
                        stripForceFullRedraw = true;
                        RenderStripAndPresent(true, slideCurX, slideY, lastStripW, lastStripH);
                        WriteStdoutLine("SIDE_OPACITY:" + finalOp);
                        return IntPtr.Zero;
                    }
                    bool wasDown = sidePointerDown;
                    bool wasDrag = sideDragging;
                    string btnTag = sidePressedBtnTag;
                    sidePointerDown = false;
                    sideDragging = false;
                    sidePressedBtnTag = "";
                    if (wasDown) { try { ReleaseCapture(); } catch { } }

                    if (wasDrag)
                    {
                        double dpiScale = GetPrimaryDpiScale();
                        int monMidX = (slideMonitorRc.Left + slideMonitorRc.Right) / 2;
                        string snapPos = ((slideCurX + lastStripW / 2) < monMidX) ? "desktop-left" : "desktop-right";
                        int offsetYDip = Math.Max(0, (int)Math.Round((slideY - slideWorkAreaRc.Top) / dpiScale));
                        stripPositionMode = snapPos;
                        stripSideOffsetYDip = offsetYDip;
                        int snapMargin = (snapPos == "desktop-left")
                            ? Math.Max(8, (int)Math.Round(10.0 * dpiScale))
                            : Math.Max(16, (int)Math.Round(22.0 * dpiScale));
                        slideShownX = (snapPos == "desktop-left") ? (slideMonitorRc.Left + snapMargin) : (slideMonitorRc.Right - lastStripW - snapMargin);
                        slideHiddenX = (snapPos == "desktop-left") ? (slideMonitorRc.Left - lastStripW - snapMargin) : (slideMonitorRc.Right + snapMargin);
                        EmitStripScreenBounds();
                        WriteStdoutLine(string.Format("SIDE_DRAG_END:{0}|{1}", snapPos, offsetYDip));
                        return IntPtr.Zero;
                    }
                    if ((btnTag == "pin" || string.IsNullOrEmpty(btnTag)) && !sidePinHitRect.IsEmpty && sidePinHitRect.Contains(cx, cy))
                    {
                        bool nextPin = !stripSidePinned;
                        stripSidePinned = nextPin;
                        stripForceFullRedraw = true;
                        WriteStdoutLine("SIDE_PIN_TOGGLE:" + (nextPin ? "1" : "0"));
                        if (stripHostHwnd != IntPtr.Zero) PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                        return IntPtr.Zero;
                    }
                    if (btnTag == "return" && !sideReturnHitRect.IsEmpty && sideReturnHitRect.Contains(cx, cy))
                    {
                        WriteStdoutLine("SIDE_RETURN_TASKBAR");
                        return IntPtr.Zero;
                    }
                }
                if (parentPid > 0)
                {
                    try { AllowSetForegroundWindow(parentPid); } catch { }
                }
                StripLog("STRIP_CLICK");
                return IntPtr.Zero;
            }
            case WM_RBUTTONUP:
            {
                if (parentPid > 0)
                {
                    try { AllowSetForegroundWindow(parentPid); } catch { }
                }
                POINT pt;
                if (GetCursorPos(out pt))
                {
                    double dpiScale = GetPrimaryDpiScale();
                    int dipX = (int)Math.Round(pt.X / dpiScale);
                    int dipY = (int)Math.Round(pt.Y / dpiScale);
                    WriteStdoutLine(string.Format(CultureInfo.InvariantCulture, "STRIP_RCLICK:{0}|{1}", dipX, dipY));
                }
                else
                {
                    WriteStdoutLine("STRIP_RCLICK:0|0");
                }
                return IntPtr.Zero;
            }
        }
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    static IntPtr StripHostWndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        if (wmTaskbarCreated != 0 && msg == wmTaskbarCreated)
        {
            if (stripEnabled) CreateOrSyncStrip("TaskbarCreated");
            return IntPtr.Zero;
        }
        if (wmShellHook != 0 && msg == wmShellHook)
        {
            OnShellHook((int)(wParam.ToInt64() & 0x7FFF));
            return IntPtr.Zero;
        }

        switch (msg)
        {
            case WM_DEVICECHANGE:
            {
                int evt = wParam.ToInt32();
                if (evt == DBT_DEVICEARRIVAL || evt == DBT_DEVICEREMOVECOMPLETE)
                {
                    uint unitMask = 0;
                    if (lParam != IntPtr.Zero)
                    {
                        try
                        {
                            DEV_BROADCAST_HDR hdr = (DEV_BROADCAST_HDR)Marshal.PtrToStructure(lParam, typeof(DEV_BROADCAST_HDR));
                            if (hdr.dbch_size >= 16 && hdr.dbch_devicetype == DBT_DEVTYP_VOLUME)
                            {
                                DEV_BROADCAST_VOLUME vol = (DEV_BROADCAST_VOLUME)Marshal.PtrToStructure(lParam, typeof(DEV_BROADCAST_VOLUME));
                                unitMask = vol.dbcv_unitmask;
                            }
                        }
                        catch { }
                    }
                    InvalidateDiskKindByMask(unitMask, unitMask == 0);
                    ThreadPool.QueueUserWorkItem(delegate(object st) { EmitDrivesIfChanged(true); });
                }
                return IntPtr.Zero;
            }
            case WM_SETTINGCHANGE:
            {
                string area = lParam != IntPtr.Zero ? Marshal.PtrToStringUni(lParam) : null;
                if (area == null || string.Equals(area, "ImmersiveColorSet", StringComparison.OrdinalIgnoreCase))
                {
                    RefreshStripTheme(true);
                }
                return IntPtr.Zero;
            }
            case WM_APP_STRIP_ON:
                stripTimerTick = 0;
                RefreshStripTheme(false);
                SetTimer(hWnd, TIMER_TRAY_CHECK, 200, IntPtr.Zero);
                CreateOrSyncStrip("create");
                return IntPtr.Zero;
            case WM_APP_SLIDE_PEEK:
                if (stripEnabled && IsDesktopVerticalMode() && !stripFullscreen)
                {
                    slidePeekUntilUtc = DateTime.UtcNow.AddMilliseconds(1600);
                    CreateOrSyncStrip("mode_switch");
                    StartSlideIn("mode_switch");
                }
                return IntPtr.Zero;
            case WM_APP_STRIP_OFF:
                KillTimer(hWnd, TIMER_TRAY_CHECK);
                if (stripNetAnimRunning)
                {
                    KillTimer(hWnd, TIMER_NET_ANIM);
                    stripNetAnimRunning = false;
                }
                SyncShellHook(false);
                DestroyStripWindowOnly();
                return IntPtr.Zero;
            case WM_APP_STRIP_TEXT:
                if (stripEnabled)
                {
                    if (stripTestEnabled) RefreshStripTheme(false);
                    int prevW = lastStripW;
                    int prevX = lastStripX;
                    CreateOrSyncStrip(stripLayoutDirty ? "modules" : "metrics");
                    if (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd) && !stripFullscreen && (lastStripW == prevW && lastStripX == prevX))
                    {
                        if (!IsDesktopVerticalMode() || slideState == SLIDE_SHOWN)
                        {
                            RenderStripAndPresent(false, lastStripX, lastStripY, lastStripW, lastStripH);
                        }
                    }
                }
                return IntPtr.Zero;
            case WM_APP_STRIP_FS:
                if (wParam == IntPtr.Zero && shellHookRegistered) WakeIconScan();
                if (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd))
                {
                    if (wParam != IntPtr.Zero)
                    {
                        HideSlideImmediately();
                        ShowWindow(stripHwnd, SW_HIDE);
                    }
                    else if (stripEnabled)
                    {
                        if (IsDesktopVerticalMode())
                        {
                            CreateOrSyncStrip("fs_exit");
                            if (testSlideOpen || stripSidePinned) StartSlideIn(stripSidePinned ? "pinned" : "test_hook");
                        }
                        else if (!stripNoRoom)
                        {
                            ShowWindow(stripHwnd, SW_SHOWNOACTIVATE);
                            SetWindowPos(stripHwnd, stripIsPopupMode ? HWND_TOPMOST : IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                            RenderStripAndPresent(true, lastStripX, lastStripY, lastStripW, lastStripH);
                        }
                    }
                }
                return IntPtr.Zero;
            case WM_POWERBROADCAST:
            {
                if (wParam == PBT_APMRESUMESUSPEND || wParam == PBT_APMRESUMEAUTOMATIC)
                {
                    Interlocked.Exchange(ref stripWatchdogGraceUntilTicks, DateTime.UtcNow.AddSeconds(10).Ticks);
                    stripHungConsecutiveCount = 0;
                    SetTimer(hWnd, TIMER_POWER_RESUME, 1500, IntPtr.Zero);
                }
                return new IntPtr(1);
            }
            case (uint)0x007E: // WM_DISPLAYCHANGE
            {
                cachedUiaRightObstacleX = int.MaxValue;
                uiaWakeEvent.Set();
                stripLayoutDirty = true;
                stripForceFullRedraw = true;
                if (stripEnabled)
                {
                    CreateOrSyncStrip("display_change");
                }
                return IntPtr.Zero;
            }
            case WM_TIMER:
                if (wParam == TIMER_POWER_RESUME)
                {
                    KillTimer(hWnd, TIMER_POWER_RESUME);
                    StripLog("POWER_RESUME:resync");
                    RefreshStripTheme(true);
                    cachedUiaRightObstacleX = int.MaxValue;
                    uiaWakeEvent.Set();
                    stripLayoutDirty = true;
                    stripTrayHwnd = IntPtr.Zero;
                    if (stripEnabled)
                    {
                        CreateOrSyncStrip("power_resume");
                    }
                    return IntPtr.Zero;
                }
                if (wParam == TIMER_SLIDE_ANIM)
                {
                    if (!stripEnabled || !IsDesktopVerticalMode() || stripFullscreen || stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd))
                    {
                        KillTimer(hWnd, TIMER_SLIDE_ANIM);
                        slideAnimTimerRunning = false;
                        return IntPtr.Zero;
                    }
                    double animDurMs = (slideState == SLIDE_ANIM_IN) ? 380.0 : 360.0;
                    double elapsedMs = (DateTime.UtcNow - slideAnimStartUtc).TotalMilliseconds;
                    float u = (elapsedMs >= animDurMs) ? 1.0f : (float)Math.Max(0.0, elapsedMs / animDurMs);
                    float inv = 1.0f - u;
                    float eased = 1.0f - inv * inv * inv * inv; // 60fps Quartic Ease-Out
                    slideCurX = (int)Math.Round(slideStartX + (slideTargetX - slideStartX) * eased);
                    SetWindowPos(stripHwnd, HWND_TOPMOST, slideCurX, slideY, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE);
                    if (u >= 1.0f)
                    {
                        KillTimer(hWnd, TIMER_SLIDE_ANIM);
                        slideAnimTimerRunning = false;
                        slideCurX = slideTargetX;
                        SetWindowPos(stripHwnd, HWND_TOPMOST, slideCurX, slideY, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE);
                        lastStripX = slideCurX;
                        if (slideState == SLIDE_ANIM_IN)
                        {
                            slideState = SLIDE_SHOWN;
                            EmitStripScreenBounds();
                            StripLog(string.Format("SLIDE_IN:done|rect={0},{1},{2},{3}", slideCurX, slideY, lastStripW, lastStripH));
                            DumpStripBmpIfEnabled(lastStripW, "slide_in");
                        }
                        else
                        {
                            slideState = SLIDE_HIDDEN;
                            ShowWindow(stripHwnd, SW_HIDE);
                            if (!slideHiddenNotified)
                            {
                                slideHiddenNotified = true;
                                WriteStdoutLine("SLIDE_STATE:hidden");
                            }
                            StripLog("SLIDE_OUT:done");
                        }
                    }
                    return IntPtr.Zero;
                }
                if (wParam == TIMER_SLIDE_HOVER)
                {
                    if (!stripEnabled || !IsDesktopVerticalMode())
                    {
                        SyncSlideHoverTimer(false);
                        return IntPtr.Zero;
                    }
                    if (stripFullscreen)
                    {
                        if (slideState != SLIDE_HIDDEN) HideSlideImmediately();
                        return IntPtr.Zero;
                    }
                    POINT curPt;
                    if (!GetCursorPos(out curPt)) return IntPtr.Zero;
                    DateTime nowUtc = DateTime.UtcNow;

                    int monH = Math.Max(1, slideMonitorRc.Bottom - slideMonitorRc.Top);
                    int safeTop = slideMonitorRc.Top + (int)Math.Round(monH * 0.20);
                    int safeBot = slideMonitorRc.Bottom - (int)Math.Round(monH * 0.20);
                    bool inBandY = (curPt.Y >= safeTop && curPt.Y <= safeBot);
                    bool lButtonDown = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
                    bool isLeftSide = string.Equals(stripPositionMode, "desktop-left", StringComparison.OrdinalIgnoreCase);
                    bool inEdgeX = isLeftSide
                        ? (curPt.X >= slideMonitorRc.Left && curPt.X <= slideMonitorRc.Left + 2)
                        : (curPt.X >= slideMonitorRc.Right - 2 && curPt.X <= slideMonitorRc.Right);
                    bool inTriggerZone = inBandY && inEdgeX && !lButtonDown;

                    bool onWidget = (slideState != SLIDE_HIDDEN) &&
                                    (curPt.X >= slideCurX - 4 && curPt.X <= slideCurX + lastStripW + 4 &&
                                     curPt.Y >= slideY - 4 && curPt.Y <= slideY + lastStripH + 4);
                    bool onPopup = false;
                    if (stripPopupOpen)
                    {
                        long dh = Interlocked.Read(ref popupHwndValue);
                        if (dh == 0) dh = Interlocked.Read(ref dockHwndValue);
                        if (dh != 0 && IsWindowVisible(new IntPtr(dh)))
                        {
                            RECT pr;
                            if (GetWindowRect(new IntPtr(dh), out pr))
                            {
                                if (curPt.X >= pr.Left - 4 && curPt.X <= pr.Right + 4 && curPt.Y >= pr.Top - 4 && curPt.Y <= pr.Bottom + 4)
                                    onPopup = true;
                            }
                        }
                    }
                    bool draggingHold = sidePointerDown || sideDragging || sideSliderDragging;
                    bool popupGrace = stripPopupOpen && (nowUtc - lastPopupOpenUtc).TotalMilliseconds < 650.0;
                    bool peekActive = (slidePeekUntilUtc != DateTime.MinValue && nowUtc < slidePeekUntilUtc);
                    bool holdingOpen = testSlideOpen || stripSidePinned || draggingHold || onWidget || onPopup || popupGrace || inTriggerZone || peekActive;

                    if (slideState == SLIDE_HIDDEN)
                    {
                        if (testSlideOpen || stripSidePinned)
                        {
                            StartSlideIn(stripSidePinned ? "pinned" : "test_hook");
                        }
                        else if (inTriggerZone)
                        {
                            double dwellReqMs = isLeftSide ? 120.0 : 320.0;
                            if (slideEdgeDwellStartUtc == DateTime.MinValue) slideEdgeDwellStartUtc = nowUtc;
                            else if ((nowUtc - slideEdgeDwellStartUtc).TotalMilliseconds >= dwellReqMs)
                            {
                                slideEdgeDwellStartUtc = DateTime.MinValue;
                                StartSlideIn("hover");
                            }
                        }
                        else
                        {
                            slideEdgeDwellStartUtc = DateTime.MinValue;
                        }
                    }
                    else if (slideState == SLIDE_ANIM_OUT)
                    {
                        if (stripSidePinned || inTriggerZone || onWidget || onPopup)
                        {
                            StartSlideIn(stripSidePinned ? "pinned" : "reenter");
                        }
                    }
                    else if (slideState == SLIDE_SHOWN)
                    {
                        if (holdingOpen)
                        {
                            slideLeaveStartUtc = DateTime.MinValue;
                        }
                        else
                        {
                            if (slideLeaveStartUtc == DateTime.MinValue) slideLeaveStartUtc = nowUtc;
                            else if ((nowUtc - slideLeaveStartUtc).TotalMilliseconds >= 350.0)
                            {
                                slideLeaveStartUtc = DateTime.MinValue;
                                StartSlideOut("leave");
                            }
                        }
                    }
                    return IntPtr.Zero;
                }
                if (wParam == TIMER_NET_ANIM)
                {
                    if (!stripEnabled || stripFullscreen || stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd))
                    {
                        KillTimer(hWnd, TIMER_NET_ANIM);
                        stripNetAnimRunning = false;
                        return IntPtr.Zero;
                    }
                    double elapsedMs = (DateTime.UtcNow - stripNetAnimStartUtc).TotalMilliseconds;
                    float u = (elapsedMs >= 200.0) ? 1.0f : (float)Math.Max(0.0, elapsedMs / 200.0);
                    float eased = 1.0f - (1.0f - u) * (1.0f - u);
                    float targetT = stripNetActiveTarget ? 1.0f : 0.0f;
                    stripNetAnimT = stripNetAnimStartT + (targetT - stripNetAnimStartT) * eased;
                    RenderStripAndPresent(false, lastStripX, lastStripY, lastStripW, lastStripH);
                    if (u >= 1.0f)
                    {
                        stripNetAnimT = targetT;
                        KillTimer(hWnd, TIMER_NET_ANIM);
                        stripNetAnimRunning = false;
                    }
                    return IntPtr.Zero;
                }
                if (wParam == TIMER_TRAY_CHECK && stripEnabled)
                {
                    stripTimerTick++;
                    bool invalidHandle = (stripHwnd == IntPtr.Zero || !IsWindow(stripHwnd) || (!stripIsPopupMode && (stripTrayHwnd == IntPtr.Zero || !IsWindow(stripTrayHwnd))));
                    if (invalidHandle || stripTimerTick % 10 == 0)
                    {
                        CreateOrSyncStrip("timer");
                    }
                    else if (!stripFullscreen && !stripIsPopupMode && !stripNoRoom)
                    {
                        IntPtr topChild = GetTopWindow(stripTrayHwnd);
                        if (topChild != stripHwnd)
                        {
                            SetWindowPos(stripHwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                            RenderStripAndPresent(true, lastStripX, lastStripY, lastStripW, lastStripH);
                            if (topChild != IntPtr.Zero)
                            {
                                StringBuilder topCls = new StringBuilder(128);
                                GetClassName(topChild, topCls, 128);
                                string tc = topCls.ToString();
                                if (tc != lastRaisedTopClass)
                                {
                                    lastRaisedTopClass = tc;
                                    StripLog("STRIP_RAISED_CHILD:top=" + tc);
                                }
                            }
                        }
                    }
                }
                return IntPtr.Zero;
            case WM_APP_STRIP_FREEZE:
            {
                if (stripTestEnabled)
                {
                    int freezeMs = wParam.ToInt32();
                    if (freezeMs > 0 && freezeMs <= 10000)
                    {
                        Thread.Sleep(freezeMs);
                    }
                }
                return IntPtr.Zero;
            }
            case WM_CLOSE:
                KillTimer(hWnd, TIMER_TRAY_CHECK);
                if (stripNetAnimRunning)
                {
                    KillTimer(hWnd, TIMER_NET_ANIM);
                    stripNetAnimRunning = false;
                }
                DestroyStripWindowOnly();
                DestroyWindow(hWnd);
                return IntPtr.Zero;
            case WM_DESTROY:
                DisposeStripGdi();
                PostQuitMessage(0);
                return IntPtr.Zero;
        }
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    static void EnsureStripThreadStarted()
    {
        lock (stripLock)
        {
            if (stripThread == null)
            {
                stripHostReady.Reset();
                stripThread = new Thread(delegate()
                {
                    try
                    {
                        IntPtr hDesk = stripDesktop != IntPtr.Zero ? stripDesktop : OpenInputDesktop(0, false, 0x1FF);
                        if (hDesk != IntPtr.Zero)
                        {
                            if (!SetThreadDesktop(hDesk))
                            {
                                StripLog("STRIP_ERROR:SetThreadDesktop err=" + Marshal.GetLastWin32Error());
                            }
                        }

                        IntPtr hInst = GetModuleHandleW(null);
                        stripHostWndProcDelegate = new WndProcDelegate(StripHostWndProc);
                        stripChildWndProcDelegate = new WndProcDelegate(StripChildWndProc);

                        WNDCLASSEXW hostCls = new WNDCLASSEXW();
                        hostCls.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW));
                        hostCls.lpfnWndProc = stripHostWndProcDelegate;
                        hostCls.hInstance = hInst;
                        hostCls.lpszClassName = "PulseDockStripHost";
                        ushort atom1 = RegisterClassExW(ref hostCls);
                        if (atom1 == 0 && Marshal.GetLastWin32Error() != ERROR_CLASS_ALREADY_EXISTS)
                        {
                            StripLog("STRIP_ERROR:RegisterHost err=" + Marshal.GetLastWin32Error());
                            stripHostReady.Set();
                            return;
                        }

                        WNDCLASSEXW childCls = new WNDCLASSEXW();
                        childCls.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW));
                        childCls.style = CS_HREDRAW | CS_VREDRAW;
                        childCls.lpfnWndProc = stripChildWndProcDelegate;
                        childCls.hInstance = hInst;
                        childCls.hCursor = LoadCursorW(IntPtr.Zero, IDC_HAND);
                        childCls.lpszClassName = "PulseDockStrip";
                        ushort atom2 = RegisterClassExW(ref childCls);
                        if (atom2 == 0 && Marshal.GetLastWin32Error() != ERROR_CLASS_ALREADY_EXISTS)
                        {
                            StripLog("STRIP_ERROR:RegisterChild err=" + Marshal.GetLastWin32Error());
                            stripHostReady.Set();
                            return;
                        }

                        wmTaskbarCreated = RegisterWindowMessageW("TaskbarCreated");
                        stripHostHwnd = CreateWindowExW(0, "PulseDockStripHost", "", WS_POPUP, -32000, -32000, 1, 1,
                            IntPtr.Zero, IntPtr.Zero, hInst, IntPtr.Zero);
                        stripHostReady.Set();

                        if (stripHostHwnd == IntPtr.Zero)
                        {
                            StripLog("STRIP_ERROR:CreateHost err=" + Marshal.GetLastWin32Error());
                            return;
                        }

                        MSG msg;
                        while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
                        {
                            TranslateMessage(ref msg);
                            DispatchMessageW(ref msg);
                        }
                    }
                    catch (Exception ex)
                    {
                        StripLog("STRIP_ERROR:ThreadEx " + ex.GetType().Name + ": " + ex.Message);
                    }
                    finally
                    {
                        stripHostHwnd = IntPtr.Zero;
                        stripHostReady.Set();
                    }
                });
                stripThread.IsBackground = true;
                stripThread.Start();
            }
        }
        stripHostReady.WaitOne(2000);
    }

    static void ShutdownStrip()
    {
        stripEnabled = false;
        IntPtr hHost = stripHostHwnd;
        if (hHost != IntPtr.Zero)
        {
            PostMessageW(hHost, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            Thread t = stripThread;
            if (t != null && t.IsAlive)
            {
                t.Join(400);
            }
        }
        stripLogStopping = true;
        stripLogEvent.Set();
        Thread lt = stripLogThread;
        if (lt != null && lt.IsAlive)
        {
            lt.Join(200);
        }
    }

    static int RunAdlSelfTest()
    {
        Console.WriteLine(string.Format("ADL_STRUCT size={0} offIdx={1} offVid={2}",
            ADL_ADAPTER_INFO_SIZE, ADL_OFFSET_ADAPTER_INDEX, ADL_OFFSET_VENDOR_ID));
        if (ADL_ADAPTER_INFO_SIZE != 1572 || ADL_OFFSET_ADAPTER_INDEX != 4 || ADL_OFFSET_VENDOR_ID != 276)
        {
            return 1;
        }
        int count = 3;
        IntPtr fakeBuf = Marshal.AllocHGlobal(ADL_ADAPTER_INFO_SIZE * count);
        try
        {
            for (int b = 0; b < ADL_ADAPTER_INFO_SIZE * count; b++) Marshal.WriteByte(fakeBuf, b, 0);
            int[] fakeIndices = new int[] { 0, 7, 12 };
            int[] fakeVendors = new int[] { 0x8086, 1002, 0x10DE };
            for (int i = 0; i < count; i++)
            {
                IntPtr p = new IntPtr(fakeBuf.ToInt64() + (long)i * ADL_ADAPTER_INFO_SIZE);
                Marshal.WriteInt32(p, 0, ADL_ADAPTER_INFO_SIZE);
                Marshal.WriteInt32(p, ADL_OFFSET_ADAPTER_INDEX, fakeIndices[i]);
                Marshal.WriteInt32(p, ADL_OFFSET_VENDOR_ID, fakeVendors[i]);
            }
            int selected = SelectAmdAdapterFromBuffer(fakeBuf, count, null);
            Console.WriteLine("ADL_FAKE_SELECT selected=" + selected);
            if (selected != 7) return 2;
        }
        finally
        {
            Marshal.FreeHGlobal(fakeBuf);
        }

        Console.WriteLine(string.Format("PMLOG_STRUCT size={0} sensorStart={1} d3dkmtSize={2}",
            ADL_PMLOG_SIZE, 4, D3DKMT_PERFDATA_SIZE));
        if (ADL_PMLOG_SIZE != 2052 || D3DKMT_PERFDATA_SIZE != 64) return 3;

        IntPtr pmBuf = Marshal.AllocHGlobal(ADL_PMLOG_SIZE);
        try
        {
            // Case 1: EDGE=47, FAN=0 -> 47 / 0
            Marshal.Copy(adlPmLogZeros, 0, pmBuf, ADL_PMLOG_SIZE);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_EDGE * 8, 1);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_EDGE * 8 + 4, 47);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_FAN_PERCENTAGE * 8, 1);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_FAN_PERCENTAGE * 8 + 4, 0);
            int t1, f1;
            ParsePmLogTempAndFan(pmBuf, out t1, out f1);
            Console.WriteLine(string.Format("PMLOG_CASE1 edge=47,fan=0 -> {0} / {1}", t1, f1));
            if (t1 != 47 || f1 != 0) return 4;

            // Case 2: GFX only=52 -> 52
            Marshal.Copy(adlPmLogZeros, 0, pmBuf, ADL_PMLOG_SIZE);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_GFX * 8, 1);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_GFX * 8 + 4, 52);
            int t2, f2;
            ParsePmLogTempAndFan(pmBuf, out t2, out f2);
            Console.WriteLine(string.Format("PMLOG_CASE2 gfx=52 -> {0} / {1}", t2, f2));
            if (t2 != 52 || f2 != -1) return 5;

            // Case 3: EDGE=54000 (out of 1..150) -> -1
            Marshal.Copy(adlPmLogZeros, 0, pmBuf, ADL_PMLOG_SIZE);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_EDGE * 8, 1);
            Marshal.WriteInt32(pmBuf, 4 + PMLOG_TEMPERATURE_EDGE * 8 + 4, 54000);
            int t3, f3;
            ParsePmLogTempAndFan(pmBuf, out t3, out f3);
            Console.WriteLine(string.Format("PMLOG_CASE3 edge=54000 -> {0} / {1}", t3, f3));
            if (t3 != -1 || f3 != -1) return 6;

            // Case 4: All unsupported -> -1 / -1
            Marshal.Copy(adlPmLogZeros, 0, pmBuf, ADL_PMLOG_SIZE);
            int t4, f4;
            ParsePmLogTempAndFan(pmBuf, out t4, out f4);
            Console.WriteLine(string.Format("PMLOG_CASE4 none -> {0} / {1}", t4, f4));
            if (t4 != -1 || f4 != -1) return 7;
        }
        finally
        {
            Marshal.FreeHGlobal(pmBuf);
        }
        return 0;
    }

    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--test-adl")
        {
            return RunAdlSelfTest();
        }
        if (args.Length > 0 && args[0] == "--test-update-validate")
        {
            return RunUpdateValidateSelfTest();
        }
        try
        {
            utf8Stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        }
        catch { }

        try { SetProcessDPIAware(); } catch { }

        AppDomain.CurrentDomain.ProcessExit += delegate { UnregisterAppBar(); CleanupGpuHandles(); };
        try { Console.CancelKeyPress += delegate { UnregisterAppBar(); CleanupGpuHandles(); }; } catch { }

        uint ownPid = 0;
        if (args.Length > 0)
        {
            uint.TryParse(args[0], out ownPid);
        }
        parentPid = ownPid;
        if (args.Length > 1 && !string.IsNullOrEmpty(args[1]))
        {
            UpdateExcludedDriveLetters(args[1]);
        }

        IntPtr hParent = ownPid > 0 ? OpenProcess(SYNCHRONIZE, false, ownPid) : IntPtr.Zero;

        IntPtr hDesk = OpenInputDesktop(0, false, 0x1FF);
        if (hDesk != IntPtr.Zero)
        {
            SetThreadDesktop(hDesk);
            stripDesktop = hDesk;
        }

        EmitDrivesIfChanged(true);
        WriteStdoutLine("TRAY_THEME:light=" + (ReadSystemUsesLightTheme() ? "1" : "0"));
        try
        {
            NetworkChange.NetworkAddressChanged += delegate
            {
                long nowTicks = DateTime.UtcNow.Ticks;
                long prevTicks = Interlocked.Read(ref lastNetChangeEmitTicks);
                if (nowTicks - prevTicks >= TimeSpan.TicksPerMillisecond * 1500)
                {
                    Interlocked.Exchange(ref lastNetChangeEmitTicks, nowTicks);
                    WriteStdoutLine("NET_CHANGE");
                }
            };
        }
        catch { }
        if (!forceDxgiGpuTest) InitNVML();
        if (!nvmlLoaded || forceDxgiGpuTest)
        {
            InitDXGIAndGpuPdh();
            InitADL();
        }

        bool lastFullscreen = false;
        bool isFirst = true;
        int falseStreak = 0;
        int tickCounter = 0;
        DateTime lastStripWatchdogTime = DateTime.UtcNow;

        // Monitor stdin for commands: "SET_DISK:<drive>", "DISK_ON", "DISK_OFF", "TABS_SCAN", "PROCS_ON", "PROCS_OFF", "STRIP_ON", "STRIP_OFF", "STRIP_TEXT:<text>", "QUIT"
        new Thread(delegate()
        {
            try
            {
                using (StreamReader stdinReader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
                {
                    string line;
                    while ((line = stdinReader.ReadLine()) != null)
                    {
                        line = line.Trim();
                    if (line.StartsWith("EXCLUDED_DRIVES:"))
                    {
                        UpdateExcludedDriveLetters(line.Substring("EXCLUDED_DRIVES:".Length).Trim());
                        EmitDrivesIfChanged(true);
                    }
                    else if (line.StartsWith("SET_DISK:"))
                    {
                        string d = line.Substring("SET_DISK:".Length).Trim();
                        if (string.Equals(d, "OFF", StringComparison.OrdinalIgnoreCase))
                        {
                            diskEnabled = false;
                        }
                        else if (d.Length > 0 && !IsDriveExcludedLetter(d[0]))
                        {
                            pendingDisk = d;
                            EnsureDiskKindQueried(d, false);
                        }
                    }
                    else if (line == "DISK_ON")
                    {
                        if (!diskEnabled)
                        {
                            pdhNextRetryUtc = DateTime.MinValue;
                            pdhBackoffSec = 10;
                            if (pendingDisk == null) pendingDisk = monitoredDrive;
                        }
                        diskEnabled = true;
                    }
                    else if (line == "DISK_OFF")
                    {
                        diskEnabled = false;
                    }
                    else if (line.StartsWith("DISK_INTERVAL:"))
                    {
                        int ms;
                        if (int.TryParse(line.Substring("DISK_INTERVAL:".Length).Trim(), out ms))
                        {
                            diskPollTicks = (ms >= 1500) ? 8 : 4;
                        }
                    }
                    else if (line == "GEO_LOCATE")
                    {
                        TriggerWindowsGeoLocate();
                    }
                    else if (line == "GET_TASKBAR_AL")
                    {
                        int al, da;
                        ReadTaskbarAlignmentAndWidgets(out al, out da);
                        WriteStdoutLine("TASKBAR_AL:" + (al == 0 ? "0" : "1"));
                    }
                    else if (line.StartsWith("SET_TASKBAR_AL:"))
                    {
                        string v = line.Substring("SET_TASKBAR_AL:".Length).Trim();
                        if (v == "0" || v == "1")
                        {
                            int nextAl = (v == "0") ? 0 : 1;
                            try
                            {
                                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced", true))
                                {
                                    if (key != null)
                                    {
                                        key.SetValue("TaskbarAl", nextAl, RegistryValueKind.DWord);
                                    }
                                }
                                IntPtr smRes;
                                SendMessageTimeoutStr(new IntPtr(0xFFFF), WM_SETTINGCHANGE, IntPtr.Zero, "TraySettings", SMTO_ABORTIFHUNG, 1000, out smRes);
                            }
                            catch { }
                            WriteStdoutLine("TASKBAR_AL:" + nextAl);
                            if (string.Equals(ResolveEffectiveStripPosition(nextAl), "left", StringComparison.OrdinalIgnoreCase) || string.Equals(stripPositionMode, "auto", StringComparison.OrdinalIgnoreCase))
                            {
                                stripLayoutDirty = true;
                                if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                                {
                                    PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                                }
                            }
                        }
                    }
                    else if (line.StartsWith("RUNKEY_CLEAN:"))
                    {
                        string mode = line.Substring("RUNKEY_CLEAN:".Length).Trim();
                        CleanRunRegistryKeys(string.Equals(mode, "on", StringComparison.OrdinalIgnoreCase));
                    }
                    else if (line.StartsWith("RUNKEY_CHECK:"))
                    {
                        string valName = line.Substring("RUNKEY_CHECK:".Length).Trim();
                        string regVal = "";
                        try
                        {
                            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                            {
                                if (key != null && !string.IsNullOrEmpty(valName))
                                {
                                    object raw = key.GetValue(valName, null);
                                    if (raw != null) regVal = raw.ToString();
                                }
                            }
                        }
                        catch { }
                        string regVer;
                        string regProd;
                        ReadRunKeyExeVersionInfo(regVal, out regVer, out regProd);
                        WriteStdoutLine("RUNKEY_VER:" + valName + "|" + regVer + "|" + regProd);
                        WriteStdoutLine("RUNKEY_VAL:" + valName + "|" + regVal);
                    }
                    else if (line.StartsWith("RUN_UPDATE_SETUP:"))
                    {
                        string updatePayload = line.Substring("RUN_UPDATE_SETUP:".Length);
                        RunElevatedUpdateSetup(updatePayload);
                    }
                    else if (line == "TABS_SCAN")
                    {
                        tabsScanRequested = true;
                    }
                    else if (line == "PROCS_ON")
                    {
                        procsResetRequested = true;
                        procsEnabled = true;
                        procsKick = true;
                        lastNonPagedPoolMB = -1;
                        ReadNonPagedPool();
                    }
                    else if (line == "PROCS_OFF")
                    {
                        procsEnabled = false;
                        procsResetRequested = true;
                    }
                    else if (line.StartsWith("DOCK_HWND:"))
                    {
                        long v;
                        if (long.TryParse(line.Substring(10).Trim(), out v))
                        {
                            Interlocked.Exchange(ref dockHwndValue, v);
                        }
                    }
                    else if (line.StartsWith("POPUP_HWND:"))
                    {
                        long v;
                        if (long.TryParse(line.Substring("POPUP_HWND:".Length).Trim(), out v))
                        {
                            Interlocked.Exchange(ref popupHwndValue, v);
                        }
                    }
                    else if (line == "STRIP_ON")
                    {
                        stripEnabled = true;
                        EnsureStripThreadStarted();
                        if (stripHostHwnd != IntPtr.Zero)
                        {
                            PostMessageW(stripHostHwnd, WM_APP_STRIP_ON, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    else if (line == "STRIP_OFF")
                    {
                        stripEnabled = false;
                        if (stripHostHwnd != IntPtr.Zero)
                        {
                            PostMessageW(stripHostHwnd, WM_APP_STRIP_OFF, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    else if (line.StartsWith("STRIP_TEXT:"))
                    {
                        stripHasStructuredData = false;
                        stripText = line.Substring("STRIP_TEXT:".Length);
                        if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                        {
                            PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    else if (line.StartsWith("POPUP_OPEN:"))
                    {
                        string payload = line.Substring("POPUP_OPEN:".Length).Trim();
                        string[] popParts = payload.Split('|');
                        stripPopupOpen = (popParts[0] == "1");
                        if (popParts.Length >= 2)
                        {
                            long ph;
                            if (long.TryParse(popParts[1].Trim(), out ph) && ph != 0)
                            {
                                Interlocked.Exchange(ref popupHwndValue, ph);
                            }
                        }
                        if (stripPopupOpen) lastPopupOpenUtc = DateTime.UtcNow;
                    }
                    else if (line.StartsWith("STRIP_POS:"))
                    {
                        string normPos = NormalizeStripPosMode(line.Substring("STRIP_POS:".Length));
                        if (!string.Equals(stripPositionMode, normPos, StringComparison.Ordinal))
                        {
                            bool wasDesktop = IsDesktopVerticalMode();
                            stripPositionMode = normPos;
                            stripLayoutDirty = true;
                            bool nowDesktop = IsDesktopVerticalMode();
                            if (nowDesktop && stripEnabled && stripHostHwnd != IntPtr.Zero && (stripHasStructuredData || !wasDesktop))
                            {
                                PostMessageW(stripHostHwnd, WM_APP_SLIDE_PEEK, IntPtr.Zero, IntPtr.Zero);
                                continue;
                            }
                        }
                        if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                        {
                            PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                        }
                    }
                    else if (line.StartsWith("MOVE_TASKBAR_WIN10:"))
                    {
                        string targetEdge = line.Substring("MOVE_TASKBAR_WIN10:".Length).Trim().ToLowerInvariant();
                        MoveTaskbarWin10(targetEdge);
                    }
                    else if (line.StartsWith("STRIP_DATA:"))
                    {
                        string payloadStr = line.Substring("STRIP_DATA:".Length);
                        string[] kvPairs = payloadStr.Split('|');
                        bool nCpu = stripModCpu, nGpu = stripModGpu, nRam = stripModRam, nNet = stripModNet, nWeather = stripModWeather, nDisk = stripModDisk;
                        List<string> parsedOrder = null;
                        long nRxBps = -1;
                        long nTxBps = -1;
                        bool switchedToDesktop = false;
                        StripDiskSnapshot prevDiskSnap = stripDiskSnap;
                        string nDk = prevDiskSnap.Mount;
                        int nDtot = prevDiskSnap.TotGB;
                        int nDused = prevDiskSnap.UsedGB;
                        long nDr = prevDiskSnap.ReadBps;
                        long nDw = prevDiskSnap.WriteBps;
                        bool nDok = prevDiskSnap.Ok;
                        bool hasDiskFields = false;
                        foreach (string kv in kvPairs)
                        {
                            int eq = kv.IndexOf('=');
                            if (eq <= 0) continue;
                            string k = kv.Substring(0, eq);
                            string v = kv.Substring(eq + 1);
                            int iv;
                            if (k == "cpu") { stripCpuVal = int.TryParse(v, out iv) ? iv : -1; }
                            else if (k == "cpumhz")
                            {
                                int nextMhz = int.TryParse(v, out iv) ? iv : -1;
                                if ((nextMhz > 0) != (stripCpuMhzVal > 0))
                                {
                                    stripLayoutDirty = true;
                                }
                                stripCpuMhzVal = nextMhz;
                            }
                            else if (k == "gpu") { stripGpuVal = int.TryParse(v, out iv) ? iv : -1; }
                            else if (k == "gputemp")
                            {
                                int nextGt = int.TryParse(v, out iv) ? iv : -1;
                                if ((nextGt >= 0) != (stripGpuTempVal >= 0) ||
                                    (nextGt >= 0 && stripGpuTempVal >= 0 && nextGt.ToString().Length != stripGpuTempVal.ToString().Length))
                                {
                                    stripLayoutDirty = true;
                                }
                                stripGpuTempVal = nextGt;
                            }
                            else if (k == "ram") { stripRamVal = int.TryParse(v, out iv) ? iv : -1; }
                            else if (k == "ramused")
                            {
                                int nextRu = int.TryParse(v, out iv) ? iv : -1;
                                if ((nextRu > 0) != (stripRamUsedMB > 0))
                                {
                                    stripLayoutDirty = true;
                                }
                                stripRamUsedMB = nextRu;
                            }
                            else if (k == "ramtot")
                            {
                                int nextRt = int.TryParse(v, out iv) ? iv : -1;
                                if ((nextRt > 0) != (stripRamTotMB > 0) ||
                                    (nextRt > 0 && stripRamTotMB > 0 && !string.Equals(FormatRamGbCompact(nextRt), FormatRamGbCompact(stripRamTotMB), StringComparison.Ordinal)))
                                {
                                    stripLayoutDirty = true;
                                }
                                stripRamTotMB = nextRt;
                            }
                            else if (k == "rx") { stripRxStr = v; }
                            else if (k == "tx") { stripTxStr = v; }
                            else if (k == "rxb") { long lv; if (long.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv)) nRxBps = lv; }
                            else if (k == "txb") { long lv; if (long.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv)) nTxBps = lv; }
                            else if (k == "temp") { stripTempStr = v; }
                            else if (k == "wico") { stripWeatherIconKind = string.IsNullOrEmpty(v) ? "cloudy" : v; }
                            else if (k == "wcond") { stripWeatherCondStr = string.IsNullOrEmpty(v) ? "\uD750\uB9BC" : v; }
                            else if (k == "theme")
                            {
                                string nextTh = string.IsNullOrEmpty(v) ? "cyber-neon" : v;
                                if (!string.Equals(stripThemeName, nextTh, StringComparison.OrdinalIgnoreCase))
                                {
                                    stripThemeName = nextTh;
                                    stripForceFullRedraw = true;
                                }
                            }
                            else if (k == "pos")
                            {
                                string normPos = NormalizeStripPosMode(v);
                                if (!string.Equals(stripPositionMode, normPos, StringComparison.Ordinal))
                                {
                                    stripPositionMode = normPos;
                                    stripLayoutDirty = true;
                                    if (stripHasStructuredData && IsDesktopVerticalMode()) switchedToDesktop = true;
                                }
                            }
                            else if (k == "size")
                            {
                                string normSize = NormalizeStripSize(v);
                                if (!string.Equals(stripSizeMode, normSize, StringComparison.Ordinal))
                                {
                                    stripSizeMode = normSize;
                                    stripLayoutDirty = true;
                                }
                            }
                            else if (k == "st")
                            {
                                string normSt = (v == "text-only") ? "text-only" : "default";
                                if (!string.Equals(stripStyleMode, normSt, StringComparison.Ordinal))
                                {
                                    stripStyleMode = normSt;
                                    stripLayoutDirty = true;
                                    stripForceFullRedraw = true;
                                }
                            }
                            else if (k == "mon")
                            {
                                int monIdx;
                                if (int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out monIdx))
                                {
                                    if (monIdx < 0) monIdx = 0;
                                    if (stripTargetMonitorIndex != monIdx)
                                    {
                                        stripTargetMonitorIndex = monIdx;
                                        cachedUiaRightObstacleX = int.MaxValue;
                                        uiaWakeEvent.Set();
                                        stripLayoutDirty = true;
                                        stripForceFullRedraw = true;
                                    }
                                }
                            }
                            else if (k == "ddm")
                            {
                                string normDdm = (v == "percent") ? "percent" : "gb";
                                if (!string.Equals(stripDiskDisplayMode, normDdm, StringComparison.Ordinal))
                                {
                                    stripDiskDisplayMode = normDdm;
                                    stripLayoutDirty = true;
                                }
                            }
                            else if (k == "sbg")
                            {
                                string normSbg = (v == "light") ? "light" : ((v == "system") ? "system" : "dark");
                                if (!string.Equals(stripSideBgMode, normSbg, StringComparison.OrdinalIgnoreCase))
                                {
                                    stripSideBgMode = normSbg;
                                    stripForceFullRedraw = true;
                                    stripLayoutDirty = true;
                                }
                            }
                            else if (k == "spin")
                            {
                                bool nextPin = (v == "1");
                                if (stripSidePinned != nextPin)
                                {
                                    stripSidePinned = nextPin;
                                    stripForceFullRedraw = true;
                                    stripLayoutDirty = true;
                                }
                            }
                            else if (k == "say")
                            {
                                string normSay = (v == "top" || v == "bottom") ? v : "middle";
                                if (!string.Equals(stripSideAlignY, normSay, StringComparison.OrdinalIgnoreCase))
                                {
                                    stripSideAlignY = normSay;
                                    stripLayoutDirty = true;
                                }
                            }
                            else if (k == "so")
                            {
                                int nextOp;
                                if (int.TryParse(v, out nextOp))
                                {
                                    nextOp = Math.Max(55, Math.Min(100, nextOp));
                                    if (stripSideOpacity != nextOp)
                                    {
                                        stripSideOpacity = nextOp;
                                        stripForceFullRedraw = true;
                                        stripLayoutDirty = true;
                                    }
                                }
                            }
                            else if (k == "soy")
                            {
                                int nextSoy;
                                if (int.TryParse(v, out nextSoy))
                                {
                                    if (stripSideOffsetYDip != nextSoy)
                                    {
                                        stripSideOffsetYDip = nextSoy;
                                        stripLayoutDirty = true;
                                    }
                                }
                            }
                            else if (k == "na") { stripPendingNetActive = (v == "1"); }
                            else if (k == "dk")
                            {
                                nDk = string.IsNullOrEmpty(v) ? "C:" : v;
                                hasDiskFields = true;
                            }
                            else if (k == "dtot")
                            {
                                nDtot = int.TryParse(v, out iv) ? iv : 0;
                                hasDiskFields = true;
                            }
                            else if (k == "dused") { nDused = int.TryParse(v, out iv) ? iv : 0; hasDiskFields = true; }
                            else if (k == "dr")
                            {
                                long lv;
                                nDr = long.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv) ? lv : -1L;
                                hasDiskFields = true;
                            }
                            else if (k == "dw")
                            {
                                long lv;
                                nDw = long.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv) ? lv : -1L;
                                hasDiskFields = true;
                            }
                            else if (k == "dok") { nDok = (v == "1"); hasDiskFields = true; }
                            else if (k == "m")
                            {
                                parsedOrder = new List<string>();
                                HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                                foreach (string tok in v.Split(','))
                                {
                                    string t = (tok ?? "").Trim().ToLowerInvariant();
                                    if ((t == "cpu" || t == "gpu" || t == "ram" || t == "net" || t == "weather" || t == "disk") && !seen.Contains(t))
                                    {
                                        seen.Add(t);
                                        parsedOrder.Add(t);
                                    }
                                }
                                nCpu = seen.Contains("cpu");
                                nGpu = seen.Contains("gpu");
                                nRam = seen.Contains("ram");
                                nNet = seen.Contains("net");
                                nWeather = seen.Contains("weather");
                                nDisk = seen.Contains("disk");
                            }
                        }
                        if (hasDiskFields)
                        {
                            if (!string.Equals(prevDiskSnap.Mount, nDk, StringComparison.OrdinalIgnoreCase) ||
                                nDtot.ToString(CultureInfo.InvariantCulture).Length != prevDiskSnap.TotGB.ToString(CultureInfo.InvariantCulture).Length)
                            {
                                stripLayoutDirty = true;
                            }
                            stripDiskSnap = new StripDiskSnapshot
                            {
                                Mount = nDk,
                                TotGB = nDtot,
                                UsedGB = nDused,
                                Ok = nDok,
                                ReadBps = nDr,
                                WriteBps = nDw
                            };
                            EnsureDiskKindQueried(nDk, false);
                        }
                        string nextOrderKey = parsedOrder != null ? string.Join(",", parsedOrder.ToArray()) : stripActiveOrderKey;
                        bool orderChanged = parsedOrder != null && !string.Equals(nextOrderKey, stripActiveOrderKey, StringComparison.Ordinal);
                        if (!stripHasStructuredData || orderChanged || nCpu != stripModCpu || nGpu != stripModGpu || nRam != stripModRam || nNet != stripModNet || nWeather != stripModWeather || nDisk != stripModDisk)
                        {
                            if (parsedOrder != null)
                            {
                                lock (stripOrderLock)
                                {
                                    stripModuleOrder = parsedOrder;
                                    stripActiveOrderKey = nextOrderKey;
                                }
                            }
                            stripModCpu = nCpu;
                            stripModGpu = nGpu;
                            stripModRam = nRam;
                            stripModNet = nNet;
                            stripModWeather = nWeather;
                            stripModDisk = nDisk;
                            stripLayoutDirty = true;
                        }
                        stripHasStructuredData = true;
                        if (nRxBps >= 0 || nTxBps >= 0)
                        {
                            PushNetSample(Math.Max(0L, nRxBps), Math.Max(0L, nTxBps));
                        }
                        if (!stripFirstDataLogged)
                        {
                            stripFirstDataLogged = true;
                            StripLog("STRIP_INFO:utf8|wcond=" + stripWeatherCondStr + "|temp=" + stripTempStr);
                        }
                        if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                        {
                            if (switchedToDesktop)
                            {
                                PostMessageW(stripHostHwnd, WM_APP_SLIDE_PEEK, IntPtr.Zero, IntPtr.Zero);
                            }
                            else
                            {
                                PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                            }
                        }
                    }
                    else if (stripTestEnabled && line.StartsWith("STRIP_TEST_FREEZE:"))
                    {
                        int ms;
                        if (int.TryParse(line.Substring("STRIP_TEST_FREEZE:".Length).Trim(), out ms) && stripHostHwnd != IntPtr.Zero)
                        {
                            PostMessageW(stripHostHwnd, WM_APP_STRIP_FREEZE, new IntPtr(ms), IntPtr.Zero);
                        }
                    }
                    else if (stripTestEnabled && line.StartsWith("STRIP_TEST_MAXW:"))
                    {
                        int mw;
                        if (int.TryParse(line.Substring("STRIP_TEST_MAXW:".Length).Trim(), out mw))
                        {
                            stripTestMaxWOverride = (mw > 0) ? mw : 0;
                            stripLayoutDirty = true;
                            if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                            {
                                PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                            }
                        }
                    }
                    else if (stripTestEnabled && line.StartsWith("STRIP_TEST_LIGHT:"))
                    {
                        int lv;
                        if (int.TryParse(line.Substring("STRIP_TEST_LIGHT:".Length).Trim(), out lv))
                        {
                            stripTestLightOverride = (lv == 0 || lv == 1) ? lv : -1;
                            stripLayoutDirty = true;
                            if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                            {
                                PostMessageW(stripHostHwnd, WM_APP_STRIP_TEXT, IntPtr.Zero, IntPtr.Zero);
                            }
                        }
                    }
                    else if (stripTestEnabled && line.StartsWith("STRIP_TEST_DISK_KIND:"))
                    {
                        string spec = line.Substring("STRIP_TEST_DISK_KIND:".Length).Trim();
                        if (spec.StartsWith("REPLUG:", StringComparison.OrdinalIgnoreCase))
                        {
                            string dl = spec.Substring(7).Trim().ToUpperInvariant();
                            if (dl.Length > 0 && dl[0] >= 'A' && dl[0] <= 'Z')
                            {
                                InvalidateDiskKindLetter(dl[0]);
                                EnsureDiskKindQueried(dl[0] + ":", false);
                            }
                        }
                        else if (spec.StartsWith("CLEAR:", StringComparison.OrdinalIgnoreCase))
                        {
                            string dl = spec.Substring(6).Trim().ToUpperInvariant();
                            if (dl.Length > 0 && dl[0] >= 'A' && dl[0] <= 'Z') InvalidateDiskKindLetter(dl[0]);
                        }
                        else
                        {
                            int eqIdx = spec.IndexOf('=');
                            if (eqIdx > 0)
                            {
                                char dl = char.ToUpperInvariant(spec[0]);
                                string rhs = spec.Substring(eqIdx + 1).Trim();
                                string[] parts = rhs.Split(',');
                                int dly = 0;
                                string kStr = "";
                                if (parts.Length >= 2)
                                {
                                    int.TryParse(parts[0].Trim(), out dly);
                                    kStr = parts[1].Trim().ToUpperInvariant();
                                }
                                else if (parts.Length == 1)
                                {
                                    kStr = parts[0].Trim().ToUpperInvariant();
                                }
                                lock (diskKindLock)
                                {
                                    if (dl >= 'A' && dl <= 'Z')
                                    {
                                        if (string.IsNullOrEmpty(kStr)) testDiskKindOverrides.Remove(dl);
                                        else testDiskKindOverrides[dl] = kStr;
                                        testDiskKindDelays[dl] = Math.Max(0, dly);
                                        diskKindCache[dl - 'A'] = null;
                                        diskKindEpoch[dl - 'A']++;
                                    }
                                }
                            }
                        }
                    }
                    else if (line == "QUIT")
                    {
                        break;
                    }
                    }
                }
            }
            catch { }
            ShutdownStrip();
            ClosePdhDiskQuery();
            CleanupGpuHandles();
            if (nvmlLoaded) { try { nvmlShutdown(); } catch { } }
            Environment.Exit(0);
        })
        { IsBackground = true }.Start();

        while (true)
        {
            if (hParent != IntPtr.Zero && tickCounter % 8 == 0 && WaitForSingleObject(hParent, 0) == 0)
            {
                ShutdownStrip();
                ClosePdhDiskQuery();
                CleanupGpuHandles();
                if (nvmlLoaded) { try { nvmlShutdown(); } catch { } }
                Environment.Exit(0);
            }

            // A-3: Strip responsiveness watchdog (every 5s, 3 consecutive misses required, 10s resume grace)
            DateTime nowWatch = DateTime.UtcNow;
            if (stripEnabled && (nowWatch - lastStripWatchdogTime).TotalSeconds >= 5.0)
            {
                lastStripWatchdogTime = nowWatch;
                if (nowWatch.Ticks < Interlocked.Read(ref stripWatchdogGraceUntilTicks))
                {
                    stripHungConsecutiveCount = 0;
                }
                else
                {
                    IntPtr watchTarget = (stripHwnd != IntPtr.Zero && IsWindow(stripHwnd)) ? stripHwnd : stripHostHwnd;
                    if (watchTarget != IntPtr.Zero && IsWindow(watchTarget))
                    {
                        IntPtr msgRes;
                        IntPtr ok = SendMessageTimeoutW(watchTarget, WM_NULL, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, 500, out msgRes);
                        if (ok == IntPtr.Zero && IsWindow(watchTarget))
                        {
                            stripHungConsecutiveCount++;
                            if (stripHungConsecutiveCount >= 3)
                            {
                                stripEnabled = false;
                                IntPtr hChild = stripHwnd;
                                IntPtr hHost = stripHostHwnd;
                                if (hChild != IntPtr.Zero)
                                {
                                    try { ShowWindowAsync(hChild, SW_HIDE); } catch { }
                                }
                                if (hHost != IntPtr.Zero)
                                {
                                    PostMessageW(hHost, WM_APP_STRIP_OFF, IntPtr.Zero, IntPtr.Zero);
                                }
                                StripLog("STRIP_ERROR:hung");
                            }
                            else
                            {
                                StripLog("STRIP_WARN:hung_miss=" + stripHungConsecutiveCount);
                            }
                        }
                        else
                        {
                            stripHungConsecutiveCount = 0;
                        }
                    }
                }
            }

            int primaryW = GetSystemMetrics(SM_CXSCREEN);
            int primaryH = GetSystemMetrics(SM_CYSCREEN);

            // 1. Fullscreen check (always runs every 250ms)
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
                stripFullscreen = current;
                if (stripEnabled && stripHostHwnd != IntPtr.Zero)
                {
                    PostMessageW(stripHostHwnd, WM_APP_STRIP_FS, current ? new IntPtr(1) : IntPtr.Zero, IntPtr.Zero);
                }
                isFirst = false;
                if (current)
                {
                    IntPtr fgw = GetForegroundWindow();
                    uint wpid = 0;
                    if (fgw != IntPtr.Zero) GetWindowThreadProcessId(fgw, out wpid);
                    StringBuilder wc = new StringBuilder(256);
                    if (fgw != IntPtr.Zero) GetClassName(fgw, wc, 256);
                    RECT wr = new RECT();
                    if (fgw != IntPtr.Zero) GetWindowRect(fgw, out wr);
                    int ns = 0;
                    SHQueryUserNotificationState(out ns);
                    WriteStdoutLine(string.Format("FULLSCREEN_WHY:{0}|{1}|{2},{3},{4},{5}|quns={6}",
                        wc, GetExeNameByPid(wpid), wr.Left, wr.Top, wr.Right, wr.Bottom, ns));
                }
                WriteStdoutLine(current ? "FULLSCREEN:1" : "FULLSCREEN:0");
            }

            if (!lastFullscreen)
            {
                // Verify every 500ms whether PulseDock is actually occluded by taskbar/tray surfaces,
                // and raise directly via SetWindowPos(HWND_TOPMOST) only when occluded.
                if (tickCounter % 2 == 0)
                {
                    EnsureDockOnTop();
                }

                // Apply pending disk target setup cleanly on main loop thread (only when disk collection is active)
                string d = pendingDisk;
                if (d != null)
                {
                    pendingDisk = null;
                    if (diskEnabled)
                    {
                        SetupDiskCounters(d);
                    }
                    else
                    {
                        string normD = d.TrimEnd('\\', '/').ToUpper();
                        if (normD.Length == 1) normD += ":";
                        if (!string.Equals(monitoredDrive, normD, StringComparison.OrdinalIgnoreCase))
                        {
                            ClosePdhDiskQuery();
                            monitoredDrive = normD;
                            pdhBackoffSec = 10;
                            pdhNextRetryUtc = DateTime.MinValue;
                            pdhNoInstanceActive = false;
                        }
                    }
                }
                if (!diskEnabled && pdhQuery != IntPtr.Zero)
                {
                    ClosePdhDiskQuery();
                }

                // Reset process timing cache cleanly on main loop thread
                if (procsResetRequested)
                {
                    procsResetRequested = false;
                    prevProcTimes = new Dictionary<int, ProcTime>();
                    prevProcSnapshotTime = DateTime.MinValue;
                }

                // 2. Drive bitmask change check (every 10 seconds, zero disk I/O)
                if (tickCounter % 40 == 0)
                {
                    EmitDrivesIfChanged(false);
                }

                // 3. Dynamic Tray Position check (every 500ms)
                if (tickCounter % 2 == 0)
                {
                    CheckTrayPosition();
                }

                // 4. Network bytes (every 1s) & Disk speed (1s when flyout open, 2s when strip-only)
                if (diskEnabled && tickCounter % diskPollTicks == 0)
                {
                    ReadDiskSpeed();
                }
                if (tickCounter % 4 == 0)
                {
                    ReadNetworkBytes();
                    if (procsEnabled || stripEnabled) ReadCpuClockMhz();
                }

                // 5. NVML GPU check (every 2 seconds)
                if (tickCounter % 8 == 0)
                {
                    ReadGpuStats();
                    if (procsEnabled) ReadNonPagedPool();
                }

                // 6. Native Process List snapshot (immediate on PROCS_ON, or every 2s while flyout open)
                if (procsEnabled && (procsKick || tickCounter % 8 == 0))
                {
                    procsKick = false;
                    ReadTopProcesses();
                }

                // 7. On-demand browser tabs check (only when requested via TABS_SCAN)
                if (tabsScanRequested)
                {
                    tabsScanRequested = false;
                    TriggerBrowserTabsCheck(hDesk);
                }
            }

            tickCounter++;
            Thread.Sleep(250);
        }
    }
}
