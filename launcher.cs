using System;
using System.Diagnostics;
using System.IO;

class Program
{
    static void Main()
    {
        try
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            string directExe = Path.Combine(baseDir, @"node_modules\electron\dist\electron.exe");
            string electronCmd = Path.Combine(baseDir, @"node_modules\.bin\electron.cmd");

            ProcessStartInfo psi = new ProcessStartInfo();
            if (File.Exists(directExe))
            {
                psi.FileName = directExe;
                psi.Arguments = ".";
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = true;
            }
            else if (File.Exists(electronCmd))
            {
                psi.FileName = electronCmd;
                psi.Arguments = ".";
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
            }
            else
            {
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c npx electron .";
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
            }

            Process.Start(psi);
        }
        catch (Exception ex)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            File.AppendAllText(Path.Combine(baseDir, "launcher_debug.log"), "LAUNCH ERROR: " + ex + "\n");
        }
    }
}
