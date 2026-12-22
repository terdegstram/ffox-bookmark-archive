param(
  [ValidateRange(1,65535)][int]$Port = 8765,
  [string]$ServiceName = 'FirefoxBookmarkGallery',
  [string]$Archive = (Join-Path $PSScriptRoot 'output'),
  [switch]$Update
)
$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script from an Administrator PowerShell.'
}
$exe = Join-Path $PSScriptRoot 'gallery.exe'
$archivePath = [IO.Path]::GetFullPath($Archive)
$manifest = Join-Path $archivePath 'manifest.json'
$nssm = (Get-Command nssm.exe -ErrorAction Stop).Source
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing: $exe" }
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
  throw "Missing archive manifest: $manifest. Use -Archive `"D:\path\to\archive`". No service was modified."
}
$arguments = "--service --port $Port --out `"$archivePath`""
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue

function Invoke-Nssm([string[]]$NssmArguments) {
  & $nssm @NssmArguments
  if ($LASTEXITCODE -ne 0) { throw "NSSM failed with code $LASTEXITCODE while updating $ServiceName." }
}

if ($existing) {
  if (-not $Update) {
    throw "Service $ServiceName already exists. To point it at this package and archive, rerun with -Update. No changes made."
  }
  if ($existing.Status -ne 'Stopped') {
    Stop-Service -Name $ServiceName -ErrorAction Stop
    $existing.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
  }
  Invoke-Nssm @('set', $ServiceName, 'Application', $exe)
  Invoke-Nssm @('set', $ServiceName, 'AppDirectory', $PSScriptRoot)
  Invoke-Nssm @('set', $ServiceName, 'AppParameters', $arguments)
  Write-Host "Service $ServiceName updated. Existing environment settings were preserved."
} else {
  Invoke-Nssm @('install', $ServiceName, $exe, $arguments)
  Invoke-Nssm @('set', $ServiceName, 'AppDirectory', $PSScriptRoot)
  Write-Host "Service $ServiceName installed."
}
Write-Host "Application: $exe"
Write-Host "Archive: $archivePath"
Write-Host "URL: http://127.0.0.1:$Port/"
Write-Host "Start it with: Start-Service $ServiceName"
Write-Host 'If using scanner API delivery, configure the same FFOX_INGEST_TOKEN for the service and scanner.'
