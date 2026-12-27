# Connects this PC to the live CRM on Lightsail, in one go. Guide: docs/LIGHTSAIL.md, step 6.
# Before: download the server's default key in Lightsail (Account > SSH keys) and leave it in Downloads.
#   & .\setup\live-pc.ps1          installs the live device certificates on this PC
#   & .\setup\live-pc.ps1 -Demo    also fills the live CRM with fresh sample students
#   & .\setup\live-pc.ps1 -Password   only copies the live sign-in password again
#   & .\setup\live-pc.ps1 -Back    this PC opens the localhost copy again
param([string]$Server = '13.204.7.198', [switch]$Demo, [switch]$Back, [switch]$Password, [string]$Key, [string]$User = 'ubuntu', [int]$Port = 22, [string]$Store = 'Cert:\CurrentUser\My', [switch]$SkipUpdate, [string]$KnownHosts, [switch]$Yes) # from -Key on: for the test
$ErrorActionPreference = 'Stop'
$local = Join-Path (Split-Path $PSScriptRoot) 'secrets\devices'
function Get-Thumb($file) { (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 $file).Thumbprint }
function Remove-Ours($thumbs) { foreach ($t in $thumbs) { if (Test-Path "$Store\$t") { Remove-Item "$Store\$t" -DeleteKey } } }
$localThumbs = @(Get-ChildItem "$local\*.crt" -ErrorAction SilentlyContinue | ForEach-Object { Get-Thumb $_.FullName })
$test = $Store -ne 'Cert:\CurrentUser\My'; $list = Join-Path $HOME ".educrm-live-$(Split-Path $Store -Leaf).txt" # which certificates this script added

if ($Back) {
  if (Test-Path $list) { Remove-Ours (Get-Content $list); Remove-Item $list }
  $word = ConvertTo-SecureString ((Get-Content "$local\p12_password" -Raw).Trim()) -AsPlainText -Force
  foreach ($d in 'desk-3-pc', 'desk-4-pc') { Import-PfxCertificate -FilePath "$local\$d.p12" -CertStoreLocation $Store -Password $word | Out-Null }
  Write-Host 'This PC opens https://localhost:8443 again. Close Chrome fully and open it.'; return
}

if (-not $Key) {
  $found = @(Get-ChildItem "$HOME\Downloads\*.pem" -ErrorAction SilentlyContinue | Sort-Object { $_.Name -notlike 'Lightsail*' }, { -$_.LastWriteTime.Ticks })
  if (-not $found) { Write-Host 'No key found. In Lightsail open Account > SSH keys, download the default key for Mumbai, leave it in Downloads and run this again.' -ForegroundColor Yellow; exit 1 }
  $Key = $found[0].FullName
}
$ssh, $scp = 'ssh', 'scp' | ForEach-Object { $w = "$env:SystemRoot\System32\OpenSSH\$_.exe"; if (Test-Path $w) { $w } else { $_ } }
$opt = @('-i', $Key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15'); if ($KnownHosts) { $opt += @('-o', "UserKnownHostsFile=$KnownHosts") }
function Invoke-Live([string]$command, [string]$problem) { $out = & $ssh -n @opt -p $Port "$User@$Server" $command; if ($LASTEXITCODE) { Write-Host $problem -ForegroundColor Yellow; exit 1 }; $out }

function Copy-Password { Set-Clipboard ([string](Invoke-Live 'sudo cat /data/educrm/secrets/app/demo_password' 'The sign-in password could not be read.')).Trim() }
if ($Password) { Copy-Password; Write-Host 'The live sign-in password is copied. Press Ctrl+V in the password box before you copy anything else.' -ForegroundColor Green; return }

Write-Host '1. Opening the server'
$from = (Invoke-Live 'echo $SSH_CLIENT' 'The server did not let this PC in. Check that the key is the one for Mumbai, and that the Lightsail firewall allows SSH from here.').Split(' ')[0]
if (-not $SkipUpdate) { Write-Host '2. Newest version (a few minutes)'; Invoke-Live 'cd ~/EduCrm && git pull -q && sudo bash aws/lightsail.sh' 'The update did not finish. Read the lines above.' | Out-Host }
$office = [string](Invoke-Live "sudo grep '^OFFICE_NETWORKS=' /data/educrm/.env" 'EduCRM is not installed on this server.') -replace '^OFFICE_NETWORKS=', ''
if ($from -match '^\d+(\.\d+){3}$' -and ",$office," -notlike "*,$from/32,*") {
  Write-Host "3. This internet connection ($from) may not be one of the office addresses ($office). Staff cannot sign in from outside them."
  if ($Yes -or (Read-Host 'Add this connection as an office address? yes or no') -eq 'yes') { Invoke-Live "sudo educrm office $office,$from/32" 'The address was not added.' | Out-Host }
} else { Write-Host '3. This internet connection is an office address' }
if ($Demo) { Write-Host '4. Sample students'; if ($Yes) { 'yes' | & $ssh @opt -p $Port "$User@$Server" 'sudo educrm demo' } else { & $ssh -t @opt -p $Port "$User@$Server" 'sudo educrm demo' }; if ($LASTEXITCODE) { exit 1 } }

Write-Host '5. Device certificates'
$dir = Join-Path $env:TEMP ('educrm-' + [guid]::NewGuid()); New-Item -ItemType Directory $dir | Out-Null
try {
  Invoke-Live 'sudo educrm handout' 'The device files could not be packed.' | Out-Null
  & $scp @opt -P $Port "${User}@${Server}:educrm-devices.tar" "$dir\d.tar"; if ($LASTEXITCODE) { Write-Host 'The device files did not arrive.' -ForegroundColor Yellow; exit 1 }
  Invoke-Live 'rm -f educrm-devices.tar' 'The pack on the server could not be deleted.' | Out-Null
  & "$env:SystemRoot\System32\tar.exe" xf "$dir\d.tar" -C $dir; if ($LASTEXITCODE) { exit 1 }
  $word = ConvertTo-SecureString ([string](Invoke-Live 'sudo cat /data/educrm/secrets/devices/p12_password' 'The certificate password could not be read.')).Trim() -AsPlainText -Force
  $new = foreach ($d in 'desk-2-pc', 'desk-3-pc', 'desk-4-pc') { (Import-PfxCertificate -FilePath "$dir\$d.p12" -CertStoreLocation $Store -Password $word).Thumbprint }
  # The localhost certificates have the same names, so only one set stays installed. -Back brings them back.
  if (Test-Path $list) { Remove-Ours (Get-Content $list | Where-Object { $_ -notin $new }) }
  Remove-Ours ($localThumbs | Where-Object { $_ -notin $new }); Set-Content $list $new
} finally { Remove-Item $dir -Recurse -Force }
if ($test) { exit 0 }
Copy-Password
Write-Host ''
Write-Host 'Done. Close Chrome fully, then open the staff address and choose Desk 4 PC.' -ForegroundColor Green
Write-Host 'The first sign-in password is copied. Press Ctrl+V in the password box.'
