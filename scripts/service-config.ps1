param(
  [ValidateRange(1,65535)][int]$Port = 8765,
  [string]$ServiceName = 'FirefoxBookmarkGallery'
)
$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this script in an Administrator PowerShell window.'
}
$nssm = (Get-Command nssm.exe -ErrorAction Stop).Source
$node = (Get-Command node.exe -ErrorAction Stop).Source
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$output = Join-Path $root 'output'
if (-not (Test-Path -LiteralPath (Join-Path $output 'manifest.json') -PathType Leaf)) {
  throw "Manifest not found at $output. No service was modified."
}
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
  throw "Service $ServiceName already exists. No changes made."
}
Write-Host "NSSM: $nssm"
Write-Host "Node: $node"
Write-Host "Project: $root"
Write-Host "Archive: $output"
Write-Host "Service URL: http://127.0.0.1:$Port/"
Write-Host ''
Write-Host 'NSSM setup will open. Fill in the Application tab:'
Write-Host "  Path: $node"
Write-Host "  Startup directory: $root"
Write-Host "  Arguments: `"$root\src\cli.js`" gallery --service --out `"$output`" --port $Port"
Write-Host 'On Log on, choose an account with access to the project/archive.'
Write-Host 'Choose Startup directory on the Application tab if it is not filled.'
Write-Host 'In I/O, optionally configure stdout/stderr log files outside the public archive.'
Write-Host 'Click Install service only after reviewing the settings.'
& $nssm install $ServiceName
if ($LASTEXITCODE -ne 0) { throw "NSSM setup exited with code $LASTEXITCODE." }
