# Compila el instalador APK de Android (arm64-v8a) con el motor Go empaquetado (libclick2read.so) en Windows.
# Requisitos: Go, Node.js, JDK 17+, Android SDK/NDK y Gradle.
param(
    [string]$AndroidHome = $env:ANDROID_HOME,
    [string]$NdkDir = $env:ANDROID_NDK_HOME,
    [string]$GradleBin = "",
    [string]$JavaHome = $env:JAVA_HOME,
    [ValidateSet("Debug", "Bundle", "SignedBundle")][string]$Mode = "Debug"
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

$versionName = if ($env:CLICK2READ_VERSION_NAME) { $env:CLICK2READ_VERSION_NAME } else { "1.0.0" }
$versionCode = if ($env:CLICK2READ_VERSION_CODE) { $env:CLICK2READ_VERSION_CODE } else { "1" }
if ($versionName -notmatch '^[A-Za-z0-9][A-Za-z0-9.+-]*$') {
    throw "CLICK2READ_VERSION_NAME tiene un formato inválido."
}
if ($Mode -eq "SignedBundle") {
    foreach ($setting in @("CLICK2READ_KEYSTORE", "CLICK2READ_STORE_PASSWORD", "CLICK2READ_KEY_ALIAS", "CLICK2READ_KEY_PASSWORD")) {
        if (-not [Environment]::GetEnvironmentVariable($setting)) { throw "Falta la variable de firma $setting." }
    }
}

if (-not $AndroidHome) {
    $cand = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    if (Test-Path $cand) { $AndroidHome = $cand }
}
if (-not $AndroidHome -or -not (Test-Path $AndroidHome)) {
    throw "ANDROID_HOME no encontrado. Instalá Android SDK o pasá -AndroidHome."
}
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome

if (-not $NdkDir) {
    $NdkDir = Join-Path $AndroidHome "ndk\28.2.13676358"
}
if (-not $NdkDir -or -not (Test-Path $NdkDir)) {
    throw "Android NDK no encontrado en $AndroidHome\ndk. Instalá un NDK con sdkmanager."
}

$CcBin = Join-Path $NdkDir "toolchains\llvm\prebuilt\windows-x86_64\bin\aarch64-linux-android24-clang.cmd"
if (-not (Test-Path $CcBin)) {
    throw "Android NDK clang no encontrado: $CcBin"
}

if (-not $JavaHome) {
    $adopt = Join-Path $env:LOCALAPPDATA "Programs\Eclipse Adoptium"
    if (Test-Path $adopt) {
        $jdk = Get-ChildItem $adopt -Directory | Sort-Object Name | Select-Object -Last 1
        if ($jdk) { $JavaHome = $jdk.FullName }
    }
}
if ($JavaHome -and (Test-Path $JavaHome)) {
    $env:JAVA_HOME = $JavaHome
    $env:PATH = (Join-Path $JavaHome "bin") + ";" + $env:PATH
}

if (-not $GradleBin) {
    $cmd = Get-Command gradle -ErrorAction SilentlyContinue
    if ($cmd) {
        $GradleBin = $cmd.Source
    } else {
        $gRoot = Join-Path $env:LOCALAPPDATA "gradle"
        if (Test-Path $gRoot) {
            $gDir = Get-ChildItem $gRoot -Directory | Sort-Object Name | Select-Object -Last 1
            if ($gDir) {
                $candGradle = Join-Path $gDir.FullName "bin\gradle.bat"
                if (Test-Path $candGradle) { $GradleBin = $candGradle }
            }
        }
    }
}
if (-not $GradleBin -or -not (Test-Path $GradleBin)) {
    throw "Gradle no encontrado. Instalalo o pasá -GradleBin."
}

Write-Host "[1/4] Verificando assets compartidos en mobile/www/shared..."
node mobile\scripts\sync-shared-web.js --check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[2/4] Cross-compilando motor Go arm64 (libclick2read.so) con NDK..."
$JniDir = Join-Path $RepoRoot "mobile\android-app\app\src\main\jniLibs\arm64-v8a"
New-Item -ItemType Directory -Force -Path $JniDir | Out-Null
$SoPath = Join-Path $JniDir "libclick2read.so"

$prevGOOS = $env:GOOS; $prevGOARCH = $env:GOARCH; $prevCGO = $env:CGO_ENABLED; $prevCC = $env:CC
try {
    $env:GOOS = "android"
    $env:GOARCH = "arm64"
    $env:CGO_ENABLED = "1"
    $env:CC = $CcBin
    go build -trimpath "-ldflags=-s -w -X click2read/internal/cli.Version=$versionName -X click2read/internal/daemon.Version=$versionName -extldflags=-Wl,-z,max-page-size=16384" -o $SoPath ./cmd/click2read
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    $env:GOOS = $prevGOOS; $env:GOARCH = $prevGOARCH; $env:CGO_ENABLED = $prevCGO; $env:CC = $prevCC
}
$soInfo = Get-Item $SoPath
Write-Host ("    libclick2read.so compilado ({0:N2} MB)" -f ($soInfo.Length / 1MB))
$readElf = Join-Path (Split-Path -Parent $CcBin) "llvm-readelf.exe"
$elfHeaders = & $readElf --program-headers --wide $SoPath
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$loadSegments = @($elfHeaders | Where-Object { $_ -match '^\s*LOAD\s' })
if ($loadSegments.Count -eq 0) { throw "libclick2read.so no tiene segmentos LOAD." }
foreach ($segment in $loadSegments) {
    $alignment = ($segment.Trim() -split '\s+')[-1]
    if ([Convert]::ToInt64($alignment.Substring(2), 16) -lt 16384) {
        throw "Segmento LOAD de libclick2read.so alineado a menos de 16 KB ($alignment)."
    }
}

$gradleTask = if ($Mode -eq "Debug") { "assembleDebug" } else { "bundleRelease" }
$buildArgs = @("--no-daemon", "-Pclick2readVersionName=$versionName", "-Pclick2readVersionCode=$versionCode")
if ($Mode -eq "SignedBundle") { $buildArgs += "-Pclick2readSignRelease=true" }
Write-Host "[3/4] Compilando con Gradle ($gradleTask)..."
$AndroidProj = Join-Path $RepoRoot "mobile\android-app"
$localProps = Join-Path $AndroidProj "local.properties"
$escapedSdk = $AndroidHome.Replace('\', '/')
Set-Content -Path $localProps -Value "sdk.dir=$escapedSdk" -Encoding ASCII

Push-Location $AndroidProj
try {
    & $GradleBin $gradleTask @buildArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Write-Host "[4/4] Verificando contenido y copiando a dist/..."
if ($Mode -eq "Debug") {
    $builtFile = Join-Path $AndroidProj "app\build\outputs\apk\debug\app-debug.apk"
    $outputName = "Click2Read-android-arm64-debug.apk"
    $checksumName = "android-checksums.txt"
    $prefix = ""
} else {
    $builtFile = Join-Path $AndroidProj "app\build\outputs\bundle\release\app-release.aab"
    $outputName = if ($Mode -eq "SignedBundle") { "Click2Read-android-arm64-release.aab" } else { "Click2Read-android-arm64-release-unsigned.aab" }
    $checksumName = "$outputName.sha256"
    $prefix = "base/"
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($builtFile)
try {
    $names = $zip.Entries | ForEach-Object { $_.FullName }
    $requiredEntries = @("lib/arm64-v8a/libclick2read.so", "assets/index.html", "assets/viewer.html", "assets/icon-256.png", "assets/aero-laguna.jpg")
    if (Test-Path (Join-Path $RepoRoot "packs\factory-pubkey.txt")) {
        $requiredEntries += "assets/packs/factory-pubkey.txt"
    }
    foreach ($req in $requiredEntries) {
        if ($names -notcontains ($prefix + $req)) {
            throw "El artefacto generado no contiene la entrada esperada: $prefix$req"
        }
    }
    if ($Mode -eq "SignedBundle" -and -not ($names -match '^META-INF/[^/]+\.(RSA|DSA|EC)$')) {
        throw "El AAB no contiene la firma de carga."
    }
} finally {
    $zip.Dispose()
}

if ($Mode -eq "SignedBundle") {
    jarsigner -verify $builtFile
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$DistDir = Join-Path $RepoRoot "dist"
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
$outFile = Join-Path $DistDir $outputName
Copy-Item -LiteralPath $builtFile -Destination $outFile -Force
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $outFile).Hash.ToLower()
Set-Content -LiteralPath (Join-Path $DistDir $checksumName) -Value "$hash  $outputName" -Encoding ASCII
Write-Host ("Artefacto listo: {0} ({1:N2} MB)" -f $outputName, ((Get-Item -LiteralPath $outFile).Length / 1MB))
Write-Host ("SHA-256:   {0}" -f $hash)
