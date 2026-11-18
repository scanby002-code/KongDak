Add-Type -AssemblyName System.Drawing

function Generate-AstroidIcon {
    param (
        [string]$outputPathPng,
        [string]$outputPathIco
    )

    $sizes = @(16, 24, 32, 48, 64, 128)
    $bitmaps = @()

    foreach ($size in $sizes) {
        $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)

        $cx = $size / 2.0
        $cy = $size / 2.0
        $r = ($size / 2.0) * 0.88 # 88% radius to fit nicely with padding

        # Exponent 2.2: gently curved inward diamond (subtle concave astroid)
        $p = 2.4
        $points = New-Object System.Collections.Generic.List[System.Drawing.PointF]
        $steps = 120
        for ($i = 0; $i -lt $steps; $i++) {
            $theta = $i * (2.0 * [Math]::PI / $steps)
            $cosVal = [Math]::Cos($theta)
            $sinVal = [Math]::Sin($theta)
            
            $sgnCos = if ($cosVal -ge 0) { 1.0 } else { -1.0 }
            $sgnSin = if ($sinVal -ge 0) { 1.0 } else { -1.0 }

            $x = $cx + $r * $sgnCos * [Math]::Pow([Math]::Abs($cosVal), $p)
            $y = $cy + $r * $sgnSin * [Math]::Pow([Math]::Abs($sinVal), $p)
            $points.Add((New-Object System.Drawing.PointF([float]$x, [float]$y)))
        }

        # Subtle outer neon cyan glow
        $glowPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(70, 0, 242, 254), [float]($size * 0.12))
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $path.AddPolygon($points.ToArray())
        $g.DrawPath($glowPen, $path)

        # Gradient Brush: from bright white/cyan center to deep cyan edges
        $pathBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
        $pathBrush.CenterColor = [System.Drawing.Color]::FromArgb(255, 220, 250, 255) # luminous highlight center
        $pathBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(255, 0, 242, 254)) # cyber cyan body
        $g.FillPath($pathBrush, $path)

        # Crisp outer edge line in bright cyber neon
        $edgePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 0, 242, 254), [float]([Math]::Max(1.0, $size * 0.05)))
        $g.DrawPath($edgePen, $path)

        $g.Dispose()
        $bitmaps += $bmp
    }

    # Save 64x64 as primary PNG
    $bmp64 = $bitmaps[4] # 64x64
    $bmp64.Save($outputPathPng, [System.Drawing.Imaging.ImageFormat]::Png)

    # Save multi-res ICO
    $icoStream = [System.IO.File]::OpenWrite($outputPathIco)
    $writer = New-Object System.IO.BinaryWriter($icoStream)

    # ICONDIR
    $writer.Write([UInt16]0) # Reserved
    $writer.Write([UInt16]1) # Type (1 = ICO)
    $writer.Write([UInt16]$bitmaps.Count) # Image count

    $offset = 6 + ($bitmaps.Count * 16)
    $pngStreams = @()

    foreach ($b in $bitmaps) {
        $ms = New-Object System.IO.MemoryStream
        $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $ms.ToArray()
        $pngStreams += $bytes

        $w = if ($b.Width -ge 256) { 0 } else { [byte]$b.Width }
        $h = if ($b.Height -ge 256) { 0 } else { [byte]$b.Height }
        $writer.Write([byte]$w)
        $writer.Write([byte]$h)
        $writer.Write([byte]0) # ColorCount
        $writer.Write([byte]0) # Reserved
        $writer.Write([UInt16]1) # Planes
        $writer.Write([UInt16]32) # BitCount
        $writer.Write([UInt32]$bytes.Length)
        $writer.Write([UInt32]$offset)

        $offset += $bytes.Length
    }

    foreach ($bytes in $pngStreams) {
        $writer.Write($bytes)
    }

    $writer.Flush()
    $writer.Close()
    $icoStream.Close()

    Write-Output "Successfully generated $outputPathPng and $outputPathIco"
}

Generate-AstroidIcon -outputPathPng "F:\dev\wstatus\icon.png" -outputPathIco "F:\dev\wstatus\icon.ico"
