param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [Parameter(Mandatory = $true)]
  [string]$IconPath,
  [Parameter(Mandatory = $true)]
  [string]$TrayIcoPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Add-Type -AssemblyName System.Drawing

function Write-BrandBitmap {
  param(
    [System.Drawing.Image]$SourceIcon,
    [string]$Destination,
    [int]$Scale,
    [System.Drawing.Color]$BackgroundColor,
    [System.Drawing.Color]$TextColor
  )
  $width = 600 * $Scale
  $height = 196 * $Scale
  $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.Clear($BackgroundColor)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

    $iconSize = 112 * $Scale
    $iconX = [int](($width - $iconSize) / 2)
    $iconY = 14 * $Scale
    $graphics.DrawImage($SourceIcon, $iconX, $iconY, $iconSize, $iconSize)

    $titleFont = New-Object System.Drawing.Font('Segoe UI', (20.0 * $Scale), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush($TextColor)
    try {
      $titleText = 'DSMatrix'
      $titleSize = $graphics.MeasureString($titleText, $titleFont)
      $startX = ($width - $titleSize.Width) / 2.0
      $textY = 148.0 * $Scale

      $graphics.DrawString($titleText, $titleFont, $textBrush, $startX, $textY)
    } finally {
      $titleFont.Dispose()
      $textBrush.Dispose()
    }

    $bitmap.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Bmp)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Write-SidebarBitmap {
  param(
    [System.Drawing.Image]$SourceIcon,
    [string]$Destination
  )
  $width = 164
  $height = 314
  $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.Clear([System.Drawing.Color]::FromArgb(245, 246, 248))
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    $iconSize = 104
    $iconX = [int](($width - $iconSize) / 2)
    $iconY = [int](($height - $iconSize) / 2)
    $graphics.DrawImage($SourceIcon, $iconX, $iconY, $iconSize, $iconSize)
    $bitmap.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Bmp)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Write-MultiSizeIco {
  param(
    [System.Drawing.Image]$SourceIcon,
    [string]$Destination
  )
  $sizes = @(16, 24, 32, 48, 256)
  $pngBlobs = New-Object System.Collections.Generic.List[byte[]]
  foreach ($size in $sizes) {
    $resized = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($resized)
    $ms = New-Object System.IO.MemoryStream
    try {
      $graphics.Clear([System.Drawing.Color]::Transparent)
      $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.DrawImage($SourceIcon, 0, 0, $size, $size)
      $resized.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $pngBlobs.Add($ms.ToArray())
    } finally {
      $ms.Dispose()
      $graphics.Dispose()
      $resized.Dispose()
    }
  }

  $parent = Split-Path -Parent $Destination
  if ($parent -and -not (Test-Path $parent)) {
    [void](New-Item -ItemType Directory -Path $parent -Force)
  }

  $fs = [System.IO.File]::Open($Destination, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  $bw = New-Object System.IO.BinaryWriter($fs)
  try {
    $count = $sizes.Count
    $bw.Write([uint16]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]$count)

    $offset = 6 + (16 * $count)
    for ($i = 0; $i -lt $count; $i++) {
      $size = $sizes[$i]
      $dimByte = if ($size -ge 256) { [byte]0 } else { [byte]$size }
      $blob = $pngBlobs[$i]
      $bw.Write($dimByte)
      $bw.Write($dimByte)
      $bw.Write([byte]0)
      $bw.Write([byte]0)
      $bw.Write([uint16]1)
      $bw.Write([uint16]32)
      $bw.Write([uint32]$blob.Length)
      $bw.Write([uint32]$offset)
      $offset += $blob.Length
    }
    foreach ($blob in $pngBlobs) {
      $bw.Write($blob)
    }
  } finally {
    $bw.Dispose()
    $fs.Dispose()
  }
}

[void](New-Item -ItemType Directory -Path $OutputDirectory -Force)

$sourceIcon = [System.Drawing.Image]::FromFile($IconPath)
try {
  $lightBg = [System.Drawing.Color]::FromArgb(255, 255, 255)
  $lightText = [System.Drawing.Color]::FromArgb(15, 17, 21)
  $darkBg = [System.Drawing.Color]::FromArgb(21, 21, 23)
  $darkText = [System.Drawing.Color]::FromArgb(255, 255, 255)

  Write-BrandBitmap -SourceIcon $sourceIcon -Destination (Join-Path $OutputDirectory 'brand.bmp') -Scale 1 `
    -BackgroundColor $lightBg -TextColor $lightText
  Write-BrandBitmap -SourceIcon $sourceIcon -Destination (Join-Path $OutputDirectory 'brand-2x.bmp') -Scale 2 `
    -BackgroundColor $lightBg -TextColor $lightText
  Write-BrandBitmap -SourceIcon $sourceIcon -Destination (Join-Path $OutputDirectory 'brand-dark.bmp') -Scale 1 `
    -BackgroundColor $darkBg -TextColor $darkText
  Write-BrandBitmap -SourceIcon $sourceIcon -Destination (Join-Path $OutputDirectory 'brand-dark-2x.bmp') -Scale 2 `
    -BackgroundColor $darkBg -TextColor $darkText
  Write-SidebarBitmap -SourceIcon $sourceIcon -Destination (Join-Path $OutputDirectory 'uninstaller-sidebar.bmp')
  Write-MultiSizeIco -SourceIcon $sourceIcon -Destination $TrayIcoPath
} finally {
  $sourceIcon.Dispose()
}

$stringsPath = Join-Path $OutputDirectory 'strings.nsh'
if (Test-Path $stringsPath) {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $content = [System.IO.File]::ReadAllText($stringsPath, [System.Text.Encoding]::UTF8)
  $updated = $content.Replace('DeepSeek Harness', 'DSMatrix')
  [System.IO.File]::WriteAllText($stringsPath, $updated, $utf8NoBom)
}
