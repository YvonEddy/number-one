$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$toolRoot = if ($env:NUMBER_ONE_TOOL_ROOT) { $env:NUMBER_ONE_TOOL_ROOT } else { Join-Path $root 'work' }
$desktop = Join-Path $PSScriptRoot 'desktop'
$build = Join-Path $PSScriptRoot 'build/windows'
$stage = Join-Path $build 'stage'
$runtime = Join-Path $toolRoot 'windows-tools/electron'
$package = Join-Path $stage 'resources/app'
$version = (Get-Content -LiteralPath (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
$out = Join-Path $root "outputs/Number-One-Windows-$version.exe"
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$icon = Join-Path $stage 'number-one.ico'
New-Item -ItemType Directory -Force $stage,$package | Out-Null
Get-ChildItem -LiteralPath $runtime | Where-Object Name -ne 'electron.exe' | Copy-Item -Destination $stage -Recurse -Force
Copy-Item -LiteralPath "$runtime/electron.exe" -Destination "$stage/Number One.exe" -Force
Copy-Item -LiteralPath "$desktop/package.json","$desktop/main.cjs","$desktop/preload.cjs","$desktop/pc-services.cjs","$desktop/storage.cjs","$desktop/pairing-qr.cjs","$desktop/ocr-engine.cjs","$desktop/ocr-table.cjs" -Destination $package -Force
$ocrModules=Join-Path $toolRoot 'ocr-tools/node_modules'
Copy-Item -LiteralPath $ocrModules -Destination $package -Recurse -Force
$qrSource=Join-Path $toolRoot 'ocr-tools/npm/package/node_modules/qrcode-terminal'
$qrDestination=Join-Path $package 'qr-vendor'
New-Item -ItemType Directory -Force $qrDestination | Out-Null
Copy-Item -Path "$qrSource/vendor/QRCode/*.js","$qrSource/LICENSE" -Destination $qrDestination -Force
$receiverSource = (Get-Item -LiteralPath (Join-Path $desktop 'BluetoothReceiver.cs')).FullName
$receiverOutput = Join-Path (Get-Item -LiteralPath $package).FullName 'BluetoothReceiver.exe'
$foundation = Join-Path $env:windir 'System32/WinMetadata/Windows.Foundation.winmd'
$deviceMetadata = Join-Path $env:windir 'System32/WinMetadata/Windows.Devices.winmd'
$networkMetadata = Join-Path $env:windir 'System32/WinMetadata/Windows.Networking.winmd'
$streamsMetadata = Join-Path $env:windir 'System32/WinMetadata/Windows.Storage.winmd'
$runtimeFacade = Join-Path $env:windir 'Microsoft.NET/assembly/GAC_MSIL/System.Runtime/v4.0_4.0.0.0__b03f5f7f11d50a3a/System.Runtime.dll'
$runtimeInterop = Join-Path (Split-Path $csc -Parent) 'System.Runtime.InteropServices.WindowsRuntime.dll'
& $csc '/nologo' '/target:exe' '/platform:x64' '/optimize+' "/out:$receiverOutput" "/r:$foundation" "/r:$deviceMetadata" "/r:$networkMetadata" "/r:$streamsMetadata" "/r:$runtimeFacade" "/r:$runtimeInterop" $receiverSource
if ($LASTEXITCODE -ne 0) { throw 'Compilation de la réception Bluetooth impossible' }
Copy-Item -LiteralPath "$PSScriptRoot/assets" -Destination $package -Recurse -Force
Copy-Item -LiteralPath "$desktop/brand.png" -Destination "$package/assets/brand.png" -Force
Copy-Item -LiteralPath "$desktop/protected-backup.cjs" -Destination $package -Force
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
$bitmap = [Drawing.Bitmap]::new(256,256)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$portrait = [Drawing.Image]::FromFile((Get-Item -LiteralPath "$desktop/brand.png").FullName)
$font = [Drawing.Font]::new('Segoe UI',29,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$textColor = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#D6F479'))
$alignment = [Drawing.StringFormat]::new()
$alignment.Alignment = [Drawing.StringAlignment]::Center
$alignment.LineAlignment = [Drawing.StringAlignment]::Center
$images = @(
  try {
    $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#143A2B'))
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $destination = [Drawing.Rectangle]::new(8,8,240,186)
    $scale = [Math]::Max($destination.Width/$portrait.Width,$destination.Height/$portrait.Height)
    $width = $destination.Width/$scale
    $height = $destination.Height/$scale
    $sourceRect = [Drawing.RectangleF]::new(($portrait.Width-$width)/2,($portrait.Height-$height)/2,$width,$height)
    $graphics.DrawImage($portrait,$destination,$sourceRect.X,$sourceRect.Y,$sourceRect.Width,$sourceRect.Height,[Drawing.GraphicsUnit]::Pixel)
    $graphics.DrawString('NUMBER ONE',$font,$textColor,[Drawing.RectangleF]::new(0,194,256,62),$alignment)
    foreach ($size in @(16,32,48,64,128,256)) {
      $frame = [Drawing.Bitmap]::new($size,$size)
      $draw = [Drawing.Graphics]::FromImage($frame)
      $png = [IO.MemoryStream]::new()
      try {
        $draw.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $draw.DrawImage($bitmap,0,0,$size,$size)
        $frame.Save($png,[Drawing.Imaging.ImageFormat]::Png)
        [PSCustomObject]@{Size=$size;Bytes=$png.ToArray()}
      } finally {
        $png.Dispose(); $draw.Dispose(); $frame.Dispose()
      }
    }
  } finally {
    $alignment.Dispose(); $textColor.Dispose(); $font.Dispose(); $portrait.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
  }
)
$writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
try {
  $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$images.Count)
  $offset = 6+16*$images.Count
  foreach ($image in $images) {
    $dimension = [byte]($image.Size % 256)
    $writer.Write($dimension); $writer.Write($dimension); $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32); $writer.Write([uint32]$image.Bytes.Length); $writer.Write([uint32]$offset)
    $offset += $image.Bytes.Length
  }
  foreach ($image in $images) { $writer.Write([byte[]]$image.Bytes) }
} finally { $writer.Dispose() }
$common = @('/nologo','/target:winexe','/platform:x64','/optimize+',"/win32icon:$icon",
  '/r:System.Windows.Forms.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',
  '/r:Microsoft.CSharp.dll')
$source = (Get-Item -LiteralPath (Join-Path $desktop 'Setup.cs')).FullName
$uninstaller = Join-Path $stage 'Uninstall.exe'
& $csc @common '/define:UNINSTALL' "/out:$uninstaller" $source
if ($LASTEXITCODE -ne 0) { throw 'Compilation de la désinstallation impossible' }
$payload = Join-Path $build 'payload.zip'
if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Force }
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$payload,[IO.Compression.CompressionLevel]::Optimal,$false)
& $csc @common "/resource:$payload,NumberOne.Payload" "/out:$out" $source
if ($LASTEXITCODE -ne 0) { throw "Compilation de l’installation impossible" }
$assembly=[Reflection.Assembly]::LoadFile($out)
$dataStream=$assembly.GetManifestResourceStream('NumberOne.Payload')
$archive=[IO.Compression.ZipArchive]::new($dataStream)
try {
  foreach ($part in @('Number One.exe','Uninstall.exe','number-one.ico','resources/app/assets/app.js','resources/app/assets/brand.png','resources/app/main.cjs','resources/app/preload.cjs','resources/app/storage.cjs','resources/app/BluetoothReceiver.exe')) {
    if (!$archive.GetEntry($part) -and !$archive.GetEntry($part.Replace('/','\'))) { throw "Fichier d’installation absent : $part" }
  }
} finally { $archive.Dispose(); $dataStream.Dispose() }
Get-Item -LiteralPath $out | Select-Object Name,Length
