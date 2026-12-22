param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$node = (Get-Command node.exe -ErrorAction Stop).Source
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) { throw 'Windows .NET Framework C# compiler not found.' }
$destinationPath = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $destinationPath) { throw "Destination already exists; nothing overwritten: $destinationPath" }
if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules') -PathType Container)) { throw 'Install project dependencies first with npm install.' }
if (-not (Test-Path -LiteralPath (Join-Path $root 'src\chrome-win64\chrome.exe') -PathType Leaf)) { throw 'Chrome for Testing missing at src\chrome-win64.' }
$null = New-Item -ItemType Directory -Path $destinationPath
New-Item -ItemType Directory -Path (Join-Path $destinationPath 'runtime'), (Join-Path $destinationPath 'app\src'), (Join-Path $destinationPath 'output') | Out-Null
Copy-Item -LiteralPath $node -Destination (Join-Path $destinationPath 'runtime\node.exe')
Copy-Item -LiteralPath (Join-Path $root 'package.json') -Destination (Join-Path $destinationPath 'app\package.json')
Get-ChildItem -LiteralPath (Join-Path $root 'src') -File | Copy-Item -Destination (Join-Path $destinationPath 'app\src')
Copy-Item -LiteralPath (Join-Path $root 'node_modules') -Destination (Join-Path $destinationPath 'app\node_modules') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'portable\Install-Service.ps1') -Destination (Join-Path $destinationPath 'Install-Service.ps1')
Copy-Item -LiteralPath (Join-Path $root 'src\chrome-win64') -Destination (Join-Path $destinationPath 'app\src\chrome-win64') -Recurse
& $csc /nologo /target:exe "/out:$destinationPath\gallery.exe" (Join-Path $root 'portable\GalleryLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed. Inspect the destination before retrying.' }
& $csc /nologo /target:exe /define:SCANNER "/out:$destinationPath\scanner.exe" (Join-Path $root 'portable\GalleryLauncher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Scanner compilation failed. Inspect the destination before retrying.' }
@'
Gallery and scanner portable package (Windows x64)

Copy the COMPLETE folder, not just gallery.exe. Node and dependencies are included;
the destination machine does not need npm or Node installed separately.
This package contains no bookmarks, screenshots, Firefox cookies or browser profile.
Chrome for Testing is included in app\src\chrome-win64\.
Place a trusted archive's manifest.json and screenshots folder inside output\.
Then run gallery.exe and keep its console open. Ctrl+C stops it.
By default it listens on http://127.0.0.1:8765 and opens the default browser.
It does not import Firefox cookies by default.

Options: gallery.exe --port 8766
         gallery.exe --service
         gallery.exe --out "D:\path\to\archive"

Scanner examples (from PowerShell in this folder):
  .\scanner.exe profiles
  .\scanner.exe list --profile default-release
  .\scanner.exe --profile default-release --folder EMAG --perma
  .\scanner.exe --profile default-release --url "https://example.com/" --perma
scanner.exe uses Firefox profiles from the current Windows user, not from the
computer where this package was created. Its output\ is shared with gallery.exe.
The included browser is used automatically for scans and current-page comparison.
The archive and persistent profile (app\.scanner-profile) may contain private data.
To install gallery.exe as a Windows service using NSSM, install NSSM on that
computer and run Install-Service.ps1 from an Administrator PowerShell.
By default the archive is the package's output\. To use an existing archive:
  .\Install-Service.ps1 -Archive "D:\path\to\archive"
If FirefoxBookmarkGallery already exists, add -Update to point it at this package:
  .\Install-Service.ps1 -Archive "D:\path\to\archive" -Update
This preserves the existing service environment. Review the printed paths,
then run Start-Service FirefoxBookmarkGallery. NSSM is a separate service wrapper.
The service account must be able to read the app and read/write the archive.
'@ | Set-Content -LiteralPath (Join-Path $destinationPath 'README.txt') -Encoding UTF8
Write-Host "Portable package: $destinationPath"
Write-Host 'Archive and cookies were NOT copied. Chrome for Testing is included. See README.txt.'
