$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class SourceIconConverter
{
    public static Bitmap CleanAndCropSource(string srcPath, bool removeWhiteCorners)
    {
        using (Bitmap orig = (Bitmap)Image.FromFile(srcPath))
        {
            int w = orig.Width;
            int h = orig.Height;
            Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.DrawImage(orig, 0, 0, w, h);
            }

            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
            int stride = Math.Abs(bd.Stride);
            byte[] px = new byte[stride * h];
            Marshal.Copy(bd.Scan0, px, 0, px.Length);

            if (removeWhiteCorners)
            {
                // BFS flood fill from outer border to clear white background and rounded outer corners cleanly
                bool[] visited = new bool[w * h];
                int[] q = new int[w * h];
                int qHead = 0, qTail = 0;

                for (int x = 0; x < w; x++)
                {
                    q[qTail++] = x; visited[x] = true;
                    int bot = (h - 1) * w + x;
                    q[qTail++] = bot; visited[bot] = true;
                }
                for (int y = 1; y < h - 1; y++)
                {
                    int left = y * w;
                    q[qTail++] = left; visited[left] = true;
                    int right = y * w + (w - 1);
                    q[qTail++] = right; visited[right] = true;
                }

                while (qHead < qTail)
                {
                    int idx = q[qHead++];
                    int x = idx % w;
                    int y = idx / w;
                    int off = y * stride + x * 4;
                    byte b = px[off];
                    byte gC = px[off + 1];
                    byte r = px[off + 2];
                    byte a = px[off + 3];

                    int minRgb = Math.Min(r, Math.Min(gC, b));
                    int maxRgb = Math.Max(r, Math.Max(gC, b));
                    bool isBgWhite = (a < 16) || (minRgb >= 225 && (maxRgb - minRgb) <= 22);
                    if (isBgWhite)
                    {
                        px[off + 3] = 0;
                        if (x > 0 && !visited[idx - 1]) { visited[idx - 1] = true; q[qTail++] = idx - 1; }
                        if (x < w - 1 && !visited[idx + 1]) { visited[idx + 1] = true; q[qTail++] = idx + 1; }
                        if (y > 0 && !visited[idx - w]) { visited[idx - w] = true; q[qTail++] = idx - w; }
                        if (y < h - 1 && !visited[idx + w]) { visited[idx + w] = true; q[qTail++] = idx + w; }
                    }
                    else if (minRgb > 42 && (maxRgb - minRgb) <= 28)
                    {
                        // Smooth anti-aliased boundary against white -> remove bright fringe
                        double lum = (r + gC + b) / 3.0;
                        double alphaFrac = Math.Max(0.0, Math.Min(1.0, (240.0 - lum) / (240.0 - 32.0)));
                        byte newA = (byte)Math.Round(a * alphaFrac);
                        px[off + 3] = newA;
                        if (newA > 8)
                        {
                            // Un-premultiply white halo back toward dark espresso (31, 27, 23)
                            px[off] = (byte)Math.Max(0, Math.Min(255, Math.Round((b - 255.0 * (1.0 - alphaFrac)) / alphaFrac)));
                            px[off + 1] = (byte)Math.Max(0, Math.Min(255, Math.Round((gC - 255.0 * (1.0 - alphaFrac)) / alphaFrac)));
                            px[off + 2] = (byte)Math.Max(0, Math.Min(255, Math.Round((r - 255.0 * (1.0 - alphaFrac)) / alphaFrac)));
                        }
                    }
                }
            }
            else
            {
                // Keep only main center component connected inside center rounded square (drops tiny detached corner artifacts)
                bool[] keep = new bool[w * h];
                int[] q = new int[w * h];
                int qHead = 0, qTail = 0;
                int seed = (h / 2) * w + (w / 2);
                keep[seed] = true;
                q[qTail++] = seed;
                while (qHead < qTail)
                {
                    int idx = q[qHead++];
                    int x = idx % w;
                    int y = idx / w;
                    if (x > 0 && !keep[idx - 1]) { int o = y * stride + (x - 1) * 4; if (px[o + 3] > 6) { keep[idx - 1] = true; q[qTail++] = idx - 1; } }
                    if (x < w - 1 && !keep[idx + 1]) { int o = y * stride + (x + 1) * 4; if (px[o + 3] > 6) { keep[idx + 1] = true; q[qTail++] = idx + 1; } }
                    if (y > 0 && !keep[idx - w]) { int o = (y - 1) * stride + x * 4; if (px[o + 3] > 6) { keep[idx - w] = true; q[qTail++] = idx - w; } }
                    if (y < h - 1 && !keep[idx + w]) { int o = (y + 1) * stride + x * 4; if (px[o + 3] > 6) { keep[idx + w] = true; q[qTail++] = idx + w; } }
                }
                for (int y = 0; y < h; y++)
                {
                    int row = y * stride;
                    int idxRow = y * w;
                    for (int x = 0; x < w; x++)
                    {
                        if (!keep[idxRow + x]) px[row + x * 4 + 3] = 0;
                    }
                }
            }

            // Find tight bounding box of remaining non-transparent icon pixels
            int minX = w, minY = h, maxX = -1, maxY = -1;
            for (int y = 0; y < h; y++)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    if (px[row + x * 4 + 3] > 12)
                    {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            Marshal.Copy(px, 0, bd.Scan0, px.Length);
            bmp.UnlockBits(bd);

            int bw = Math.Max(1, maxX - minX + 1);
            int bh = Math.Max(1, maxY - minY + 1);
            int side = Math.Max(bw, bh);
            int pad = (int)Math.Round(side * 0.015); // tiny 1.5% breathing margin
            int canvasSide = side + pad * 2;
            Bitmap cropped = new Bitmap(canvasSide, canvasSide, PixelFormat.Format32bppArgb);
            using (Graphics gc = Graphics.FromImage(cropped))
            {
                gc.CompositingMode = CompositingMode.SourceCopy;
                gc.Clear(Color.Transparent);
                gc.CompositingMode = CompositingMode.SourceOver;
                gc.InterpolationMode = InterpolationMode.HighQualityBicubic;
                gc.PixelOffsetMode = PixelOffsetMode.HighQuality;
                int dstX = pad + (side - bw) / 2;
                int dstY = pad + (side - bh) / 2;
                gc.DrawImage(bmp, new Rectangle(dstX, dstY, bw, bh), new Rectangle(minX, minY, bw, bh), GraphicsUnit.Pixel);
            }
            bmp.Dispose();
            return cropped;
        }
    }

    public static Bitmap ResizeMaster(Bitmap master, int size)
    {
        Bitmap dst = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(dst))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.Clear(Color.Transparent);
            g.DrawImage(master, new Rectangle(0, 0, size, size), new Rectangle(0, 0, master.Width, master.Height), GraphicsUnit.Pixel);
        }
        return dst;
    }

    private static byte[] EncodeBmpIconEntry(Bitmap bmp)
    {
        int w = bmp.Width;
        int h = bmp.Height;
        int xorStride = w * 4;
        int andRowBytes = ((w + 31) / 32) * 4;
        int imgSize = 40 + (xorStride * h) + (andRowBytes * h);
        using (MemoryStream ms = new MemoryStream(imgSize))
        using (BinaryWriter bw = new BinaryWriter(ms))
        {
            bw.Write((uint)40);
            bw.Write((int)w);
            bw.Write((int)(h * 2));
            bw.Write((ushort)1);
            bw.Write((ushort)32);
            bw.Write((uint)0);
            bw.Write((uint)(xorStride * h + andRowBytes * h));
            bw.Write((int)0);
            bw.Write((int)0);
            bw.Write((uint)0);
            bw.Write((uint)0);

            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            byte[] rowBuf = new byte[xorStride];
            for (int y = h - 1; y >= 0; y--)
            {
                Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), rowBuf, 0, xorStride);
                bw.Write(rowBuf);
            }
            bmp.UnlockBits(bd);

            byte[] andZeros = new byte[andRowBytes * h];
            bw.Write(andZeros);
            bw.Flush();
            return ms.ToArray();
        }
    }

    public static void SaveMultiResIcoFromMaster(Bitmap master, string outPath, int[] sizes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(outPath));
        List<Bitmap> bmps = new List<Bitmap>(sizes.Length);
        List<byte[]> blobs = new List<byte[]>(sizes.Length);
        foreach (int sz in sizes)
        {
            Bitmap b = ResizeMaster(master, sz);
            bmps.Add(b);
            if (sz >= 256)
            {
                using (MemoryStream pngMs = new MemoryStream())
                {
                    b.Save(pngMs, ImageFormat.Png);
                    blobs.Add(pngMs.ToArray());
                }
            }
            else
            {
                blobs.Add(EncodeBmpIconEntry(b));
            }
        }

        using (FileStream fs = File.Create(outPath))
        using (BinaryWriter w = new BinaryWriter(fs))
        {
            w.Write((ushort)0);
            w.Write((ushort)1);
            w.Write((ushort)bmps.Count);
            int offset = 6 + bmps.Count * 16;
            for (int i = 0; i < bmps.Count; i++)
            {
                int sz = sizes[i];
                w.Write((byte)(sz >= 256 ? 0 : sz));
                w.Write((byte)(sz >= 256 ? 0 : sz));
                w.Write((byte)0);
                w.Write((byte)0);
                w.Write((ushort)1);
                w.Write((ushort)32);
                w.Write((uint)blobs[i].Length);
                w.Write((uint)offset);
                offset += blobs[i].Length;
            }
            for (int i = 0; i < blobs.Count; i++)
            {
                w.Write(blobs[i]);
            }
        }

        foreach (Bitmap b in bmps) b.Dispose();
    }

    public static void SavePreviewSheet(Bitmap darkMaster, Bitmap lightMaster, string outPath)
    {
        int[] demoSizes = new int[] { 256, 64, 48, 32, 24, 16 };
        Bitmap sheet = new Bitmap(760, 560, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(sheet))
        {
            g.Clear(Color.FromArgb(255, 24, 28, 36));
            using (SolidBrush lightBg = new SolidBrush(Color.FromArgb(255, 238, 242, 247)))
            {
                g.FillRectangle(lightBg, 0, 280, 760, 280);
            }
            int x = 28;
            foreach (int sz in demoSizes)
            {
                using (Bitmap bDark = ResizeMaster(darkMaster, sz))
                using (Bitmap bLight = ResizeMaster(lightMaster, sz))
                {
                    g.DrawImageUnscaled(bDark, x, 140 - sz / 2);
                    g.DrawImageUnscaled(bLight, x, 420 - sz / 2);
                }
                x += sz + 24;
            }
        }
        Directory.CreateDirectory(Path.GetDirectoryName(outPath));
        sheet.Save(outPath, ImageFormat.Png);
        sheet.Dispose();
    }
}
"@ -ReferencedAssemblies System.Drawing

