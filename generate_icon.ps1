$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

public static class HoneyButterIconGen
{
    public static Bitmap RenderIcon(int size, bool isLightBg)
    {
        // For small sizes <= 48, supersample 2x with minimum stroke scaling so ring & bean stay crisp
        int ss = (size <= 48) ? 2 : 1;
        int cs = size * ss;
        Bitmap hi = new Bitmap(cs, cs, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(hi))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.Clear(Color.Transparent);

            float s = (float)cs;
            float cx = s * 0.5f;
            float cy = s * 0.5f;
            float rBg = s * 0.46f;

            // 1. Medallion Background (Light: #FFF6E3, Dark: #1F1B17)
            using (GraphicsPath bgPath = new GraphicsPath())
            {
                bgPath.AddEllipse(cx - rBg, cy - rBg, rBg * 2f, rBg * 2f);
                Color bgTop = isLightBg ? Color.FromArgb(255, 255, 249, 236) : Color.FromArgb(255, 42, 36, 30);
                Color bgBot = isLightBg ? Color.FromArgb(255, 249, 234, 200) : Color.FromArgb(255, 23, 19, 16);
                using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                    new RectangleF(cx - rBg, cy - rBg, rBg * 2f, rBg * 2f), bgTop, bgBot, 135f))
                {
                    ColorBlend cb = new ColorBlend(3);
                    cb.Colors = new Color[] {
                        bgTop,
                        isLightBg ? Color.FromArgb(255, 255, 246, 227) : Color.FromArgb(255, 31, 27, 23),
                        bgBot
                    };
                    cb.Positions = new float[] { 0f, 0.5f, 1f };
                    bgBrush.InterpolationColors = cb;
                    g.FillPath(bgBrush, bgPath);
                }

