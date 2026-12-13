$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$outDir = Join-Path $here "dist"
$outExe = Join-Path $outDir "NowPlayingForXHelper.exe"
$src = Join-Path $here "Program.cs"

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

# Prefer dotnet publish if a .NET 8+ SDK is available; otherwise compile standalone .NET Framework 4.x executable with csc.exe.
$hasSdk = $false
if (Get-Command dotnet -ErrorAction SilentlyContinue) {
  $sdks = & dotnet --list-sdks 2>$null
  if ($LASTEXITCODE -eq 0 -and ($sdks | Where-Object { $_ -match "^([89]|[1-9][0-9])\." })) {
    $hasSdk = $true
  }
}

if ($hasSdk) {
  Write-Host "Building single-file executable with .NET SDK..."
  & dotnet publish (Join-Path $here "NowPlayingForXHelper.csproj") -c Release -r win-x64 -o $outDir --no-self-contained -p:PublishSingleFile=true
  if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }
  Write-Host "Built: $outExe"
  exit 0
}

$cscCandidates = @(
  "C:\Program Files\Microsoft Visual Studio\18\Community\MSBuild\Current\Bin\Roslyn\csc.exe",
  "C:\Program Files\Microsoft Visual Studio\2022\Community\MSBuild\Current\Bin\Roslyn\csc.exe",
  "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
  throw "Neither a .NET 8+ SDK nor csc.exe was found."
}

$fxDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$winRtDll = Join-Path $fxDir "System.Runtime.WindowsRuntime.dll"
$winRtInteropDll = Join-Path $fxDir "System.Runtime.InteropServices.WindowsRuntime.dll"
if (-not (Test-Path $winRtDll)) {
  throw "Missing $winRtDll"
}

$winMdArgs = @()
$kitVerDir = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\References" -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match "^10\." } |
  Sort-Object Name -Descending |
  Select-Object -First 1

if ($kitVerDir) {
  $ver = $kitVerDir.Name
  $facade = "C:\Program Files (x86)\Windows Kits\10\UnionMetadata\$ver\Facade\Windows.winmd"
  $foundation = Get-ChildItem (Join-Path $kitVerDir.FullName "Windows.Foundation.FoundationContract") -Recurse -Filter "Windows.Foundation.FoundationContract.winmd" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  $universal = Get-ChildItem (Join-Path $kitVerDir.FullName "Windows.Foundation.UniversalApiContract") -Recurse -Filter "Windows.Foundation.UniversalApiContract.winmd" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ((Test-Path $facade) -and $foundation -and $universal) {
    $winMdArgs += "/reference:`"$facade`""
    $winMdArgs += "/reference:`"$($foundation.FullName)`""
    $winMdArgs += "/reference:`"$($universal.FullName)`""
  }
}

if ($winMdArgs.Count -eq 0) {
  $sysMeta = "C:\Windows\System32\WinMetadata"
  foreach ($m in @("Windows.Foundation.winmd", "Windows.Media.winmd", "Windows.Storage.winmd")) {
    $mp = Join-Path $sysMeta $m
    if (-not (Test-Path $mp)) { throw "Missing WinMetadata ($mp) and Windows 10 SDK Contracts." }
    $winMdArgs += "/reference:`"$mp`""
  }
}

$refs = @(
  "/reference:`"$(Join-Path $fxDir 'System.dll')`"",
  "/reference:`"$(Join-Path $fxDir 'System.Core.dll')`"",
  "/reference:`"$(Join-Path $fxDir 'System.Drawing.dll')`"",
  "/reference:`"$(Join-Path $fxDir 'System.Windows.Forms.dll')`"",
  "/reference:`"$(Join-Path $fxDir 'System.Runtime.dll')`"",
  "/reference:`"$(Join-Path $fxDir 'System.Threading.Tasks.dll')`"",
  "/reference:`"$winRtDll`"",
  "/reference:`"$winRtInteropDll`""
) + $winMdArgs

$argsList = @(
  "/nologo",
  "/target:winexe",
  "/optimize+",
  "/platform:anycpu",
  "/out:`"$outExe`""
) + $refs + @("`"$src`"")

Write-Host "Compiling with $csc ..."
$proc = Start-Process -FilePath $csc -ArgumentList $argsList -NoNewWindow -Wait -PassThru
if ($proc.ExitCode -ne 0) {
  throw "csc.exe exited with code $($proc.ExitCode)"
}

Write-Host "Built: $outExe ($((Get-Item $outExe).Length) bytes)"