$root = "F:\dev\wstatus"
$sizes = @(16, 24, 32, 48, 64, 256)

$lightMaster = [SourceIconConverter]::CleanAndCropSource("$root\build\icon-source-light.png", $false)
$darkMaster  = [SourceIconConverter]::CleanAndCropSource("$root\build\icon-source-dark.png", $true)
"CROPPED_MASTERS: light=$($lightMaster.Width)x$($lightMaster.Height), dark=$($darkMaster.Width)x$($darkMaster.Height)"

[SourceIconConverter]::SaveMultiResIcoFromMaster($darkMaster,  "$root\tray-icon-dark.ico",  $sizes)
[SourceIconConverter]::SaveMultiResIcoFromMaster($lightMaster, "$root\tray-icon-light.ico", $sizes)
Copy-Item "$root\tray-icon-dark.ico"  "$root\tray-icon.ico" -Force
Copy-Item "$root\tray-icon-dark.ico"  "$root\icon.ico"      -Force

New-Item -ItemType Directory -Force -Path "$root\resources", "$root\build" | Out-Null
Copy-Item "$root\tray-icon-dark.ico"  "$root\resources\tray-icon-dark.ico"  -Force
Copy-Item "$root\tray-icon-light.ico" "$root\resources\tray-icon-light.ico" -Force
Copy-Item "$root\tray-icon.ico"       "$root\resources\tray-icon.ico"       -Force
Copy-Item "$root\icon.ico"            "$root\build\icon.ico"                -Force

