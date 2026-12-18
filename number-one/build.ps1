$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$toolRoot = if ($env:NUMBER_ONE_TOOL_ROOT) { $env:NUMBER_ONE_TOOL_ROOT } else { Join-Path $workspace 'work' }
$tools = Join-Path $toolRoot 'android-tools'
$jdk = (Get-ChildItem $tools -Directory -Filter 'jdk-*' | Select-Object -First 1).FullName
$buildTools = Join-Path $tools 'build/android-15'
$platform = Join-Path $tools 'platform/android-35/android.jar'
$build = Join-Path $PSScriptRoot 'build'
$classes = Join-Path $build 'classes'
$apkAssets = Join-Path $build 'apk-assets'
$nativeStaging = Join-Path $build 'native-ocr'
$tesseract = Join-Path $tools 'tesseract4android'
$tesseractClasses = Join-Path $tesseract 'classes.jar'
$zxing = Join-Path $tools 'zxing-core-3.5.3.jar'
$output = Join-Path $workspace 'outputs/Number-One-Android.apk'
$signing = Join-Path $workspace 'work/android-signing'
$store = Join-Path $signing 'number-one.p12'
$passFile = Join-Path $signing 'password.txt'
New-Item -ItemType Directory -Force $build,$classes,$signing,$apkAssets,"$nativeStaging/lib" | Out-Null
function Invoke-Checked($program,$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { throw "Échec: $program ($LASTEXITCODE)" }
}
if (!(Test-Path -LiteralPath $passFile)) {
  [System.IO.File]::WriteAllText($passFile,[Guid]::NewGuid().ToString('n'))
}
$env:NUMBER_ONE_SIGNING_PASSWORD = (Get-Content -LiteralPath $passFile -Raw).Trim()
try {
  if (!(Test-Path -LiteralPath $store)) {
    Invoke-Checked "$jdk/bin/keytool.exe" @('-genkeypair','-keystore',$store,'-storetype','PKCS12',
      '-storepass:env','NUMBER_ONE_SIGNING_PASSWORD','-alias','number-one','-keyalg','RSA','-keysize','3072',
      '-validity','10000','-dname','CN=Number One, O=Number One, C=MG')
  }
  Invoke-Checked "$buildTools/aapt2.exe" @('compile','--dir',"$PSScriptRoot/res",'-o',"$build/resources.zip")
  Get-ChildItem -LiteralPath "$PSScriptRoot/assets" -File | Copy-Item -Destination $apkAssets -Force
  Get-ChildItem -LiteralPath "$PSScriptRoot/assets/ocr" -File | Where-Object Name -notmatch '^(?:worker\.min\.js|tesseract-core-.*\.wasm\.js)' | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $apkAssets ("ocr-" + $_.Name)) -Force
  }
  Get-ChildItem -LiteralPath $apkAssets -File | Where-Object Name -match '^ocr-(?:worker\.min\.js|tesseract-core-.*\.wasm\.js)' | Remove-Item -Force
  Copy-Item -LiteralPath "$tesseract/jni/arm64-v8a","$tesseract/jni/armeabi-v7a" -Destination "$nativeStaging/lib" -Recurse -Force
  Invoke-Checked "$buildTools/aapt2.exe" @('link','-I',$platform,'--manifest',"$PSScriptRoot/AndroidManifest.xml",
    '-A',$apkAssets,'-o',"$build/unsigned.apk","$build/resources.zip")
  $sources = @(Get-ChildItem "$PSScriptRoot/src" -Recurse -File -Filter '*.java' | ForEach-Object FullName)
  Invoke-Checked "$jdk/bin/javac.exe" (@('--release','8','-encoding','UTF-8','-classpath',"$platform;$tesseractClasses;$zxing",'-d',$classes) + $sources)
  $bytecode = @(Get-ChildItem $classes -Recurse -File -Filter '*.class' | ForEach-Object FullName)
  Invoke-Checked "$jdk/bin/java.exe" (@('-cp',"$buildTools/lib/d8.jar",'com.android.tools.r8.D8',
    '--min-api','28','--lib',$platform,'--output',$build,$tesseractClasses,$zxing) + $bytecode)
  Invoke-Checked "$jdk/bin/jar.exe" @('uf',"$build/unsigned.apk",'-C',$build,'classes.dex')
  Invoke-Checked "$jdk/bin/jar.exe" @('uf',"$build/unsigned.apk",'-C',$nativeStaging,'lib')
  Invoke-Checked "$buildTools/zipalign.exe" @('-f','4',"$build/unsigned.apk","$build/aligned.apk")
  Invoke-Checked "$jdk/bin/java.exe" @('-jar',"$buildTools/lib/apksigner.jar",'sign','--ks',$store,
    '--ks-pass','env:NUMBER_ONE_SIGNING_PASSWORD','--v4-signing-enabled','false','--out',$output,"$build/aligned.apk")
  Invoke-Checked "$jdk/bin/java.exe" @('-jar',"$buildTools/lib/apksigner.jar",'verify','--verbose',$output)
  Invoke-Checked "$buildTools/aapt2.exe" @('dump','badging',$output)
} finally {
  Remove-Item Env:NUMBER_ONE_SIGNING_PASSWORD -ErrorAction SilentlyContinue
}