                Color rimCol = isLightBg ? Color.FromArgb(215, 226, 196, 138) : Color.FromArgb(220, 78, 62, 42);
                using (Pen rimPen = new Pen(rimCol, Math.Max(1.0f * ss, s * 0.022f)))
                {
                    g.DrawPath(rimPen, bgPath);
                }
            }

            // 2. Subtle Gold Pulse Ring (identical in Light & Dark)
            float rRing = s * 0.362f;
            RectangleF ringRect = new RectangleF(cx - rRing, cy - rRing, rRing * 2f, rRing * 2f);
            using (Pen glowPen = new Pen(Color.FromArgb(52, 245, 185, 66), Math.Max(2.2f * ss, s * 0.095f)))
            {
                g.DrawEllipse(glowPen, ringRect);
            }
            using (LinearGradientBrush ringGrad = new LinearGradientBrush(
                ringRect, Color.FromArgb(255, 253, 230, 138), Color.FromArgb(255, 217, 119, 6), 135f))
            {
                ColorBlend rcb = new ColorBlend(3);
                rcb.Colors = new Color[] {
                    Color.FromArgb(255, 253, 224, 108),
                    Color.FromArgb(255, 245, 185, 66),
                    Color.FromArgb(255, 217, 119, 6)
                };
                rcb.Positions = new float[] { 0f, 0.45f, 1f };
                ringGrad.InterpolationColors = rcb;
                using (Pen ringPen = new Pen(ringGrad, Math.Max(1.4f * ss, s * 0.052f)))
                {
                    g.DrawEllipse(ringPen, ringRect);
                }
            }
            // Crisp specular arc highlight on top-left of pulse ring
            using (Pen arcPen = new Pen(Color.FromArgb(185, 255, 248, 212), Math.Max(1.0f * ss, s * 0.028f)))
            {
                arcPen.StartCap = LineCap.Round;
                arcPen.EndCap = LineCap.Round;
                g.DrawArc(arcPen, ringRect, 200f, 85f);
            }

            // 3. Central Honey Butter Bean Silhouette (Expressionless, warm golden 3D gloss, identical in Light & Dark)
            float bScale = s * 0.228f;
            PointF[] beanPts = new PointF[] {
                new PointF( 0.06f * bScale, -0.94f * bScale),
                new PointF( 0.64f * bScale, -0.58f * bScale),
                new PointF( 0.58f * bScale,  0.56f * bScale),
                new PointF(-0.08f * bScale,  0.94f * bScale),
                new PointF(-0.56f * bScale,  0.46f * bScale),
                new PointF(-0.27f * bScale, -0.02f * bScale),
                new PointF(-0.46f * bScale, -0.56f * bScale)
            };

            GraphicsState st = g.Save();
            g.TranslateTransform(cx, cy);
            g.RotateTransform(-24f);

            using (GraphicsPath beanPath = new GraphicsPath())
            {
                beanPath.AddClosedCurve(beanPts, 0.54f);

                // Soft warm drop shadow beneath bean
                GraphicsState shSt = g.Save();
                g.TranslateTransform(s * 0.015f, s * 0.024f);
                using (SolidBrush shBrush = new SolidBrush(Color.FromArgb(isLightBg ? 48 : 85, 110, 58, 6)))
                {
                    g.FillPath(shBrush, beanPath);
                }
                g.Restore(shSt);

                // Warm Honey Butter 3D Gradient Body
                RectangleF bb = beanPath.GetBounds();
                using (LinearGradientBrush bodyBrush = new LinearGradientBrush(
                    bb, Color.FromArgb(255, 255, 241, 178), Color.FromArgb(255, 196, 110, 10), 130f))
                {
                    ColorBlend bcb = new ColorBlend(4);
                    bcb.Colors = new Color[] {
                        Color.FromArgb(255, 255, 242, 180),
                        Color.FromArgb(255, 248, 196, 76),
                        Color.FromArgb(255, 232, 152, 32),
                        Color.FromArgb(255, 186, 102, 10)
                    };
                    bcb.Positions = new float[] { 0f, 0.35f, 0.72f, 1f };
                    bodyBrush.InterpolationColors = bcb;
                    g.FillPath(bodyBrush, beanPath);
                }

                // Soft inner 3D gloss sheen on upper-right/upper-left lobe (clipped cleanly to bean)
                GraphicsState glSt = g.Save();
                g.SetClip(beanPath);
                RectangleF glossRc = new RectangleF(-0.18f * bScale, -0.78f * bScale, 0.68f * bScale, 0.85f * bScale);
                using (GraphicsPath glossPath = new GraphicsPath())
                {
                    glossPath.AddEllipse(glossRc);
                    using (LinearGradientBrush glBrush = new LinearGradientBrush(
                        glossRc, Color.FromArgb(140, 255, 252, 230), Color.FromArgb(0, 255, 252, 230), 120f))
                    {
                        g.FillPath(glBrush, glossPath);
                    }
                }
                g.Restore(glSt);

                // Subtle golden rim edge
                using (Pen bRim = new Pen(Color.FromArgb(175, 168, 92, 12), Math.Max(0.9f * ss, s * 0.022f)))
                {
                    g.DrawPath(bRim, beanPath);
                }
            }
            g.Restore(st);
        }

        if (ss == 1) return hi;

        Bitmap dst = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (Graphics g2 = Graphics.FromImage(dst))
        {
            g2.SmoothingMode = SmoothingMode.AntiAlias;
            g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g2.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g2.DrawImage(hi, new Rectangle(0, 0, size, size), new Rectangle(0, 0, cs, cs), GraphicsUnit.Pixel);
        }
        hi.Dispose();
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
            // BITMAPINFOHEADER (height is 2*h in ICO format)
            bw.Write((uint)40);
            bw.Write((int)w);
            bw.Write((int)(h * 2));
            bw.Write((ushort)1);
            bw.Write((ushort)32);
            bw.Write((uint)0); // BI_RGB
            bw.Write((uint)(xorStride * h + andRowBytes * h));
            bw.Write((int)0);
            bw.Write((int)0);
            bw.Write((uint)0);
            bw.Write((uint)0);

            // Bottom-up 32bpp BGRA pixel data
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            byte[] rowBuf = new byte[xorStride];
            for (int y = h - 1; y >= 0; y--)
            {
                System.Runtime.InteropServices.Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), rowBuf, 0, xorStride);
                bw.Write(rowBuf);
            }
            bmp.UnlockBits(bd);

            // 1bpp bottom-up AND mask (all 0 since 32bpp alpha handles transparency)
            byte[] andZeros = new byte[andRowBytes * h];
            bw.Write(andZeros);
            bw.Flush();
            return ms.ToArray();
        }
    }

    public static void SaveMultiResIco(string outPath, bool isLightBg, int[] sizes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(outPath));
        List<Bitmap> bmps = new List<Bitmap>(sizes.Length);
        List<byte[]> blobs = new List<byte[]>(sizes.Length);
        foreach (int sz in sizes)
        {
            Bitmap b = RenderIcon(sz, isLightBg);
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

    public static void SavePreviewSheet(string outPath)
    {
        int[] demoSizes = new int[] { 256, 64, 48, 32, 24, 16 };
        Bitmap sheet = new Bitmap(760, 560, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(sheet))
        {
            g.Clear(Color.FromArgb(255, 24, 28, 36));
            using (SolidBrush topStrip = new SolidBrush(Color.FromArgb(255, 238, 242, 247)))
            {
                g.FillRectangle(topStrip, 0, 280, 760, 280);
            }
            int x = 28;
            foreach (int sz in demoSizes)
            {
                using (Bitmap bDark = RenderIcon(sz, false))
                using (Bitmap bLight = RenderIcon(sz, true))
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

$sizes = @(16, 24, 32, 48, 64, 256)
$root = "F:\dev\wstatus"

# Generate Light & Dark multi-size ICOs into root + resources/ + build/
[HoneyButterIconGen]::SaveMultiResIco("$root\tray-icon-dark.ico", $false, $sizes)
[HoneyButterIconGen]::SaveMultiResIco("$root\tray-icon-light.ico", $true, $sizes)
Copy-Item "$root\tray-icon-dark.ico" "$root\tray-icon.ico" -Force
Copy-Item "$root\tray-icon-dark.ico" "$root\icon.ico" -Force

New-Item -ItemType Directory -Force -Path "$root\resources", "$root\build" | Out-Null
Copy-Item "$root\tray-icon-dark.ico" "$root\resources\tray-icon-dark.ico" -Force
Copy-Item "$root\tray-icon-light.ico" "$root\resources\tray-icon-light.ico" -Force
Copy-Item "$root\tray-icon.ico" "$root\resources\tray-icon.ico" -Force
Copy-Item "$root\icon.ico" "$root\build\icon.ico" -Force

# PNG assets
$pngDark64 = [HoneyButterIconGen]::RenderIcon(64, $false)
$pngDark64.Save("$root\tray-icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$pngDark64.Dispose()

$pngDark256 = [HoneyButterIconGen]::RenderIcon(256, $false)
$pngDark256.Save("$root\icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
$pngDark256.Save("$root\src\renderer\assets\logo.png", [System.Drawing.Imaging.ImageFormat]::Png)
$pngDark256.Dispose()

$capDir = "$root\perf_reports\captures_v111_s9"
[HoneyButterIconGen]::SavePreviewSheet("$capDir\icon_sheet_preview.png")
"ICONS_GENERATED_OK"