# Crisp cropped transparent PNG logos & tray PNGs
$logoLight = [SourceIconConverter]::ResizeMaster($lightMaster, 128)
$logoLight.Save("$root\src\renderer\assets\logo-light.png", [System.Drawing.Imaging.ImageFormat]::Png)
$logoLight.Dispose()

$logoDark = [SourceIconConverter]::ResizeMaster($darkMaster, 128)
$logoDark.Save("$root\src\renderer\assets\logo-dark.png", [System.Drawing.Imaging.ImageFormat]::Png)
$logoDark.Save("$root\src\renderer\assets\logo.png",      [System.Drawing.Imaging.ImageFormat]::Png)
$logoDark.Dispose()

$trayPng = [SourceIconConverter]::ResizeMaster($darkMaster, 64)
$trayPng.Save("$root\tray-icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$trayPng.Dispose()

$appPng = [SourceIconConverter]::ResizeMaster($darkMaster, 256)
$appPng.Save("$root\icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$appPng.Dispose()

$capDir = "$root\perf_reports\captures_v111_s10"
[SourceIconConverter]::SavePreviewSheet($darkMaster, $lightMaster, "$capDir\icon_source_verify.png")

$lightMaster.Dispose()
$darkMaster.Dispose()
"SOURCE_ICONS_CONVERTED_OK"
