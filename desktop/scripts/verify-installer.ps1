# Pasang installer x64 diam-diam, periksa shortcut Desktop dan Start (nama, target, ikon, AppUserModelID), lalu copot.
# AUMID shortcut menentukan nama dan ikon di taskbar. -VerifyOnly: hanya memeriksa instalasi yang sudah ada.
# Tanpa -VerifyOnly hanya untuk runner CI: skrip mencopot aplikasi yang dipasangnya.
param([switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
$name = 'QC App (Desktop)'
$exeName = 'QC App'
$aumid = 'RHDev.QC'
if ($env:QC_CHANNEL -eq 'beta') {
  $name = 'QC App Beta'
  $exeName = 'QC App Beta'
  $aumid = 'RHDev.QC-beta'
}

if (-not $VerifyOnly) {
  if ($env:CI -ne 'true') { throw 'Pasang/copot hanya di CI. Di komputer biasa pakai -VerifyOnly.' }
  $installer = Get-ChildItem (Join-Path $PSScriptRoot '..\dist-app\QC-App-Setup-*-x64.exe') | Select-Object -First 1
  if (-not $installer) { throw 'Installer x64 tidak ada di dist-app.' }
  Start-Process $installer.FullName -ArgumentList '/S', '/currentuser' -Wait
}

$shell = New-Object -ComObject WScript.Shell
$explorer = New-Object -ComObject Shell.Application
$links = foreach ($folder in 'Desktop', 'Programs') {
  Join-Path ([Environment]::GetFolderPath($folder)) "$name.lnk"
}
foreach ($link in $links) {
  if (-not (Test-Path $link)) { throw "Shortcut tidak ada: $link" }
  $shortcut = $shell.CreateShortcut($link)
  $target = $shortcut.TargetPath
  if ((Split-Path $target -Leaf) -ne "$exeName.exe" -or -not (Test-Path $target)) { throw "Target salah: $link -> $target" }
  $icon = ($shortcut.IconLocation -split ',')[0]
  if ($icon -and $icon -ne $target) { throw "Ikon shortcut bukan ikon exe: $link -> $icon" }
  $item = $explorer.Namespace((Split-Path $link)).ParseName((Split-Path $link -Leaf))
  $actual = $item.ExtendedProperty('System.AppUserModel.ID')
  if ($actual -ne $aumid) { throw "AppUserModelID shortcut '$actual', seharusnya '$aumid': $link" }
  Write-Host "OK $link"
}

if (-not $VerifyOnly) {
  Start-Process (Join-Path (Split-Path $target) "Uninstall $exeName.exe") -ArgumentList '/S', '/currentuser' -Wait
  # Uninstaller NSIS berjalan dari salinan sementara, jadi proses pertama selesai lebih dulu.
  $deadline = (Get-Date).AddSeconds(90)
  while (($links | Where-Object { Test-Path $_ }) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
  $left = @($links | Where-Object { Test-Path $_ })
  if ($left.Count) { throw "Shortcut tertinggal sesudah dicopot: $($left -join ', ')" }
  Write-Host 'OK uninstall'
}
