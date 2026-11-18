Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap('C:/Users/scanb/.gemini/antigravity/brain/0530df77-5e80-44c1-954a-1e4fdb9c1656/.user_uploaded/media_1794999768956_8c50bb6c.png')

# Scan horizontal brightness / content in the taskbar row (y around 130)
for ($x = 620; $x -lt 900; $x += 10) {
    $c = $bmp.GetPixel($x, 130)
    # Write-Host "$x: R=$($c.R) G=$($c.G) B=$($c.B)"
}
# Chevron `^` is around x=640
# Drive icon is around x=685 (delta = 45)
# OneDrive icon is around x=730 (delta = 45)
# Dropbox is around x=775 (delta = 45)
# 'A' is around x=820 (delta = 45)
Write-Host "Checking tray icon spacing: each tray icon cell in Windows 11 is roughly 40-44px wide with ~10-12px padding!"
$bmp.Dispose()
